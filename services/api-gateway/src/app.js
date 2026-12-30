/**
 * API gateway - the ONLY backend component reachable from the web tier.
 *
 * Responsibilities (in request order):
 *  1. Security headers, correlation id, access log, metrics
 *  2. Adaptive threat guard (blocks scanners / bots that trip it)
 *  3. Honeypot decoy routes -> instant block + security alert
 *  4. Deny-list for internal-only paths (/internal, /metrics, JWKS)
 *  5. CORS allow-list (only our own front-end origins)
 *  6. Global + per-route rate limiting
 *  7. Request size guard (Content-Length) before streaming to services
 *  8. JWT pre-validation for protected APIs (services re-validate: zero trust)
 *  9. Reverse proxy to the owning microservice
 */
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createProxyMiddleware } from 'http-proxy-middleware';
import {
  httpLogger,
  errorHandler,
  notFoundHandler,
  createThreatGuard,
  createAuthMiddleware,
  requireRole,
  AppError,
  notFound,
  forbidden,
  HONEYPOT_PATHS,
  ROLES,
  trustProxyHops,
} from '@caretrading/shared';

/**
 * @param {{
 *   config: { authUrl: string, tradingUrl: string, auditUrl: string, corsOrigins: string[], maxBodyBytes?: number },
 *   logger: import('pino').Logger,
 *   auth: { jwksUrl?: string, jwks?: object },
 *   metrics?: ReturnType<import('@caretrading/shared').createMetrics>,
 * }} deps
 */
export function createApp({ config, logger, auth, metrics }) {
  const { requireAuth } = createAuthMiddleware(auth);
  const guard = createThreatGuard({ logger, securityEvents: metrics?.securityEvents });
  const maxBodyBytes = config.maxBodyBytes ?? 16 * 1024;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxyHops());
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use(httpLogger(logger));
  if (metrics) app.use(metrics.middleware);
  app.use(guard.middleware);

  app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
  if (metrics) app.get('/metrics', metrics.handler); // network policy keeps this private

  // --- 3. Honeypots: no legitimate client ever calls these.
  for (const path of HONEYPOT_PATHS) {
    app.all(path, (req, _res, next) => {
      guard.block(req.ip, 'honeypot');
      req.log.warn({ securityEvent: 'honeypot_hit', path }, 'Honeypot triggered');
      next(notFound());
    });
  }

  // --- 4. Never expose internal surfaces through the edge.
  app.use(['/internal', '/.well-known/jwks.json'], (_req, _res, next) => next(notFound()));

  // --- 5. CORS allow-list. Same-origin deployments need none; this is for split-origin setups.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (!origin) return next();
    if (!config.corsOrigins.includes(origin)) return next(forbidden('Origin not allowed'));
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,Idempotency-Key,X-Requested-With,X-Request-Id');
      res.setHeader('Access-Control-Max-Age', '600');
      return res.status(204).end();
    }
    next();
  });

  // --- 6. Rate limits (per IP). Cluster-wide limits are enforced again by AWS WAF.
  const limitHandler = (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests, please slow down'));
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false, handler: limitHandler }));
  app.use(['/api/auth/login', '/api/auth/register', '/api/auth/refresh', '/api/auth/sso/login', '/api/auth/sso/callback'], rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, handler: limitHandler }));

  // --- 7. Reject oversized bodies before they reach any service.
  app.use((req, _res, next) => {
    const len = Number(req.headers['content-length'] ?? 0);
    if (len > maxBodyBytes) return next(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large'));
    if (req.headers['transfer-encoding'] && ['POST', 'PATCH', 'PUT'].includes(req.method) && !req.headers['content-length']) {
      return next(new AppError(411, 'LENGTH_REQUIRED', 'Content-Length required')); // blocks chunked smuggling tricks
    }
    next();
  });

  // --- 8. JWT pre-validation (fail fast at the edge).
  app.use('/api/trading', requireAuth);
  app.use('/api/audit', requireAuth, requireRole(ROLES.ADMIN, ROLES.AUDITOR));

  // --- 9. Routing to microservices (path preserved).
  const proxy = (pathFilter, target) =>
    createProxyMiddleware({
      pathFilter,
      target,
      changeOrigin: true,
      xfwd: true,
      proxyTimeout: 10_000,
      timeout: 10_000,
      on: {
        proxyReq: (proxyReq, req) => proxyReq.setHeader('X-Request-Id', req.id),
        error: (err, req, res) => {
          logger.error({ err: err.message, path: req.url }, 'upstream error');
          if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 'BAD_GATEWAY', message: 'Service temporarily unavailable', requestId: req.id } }));
        },
      },
    });
  app.use(proxy('/api/auth', config.authUrl));
  app.use(proxy('/api/trading', config.tradingUrl));
  app.use(proxy('/api/audit', config.auditUrl));

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
