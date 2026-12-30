#!/usr/bin/env node
/**
 * Prepares LOCAL single sign-on testing with Keycloak (development only):
 *  - adds SSO settings and random secrets to .env (existing values are kept)
 *  - writes .sso/realm-caretrading.json with one test user per role
 * Then:  docker compose --profile sso up -d
 * For a real provider, set the OIDC_* values in .env instead (see README).
 */
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const envFile = new URL('../.env', import.meta.url);
const read = () => Object.fromEntries(readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
let vars = read();
const secret = () => randomBytes(24).toString('base64url');

const wanted = {
  SSO_ENABLED: 'true',
  SSO_BUTTON_LABEL: 'Sign in with company SSO',
  OIDC_ISSUER: 'http://localhost:8081/realms/caretrading',
  OIDC_DISCOVERY_URL: 'http://keycloak:8080/realms/caretrading/.well-known/openid-configuration',
  OIDC_CLIENT_ID: 'caretrading-web',
  OIDC_CLIENT_SECRET: secret(),
  KEYCLOAK_ADMIN_PASSWORD: secret(),
};
const missing = Object.entries(wanted).filter(([k]) => !vars[k]);
if (missing.length) appendFileSync(envFile, `\n# Local SSO (Keycloak)\n${missing.map(([k, v]) => `${k}=${v}`).join('\n')}\n`);
vars = read();
if (!vars.DEMO_USER_PASSWORD) throw new Error('Run "npm run setup" first (DEMO_USER_PASSWORD is missing).');

const roles = { admin: 'CareTrading.Admin', trader: 'CareTrading.Trader', auditor: 'CareTrading.Auditor' };
const realm = {
  realm: 'caretrading',
  enabled: true,
  sslRequired: 'external',
  bruteForceProtected: true,
  roles: { realm: Object.values(roles).map((name) => ({ name })) },
  clients: [
    {
      clientId: vars.OIDC_CLIENT_ID,
      secret: vars.OIDC_CLIENT_SECRET,
      publicClient: false,
      standardFlowEnabled: true,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: false,
      redirectUris: ['http://localhost:8080/api/auth/sso/callback'],
      attributes: { 'pkce.code.challenge.method': 'S256' },
      protocolMappers: [
        {
          name: 'roles',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-usermodel-realm-role-mapper',
          config: { 'claim.name': 'roles', 'jsonType.label': 'String', multivalued: 'true', 'id.token.claim': 'true' },
        },
      ],
    },
  ],
  // Synthetic users only.
  users: Object.entries(roles).map(([key, role]) => ({
    username: `sso.${key}`,
    enabled: true,
    emailVerified: true,
    firstName: 'Sso',
    lastName: key[0].toUpperCase() + key.slice(1),
    email: `sso.${key}@example.test`,
    realmRoles: [role],
    credentials: [{ type: 'password', value: vars.DEMO_USER_PASSWORD, temporary: false }],
  })),
};
mkdirSync(new URL('../.sso/', import.meta.url), { recursive: true });
writeFileSync(new URL('../.sso/realm-caretrading.json', import.meta.url), JSON.stringify(realm, null, 2));
console.log('SSO ready. Start with: docker compose --profile sso up -d\nTest users: sso.admin, sso.trader, sso.auditor (password = DEMO_USER_PASSWORD).');
