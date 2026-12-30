/**
 * auth-service HTTP application.
 *
 * Built as a factory with injected dependencies (repositories, keys, audit,
 * hasher) so it is fully unit-testable without a database.
 *
 * Public routes  : POST /api/auth/register | login | refresh | logout
 * Single sign-on : GET /api/auth/sso/config | login | callback   (see sso.js)
 * Authenticated  : GET /api/auth/me, POST /api/auth/change-password
 * Admin only     : GET /api/auth/users, PATCH /api/auth/users/:id
 * Internal only  : GET /.well-known/jwks.json  (blocked at the gateway)
 */
import express from 'express';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  hardenApp,
  httpLogger,
  errorHandler,
  notFoundHandler,
  healthRouter,
  validate,
  createAuthMiddleware,
  requireRole,
  createThreatGuard,
  AppError,
  badRequest,
  conflict,
  unauthorized,
  notFound,
  forbidden,
  ROLES,
  ALL_ROLES,
} from '@caretrading/shared';
import { signAccessToken, newRefreshToken, hashRefreshToken, refreshCookieOptions, REFRESH_COOKIE } from './tokens.js';
import * as defaultHasher from './password.js';
import { createOidcClient, ssoCookieOptions, SsoError, SSO_COOKIE } from './sso.js';

// ------------------------------------------------------------------ schemas
const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, '3-32 chars: letters, digits, dot, dash, underscore');
const password = z.string().min(1).max(128);

const registerSchema = z
  .object({
    username,
    displayName: z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N} .'-]+$/u, 'Invalid characters'),
    password,
    // Honeypot: hidden in the UI. Humans leave it empty; naive bots/AI form-fillers fill it.
    website: z.string().max(200).optional(),
  })
  .strict();
const loginSchema = z.object({ username, password }).strict();
const changePasswordSchema = z.object({ currentPassword: password, newPassword: password }).strict();
const listUsersSchema = z
  .object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(10_000).default(0) })
  .strict();
const updateUserSchema = z
  .object({ role: z.enum(ALL_ROLES).optional(), status: z.enum(['active', 'disabled']).optional() })
  .strict()
  .refine((v) => v.role || v.status, 'Nothing to update');
const idParam = z.object({ id: z.string().uuid() }).strict();

/** Only these fields ever leave the service (never hashes / counters). */
const publicUser = (u) => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  role: u.role,
  status: u.status,
  identityProvider: u.identityProvider ?? 'local',
  lastLoginAt: u.lastLoginAt ?? null,
  createdAt: u.createdAt,
});

/**
 * @param {{
 *   config: ReturnType<import('./config.js').loadConfig>,
 *   logger: import('pino').Logger,
 *   users: ReturnType<import('./repositories.js').createUserRepo>,
 *   tokens: ReturnType<import('./repositories.js').createTokenRepo>,
 *   keys: Awaited<ReturnType<import('./keys.js').loadSigningKeys>>,
 *   audit: { record: Function },
 *   metrics?: ReturnType<import('@caretrading/shared').createMetrics>,
 *   hasher?: typeof defaultHasher,
 *   readiness?: Record<string, () => Promise<unknown>>,
 * }} deps
 */
export function createApp(deps) {
  const { config, logger, users, tokens, keys, audit, metrics, readiness = {} } = deps;
  const hasher = deps.hasher ?? defaultHasher;
  const { requireAuth } = createAuthMiddleware({ jwks: keys.jwks });
  const guard = createThreatGuard({ logger, securityEvents: metrics?.securityEvents });
  const refreshMaxAgeMs = config.refreshTokenTtlDays * 24 * 3600 * 1000;

  const app = express();
  hardenApp(app);
  app.use(httpLogger(logger));
  if (metrics) app.use(metrics.middleware);
  app.use(guard.middleware);
  app.use(cookieParser());
  app.use(healthRouter(readiness));
  if (metrics) app.get('/metrics', metrics.handler);

  // Public key set for downstream verifiers (internal network only).
  app.get('/.well-known/jwks.json', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(keys.jwks);
  });

  // Strict per-IP limits on credential endpoints (credential stuffing / brute force).
  const credentialLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many attempts, try again later')),
  });

  /** Issue an access token + rotating refresh cookie for a user. */
  const issueSession = async (res, user, familyId = randomUUID()) => {
    const { token, hash } = newRefreshToken();
    await tokens.insert({ userId: user.id, tokenHash: hash, familyId, expiresAt: new Date(Date.now() + refreshMaxAgeMs) });
    res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(config.cookieSecure, refreshMaxAgeMs));
    return {
      accessToken: await signAccessToken(keys, user, config.accessTokenTtlSec),
      tokenType: 'Bearer',
      expiresIn: config.accessTokenTtlSec,
      user: publicUser(user),
    };
  };

  /**
   * CSRF defence for cookie-authenticated endpoints: the browser must send a
   * custom header (impossible cross-site without a CORS pre-flight we never
   * allow) on top of SameSite=Strict.
   */
  const requireCsrfHeader = (req, _res, next) => {
    if (req.headers['x-requested-with'] !== 'caretrading') return next(forbidden('Missing anti-CSRF header'));
    next();
  };

  const r = express.Router();

  // ------------------------------------------------------------- register
  r.post('/register', credentialLimiter, validate({ body: registerSchema }), async (req, res) => {
    const { username: name, displayName, password: pwd, website } = req.valid.body;
    if (website) {
      // Honeypot tripped: pretend success, record, and block the client.
      guard.block(req.ip, 'honeypot_form');
      audit.record({ type: 'security.honeypot', outcome: 'denied', requestId: req.id, metadata: { form: 'register' } });
      return res.status(201).json({ user: null });
    }
    const policyError = hasher.checkPasswordPolicy(pwd, name);
    if (policyError) throw badRequest(policyError);

    // Role is ALWAYS "trader" for self-registration (never from client input).
    const user = await users.create({ username: name, displayName, passwordHash: await hasher.hashPassword(pwd), role: ROLES.TRADER });
    if (!user) throw conflict('Username is not available');
    audit.record({ type: 'auth.register', outcome: 'success', actorId: user.id, actorRole: user.role, requestId: req.id });
    res.status(201).json({ user: publicUser(user) });
  });

  // ---------------------------------------------------------------- login
  r.post('/login', credentialLimiter, validate({ body: loginSchema }), async (req, res) => {
    const { username: name, password: pwd } = req.valid.body;
    const genericFail = () => unauthorized('Invalid username or password'); // same message for every failure
    const found = await users.findByUsername(name);
    // Federated accounts have no password: treat them like unknown users.
    const user = found?.identityProvider === 'oidc' ? null : found;

    if (!user) {
      await hasher.dummyVerify(pwd); // equalise timing
      audit.record({ type: 'auth.login', outcome: 'failure', requestId: req.id, metadata: { reason: 'unknown_user' } });
      metrics?.securityEvents.inc({ type: 'login_failure' });
      throw genericFail();
    }
    if (user.status !== 'active' || (user.lockedUntil && new Date(user.lockedUntil) > new Date())) {
      await hasher.dummyVerify(pwd);
      audit.record({ type: 'auth.login', outcome: 'denied', actorId: user.id, requestId: req.id, metadata: { reason: user.status !== 'active' ? 'disabled' : 'locked' } });
      metrics?.securityEvents.inc({ type: 'login_locked' });
      throw genericFail();
    }
    if (!(await hasher.verifyPassword(pwd, user.passwordHash))) {
      const state = await users.recordFailedLogin(user.id, config.maxFailedLogins, config.lockoutMinutes);
      audit.record({ type: 'auth.login', outcome: 'failure', actorId: user.id, requestId: req.id, metadata: { failedLogins: state?.failedLogins ?? null } });
      metrics?.securityEvents.inc({ type: 'login_failure' });
      throw genericFail();
    }

    await users.recordSuccessfulLogin(user.id);
    if (hasher.needsRehash(user.passwordHash)) await users.updatePasswordHash(user.id, await hasher.hashPassword(pwd));
    audit.record({ type: 'auth.login', outcome: 'success', actorId: user.id, actorRole: user.role, requestId: req.id });
    res.json(await issueSession(res, user));
  });

  // -------------------------------------------------------------- refresh
  r.post('/refresh', credentialLimiter, requireCsrfHeader, async (req, res) => {
    const presented = req.cookies?.[REFRESH_COOKIE];
    if (typeof presented !== 'string' || presented.length !== 43) throw unauthorized('Session expired');
    const { token, hash } = newRefreshToken();
    const result = await tokens.rotate(hashRefreshToken(presented), hash, new Date(Date.now() + refreshMaxAgeMs));

    if (result.status === 'reused') {
      audit.record({ type: 'auth.refresh.reuse_detected', outcome: 'denied', actorId: result.userId, requestId: req.id });
      metrics?.securityEvents.inc({ type: 'refresh_reuse' });
    }
    if (result.status !== 'ok') {
      res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(config.cookieSecure, 0));
      throw unauthorized('Session expired');
    }
    const user = await users.findById(result.userId);
    if (!user || user.status !== 'active') {
      await tokens.revokeAllForUser(result.userId);
      throw unauthorized('Session expired');
    }
    // SSO sessions have an absolute age limit, so that removing someone at the
    // identity provider takes effect without waiting for the refresh lifetime.
    if (user.identityProvider === 'oidc' && Date.now() - new Date(user.lastLoginAt).getTime() > config.sso.sessionHours * 3600_000) {
      await tokens.revokeAllForUser(user.id);
      res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(config.cookieSecure, 0));
      throw unauthorized('Session expired');
    }
    res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(config.cookieSecure, refreshMaxAgeMs));
    res.json({
      accessToken: await signAccessToken(keys, user, config.accessTokenTtlSec),
      tokenType: 'Bearer',
      expiresIn: config.accessTokenTtlSec,
      user: publicUser(user),
    });
  });

  // --------------------------------------------------------------- logout
  r.post('/logout', requireCsrfHeader, async (req, res) => {
    const presented = req.cookies?.[REFRESH_COOKIE];
    if (typeof presented === 'string' && presented.length === 43) await tokens.revokeByHash(hashRefreshToken(presented));
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(config.cookieSecure, 0));
    res.status(204).end();
  });

  // ------------------------------------------------------------------- me
  r.get('/me', requireAuth, async (req, res) => {
    const user = await users.findById(req.user.id);
    if (!user || user.status !== 'active') throw unauthorized();
    res.json({ user: publicUser(user) });
  });

  // ------------------------------------------------------ change password
  r.post('/change-password', requireAuth, credentialLimiter, validate({ body: changePasswordSchema }), async (req, res) => {
    const { currentPassword, newPassword } = req.valid.body;
    const user = await users.findById(req.user.id);
    if (user?.identityProvider === 'oidc') throw badRequest('Your password is managed by your organisation sign-in');
    if (!user || !(await hasher.verifyPassword(currentPassword, user.passwordHash))) {
      audit.record({ type: 'auth.password_change', outcome: 'failure', actorId: req.user.id, requestId: req.id });
      throw unauthorized('Current password is incorrect');
    }
    const policyError = hasher.checkPasswordPolicy(newPassword, user.username);
    if (policyError) throw badRequest(policyError);
    await users.updatePasswordHash(user.id, await hasher.hashPassword(newPassword));
    await tokens.revokeAllForUser(user.id); // sign out every other device
    audit.record({ type: 'auth.password_change', outcome: 'success', actorId: user.id, actorRole: user.role, requestId: req.id });
    res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(config.cookieSecure, 0));
    res.status(204).end();
  });

  // ------------------------------------------------------- admin: users
  r.get('/users', requireAuth, requireRole(ROLES.ADMIN), validate({ query: listUsersSchema }), async (req, res) => {
    const list = await users.list(req.valid.query);
    res.json({ users: list.map(publicUser) });
  });

  r.patch('/users/:id', requireAuth, requireRole(ROLES.ADMIN), validate({ params: idParam, body: updateUserSchema }), async (req, res) => {
    const { id } = req.valid.params;
    // Prevent an admin from locking themselves out / removing the last admin path.
    if (id === req.user.id) throw forbidden('Administrators cannot change their own role or status');
    if (req.valid.body.role && (await users.findById(id))?.identityProvider === 'oidc') {
      throw conflict('This role is managed by the identity provider');
    }
    const updated = await users.update(id, req.valid.body);
    if (!updated) throw notFound('User not found');
    if (req.valid.body.status === 'disabled' || req.valid.body.role) await tokens.revokeAllForUser(id); // force re-login
    audit.record({
      type: 'admin.user_update',
      outcome: 'success',
      actorId: req.user.id,
      actorRole: req.user.role,
      target: id,
      requestId: req.id,
      metadata: { role: req.valid.body.role ?? null, status: req.valid.body.status ?? null },
    });
    res.json({ user: publicUser(updated) });
  });

  // ------------------------------------------------------------------ SSO
  const oidc = config.sso?.enabled ? (deps.oidc ?? createOidcClient(config.sso)) : null;
  r.get('/sso/config', (_req, res) => res.json(oidc ? { enabled: true, label: config.sso.label } : { enabled: false }));

  if (oidc) {
    const fail = (req, res, code, err) => {
      req.log.warn({ securityEvent: 'sso_failure', reason: err?.message }, 'SSO sign-in failed');
      audit.record({ type: 'auth.sso_login', outcome: code === 'failed' ? 'failure' : 'denied', requestId: req.id, metadata: { reason: code } });
      metrics?.securityEvents.inc({ type: 'login_failure' });
      res.redirect(303, `/login?sso_error=${code}`);
    };

    r.get('/sso/login', credentialLimiter, async (req, res) => {
      try {
        const { url, cookie } = await oidc.start();
        res.cookie(SSO_COOKIE, cookie, ssoCookieOptions(config.cookieSecure));
        res.redirect(303, url);
      } catch (err) {
        fail(req, res, 'failed', err);
      }
    });

    r.get('/sso/callback', credentialLimiter, async (req, res) => {
      const str = (v) => (typeof v === 'string' && v.length <= 4096 ? v : undefined);
      res.clearCookie(SSO_COOKIE, ssoCookieOptions(config.cookieSecure)); // single use
      try {
        const identity = await oidc.complete({ code: str(req.query.code), state: str(req.query.state), cookie: req.cookies?.[SSO_COOKIE] });
        let user = await users.findByExternal(identity.issuer, identity.subject);
        if (!user) user = await users.createExternal(identity);
        else if (user.role !== identity.role || user.displayName !== identity.displayName) {
          if (user.role !== identity.role) await tokens.revokeAllForUser(user.id);
          user = await users.syncExternal(user.id, identity);
        }
        if (!user) return fail(req, res, 'failed', new Error('provisioning conflict'));
        if (user.status !== 'active') return fail(req, res, 'disabled');
        await users.recordSuccessfulLogin(user.id);
        audit.record({ type: 'auth.sso_login', outcome: 'success', actorId: user.id, actorRole: user.role, requestId: req.id });
        await issueSession(res, user); // sets the refresh cookie; the SPA restores the session
        res.redirect(303, '/');
      } catch (err) {
        fail(req, res, err instanceof SsoError ? err.code : 'failed', err);
      }
    });
  }

  app.use('/api/auth', r);
  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
