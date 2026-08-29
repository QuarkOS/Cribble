import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const DEVICE_UUID = '5b0d4a52-1c3e-4f6a-8b9c-0d1e2f3a4b5c'

const { state, sessionMock, rpcMock, supabaseMock } = vi.hoisted(() => {
  const state = {
    devices: [] as Array<Record<string, unknown>>,
    selectedColumns: [] as string[],
    tokenHashes: [] as string[]
  }

  /* eslint-disable @typescript-eslint/no-explicit-any */
  function from(table: string): any {
    const ctx: { columns?: string; filters: Array<[string, unknown]> } = { filters: [] }
    const builder: any = {
      select: (columns: string) => {
        ctx.columns = columns
        if (table === 'user_devices') state.selectedColumns.push(columns)
        return builder
      },
      eq: (column: string, value: unknown) => {
        ctx.filters.push([column, value])
        return builder
      },
      order: async () => {
        const userId = ctx.filters.find(([column]) => column === 'user_id')?.[1]
        return {
          data: state.devices.filter((row) => row.user_id === userId),
          error: null
        }
      },
      update: (values: Record<string, unknown>) => {
        if (typeof values.sync_token_hash === 'string') {
          state.tokenHashes.push(values.sync_token_hash)
        }
        return builder
      },
      delete: () => builder,
      maybeSingle: async () => {
        const uuid = ctx.filters.find(([column]) => column === 'device_uuid')?.[1]
        return {
          data: state.devices.find((row) => row.device_uuid === uuid) ?? null,
          error: null
        }
      }
    }
    if (table === 'user_devices' || table === 'users') return builder
    throw new Error(`Unexpected table: ${table}`)
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */

  return {
    state,
    sessionMock: vi.fn(),
    rpcMock: vi.fn(),
    supabaseMock: { from, rpc: (...args: unknown[]) => rpcMock(...args) }
  }
})

vi.mock('@/lib/supabaseServer', () => ({
  createServiceClient: () => supabaseMock
}))

vi.mock('@/lib/sessionAuth', () => ({
  getSessionUserId: sessionMock
}))

vi.mock('@/lib/rateLimit', () => ({
  rateLimitConfigs: { api: { windowMs: 60_000, maxRequests: 60 } },
  checkRateLimit: () => ({
    success: true,
    limit: 60,
    remaining: 59,
    resetTime: Date.now() + 60_000
  }),
  createRateLimitResponse: () => new Headers()
}))

import { GET, POST } from './route'

function request(url: string, init?: RequestInit): NextRequest {
  return new NextRequest(url, init)
}

describe('/api/extension/devices', () => {
  beforeEach(() => {
    state.devices = []
    state.selectedColumns = []
    state.tokenHashes = []
    sessionMock.mockReset()
    rpcMock.mockReset()
    sessionMock.mockResolvedValue({ ok: true, userId: 7 })
    rpcMock.mockResolvedValue({ error: null })
  })

  it('GET uses getSessionUserId and never selects sync_token_hash', async () => {
    sessionMock.mockResolvedValueOnce({ ok: false, status: 401, error: 'Unauthorized' })
    const denied = await GET(request('https://cribble.dev/api/extension/devices'))
    expect(denied.status).toBe(401)

    state.devices = [
      {
        id: 1,
        user_id: 7,
        device_uuid: DEVICE_UUID,
        device_name: 'Chrome',
        browser_info: {},
        is_active: true,
        last_sync_at: null,
        created_at: null,
        deactivated_at: null,
        sync_token_hash: 'should-not-ship'
      }
    ]

    const allowed = await GET(request('https://cribble.dev/api/extension/devices'))
    const body = await allowed.json()
    expect(allowed.status).toBe(200)
    expect(state.selectedColumns.join(' ')).not.toContain('sync_token_hash')
    expect(state.selectedColumns.join(' ')).not.toBe('*')
    expect(JSON.stringify(body)).not.toContain('should-not-ship')
    expect(body.devices[0].deviceUuid).toBe(DEVICE_UUID)
  })

  it('POST registers through the transfer RPC and issues a hashed sync token', async () => {
    const bad = await POST(
      request('https://cribble.dev/api/extension/devices', {
        method: 'POST',
        body: JSON.stringify({ deviceUuid: 'not-a-uuid' })
      })
    )
    expect(bad.status).toBe(400)
    expect(rpcMock).not.toHaveBeenCalled()

    const ok = await POST(
      request('https://cribble.dev/api/extension/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceUuid: DEVICE_UUID,
          deviceInfo: { deviceName: 'Chrome 120 on Mac' }
        })
      })
    )
    const body = await ok.json()
    expect(ok.status).toBe(200)
    expect(rpcMock).toHaveBeenCalledWith(
      'register_user_device',
      expect.objectContaining({
        p_user_id: 7,
        p_device_uuid: DEVICE_UUID
      })
    )
    expect(typeof body.syncToken).toBe('string')
    expect(body.syncToken).toHaveLength(64)
    expect(state.tokenHashes).toHaveLength(1)
    expect(state.tokenHashes[0]).not.toBe(body.syncToken)
  })
})
