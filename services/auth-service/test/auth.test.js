import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createLogger } from '@caretrading/shared';
import { createApp } from '../src/app.js';
import { loadSigningKeys } from '../src/keys.js';
import { hashPassword, checkPasswordPolicy, verifyPassword } from '../src/password.js';
import { fakeUserRepo, fakeTokenRepo } from './fakes.js';

const PASSWORD = 'Correct-Horse-Battery-9';
const config = {
  accessTokenTtlSec: 600,
  refreshTokenTtlDays: 7,
  cookieSecure: true,
  maxFailedLogins: 3,
  lockoutMinutes: 15,
};

let app, users, tokens, events;

beforeEach(async () => {
  users = fakeUserRepo();
  tokens = fakeTokenRepo();
  events = [];
  const keys = await loadSigningKeys(undefined);
  app = createApp({ config, logger: createLogger('test'), users, tokens, keys, audit: { record: (e) => events.push(e) } });
  await users.create({ username: 'admin.demo', displayName: 'Admin', passwordHash: await hashPassword(PASSWORD), role: 'admin' });
});

const login = (username = 'admin.demo', password = PASSWORD) => request(app).post('/api/auth/login').send({ username, password });
const cookieOf = (res) => res.headers['set-cookie']?.find((c) => c.startsWith('__Secure-ct_rt='));

describe('password policy & hashing', () => {
  it('enforces NIST-style policy', () => {
    expect(checkPasswordPolicy('short', 'bob')).toMatch(/12/);
    expect(checkPasswordPolicy('password1234', 'bob')).toMatch(/common/);
    expect(checkPasswordPolicy('bob-is-great-2026', 'bob')).toMatch(/username/);
    expect(checkPasswordPolicy(PASSWORD, 'bob')).toBeNull();
  });
  it('hashes with unique salts and verifies', async () => {
    const a = await hashPassword(PASSWORD);
    const b = await hashPassword(PASSWORD);
    expect(a).not.toBe(b);
    expect(await verifyPassword(PASSWORD, a)).toBe(true);
    expect(await verifyPassword('wrong-password-123', a)).toBe(false);
  });
});

describe('registration', () => {
  it('registers a trader and ignores role escalation attempts', async () => {
    await request(app).post('/api/auth/register').send({ username: 'new.user', displayName: 'New User', password: PASSWORD, role: 'admin' }).expect(400);
    const res = await request(app).post('/api/auth/register').send({ username: 'New.User', displayName: 'New User', password: PASSWORD }).expect(201);
    expect(res.body.user.role).toBe('trader');
    expect(res.body.user.username).toBe('new.user');
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('rejects duplicates and weak passwords', async () => {
    await request(app).post('/api/auth/register').send({ username: 'admin.demo', displayName: 'X', password: PASSWORD }).expect(409);
    await request(app).post('/api/auth/register').send({ username: 'weak.user', displayName: 'X', password: 'password1234' }).expect(400);
  });

  it('silently traps bots that fill the honeypot field and blocks them', async () => {
    const res = await request(app).post('/api/auth/register').send({ username: 'bot.user', displayName: 'Bot', password: PASSWORD, website: 'http://spam' }).expect(201);
    expect(res.body.user).toBeNull();
    expect(await users.findByUsername('bot.user')).toBeNull();
    await login().expect(429); // same IP is now blocked
  });
});

describe('login', () => {
  it('returns an access token and a hardened refresh cookie', async () => {
    const res = await login().expect(200);
    expect(res.body.accessToken.split('.')).toHaveLength(3);
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/auth/);
  });

  it('uses one generic message for unknown user and wrong password', async () => {
    const a = await login('nobody.here').expect(401);
    const b = await login('admin.demo', 'wrong-password-xyz').expect(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('locks the account after repeated failures', async () => {
    for (let i = 0; i < 3; i++) await login('admin.demo', 'wrong-password-xyz').expect(401);
    await login().expect(401); // correct password, but locked
    expect(events.some((e) => e.outcome === 'denied')).toBe(true);
  });

  it('rejects NoSQL-style operator payloads', async () => {
    await request(app).post('/api/auth/login').send({ username: 'admin.demo', password: { $ne: '' } }).expect(400);
  });
});

describe('refresh token rotation', () => {
  it('rotates, and detects reuse of an old token (revokes the family)', async () => {
    const first = cookieOf(await login().expect(200)).split(';')[0];
    await request(app).post('/api/auth/refresh').set('Cookie', first).expect(403); // missing CSRF header
    const rotated = await request(app).post('/api/auth/refresh').set('Cookie', first).set('X-Requested-With', 'caretrading').expect(200);
    const second = cookieOf(rotated).split(';')[0];
    // Attacker replays the first (already rotated) token:
    await request(app).post('/api/auth/refresh').set('Cookie', first).set('X-Requested-With', 'caretrading').expect(401);
    // ...which also kills the legitimate newer token.
    await request(app).post('/api/auth/refresh').set('Cookie', second).set('X-Requested-With', 'caretrading').expect(401);
    expect(events.some((e) => e.type === 'auth.refresh.reuse_detected')).toBe(true);
  });
});

describe('RBAC', () => {
  it('only admins can list and update users; admins cannot modify themselves', async () => {
    const adminToken = (await login().expect(200)).body.accessToken;
    await request(app).post('/api/auth/register').send({ username: 'trader.one', displayName: 'T', password: PASSWORD }).expect(201);
    const traderToken = (await login('trader.one').expect(200)).body.accessToken;

    await request(app).get('/api/auth/users').set('Authorization', `Bearer ${traderToken}`).expect(403);
    const list = await request(app).get('/api/auth/users').set('Authorization', `Bearer ${adminToken}`).expect(200);
    const trader = list.body.users.find((u) => u.username === 'trader.one');
    const admin = list.body.users.find((u) => u.username === 'admin.demo');

    await request(app).patch(`/api/auth/users/${trader.id}`).set('Authorization', `Bearer ${adminToken}`).send({ role: 'auditor' }).expect(200);
    await request(app).patch(`/api/auth/users/${admin.id}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'disabled' }).expect(403);
    await request(app).patch(`/api/auth/users/${trader.id}`).set('Authorization', `Bearer ${adminToken}`).send({ role: 'root' }).expect(400);
  });

  it('GET /me requires a valid token', async () => {
    await request(app).get('/api/auth/me').expect(401);
    await request(app).get('/api/auth/me').set('Authorization', 'Bearer not.a.jwt').expect(401);
    const token = (await login().expect(200)).body.accessToken;
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect(me.body.user.username).toBe('admin.demo');
  });
});

describe('JWKS', () => {
  it('publishes only the public key', async () => {
    const res = await request(app).get('/.well-known/jwks.json').expect(200);
    expect(res.body.keys[0].d).toBeUndefined();
    expect(res.body.keys[0].alg).toBe('ES256');
  });
});
