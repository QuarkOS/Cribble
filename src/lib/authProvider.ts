export type AuthProvider = 'github' | 'x'

const PROVIDER_PREFIX: Record<AuthProvider, string> = {
  github: 'github:',
  x: 'x:'
}

/** `github:123` / `x:456` — GitHub and X numeric ids share a small
 *  overlap, and both used to live in users.twitter_id with no
 *  discriminator. Prefixing is what stops an X account from signing
 *  into a GitHub account (and the reverse) when the integers match. */
export function namespacedProviderId(provider: AuthProvider, rawId: string): string {
  const id = rawId.trim()
  if (!id) throw new Error('Provider account id is required')
  const parsed = parseNamespacedProviderId(id)
  if (parsed) {
    if (parsed.provider !== provider) {
      throw new Error('Provider account id is already namespaced for a different provider')
    }
    return id
  }
  return `${PROVIDER_PREFIX[provider]}${id}`
}

export function parseNamespacedProviderId(
  stored: string
): { provider: AuthProvider; id: string } | null {
  const value = stored.trim()
  if (value.startsWith(PROVIDER_PREFIX.github)) {
    const id = value.slice(PROVIDER_PREFIX.github.length)
    return id ? { provider: 'github', id } : null
  }
  if (value.startsWith(PROVIDER_PREFIX.x)) {
    const id = value.slice(PROVIDER_PREFIX.x.length)
    return id ? { provider: 'x', id } : null
  }
  return null
}

/** Best-effort guess from public identity fields. Null means the row
 *  predates namespacing and has no avatar/admin signal — GitHub may
 *  still claim it (the original provider); X must not. */
export function inferAuthProvider(user: {
  twitter_profile_image?: string | null
  is_admin?: boolean | null
}): AuthProvider | null {
  const avatar = (user.twitter_profile_image || '').toLowerCase()
  if (avatar.includes('githubusercontent.com')) return 'github'
  if (avatar.includes('twimg.com')) return 'x'
  if (user.is_admin) return 'github'
  return null
}

/** Legacy unprefixed rows may be claimed on login only when the
 *  inferred provider matches, or when GitHub hits a truly ambiguous
 *  row (historical default). X never claims an ambiguous row. */
export function canClaimLegacyProviderId(
  provider: AuthProvider,
  inferred: AuthProvider | null
): boolean {
  if (inferred && inferred !== provider) return false
  if (!inferred && provider !== 'github') return false
  return true
}
