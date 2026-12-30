import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import {
  createLogger,
  createAuthMiddleware,
  requireRole,
  errorHandler,
  hardenApp,
  findDangerousKey,
  createThreatGuard,
  safeEqual,
  requireInternalToken,
  JWT_AUDIENCE,
  JWT_ISSUER,
} from '../src/index.js';

const logger = createLogger('test');

async function keys() {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' };
  const sign = (claims, opts = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', kid: 'k1', typ: opts.typ ?? 'at+jwt' })
      .setSubject('00000000-0000-4000-8000-000000000001')
      .setIssuer(opts.iss ?? JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? '5m')
      .sign(privateKey);
  return { jwks: { keys: [jwk] }, sign };
}

describe('findDangerousKey', () => {
  it('detects NoSQL operators and prototype pollution', () => {
    expect(findDangerousKey({ username: { $ne: null } })).toBe('$ne');
    expect(findDangerousKey(JSON.parse('{"__proto__":{"admin":true}}'))).toBe('__proto__');
    expect(findDangerousKey({ a: { b: 1 } })).toBeNull();
  });
});

describe('safeEqual', () => {
  it('compares in constant time', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
  });
});

describe('auth middleware + RBAC', () => {
  it('accepts valid tokens and enforces roles', async () => {
    const { jwks, sign } = await keys();
    const { requireAuth } = createAuthMiddleware({ jwks });
    const app = express();
    app.get('/admin', requireAuth, requireRole('admin'), (req, res) => res.json({ id: req.user.id }));
    app.use(errorHandler(logger));

    const admin = await sign({ role: 'admin', username: 'a' });
    const trader = await sign({ role: 'trader', username: 't' });
    await request(app).get('/admin').set('Authorization', `Bearer ${admin}`).expect(200);
    await request(app).get('/admin').set('Authorization', `Bearer ${trader}`).expect(403);
    await request(app).get('/admin').expect(401);
  });

  it('rejects wrong issuer, wrong typ, unknown role and expired tokens', async () => {
    const { jwks, sign } = await keys();
    const { verify } = createAuthMiddleware({ jwks });
    await expect(verify(await sign({ role: 'admin' }, { iss: 'evil' }))).rejects.toThrow();
    await expect(verify(await sign({ role: 'admin' }, { typ: 'JWT' }))).rejects.toThrow();
    await expect(verify(await sign({ role: 'superuser' }))).rejects.toThrow();
    await expect(verify(await sign({ role: 'admin' }, { exp: Math.floor(Date.now() / 1000) - 60 }))).rejects.toThrow();
  });

  it('rejects unsigned (alg=none) tokens', async () => {
    const { jwks } = await keys();
    const { verify } = createAuthMiddleware({ jwks });
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const forged = `${b64({ alg: 'none', typ: 'at+jwt' })}.${b64({ sub: 'x', role: 'admin', iss: JWT_ISSUER, aud: JWT_AUDIENCE })}.`;
    await expect(verify(forged)).rejects.toThrow();
  });
});

describe('hardenApp', () => {
  const build = () => {
    const app = express();
    hardenApp(app);
    app.post('/echo', (req, res) => res.json(req.body));
    app.get('/boom', () => {
      throw new Error('db password=secret leaked?');
    });
    app.use(errorHandler(logger));
    return app;
  };

  it('sets security headers and hides framework', async () => {
    const res = await request(build()).post('/echo').send({ a: 1 }).expect(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('rejects operator injection and oversized bodies', async () => {
    await request(build()).post('/echo').send({ user: { $gt: '' } }).expect(400);
    await request(build()).post('/echo').send({ big: 'x'.repeat(20_000) }).expect(413);
  });

  it('never leaks internal error details', async () => {
    const res = await request(build()).get('/boom').expect(500);
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
  });
});

describe('threat guard', () => {
  it('blocks an IP after repeated suspicious responses', async () => {
    let t = 0;
    const guard = createThreatGuard({ logger, threshold: 4, now: () => t });
    const app = express();
    app.use(guard.middleware);
    app.get('/x', (_req, res) => res.status(401).end());
    app.use(errorHandler(logger));
    await request(app).get('/x').expect(401);
    await request(app).get('/x').expect(401);
    await request(app).get('/x').expect(429);
    t += 16 * 60_000; // block expires
    await request(app).get('/x').expect(401);
  });
});

describe('requireInternalToken', () => {
  it('refuses weak tokens and wrong tokens', async () => {
    expect(() => requireInternalToken('short')).toThrow();
    const token = 'x'.repeat(40);
    const app = express();
    app.get('/i', requireInternalToken(token), (_req, res) => res.end('ok'));
    app.use(errorHandler(logger));
    await request(app).get('/i').expect(401);
    await request(app).get('/i').set('x-internal-token', token).expect(200);
  });
});

describe('audit client', () => {
  it('does not throw when audit-service is down', async () => {
    const { createAuditClient } = await import('../src/audit.js');
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'));
    const audit = createAuditClient({ url: 'http://audit', token: 't', service: 's', logger });
    await expect(audit.record({ type: 'x', outcome: 'success' })).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
