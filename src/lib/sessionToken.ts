import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// Session cookie secret. The plaintext lives only in the httpOnly
// cribble_session cookie; user_sessions.session_token stores SHA-256
// so a database read cannot mint a working cookie. Same shape as
// device sync tokens and agent API keys.

export function generateSessionToken(): string {
  return randomBytes(32).toString('hex')
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Compare two secrets without leaking length-or-content via timing.
 *  Different lengths still return false; the extra hash step keeps the
 *  comparison on equal-sized buffers. */
export function timingSafeStringEqual(left: string, right: string): boolean {
  const leftHash = Buffer.from(hashSessionToken(left), 'hex')
  const rightHash = Buffer.from(hashSessionToken(right), 'hex')
  return timingSafeEqual(leftHash, rightHash)
}
