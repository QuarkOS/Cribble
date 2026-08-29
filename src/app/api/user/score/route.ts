import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabaseServer'
import { scoreFromEvents, fetchAllUserEvents } from '@/lib/scoring'
import { getSessionUserId } from '@/lib/sessionAuth'

// Legacy score endpoint. Kept for compatibility, but now computes through
// the shared scoring library (it previously used a dead formula — 50/visit,
// no sessions — and a hardcoded user_id filter that errors on deployments
// where events_raw.user_id is a UUID, so it always answered 0 there).

const supabase = createServiceClient()

async function computeScore(userId: number): Promise<number> {
  const { events } = await fetchAllUserEvents(supabase, userId)
  return scoreFromEvents(events || [])
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionUserId(request)
    if (!session.ok) {
      return NextResponse.json({ error: session.error }, { status: session.status })
    }

    const { userId } = await request.json()
    if (!userId) return NextResponse.json({ error: 'Missing userId' }, { status: 400 })

    // Users can only query their own score
    if (userId !== session.userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const score = await computeScore(session.userId)
    return NextResponse.json({ success: true, score })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getSessionUserId(request)
    if (!session.ok) {
      return NextResponse.json({ error: session.error }, { status: session.status })
    }

    const userId = request.nextUrl.searchParams.get('userId')
    if (!userId) return NextResponse.json({ error: 'Missing userId' }, { status: 400 })
    const idNum = parseInt(userId)
    if (isNaN(idNum)) return NextResponse.json({ error: 'Invalid userId' }, { status: 400 })

    // Users can only query their own score
    if (idNum !== session.userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const score = await computeScore(session.userId)
    return NextResponse.json({ success: true, score })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
