import { describe, expect, it } from 'vitest'
import {
  canClaimLegacyProviderId,
  inferAuthProvider,
  namespacedProviderId,
  parseNamespacedProviderId
} from './authProvider'

describe('namespacedProviderId', () => {
  it('prefixes a raw GitHub or X id', () => {
    expect(namespacedProviderId('github', '140108872')).toBe('github:140108872')
    expect(namespacedProviderId('x', '12')).toBe('x:12')
  })

  it('is idempotent for an already-namespaced id of the same provider', () => {
    expect(namespacedProviderId('github', 'github:1')).toBe('github:1')
  })

  it('refuses to re-tag an id that already belongs to the other provider', () => {
    expect(() => namespacedProviderId('x', 'github:1')).toThrow(/different provider/)
  })
})

describe('parseNamespacedProviderId', () => {
  it('reads both prefixes and ignores unprefixed legacy ids', () => {
    expect(parseNamespacedProviderId('github:99')).toEqual({ provider: 'github', id: '99' })
    expect(parseNamespacedProviderId('x:12')).toEqual({ provider: 'x', id: '12' })
    expect(parseNamespacedProviderId('12')).toBeNull()
    expect(parseNamespacedProviderId('github:')).toBeNull()
  })
})

describe('inferAuthProvider', () => {
  it('reads GitHub and X from the avatar host', () => {
    expect(
      inferAuthProvider({
        twitter_profile_image: 'https://avatars.githubusercontent.com/u/1?v=4'
      })
    ).toBe('github')
    expect(
      inferAuthProvider({
        twitter_profile_image: 'https://pbs.twimg.com/profile_images/1.jpg'
      })
    ).toBe('x')
  })

  it('treats breakglass admins as GitHub when the avatar is missing', () => {
    expect(inferAuthProvider({ is_admin: true })).toBe('github')
    expect(inferAuthProvider({ twitter_profile_image: '', is_admin: false })).toBeNull()
  })
})

describe('canClaimLegacyProviderId', () => {
  it('never lets X take over a GitHub-looking row, or the reverse', () => {
    expect(canClaimLegacyProviderId('x', 'github')).toBe(false)
    expect(canClaimLegacyProviderId('github', 'x')).toBe(false)
    expect(canClaimLegacyProviderId('github', 'github')).toBe(true)
    expect(canClaimLegacyProviderId('x', 'x')).toBe(true)
  })

  it('lets only GitHub claim an ambiguous unprefixed row', () => {
    expect(canClaimLegacyProviderId('github', null)).toBe(true)
    expect(canClaimLegacyProviderId('x', null)).toBe(false)
  })
})
