import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createLogger, JWT_AUDIENCE, JWT_ISSUER } from '@caretrading/shared';
import { createApp } from '../src/app.js';

let upstream, base, jwks, jwt;

beforeAll(async () => {
  // A stub upstream that echoes which service received the call.
  const stub = express();
  stub.use((req, res) => res.json({ path: req.originalUrl, requestId: req.headers['x-request-id'] }));
  upstream = stub.listen(0);
  base = `http://127.0.0.1:${upstream.address().port}`;

  const { publicKey, privateKey } = await generateKeyPair('ES256');
  jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'k', alg: 'ES256' }] };
  jwt = (role) =>
    new SignJWT({ role })
      .setProtectedHeader({ alg: 'ES256', kid: 'k', typ: 'at+jwt' })
      .setSubject(randomUUID())
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
});
afterAll(() => upstream.close());

const build = () =>
  createApp({
    config: { authUrl: base, tradingUrl: base, auditUrl: base, corsOrigins: ['https://app.caretrading.test'] },
    logger: createLogger('test'),
    auth: { jwks },
  });

describe('api-gateway', () => {
  it('proxies public auth routes without a token and forwards the correlation id', async () => {
    const res = await request(build()).post('/api/auth/login').send({}).expect(200);
    expect(res.body.path).toBe('/api/auth/login');
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });

  it('requires a valid JWT for trading and admin/auditor for audit', async () => {
    const app = build();
    await request(app).get('/api/trading/quotes').expect(401);
    await request(app).get('/api/trading/quotes').set('Authorization', `Bearer ${await jwt('trader')}`).expect(200);
    await request(app).get('/api/audit/events').set('Authorization', `Bearer ${await jwt('trader')}`).expect(403);
    await request(app).get('/api/audit/events').set('Authorization', `Bearer ${await jwt('auditor')}`).expect(200);
  });

  it('never exposes internal endpoints', async () => {
    const app = build();
    await request(app).post('/internal/audit-events').expect(404);
    await request(app).get('/.well-known/jwks.json').expect(404);
  });

  it('blocks a client after it hits a honeypot', async () => {
    const app = build();
    await request(app).get('/.env').expect(404);
    await request(app).post('/api/auth/login').send({}).expect(429);
  });

  it('enforces the CORS allow-list', async () => {
    const app = build();
    await request(app).post('/api/auth/login').set('Origin', 'https://evil.example').send({}).expect(403);
    const ok = await request(app).options('/api/auth/login').set('Origin', 'https://app.caretrading.test').expect(204);
    expect(ok.headers['access-control-allow-origin']).toBe('https://app.caretrading.test');
  });

  it('rejects oversized bodies at the edge', async () => {
    await request(build()).post('/api/auth/login').set('Content-Type', 'application/json').send(JSON.stringify({ a: 'x'.repeat(20_000) })).expect(413);
  });

  it('sets security headers', async () => {
    const res = await request(build()).get('/healthz').expect(200);
    expect(res.headers['strict-transport-security']).toContain('max-age=63072000');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
