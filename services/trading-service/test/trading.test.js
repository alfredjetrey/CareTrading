import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createLogger, JWT_AUDIENCE, JWT_ISSUER } from '@caretrading/shared';
import { createApp } from '../src/app.js';
import { createMarket } from '../src/market.js';
import { centsToDecimal, decimalToCents } from '../src/money.js';

let jwks, sign;
beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' }] };
  sign = (role, sub = randomUUID()) =>
    new SignJWT({ role, username: role })
      .setProtectedHeader({ alg: 'ES256', kid: 'k', typ: 'at+jwt' })
      .setSubject(sub)
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
});

/** Minimal in-memory repo emulating the SQL semantics we rely on. */
function fakeRepo() {
  const accounts = new Map();
  const orders = [];
  const licences = new Set(); // "<userId>|<licence>"
  const acct = (userId) => {
    if (!accounts.has(userId)) accounts.set(userId, { cashCents: 10_000_000, holdings: new Map() });
    return accounts.get(userId);
  };
  return {
    orders,
    async listInstruments() {
      return [
        { symbol: 'RPET', name: 'Recycled PET flakes', sector: 'CIRCULAR', unit: 'tonne', basePrice: '1180.00', requiredLicence: null, co2eAvoidedKg: 1500 },
        { symbol: 'BASMT', name: 'Basmati rice, 1121 sella', sector: 'RICE', unit: 'tonne', basePrice: '1150.00', requiredLicence: 'SFC_LICENCE', co2eAvoidedKg: 0, origin: 'India', destination: 'Toronto, Canada' },
      ];
    },
    async listSectors() {
      return [{ code: 'CIRCULAR', name: 'Circular Economy', description: '' }];
    },
    async getLicences(ctx) {
      return [...licences].filter((k) => k.startsWith(`${ctx.userId}|`)).map((k) => k.split('|')[1]);
    },
    async listAllLicences() {
      return [...licences].map((k) => ({ userId: k.split('|')[0], licence: k.split('|')[1] }));
    },
    async grantLicence(_ctx, userId, licence) {
      const had = licences.has(`${userId}|${licence}`);
      licences.add(`${userId}|${licence}`);
      return !had;
    },
    async revokeLicence(_ctx, userId, licence) {
      return licences.delete(`${userId}|${licence}`);
    },
    async getPortfolio(ctx) {
      const a = acct(ctx.userId);
      return {
        account: { currency: 'CAD', cashBalance: centsToDecimal(a.cashCents) },
        holdings: [...a.holdings].map(([symbol, q]) => ({ symbol, quantity: q, avgCost: '1180.00' })),
      };
    },
    async placeMarketOrder(ctx, { symbol, side, quantity, priceCents, idempotencyKey, requiredLicence }) {
      const prior = orders.find((o) => o.userId === ctx.userId && o.key === idempotencyKey);
      if (prior) return { order: prior, replayed: true };
      const a = acct(ctx.userId);
      let status = 'FILLED';
      let rejectReason = null;
      if (requiredLicence && !licences.has(`${ctx.userId}|${requiredLicence}`)) {
        status = 'REJECTED';
        rejectReason = 'LICENCE_REQUIRED';
      } else if (side === 'BUY') {
        if (a.cashCents < priceCents * quantity) status = 'REJECTED';
        else {
          a.cashCents -= priceCents * quantity;
          a.holdings.set(symbol, (a.holdings.get(symbol) ?? 0) + quantity);
        }
      } else if ((a.holdings.get(symbol) ?? 0) < quantity) status = 'REJECTED';
      else {
        a.holdings.set(symbol, a.holdings.get(symbol) - quantity);
        a.cashCents += priceCents * quantity;
      }
      const order = { id: randomUUID(), userId: ctx.userId, key: idempotencyKey, symbol, side, quantity, price: centsToDecimal(priceCents), status, rejectReason, createdAt: new Date() };
      orders.push(order);
      return { order, replayed: false };
    },
    async listOrders(ctx, { limit, allUsers }) {
      return orders.filter((o) => allUsers || o.userId === ctx.userId).slice(0, limit);
    },
  };
}

let app, repo, events;
beforeEach(() => {
  repo = fakeRepo();
  events = [];
  const market = createMarket({ symbols: ['RPET', 'BASMT'], basePrices: { RPET: 118_000, BASMT: 115_000 }, random: () => 0.5 });
  app = createApp({
    logger: createLogger('test'),
    repo,
    market,
    ticks: { history: async () => [] },
    audit: { record: (e) => events.push(e) },
    auth: { jwks },
  });
});

const order = (token, body, key = randomUUID()) =>
  request(app).post('/api/trading/orders').set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(body);

describe('money helpers', () => {
  it('round-trips cents exactly', () => {
    expect(centsToDecimal(123456)).toBe('1234.56');
    expect(centsToDecimal(5)).toBe('0.05');
    expect(decimalToCents('0.10') + decimalToCents('0.20')).toBe(30);
  });
});

describe('authentication & authorization', () => {
  it('requires a token for every route', async () => {
    await request(app).get('/api/trading/quotes').expect(401);
    await request(app).get('/api/trading/portfolio').expect(401);
  });

  it('auditors and admins can view all orders but cannot trade', async () => {
    const auditor = await sign('auditor');
    await order(auditor, { symbol: 'RPET', side: 'BUY', quantity: 1 }).expect(403);
    await request(app).get('/api/trading/admin/orders').set('Authorization', `Bearer ${auditor}`).expect(200);
    const trader = await sign('trader');
    await request(app).get('/api/trading/admin/orders').set('Authorization', `Bearer ${trader}`).expect(403);
  });
});

describe('orders', () => {
  it('executes at the server price and rejects client-supplied prices', async () => {
    const trader = await sign('trader');
    await order(trader, { symbol: 'RPET', side: 'BUY', quantity: 2, price: 0.01 }).expect(400);
    const res = await order(trader, { symbol: 'RPET', side: 'BUY', quantity: 2 }).expect(201);
    expect(res.body.order.price).toBe('1180.00');
    expect(res.body.order.status).toBe('FILLED');
    expect(res.body.order.userId).toBeUndefined();
    expect(events.at(-1).type).toBe('trading.order');
  });

  it('is idempotent for retried requests', async () => {
    const trader = await sign('trader');
    const key = randomUUID();
    await order(trader, { symbol: 'RPET', side: 'BUY', quantity: 1 }, key).expect(201);
    const again = await order(trader, { symbol: 'RPET', side: 'BUY', quantity: 1 }, key).expect(200);
    expect(again.body.replayed).toBe(true);
    expect(repo.orders).toHaveLength(1);
  });

  it('requires a UUID idempotency key and validates input', async () => {
    const trader = await sign('trader');
    await order(trader, { symbol: 'RPET', side: 'BUY', quantity: 1 }, 'not-a-uuid').expect(400);
    await order(trader, { symbol: 'care; DROP TABLE', side: 'BUY', quantity: 1 }).expect(400);
    await order(trader, { symbol: 'RPET', side: 'BUY', quantity: -5 }).expect(400);
    await order(trader, { symbol: 'RPET', side: 'BUY', quantity: 1.5 }).expect(400);
    await order(trader, { symbol: 'ZZZZ', side: 'BUY', quantity: 1 }).expect(404);
  });

  it('rejects selling shares you do not own', async () => {
    const trader = await sign('trader');
    const res = await order(trader, { symbol: 'RPET', side: 'SELL', quantity: 5 }).expect(201);
    expect(res.body.order.status).toBe('REJECTED');
  });

  it('isolates users: a trader only sees their own orders', async () => {
    const a = await sign('trader');
    const b = await sign('trader');
    await order(a, { symbol: 'RPET', side: 'BUY', quantity: 1 }).expect(201);
    const list = await request(app).get('/api/trading/orders').set('Authorization', `Bearer ${b}`).expect(200);
    expect(list.body.orders).toHaveLength(0);
  });

  it('rejects malformed pagination cursors', async () => {
    const trader = await sign('trader');
    await request(app).get('/api/trading/orders?cursor=garbage').set('Authorization', `Bearer ${trader}`).expect(400);
  });
});

describe('portfolio', () => {
  it('values positions at the live price', async () => {
    const trader = await sign('trader');
    await order(trader, { symbol: 'RPET', side: 'BUY', quantity: 10 }).expect(201);
    const res = await request(app).get('/api/trading/portfolio').set('Authorization', `Bearer ${trader}`).expect(200);
    expect(res.body.positions[0]).toMatchObject({ symbol: 'RPET', sector: 'CIRCULAR', unit: 'tonne', quantity: 10, marketValue: 11_800 });
    expect(res.body.totalValue).toBe(100_000);
    // Circular-economy impact: 10 t x 1500 kg CO2e avoided per tonne.
    expect(res.body.sustainability.co2eAvoidedKg).toBe(15_000);
    expect(res.body.sectors).toEqual([{ sector: 'CIRCULAR', marketValue: 11_800 }]);
  });
});

describe('catalogue', () => {
  it('lists sectors and products with units and licence flags', async () => {
    const trader = await sign('trader');
    const sectors = await request(app).get('/api/trading/sectors').set('Authorization', `Bearer ${trader}`).expect(200);
    expect(sectors.body.sectors[0].code).toBe('CIRCULAR');
    const res = await request(app).get('/api/trading/instruments').set('Authorization', `Bearer ${trader}`).expect(200);
    const basmati = res.body.instruments.find((i) => i.symbol === 'BASMT');
    expect(basmati).toMatchObject({ requiredLicence: 'SFC_LICENCE', origin: 'India', destination: 'Toronto, Canada' });
  });
});

describe('regulated goods (licences)', () => {
  it('rejects a food-import order until an admin grants the SFC licence', async () => {
    const traderId = randomUUID();
    const trader = await sign('trader', traderId);
    const admin = await sign('admin');
    const rejected = await order(trader, { symbol: 'BASMT', side: 'BUY', quantity: 1 }).expect(201);
    expect(rejected.body.order).toMatchObject({ status: 'REJECTED', rejectReason: 'LICENCE_REQUIRED' });

    await request(app).put(`/api/trading/admin/licences/${traderId}/SFC_LICENCE`).set('Authorization', `Bearer ${admin}`).expect(201);
    expect(events.at(-1).type).toBe('trading.licence_grant');
    const filled = await order(trader, { symbol: 'BASMT', side: 'BUY', quantity: 1 }).expect(201);
    expect(filled.body.order.status).toBe('FILLED');

    await request(app).delete(`/api/trading/admin/licences/${traderId}/SFC_LICENCE`).set('Authorization', `Bearer ${admin}`).expect(200);
    const again = await order(trader, { symbol: 'BASMT', side: 'BUY', quantity: 1 }).expect(201);
    expect(again.body.order.status).toBe('REJECTED');
  });

  it('only admins grant licences, never to themselves, and only known licences', async () => {
    const adminId = randomUUID();
    const admin = await sign('admin', adminId);
    const trader = await sign('trader');
    const auditor = await sign('auditor');
    const target = randomUUID();
    await request(app).put(`/api/trading/admin/licences/${target}/SFC_LICENCE`).set('Authorization', `Bearer ${trader}`).expect(403);
    await request(app).put(`/api/trading/admin/licences/${target}/SFC_LICENCE`).set('Authorization', `Bearer ${auditor}`).expect(403);
    await request(app).put(`/api/trading/admin/licences/${adminId}/SFC_LICENCE`).set('Authorization', `Bearer ${admin}`).expect(403);
    await request(app).put(`/api/trading/admin/licences/${target}/NARCOTICS`).set('Authorization', `Bearer ${admin}`).expect(400);
    await request(app).get('/api/trading/admin/licences').set('Authorization', `Bearer ${auditor}`).expect(200);
  });
});
