/**
 * OpenID Connect single sign-on: Authorization Code flow with PKCE (S256).
 * Works with Microsoft Entra ID, Okta, Keycloak and other compliant providers.
 *
 * The browser never sees an IdP token: auth-service exchanges the code itself,
 * verifies the ID token, then issues the normal CareTrading session.
 * Defences: state (login CSRF), nonce (ID-token replay), PKCE (code theft),
 * pinned issuer / audience / algorithms, and default-deny role mapping.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, customFetch } from 'jose';
import { ROLES } from '@caretrading/shared';

export const SSO_COOKIE = '__Secure-ct_sso';
export const SSO_COOKIE_PATH = '/api/auth/sso';
const STATE_TTL_MS = 10 * 60_000;
const ID_TOKEN_ALGS = ['RS256', 'PS256', 'ES256'];

/** Lax (not Strict): the cookie must come back on the redirect from the IdP. */
export const ssoCookieOptions = (secure) => ({ httpOnly: true, secure, sameSite: 'lax', path: SSO_COOKIE_PATH, maxAge: STATE_TTL_MS });

export class SsoError extends Error {
  /** @param {'failed'|'no_role'|'mfa_required'} code safe to show in the URL */
  constructor(code, detail) {
    super(detail ?? code);
    this.code = code;
  }
}

const random = () => randomBytes(32).toString('base64url');
const sha256 = (v) => createHash('sha256').update(v).digest();

/**
 * @param {ReturnType<import('./config.js').loadConfig>['sso']} sso
 * @param {{ fetchImpl?: typeof fetch }} [deps]
 */
export function createOidcClient(sso, { fetchImpl = fetch } = {}) {
  let discovery;
  const stateKey = sha256(`caretrading-sso-state:${sso.stateSecret}`);
  const sign = (payload) => createHmac('sha256', stateKey).update(payload).digest('base64url');

  /** Fetch (once) and check the provider metadata. */
  const provider = () => {
    discovery ??= (async () => {
      const url = sso.discoveryUrl || `${sso.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
      if (!res.ok) throw new SsoError('failed', `discovery returned ${res.status}`);
      const doc = await res.json();
      if (doc.issuer !== sso.issuer) throw new SsoError('failed', 'discovery issuer mismatch');
      return { ...doc, jwks: createRemoteJWKSet(new URL(doc.jwks_uri), { [customFetch]: fetchImpl }) };
    })().catch((err) => {
      discovery = undefined; // retry on the next sign-in
      throw err;
    });
    return discovery;
  };

  return {
    /** @returns {Promise<{ url: string, cookie: string }>} where to send the browser + state to remember */
    async start() {
      const { authorization_endpoint: endpoint } = await provider();
      const tx = { state: random(), nonce: random(), verifier: random(), exp: Date.now() + STATE_TTL_MS };
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({
        response_type: 'code',
        client_id: sso.clientId,
        redirect_uri: sso.redirectUri,
        scope: sso.scopes,
        state: tx.state,
        nonce: tx.nonce,
        code_challenge: sha256(tx.verifier).toString('base64url'),
        code_challenge_method: 'S256',
      })) url.searchParams.set(k, v);
      const payload = Buffer.from(JSON.stringify(tx)).toString('base64url');
      return { url: url.href, cookie: `${payload}.${sign(payload)}` };
    },

    /**
     * Validate the callback and return the verified identity.
     * @param {{ code?: string, state?: string, cookie?: string }} input
     */
    async complete({ code, state, cookie }) {
      const [payload = '', mac = ''] = String(cookie ?? '').split('.');
      const expected = Buffer.from(sign(payload));
      if (mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), expected)) throw new SsoError('failed', 'bad state cookie');
      const tx = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (!code || !state || state !== tx.state || Date.now() > tx.exp) throw new SsoError('failed', 'state mismatch or expired');

      const meta = await provider();
      const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: sso.redirectUri, client_id: sso.clientId, code_verifier: tx.verifier });
      const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
      if (sso.clientSecret) {
        headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(sso.clientId)}:${encodeURIComponent(sso.clientSecret)}`).toString('base64')}`;
      }
      const res = await fetchImpl(meta.token_endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(5_000), redirect: 'error' });
      if (!res.ok) throw new SsoError('failed', `token endpoint returned ${res.status}`);
      const { id_token: idToken } = await res.json();
      if (!idToken) throw new SsoError('failed', 'no id_token');

      const { payload: claims } = await jwtVerify(idToken, meta.jwks, {
        issuer: sso.issuer,
        audience: sso.clientId,
        algorithms: ID_TOKEN_ALGS,
        clockTolerance: 30,
        requiredClaims: ['sub', 'exp', 'iat', 'nonce'],
      });
      if (claims.nonce !== tx.nonce) throw new SsoError('failed', 'nonce mismatch');
      if (sso.requireMfa && ![].concat(claims.amr ?? []).includes('mfa')) throw new SsoError('mfa_required');

      return identityFrom(claims, sso);
    },
  };
}

/**
 * Map ID-token claims to a local identity. Roles are default-deny. The username
 * is a hash of issuer+subject so no e-mail address or UPN is ever stored.
 */
export function identityFrom(claims, sso) {
  const value = sso.roleClaim.split('.').reduce((o, k) => o?.[k], claims);
  const granted = new Set([].concat(value ?? []));
  const role = [ROLES.ADMIN, ROLES.AUDITOR, ROLES.TRADER].find((r) => granted.has(sso.roleValues[r]));
  if (!role) throw new SsoError('no_role');
  const id = sha256(`${claims.iss}|${claims.sub}`).toString('hex').slice(0, 16);
  const name = typeof claims.name === 'string' && !claims.name.includes('@') ? claims.name.trim().slice(0, 64) : '';
  return { issuer: claims.iss, subject: claims.sub, username: `sso.${id}`, displayName: name || 'SSO user', role };
}
