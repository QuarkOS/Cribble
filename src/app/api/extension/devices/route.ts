import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
  generateDeviceSyncToken,
  hashDeviceSyncToken
} from '@/lib/deviceToken'
import { checkRateLimit, createRateLimitResponse, rateLimitConfigs } from '@/lib/rateLimit'
import { getSessionUserId } from '@/lib/sessionAuth'
import { createServiceClient } from '@/lib/supabaseServer'

const supabase = createServiceClient()

const deviceUuidSchema = z.string().uuid()

function parseDeviceUuid(value: unknown): string | null {
  const parsed = deviceUuidSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

// GET - Return this session's devices. Explicit columns so a leaked
// select('*') can never ship sync_token_hash (or any other secret) to
// the dashboard.
export async function GET(request: NextRequest) {
  try {
    const session = await getSessionUserId(request)
    if (!session.ok) {
      return NextResponse.json({ success: false, error: session.error }, { status: session.status })
    }

    const { data: devices, error } = await supabase
      .from('user_devices')
      .select(
        'id, device_uuid, device_name, browser_info, is_active, last_sync_at, created_at, deactivated_at'
      )
      .eq('user_id', session.userId)
      .order('last_sync_at', { ascending: false })

    if (error) {
      console.error('[Extension Devices] Database error:', error)
      return NextResponse.json({
        success: false,
        error: 'Database query failed'
      }, { status: 500 })
    }

    const formattedDevices = (devices || []).map((device) => ({
      id: device.id,
      deviceUuid: device.device_uuid,
      deviceName: device.device_name,
      browserInfo: device.browser_info,
      isActive: device.is_active,
      lastSyncAt: device.last_sync_at,
      createdAt: device.created_at,
      deactivatedAt: device.deactivated_at
    }))

    return NextResponse.json({
      success: true,
      devices: formattedDevices
    })
  } catch (error) {
    console.error('[Extension Devices] GET error:', error)
    return NextResponse.json({
      success: false,
      error: 'Internal server error'
    }, { status: 500 })
  }
}

// POST - Register / re-bind a device. Same contract as the session
// path on POST /api/extension/sync: the register_user_device RPC owns
// transfer semantics, and a fresh sync token is issued exactly once.
export async function POST(request: NextRequest) {
  try {
    const rateLimitResult = checkRateLimit(request, rateLimitConfigs.api)
    if (!rateLimitResult.success) {
      return NextResponse.json(
        { success: false, error: 'Rate limit exceeded. Please try again later.' },
        { status: 429, headers: createRateLimitResponse(rateLimitResult) }
      )
    }

    const session = await getSessionUserId(request)
    if (!session.ok) {
      return NextResponse.json({ success: false, error: session.error }, { status: session.status })
    }

    const body = await request.json().catch(() => null)
    const deviceUuid = parseDeviceUuid(
      body && typeof body === 'object' ? (body as { deviceUuid?: unknown }).deviceUuid : null
    )
    const deviceInfo =
      body && typeof body === 'object'
        ? (body as { deviceInfo?: { deviceName?: unknown } }).deviceInfo
        : undefined

    if (!deviceUuid) {
      return NextResponse.json({
        success: false,
        error: 'Missing required fields'
      }, { status: 400 })
    }

    const deviceName =
      typeof deviceInfo?.deviceName === 'string' && deviceInfo.deviceName.trim()
        ? deviceInfo.deviceName.trim().slice(0, 120)
        : 'Unknown Device'

    const { error: rpcError } = await supabase.rpc('register_user_device', {
      p_user_id: session.userId,
      p_device_uuid: deviceUuid,
      p_device_name: deviceName,
      p_browser_info: deviceInfo ?? {},
      p_last_sync_at: new Date().toISOString()
    })

    if (rpcError) {
      if (rpcError.code === '23514' || (rpcError.message || '').includes('already linked to another active account')) {
        return NextResponse.json({
          success: false,
          error: 'This device is still linked to another account. Relink is temporarily unavailable.',
          code: 'DEVICE_TRANSFER_BLOCKED'
        }, { status: 409 })
      }
      console.error('[Extension Devices] Device registration RPC failed:', rpcError)
      return NextResponse.json({
        success: false,
        error: 'Device registration failed',
        code: 'REGISTRATION_FAILED'
      }, { status: 500 })
    }

    const issuedSyncToken = generateDeviceSyncToken()
    const { error: tokenError } = await supabase
      .from('user_devices')
      .update({ sync_token_hash: hashDeviceSyncToken(issuedSyncToken) })
      .eq('device_uuid', deviceUuid)

    if (tokenError) {
      console.error('[Extension Devices] Failed to store sync token hash:', tokenError)
      return NextResponse.json({
        success: false,
        error: 'Device registration failed',
        code: 'REGISTRATION_FAILED'
      }, { status: 500 })
    }

    await supabase
      .from('users')
      .update({
        active_device_uuid: deviceUuid,
        last_extension_sync: new Date().toISOString()
      })
      .eq('id', session.userId)

    return NextResponse.json({
      success: true,
      message: 'Device registered successfully',
      syncToken: issuedSyncToken
    })
  } catch (error) {
    console.error('[Extension Devices] POST error:', error)
    return NextResponse.json({
      success: false,
      error: 'Internal server error'
    }, { status: 500 })
  }
}

// DELETE - Deactivate device or purge if requested
export async function DELETE(request: NextRequest) {
  try {
    const session = await getSessionUserId(request)
    if (!session.ok) {
      return NextResponse.json({ success: false, error: session.error }, { status: session.status })
    }

    const body = await request.json().catch(() => null)
    const deviceUuid = parseDeviceUuid(
      body && typeof body === 'object' ? (body as { deviceUuid?: unknown }).deviceUuid : null
    )
    const purge = Boolean(body && typeof body === 'object' && (body as { purge?: unknown }).purge)

    if (!deviceUuid) {
      return NextResponse.json({
        success: false,
        error: 'Missing device UUID'
      }, { status: 400 })
    }

    const { data: device } = await supabase
      .from('user_devices')
      .select('user_id')
      .eq('device_uuid', deviceUuid)
      .maybeSingle()

    if (!device) {
      return NextResponse.json({ success: false, error: 'Device not found' }, { status: 404 })
    }
    if (Number(device.user_id) !== session.userId) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
    }

    if (purge) {
      const { error } = await supabase
        .from('user_devices')
        .delete()
        .eq('device_uuid', deviceUuid)
      if (error) throw error
      return NextResponse.json({ success: true, message: 'Device removed permanently' })
    }

    const { error } = await supabase
      .from('user_devices')
      .update({
        is_active: false,
        deactivated_at: new Date().toISOString()
      })
      .eq('device_uuid', deviceUuid)
    if (error) throw error
    return NextResponse.json({ success: true, message: 'Device deactivated successfully' })
  } catch (error) {
    console.error('[Extension Devices] DELETE error:', error)
    return NextResponse.json({
      success: false,
      error: 'Internal server error'
    }, { status: 500 })
  }
}
