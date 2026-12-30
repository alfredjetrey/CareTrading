import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createLogger, JWT_AUDIENCE, JWT_ISSUER } from '@caretrading/shared';
import { createApp } from '../src/app.js';
import { sign as hmac, verify } from '../src/integrity.js';

const KEY = 'k'.repeat(48);
const TOKEN = 't'.repeat(48);
let jwks, jwt;

beforeAll(async () => {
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

let app, docs;
beforeEach(() => {
  docs = [];
  const store = { insert: async (d) => docs.push(d), list: async () => docs.map((d) => ({ ...d })) };
  app = createApp({ logger: createLogger('test'), store, hmacKey: KEY, internalToken: TOKEN, auth: { jwks } });
});

const ingest = (body, token = TOKEN) => request(app).post('/internal/audit-events').set('x-internal-token', token).send(body);

describe('integrity', () => {
  it('detects modification', () => {
    const e = { ts: new Date(), type: 'a.b', outcome: 'success', service: 'x', metadata: { b: 1, a: 2 } };
    e.hmac = hmac(KEY, e);
    expect(verify(KEY, e)).toBe(true);
    expect(verify(KEY, { ...e, outcome: 'failure' })).toBe(false);
  });
});

describe('ingest', () => {
  it('requires the internal service token', async () => {
    await ingest({ type: 'auth.login', outcome: 'success', service: 'auth-service' }, 'wrong').expect(401);
    await ingest({ type: 'auth.login', outcome: 'success', service: 'auth-service' }).expect(202);
    expect(docs[0].hmac).toHaveLength(64);
  });

  it('rejects nested metadata, unknown fields and client timestamps', async () => {
    await ingest({ type: 'x.y', outcome: 'success', service: 'svc', metadata: { a: { $gt: 1 } } }).expect(400);
    await ingest({ type: 'x.y', outcome: 'success', service: 'svc', ts: '2001-01-01' }).expect(400);
  });
});

describe('read API', () => {
  it('is restricted to admin and auditor, and flags tampering', async () => {
    await ingest({ type: 'auth.login', outcome: 'success', service: 'auth-service' }).expect(202);
    await request(app).get('/api/audit/events').set('Authorization', `Bearer ${await jwt('trader')}`).expect(403);
    const ok = await request(app).get('/api/audit/events').set('Authorization', `Bearer ${await jwt('auditor')}`).expect(200);
    expect(ok.body.events[0].integrity).toBe('valid');

    docs[0].outcome = 'failure'; // someone edits the DB directly
    const bad = await request(app).get('/api/audit/events').set('Authorization', `Bearer ${await jwt('admin')}`).expect(200);
    expect(bad.body.events[0].integrity).toBe('TAMPERED');
  });
});
