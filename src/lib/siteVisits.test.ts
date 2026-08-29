import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import {
  isLikelyBot,
  isTrackingDeclined,
  readVisitorPulse,
  requestIp,
  visitorHash
} from './siteVisits'

describe('requestIp', () => {
  it('prefers the Vercel-owned address over a spoofed x-forwarded-for hop', () => {
    const request = new NextRequest('https://cribble.dev/api/analytics/hit', {
      headers: {
        'x-forwarded-for': '1.1.1.1, 8.8.8.8',
        'x-real-ip': '9.9.9.9',
        'x-vercel-forwarded-for': '203.0.113.4'
      }
    })
    expect(requestIp(request)).toBe('203.0.113.4')
  })

  it('falls back to x-real-ip then the first forwarded hop', () => {
    expect(
      requestIp(
        new NextRequest('https://cribble.dev/', {
          headers: { 'x-real-ip': '9.9.9.9', 'x-forwarded-for': '1.1.1.1' }
        })
      )
    ).toBe('9.9.9.9')
    expect(
      requestIp(
        new NextRequest('https://cribble.dev/', {
          headers: { 'x-forwarded-for': '1.1.1.1, 8.8.8.8' }
        })
      )
    ).toBe('1.1.1.1')
    expect(requestIp(new NextRequest('https://cribble.dev/'))).toBe('unknown')
  })
})

describe('visitorHash', () => {
  it('returns a 64-char hex digest that changes with ip, ua, or salt', () => {
    const a = visitorHash('1.1.1.1', 'Mozilla/5.0', 'salt-a')
    const b = visitorHash('1.1.1.1', 'Mozilla/5.0', 'salt-a')
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).toBe(b)
    expect(visitorHash('1.1.1.2', 'Mozilla/5.0', 'salt-a')).not.toBe(a)
    expect(visitorHash('1.1.1.1', 'Mozilla/5.1', 'salt-a')).not.toBe(a)
    expect(visitorHash('1.1.1.1', 'Mozilla/5.0', 'salt-b')).not.toBe(a)
  })
})

describe('isLikelyBot', () => {
  it('treats empty and crawler user-agents as bots', () => {
    expect(isLikelyBot('')).toBe(true)
    expect(isLikelyBot('Googlebot/2.1')).toBe(true)
    expect(isLikelyBot('curl/8.0')).toBe(true)
    expect(isLikelyBot('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(
      false
    )
  })
})

describe('isTrackingDeclined', () => {
  it('honors DNT and Global Privacy Control', () => {
    expect(isTrackingDeclined(new Headers({ dnt: '1' }))).toBe(true)
    expect(isTrackingDeclined(new Headers({ 'sec-gpc': '1' }))).toBe(true)
    expect(isTrackingDeclined(new Headers({ dnt: '0' }))).toBe(false)
    expect(isTrackingDeclined(new Headers())).toBe(false)
  })
})

describe('readVisitorPulse', () => {
  it('reads the RPC table envelope', () => {
    expect(readVisitorPulse([{ live: 3, last12h: 41 }])).toEqual({
      live: 3,
      last12h: 41
    })
    expect(readVisitorPulse({ live: 0, last12h: 0 })).toEqual({
      live: 0,
      last12h: 0
    })
  })

  it('rejects missing or negative counts', () => {
    expect(readVisitorPulse(null)).toBeNull()
    expect(readVisitorPulse([])).toBeNull()
    expect(readVisitorPulse({ live: -1, last12h: 4 })).toBeNull()
    expect(readVisitorPulse({ live: 1 })).toBeNull()
  })
})
