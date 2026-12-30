/**
 * Access + refresh token handling.
 *
 * Access token : short-lived (10 min) ES256 JWT, kept in browser MEMORY only.
 * Refresh token: 256-bit random opaque value in an HttpOnly, Secure,
 *                SameSite=Strict cookie scoped to /api/auth. Stored hashed.
 *                Rotated on every use; re-use of an old token revokes the
 *                whole family (detects stolen-token replay).
 */
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { JWT_AUDIENCE, JWT_ISSUER } from '@caretrading/shared';

export const REFRESH_COOKIE = '__Secure-ct_rt';

/**
 * @param {{ privateKey: CryptoKey, kid: string }} keys
 * @param {{ id: string, role: string, username: string }} user
 * @param {number} ttlSec
 */
export function signAccessToken(keys, user, ttlSec) {
  return new SignJWT({ role: user.role, username: user.username })
    .setProtectedHeader({ alg: 'ES256', kid: keys.kid, typ: 'at+jwt' })
    .setSubject(user.id)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ttlSec}s`)
    .setJti(randomUUID())
    .sign(keys.privateKey);
}

/** @returns {{ token: string, hash: Buffer }} */
export function newRefreshToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashRefreshToken(token) };
}

/** @param {string} token */
export const hashRefreshToken = (token) => createHash('sha256').update(token).digest();

/** Cookie options for the refresh token. */
export function refreshCookieOptions(secure, maxAgeMs) {
  return { httpOnly: true, secure, sameSite: 'strict', path: '/api/auth', maxAge: maxAgeMs };
}
