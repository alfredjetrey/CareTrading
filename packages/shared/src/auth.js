/**
 * Stateless JWT verification + role-based access control (RBAC).
 *
 * - Tokens are signed by auth-service with ES256 (ECDSA P-256). Only the PUBLIC
 *   key is distributed (via JWKS), so a compromised downstream service cannot
 *   mint tokens.
 * - We pin the algorithm, issuer, audience and token type, closing the classic
 *   "alg=none" / algorithm-confusion / token-substitution attacks.
 * - Every service verifies the token itself (zero trust) instead of trusting
 *   headers set by the gateway.
 */
import { createRemoteJWKSet, createLocalJWKSet, jwtVerify } from 'jose';
import { forbidden, unauthorized } from './errors.js';

/** Supported roles - single source of truth. */
export const ROLES = Object.freeze({ ADMIN: 'admin', TRADER: 'trader', AUDITOR: 'auditor' });
export const ALL_ROLES = Object.freeze(Object.values(ROLES));

export const JWT_ISSUER = 'caretrading-auth';
export const JWT_AUDIENCE = 'caretrading-api';

/**
 * @param {{ jwksUrl?: string, jwks?: { keys: object[] } }} opts
 *   jwksUrl for real services, a local JWKS object for tests.
 */
export function createAuthMiddleware(opts) {
  const keySet = opts.jwks
    ? createLocalJWKSet(opts.jwks)
    : createRemoteJWKSet(new URL(opts.jwksUrl), { cooldownDuration: 30_000, cacheMaxAge: 10 * 60_000 });

  /** Verify a raw bearer token and return the normalized principal. */
  const verify = async (token) => {
    const { payload } = await jwtVerify(token, keySet, {
      algorithms: ['ES256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      typ: 'at+jwt',
      clockTolerance: 5,
    });
    if (typeof payload.sub !== 'string' || !ALL_ROLES.includes(payload.role)) throw new Error('bad claims');
    return { id: payload.sub, role: payload.role, username: payload.username, jti: payload.jti };
  };

  /** Requires a valid `Authorization: Bearer <jwt>` header; sets req.user. */
  const requireAuth = async (req, _res, next) => {
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ') || header.length > 4096) {
      return next(unauthorized());
    }
    try {
      req.user = await verify(header.slice(7));
      next();
    } catch {
      // Do not reveal WHY (expired vs forged) - just 401.
      next(unauthorized('Invalid or expired token'));
    }
  };

  return { requireAuth, verify };
}

/**
 * Authorization guard: allow only the listed roles (deny by default).
 * @param {...string} roles
 */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}
