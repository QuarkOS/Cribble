import { describe, expect, it } from 'vitest'
import {
  generateSessionToken,
  hashSessionToken,
  timingSafeStringEqual
} from './sessionToken'

describe('session tokens', () => {
  it('issues a 64-char hex secret and stores only its sha256', () => {
    const token = generateSessionToken()
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(hashSessionToken(token)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashSessionToken(token)).not.toBe(token)
    expect(hashSessionToken(token)).toBe(hashSessionToken(token))
    expect(hashSessionToken(token)).not.toBe(hashSessionToken(`${token}x`))
  })

  it('compares oauth-state / cookie secrets in constant-size buffers', () => {
    expect(timingSafeStringEqual('abc', 'abc')).toBe(true)
    expect(timingSafeStringEqual('abc', 'abd')).toBe(false)
    expect(timingSafeStringEqual('abc', 'ab')).toBe(false)
  })
})
