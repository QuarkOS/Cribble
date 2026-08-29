-- ============================================================
-- Migration 061: Namespace OAuth provider ids + hash sessions
-- ============================================================
-- 1. GitHub and X both stored their numeric account id in
--    users.twitter_id with no discriminator. Those integer spaces
--    overlap, so an X login could match a GitHub user's row (and the
--    reverse). Existing rows are prefixed from the public avatar host
--    (githubusercontent.com → github:, twimg.com → x:); remaining
--    unprefixed rows stay legacy and are claimed on the next matching
--    login (GitHub only, for ambiguous rows).
-- 2. user_sessions.session_token stored the cookie secret in plaintext.
--    Hash every surviving value so a database read cannot mint a
--    working cribble_session cookie. The app hashes the cookie before
--    lookup from this migration forward.
-- Safe to run multiple times.
-- ============================================================

-- GitHub avatars (and breakglass admins, who always sign in via GitHub).
UPDATE public.users
SET twitter_id = 'github:' || twitter_id
WHERE twitter_id IS NOT NULL
  AND twitter_id <> ''
  AND twitter_id NOT LIKE 'github:%'
  AND twitter_id NOT LIKE 'x:%'
  AND (
    twitter_profile_image ILIKE '%githubusercontent.com%'
    OR is_admin IS TRUE
  );

-- X avatars. Must not rewrite a row we just tagged as GitHub.
UPDATE public.users
SET twitter_id = 'x:' || twitter_id
WHERE twitter_id IS NOT NULL
  AND twitter_id <> ''
  AND twitter_id NOT LIKE 'github:%'
  AND twitter_id NOT LIKE 'x:%'
  AND twitter_profile_image ILIKE '%twimg.com%';

-- Plaintext UUID (36) or any other pre-hash secret → sha256 hex (64).
-- Already-hashed rows match [0-9a-f]{64} and are left alone.
UPDATE public.user_sessions
SET session_token = encode(sha256(convert_to(session_token, 'UTF8')), 'hex')
WHERE session_token IS NOT NULL
  AND session_token !~ '^[0-9a-f]{64}$';

NOTIFY pgrst, 'reload schema';
