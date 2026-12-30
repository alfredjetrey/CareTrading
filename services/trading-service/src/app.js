/**
 * trading-service HTTP application.
 *
 * All routes require a verified JWT (zero trust - the gateway also checks,
 * but we never rely on that alone).
 *
 *   GET  /api/trading/sectors                  any role
 *   GET  /api/trading/instruments              any role   (product catalogue)
 *   GET  /api/trading/quotes                   any role
 *   GET  /api/trading/quotes/:symbol/history   any role
 *   GET  /api/trading/portfolio                trader
 *   POST /api/trading/orders                   trader   (Idempotency-Key header required)
 *   GET  /api/trading/orders                   trader   (own orders)
 *   GET  /api/trading/licences                 trader   (own regulated-goods licences)
 *   GET  /api/trading/admin/orders             admin, auditor (read-only oversight)
 *   GET  /api/trading/admin/licences           admin, auditor
 *   PUT  /api/trading/admin/licences/:userId/:licence     admin (never for self)
 *   DELETE /api/trading/admin/licences/:userId/:licence   admin (never for self)
 *
 * Care Trading Inc. imports, exports and distributes agricultural commodities
 * and consumer products. The platform covers its six business areas: Rice
 * Trading, Agricultural Trading (to African markets), Paper Recycling,
 * Consumer Products, International Logistics and Africa Supply Chain.
 * Each product trades in its own unit (tonne, case, slot, ...) on a trade
 * lane (origin -> destination). Food imported into Canada needs a Safe Food
 * for Canadians (SFC) licence, which an admin grants after verification.
 */
import express from 'express';
import { rateLimit } from 'express-rate-limit';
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
  notFound,
  ROLES,
} from '@caretrading/shared';
import { decimalToCents } from './money.js';

const symbolSchema = z.string().regex(/^[A-Z]{2,6}$/);

// Note: there is deliberately NO "price" field - execution price is server-side.
const orderSchema = z
  .object({
    symbol: symbolSchema,
    side: z.enum(['BUY', 'SELL']),
    quantity: z.number().int().min(1).max(10_000),
  })
  .strict();

const listSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().max(200).optional(),
  })
  .strict();

/** Licences an admin may grant. Extend this list together with the catalogue. */
// SFC_LICENCE: Safe Food for Canadians licence (CFIA), required to import food into Canada.
export const LICENCES = ['SFC_LICENCE'];
const licenceParams = z
  .object({ userId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i), licence: z.enum(LICENCES) })
  .strict();

const historySchema = z.object({ limit: z.coerce.number().int().min(1).max(500).default(120) }).strict();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Opaque pagination cursor: base64url("<iso date>|<uuid>"), strictly validated. */
const encodeCursor = (o) => Buffer.from(`${new Date(o.createdAt).toISOString()}|${o.id}`).toString('base64url');
const decodeCursor = (raw) => {
  if (!raw) return undefined;
  const [createdAt, id] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
  if (!createdAt || Number.isNaN(Date.parse(createdAt)) || !UUID_RE.test(id ?? '')) throw badRequest('Invalid cursor');
  return { createdAt, id };
};

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   repo: ReturnType<import('./repository.js').createTradingRepo>,
 *   market: ReturnType<import('./market.js').createMarket>,
 *   ticks: ReturnType<import('./ticks.js').createTickStore>,
 *   audit: { record: Function },
 *   auth: { jwksUrl?: string, jwks?: object },
 *   metrics?: ReturnType<import('@caretrading/shared').createMetrics>,
 *   readiness?: Record<string, () => Promise<unknown>>,
 * }} deps
 */
export function createApp({ logger, repo, market, ticks, audit, auth, metrics, readiness = {} }) {
  const { requireAuth } = createAuthMiddleware(auth);
  const guard = createThreatGuard({ logger, securityEvents: metrics?.securityEvents });
  const ctxOf = (req) => ({ userId: req.user.id, role: req.user.role });

  // Product catalogue is reference data: load once, then serve from memory.
  /** @type {Promise<Map<string, any>> | null} */
  let catalogPromise = null;
  const catalog = () => {
    catalogPromise ??= repo.listInstruments().then(
      (rows) => new Map(rows.map((i) => [i.symbol, i])),
      (err) => {
        catalogPromise = null; // retry on the next request
        throw err;
      },
    );
    return catalogPromise;
  };

  const app = express();
  hardenApp(app);
  app.use(httpLogger(logger));
  if (metrics) app.use(metrics.middleware);
  app.use(guard.middleware);
  app.use(healthRouter(readiness));
  if (metrics) app.get('/metrics', metrics.handler);

  // Per-USER order throttle (stops scripted order floods even from many IPs).
  const orderLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    keyGenerator: (req) => req.user.id,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Order rate limit exceeded')),
  });

  const r = express.Router();
  r.use(requireAuth);

  r.get('/sectors', async (_req, res) => {
    res.set('Cache-Control', 'private, max-age=300');
    res.json({ sectors: await repo.listSectors() });
  });

  r.get('/instruments', async (_req, res) => {
    res.set('Cache-Control', 'private, max-age=300');
    res.json({ instruments: [...(await catalog()).values()] });
  });

  r.get('/quotes', (_req, res) => res.json({ quotes: market.getQuotes() }));

  r.get('/quotes/:symbol/history', validate({ params: z.object({ symbol: symbolSchema }).strict(), query: historySchema }), async (req, res) => {
    const { symbol } = req.valid.params;
    if (!market.has(symbol)) throw notFound('Unknown symbol');
    res.json({ symbol, points: await ticks.history(symbol, req.valid.query.limit) });
  });

  r.get('/portfolio', requireRole(ROLES.TRADER), async (req, res) => {
    const { account, holdings } = await repo.getPortfolio(ctxOf(req));
    const products = await catalog();
    let marketValueCents = 0;
    let co2eAvoidedKg = 0;
    /** @type {Record<string, number>} value in cents per sector */
    const bySectorCents = {};
    const positions = holdings.map((h) => {
      const product = products.get(h.symbol);
      // Retired products have no live quote: value them at cost.
      const priceCents = market.priceCents(h.symbol) ?? Math.round(Number(h.avgCost) * 100);
      const valueCents = priceCents * h.quantity;
      const costCents = Math.round(Number(h.avgCost) * 100) * h.quantity;
      marketValueCents += valueCents;
      co2eAvoidedKg += (product?.co2eAvoidedKg ?? 0) * h.quantity;
      const sector = product?.sector ?? 'OTHER';
      bySectorCents[sector] = (bySectorCents[sector] ?? 0) + valueCents;
      return {
        symbol: h.symbol,
        name: product?.name ?? h.symbol,
        sector,
        unit: product?.unit ?? 'unit',
        quantity: h.quantity,
        avgCost: Number(h.avgCost),
        price: priceCents / 100,
        marketValue: valueCents / 100,
        unrealizedPnl: (valueCents - costCents) / 100,
      };
    });
    const cashCents = decimalToCents(account.cashBalance);
    res.json({
      currency: account.currency,
      cash: cashCents / 100,
      marketValue: marketValueCents / 100,
      totalValue: (cashCents + marketValueCents) / 100,
      positions,
      sectors: Object.entries(bySectorCents).map(([sector, cents]) => ({ sector, marketValue: cents / 100 })),
      // Circular-economy impact: estimated CO2e avoided by the recycled /
      // refurbished goods currently held (catalogue factor x quantity).
      sustainability: { co2eAvoidedKg: Math.round(co2eAvoidedKg) },
    });
  });

  r.post('/orders', requireRole(ROLES.TRADER), orderLimiter, validate({ body: orderSchema }), async (req, res) => {
    const idempotencyKey = req.headers['idempotency-key'];
    if (typeof idempotencyKey !== 'string' || !UUID_RE.test(idempotencyKey)) throw badRequest('Idempotency-Key header (UUID) is required');
    const { symbol, side, quantity } = req.valid.body;
    const product = (await catalog()).get(symbol);
    const priceCents = market.priceCents(symbol);
    if (!product || priceCents === null) throw notFound('Unknown product');

    const { order, replayed } = await repo.placeMarketOrder(ctxOf(req), {
      symbol,
      side,
      quantity,
      priceCents,
      idempotencyKey,
      requiredLicence: product.requiredLicence ?? null,
    });
    if (!replayed) {
      audit.record({
        type: 'trading.order',
        outcome: order.status === 'FILLED' ? 'success' : 'failure',
        actorId: req.user.id,
        actorRole: req.user.role,
        target: order.id,
        requestId: req.id,
        metadata: { symbol, sector: product.sector, side, quantity, status: order.status, rejectReason: order.rejectReason ?? null },
      });
    }
    const { userId: _u, ...dto } = order;
    res.status(replayed ? 200 : 201).json({ order: dto, replayed });
  });

  r.get('/orders', requireRole(ROLES.TRADER), validate({ query: listSchema }), async (req, res) => {
    const { limit, cursor } = req.valid.query;
    const orders = await repo.listOrders(ctxOf(req), { limit, cursor: decodeCursor(cursor) });
    res.json({
      orders: orders.map(({ userId: _u, ...o }) => o),
      nextCursor: orders.length === limit ? encodeCursor(orders.at(-1)) : null,
    });
  });

  r.get('/admin/orders', requireRole(ROLES.ADMIN, ROLES.AUDITOR), validate({ query: listSchema }), async (req, res) => {
    const { limit, cursor } = req.valid.query;
    const orders = await repo.listOrders(ctxOf(req), { limit, cursor: decodeCursor(cursor), allUsers: true });
    audit.record({ type: 'trading.admin_view_orders', outcome: 'success', actorId: req.user.id, actorRole: req.user.role, requestId: req.id });
    res.json({ orders, nextCursor: orders.length === limit ? encodeCursor(orders.at(-1)) : null });
  });

  r.get('/licences', requireRole(ROLES.TRADER), async (req, res) => {
    res.json({ licences: await repo.getLicences(ctxOf(req)) });
  });

  r.get('/admin/licences', requireRole(ROLES.ADMIN, ROLES.AUDITOR), async (req, res) => {
    res.json({ licences: await repo.listAllLicences(ctxOf(req)), available: LICENCES });
  });

  /** Shared handler for grant (PUT) and revoke (DELETE). */
  const changeLicence = (grant) => async (req, res) => {
    const { userId, licence } = req.valid.params;
    // Segregation of duties: an admin can never license themselves (RLS also blocks it).
    if (userId === req.user.id) throw new AppError(403, 'FORBIDDEN', 'You cannot change your own licences');
    const changed = grant ? await repo.grantLicence(ctxOf(req), userId, licence) : await repo.revokeLicence(ctxOf(req), userId, licence);
    audit.record({
      type: grant ? 'trading.licence_grant' : 'trading.licence_revoke',
      outcome: 'success',
      actorId: req.user.id,
      actorRole: req.user.role,
      target: userId,
      requestId: req.id,
      metadata: { licence, changed },
    });
    if (!grant && !changed) throw notFound('Licence not held');
    res.status(grant && changed ? 201 : 200).json({ userId, licence, granted: grant });
  };
  r.put('/admin/licences/:userId/:licence', requireRole(ROLES.ADMIN), validate({ params: licenceParams }), changeLicence(true));
  r.delete('/admin/licences/:userId/:licence', requireRole(ROLES.ADMIN), validate({ params: licenceParams }), changeLicence(false));

  app.use('/api/trading', r);
  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
