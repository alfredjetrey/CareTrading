/**
 * audit-service HTTP application.
 *
 *   POST /internal/audit-events   service-to-service only (x-internal-token, private network)
 *   GET  /api/audit/events        admin, auditor  (read-only, integrity-verified)
 */
import express from 'express';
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
  requireInternalToken,
  ROLES,
} from '@caretrading/shared';
import { sign, verify } from './integrity.js';

const str = (max) => z.string().max(max);
const eventSchema = z
  .object({
    type: z.string().regex(/^[a-z_.]{3,64}$/),
    outcome: z.enum(['success', 'failure', 'denied']),
    service: z.string().regex(/^[a-z-]{3,32}$/),
    actorId: str(64).optional(),
    actorRole: str(16).optional(),
    target: str(128).optional(),
    requestId: str(64).optional(),
    // Flat, small, primitive-only metadata: no nested objects, no PII blobs.
    metadata: z
      .record(z.string().regex(/^[a-zA-Z_]{1,32}$/), z.union([z.string().max(128), z.number(), z.boolean(), z.null()]))
      .refine((m) => Object.keys(m).length <= 12, 'Too many metadata keys')
      .optional(),
  })
  .strict();

const querySchema = z
  .object({
    type: z.string().regex(/^[a-z_.]{3,64}$/).optional(),
    actorId: z.string().uuid().optional(),
    outcome: z.enum(['success', 'failure', 'denied']).optional(),
    before: z.iso.datetime().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   store: ReturnType<import('./store.js').createAuditStore>,
 *   hmacKey: string,
 *   internalToken: string,
 *   auth: { jwksUrl?: string, jwks?: object },
 *   metrics?: ReturnType<import('@caretrading/shared').createMetrics>,
 *   readiness?: Record<string, () => Promise<unknown>>,
 * }} deps
 */
export function createApp({ logger, store, hmacKey, internalToken, auth, metrics, readiness = {} }) {
  if (!hmacKey || hmacKey.length < 32) throw new Error('AUDIT_HMAC_KEY must be at least 32 characters');
  const { requireAuth } = createAuthMiddleware(auth);

  const app = express();
  hardenApp(app);
  app.use(httpLogger(logger));
  if (metrics) app.use(metrics.middleware);
  app.use(healthRouter(readiness));
  if (metrics) app.get('/metrics', metrics.handler);

  app.post('/internal/audit-events', requireInternalToken(internalToken), validate({ body: eventSchema }), async (req, res) => {
    // Timestamp is assigned server-side: callers cannot backdate events.
    const doc = { ...req.valid.body, ts: new Date() };
    doc.hmac = sign(hmacKey, doc);
    await store.insert(doc);
    res.status(202).json({ accepted: true });
  });

  app.get('/api/audit/events', requireAuth, requireRole(ROLES.ADMIN, ROLES.AUDITOR), validate({ query: querySchema }), async (req, res) => {
    const q = req.valid.query;
    const docs = await store.list({ ...q, before: q.before ? new Date(q.before) : undefined });
    const events = docs.map(({ hmac: _h, ...e }) => ({ ...e, integrity: verify(hmacKey, { ...e, hmac: _h }) ? 'valid' : 'TAMPERED' }));
    if (events.some((e) => e.integrity === 'TAMPERED')) {
      logger.error({ securityEvent: 'audit_tamper_detected' }, 'Audit record integrity check FAILED');
      metrics?.securityEvents.inc({ type: 'audit_tamper' });
    }
    res.json({ events });
  });

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
