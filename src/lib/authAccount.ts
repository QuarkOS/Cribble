import type { SupabaseClient } from '@supabase/supabase-js'
import {
  canClaimLegacyProviderId,
  inferAuthProvider,
  namespacedProviderId,
  type AuthProvider
} from '@/lib/authProvider'

type UserRow = Record<string, unknown> & {
  id: number
  twitter_id: string | null
  twitter_profile_image?: string | null
  is_admin?: boolean | null
}

function asUserRow(row: Record<string, unknown>): UserRow {
  return { ...row, id: Number(row.id), twitter_id: (row.twitter_id as string | null) ?? null }
}

export type ProviderUserLookup =
  | { ok: true; user: UserRow; claimedLegacy: boolean }
  | { ok: true; user: null }
  | { ok: false; reason: 'lookup_failed' }

/**
 * Resolve the users row for an OAuth login without letting GitHub and X
 * share a twitter_id. Prefixed ids (`github:1`, `x:1`) are the live
 * key. Unprefixed legacy rows can be claimed once, and only when the
 * avatar/admin signal agrees with this provider (X never claims an
 * ambiguous row).
 */
export async function findUserForProviderLogin(
  supabase: SupabaseClient,
  provider: AuthProvider,
  rawProviderId: string
): Promise<ProviderUserLookup> {
  const namespacedId = namespacedProviderId(provider, rawProviderId)

  const { data: namespacedUser, error: namespacedError } = await supabase
    .from('users')
    .select('*')
    .eq('twitter_id', namespacedId)
    .maybeSingle()

  if (namespacedError) {
    console.error('[AuthAccount] Namespaced lookup failed:', namespacedError.message)
    return { ok: false, reason: 'lookup_failed' }
  }
  if (namespacedUser) {
    return { ok: true, user: asUserRow(namespacedUser as Record<string, unknown>), claimedLegacy: false }
  }

  const { data: legacyUser, error: legacyError } = await supabase
    .from('users')
    .select('*')
    .eq('twitter_id', rawProviderId)
    .maybeSingle()

  if (legacyError) {
    console.error('[AuthAccount] Legacy lookup failed:', legacyError.message)
    return { ok: false, reason: 'lookup_failed' }
  }
  if (!legacyUser) return { ok: true, user: null }

  const legacy = asUserRow(legacyUser as Record<string, unknown>)
  if (!legacy.twitter_id || legacy.twitter_id !== rawProviderId) {
    return { ok: true, user: null }
  }

  const inferred = inferAuthProvider(legacy)
  if (!canClaimLegacyProviderId(provider, inferred)) {
    return { ok: true, user: null }
  }

  const { data: claimed, error: claimError } = await supabase
    .from('users')
    .update({ twitter_id: namespacedId })
    .eq('id', legacy.id)
    .eq('twitter_id', rawProviderId)
    .select('*')
    .maybeSingle()

  if (claimError) {
    console.error('[AuthAccount] Failed to namespace legacy twitter_id:', claimError.message)
    return { ok: false, reason: 'lookup_failed' }
  }
  if (!claimed) {
    // Lost the race to another login; the namespaced row should exist now.
    const { data: raced, error: racedError } = await supabase
      .from('users')
      .select('*')
      .eq('twitter_id', namespacedId)
      .maybeSingle()
    if (racedError || !raced) {
      console.error('[AuthAccount] Legacy claim race left no namespaced row')
      return { ok: false, reason: 'lookup_failed' }
    }
    return { ok: true, user: asUserRow(raced as Record<string, unknown>), claimedLegacy: true }
  }

  return { ok: true, user: asUserRow(claimed as Record<string, unknown>), claimedLegacy: true }
}
