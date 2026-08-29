import { NextRequest, NextResponse } from 'next/server'
import { hashSessionToken } from '@/lib/sessionToken'
import { createServiceClient } from '@/lib/supabaseServer'

const supabase = createServiceClient()

export async function POST(request: NextRequest) {
  try {
    // Get session token from cookie
    const sessionToken = request.cookies.get('cribble_session')?.value
    
    if (sessionToken) {
      // Delete session from database
      await supabase
        .from('user_sessions')
        .delete()
        .eq('session_token', hashSessionToken(sessionToken))
    }
    
    // Clear the session cookie
    const response = NextResponse.json({ message: 'Logged out successfully' })
    response.cookies.delete('cribble_session')
    
    return response
    
  } catch (error) {
    console.error('Logout API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
} 