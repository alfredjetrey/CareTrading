/** End-to-end SSO flow against an in-memory OpenID provider. */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createLogger } from '@caretrading/shared';
import { createApp } from '../src/app.js';
import { createOidcClient } from '../src/sso.js';
import { loadSigningKeys } from '../src/keys.js';
import { fakeUserRepo, fakeTokenRepo } from './fakes.js';

const ISSUER = 'https://idp.example.test';
const sso = {
  enabled: true,
  label: 'SSO',
  issuer: ISSUER,
  clientId: 'ct',
  clientSecret: 'test-secret',
  redirectUri: 'https://app.example.test/api/auth/sso/callback',
  scopes: 'openid profile',
  roleClaim: 'roles',
  roleValues: { admin: 'CareTrading.Admin', trader: 'CareTrading.Trader', auditor: 'CareTrading.Auditor' },
  requireMfa: false,
  sessionHours: 8,
  stateSecret: 'unit-test',
};

let keys, jwk, claims, override;
beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  jwk = { ...(await exportJWK(keys.publicKey)), kid: 'idp', alg: 'RS256' };
});

let app, users, tokens, events, nonce;
const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const fetchImpl = async (url) => {
  const u = String(url);
  if (u.endsWith('openid-configuration')) {
    return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks` });
  }
  if (u.endsWith('/jwks')) return json({ keys: [jwk] });
  const idToken = await new SignJWT({ nonce, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'idp' })
    .setIssuer(override.iss ?? ISSUER)
    .setAudience(override.aud ?? 'ct')
    .setSubject('subject-1')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(keys.privateKey);
  return json({ id_token: idToken });
};

beforeEach(async () => {
  users = fakeUserRepo();
  tokens = fakeTokenRepo();
  events = [];
  override = {};
  claims = { name: 'Sam Sample', roles: ['CareTrading.Trader'] };
  app = createApp({
    config: { accessTokenTtlSec: 600, refreshTokenTtlDays: 7, cookieSecure: true, maxFailedLogins: 3, lockoutMinutes: 15, sso },
    logger: createLogger('test'),
    users,
    tokens,
    keys: await loadSigningKeys(undefined),
    audit: { record: (e) => events.push(e) },
    oidc: createOidcClient(sso, { fetchImpl }),
  });
});

async function signIn({ tamperState = false } = {}) {
  const start = await request(app).get('/api/auth/sso/login').expect(303);
  const url = new URL(start.headers.location);
  nonce = url.searchParams.get('nonce');
  const state = tamperState ? 'forged' : url.searchParams.get('state');
  const cookie = start.headers['set-cookie'][0].split(';')[0];
  const res = await request(app).get(`/api/auth/sso/callback?code=abc&state=${state}`).set('Cookie', cookie).expect(303);
  return { url, start, res, location: res.headers.location, cookies: (res.headers['set-cookie'] ?? []).join('\n') };
}

describe('single sign-on', () => {
  it('uses PKCE, provisions the user once and issues a session', async () => {
    const first = await signIn();
    expect(first.url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(first.location).toBe('/');
    expect(first.cookies).toMatch(/__Secure-ct_rt=.*SameSite=Strict/);
    await signIn();
    expect(users.rows.size).toBe(1);
    const [u] = users.rows.values();
    expect(u).toMatchObject({ role: 'trader', displayName: 'Sam Sample', passwordHash: null, identityProvider: 'oidc' });
    expect(u.username).toMatch(/^sso\.[0-9a-f]{16}$/);
    expect(events.at(-1)).toMatchObject({ type: 'auth.sso_login', outcome: 'success' });
  });

  it('never keeps an e-mail address as a display name', async () => {
    claims.name = 'someone@example.test';
    await signIn();
    expect([...users.rows.values()][0].displayName).toBe('SSO user');
  });

  it('denies users without a mapped role', async () => {
    claims.roles = ['Other.App'];
    const { location, cookies } = await signIn();
    expect(location).toBe('/login?sso_error=no_role');
    expect(cookies).not.toMatch(/ct_rt=/);
    expect(users.rows.size).toBe(0);
  });

  it('rejects a forged state, wrong audience, wrong issuer and replayed nonce', async () => {
    expect((await signIn({ tamperState: true })).location).toBe('/login?sso_error=failed');
    override = { aud: 'another-app' };
    expect((await signIn()).location).toBe('/login?sso_error=failed');
    override = { iss: 'https://evil.example.test' };
    expect((await signIn()).location).toBe('/login?sso_error=failed');
    override = {};
    claims.nonce = 'old-nonce';
    expect((await signIn()).location).toBe('/login?sso_error=failed');
    expect(users.rows.size).toBe(0);
  });

  it('follows role changes from the provider and respects a local disable', async () => {
    await signIn();
    claims.roles = ['CareTrading.Auditor'];
    await signIn();
    const [u] = users.rows.values();
    expect(u.role).toBe('auditor');
    u.status = 'disabled';
    expect((await signIn()).location).toBe('/login?sso_error=disabled');
  });

  it('blocks password login for federated accounts', async () => {
    await signIn();
    const [u] = users.rows.values();
    await request(app).post('/api/auth/login').send({ username: u.username, password: 'anything-at-all-123' }).expect(401);
  });
});
