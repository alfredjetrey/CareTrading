/** auth-service configuration (all secrets come from the environment). */
import { randomBytes } from 'node:crypto';
import { env, envInt, envBool, isProduction } from '@caretrading/shared';

/** SSO settings; disabled unless SSO_ENABLED=true. */
function loadSso(stateSecret) {
  if (!envBool('SSO_ENABLED', false)) return { enabled: false };
  const sso = {
    enabled: true,
    label: env('SSO_BUTTON_LABEL', { optional: true }) || 'Sign in with company SSO',
    issuer: env('OIDC_ISSUER'),
    discoveryUrl: env('OIDC_DISCOVERY_URL', { optional: true }) || undefined, // only if the back channel differs
    clientId: env('OIDC_CLIENT_ID'),
    clientSecret: env('OIDC_CLIENT_SECRET', { optional: true }) || undefined,
    redirectUri: env('OIDC_REDIRECT_URI'),
    scopes: env('OIDC_SCOPES', { optional: true }) || 'openid profile',
    roleClaim: env('OIDC_ROLE_CLAIM', { optional: true }) || 'roles',
    roleValues: {
      admin: env('SSO_ROLE_ADMIN', { optional: true }) || 'CareTrading.Admin',
      trader: env('SSO_ROLE_TRADER', { optional: true }) || 'CareTrading.Trader',
      auditor: env('SSO_ROLE_AUDITOR', { optional: true }) || 'CareTrading.Auditor',
    },
    requireMfa: envBool('SSO_REQUIRE_MFA', false),
    sessionHours: envInt('SSO_SESSION_HOURS', 8),
    // Shared by all instances; a random value is fine for one local process.
    stateSecret: stateSecret || randomBytes(32).toString('hex'),
  };
  if (isProduction() && ![sso.issuer, sso.redirectUri].every((u) => u.startsWith('https://'))) {
    throw new Error('OIDC_ISSUER and OIDC_REDIRECT_URI must use https in production');
  }
  return sso;
}

export function loadConfig() {
  return {
    sso: loadSso(env('JWT_PRIVATE_KEY', { optional: true })),
    port: envInt('PORT', 4001),
    // Either DATABASE_URL, or the standard PGHOST/PGUSER/PGPASSWORD/PGDATABASE variables
    // (used in AWS so the password can be injected alone from Secrets Manager).
    databaseUrl: env('DATABASE_URL', { optional: true }) || undefined,
    dbSsl: envBool('DB_SSL', false),
    dbSslCaPath: env('DB_SSL_CA_PATH', { optional: true }),
    // PKCS#8 PEM for ES256. Ephemeral key allowed ONLY outside production.
    jwtPrivateKeyPem: env('JWT_PRIVATE_KEY', { optional: !isProduction() }).replace(/\\n/g, '\n'),
    accessTokenTtlSec: envInt('ACCESS_TOKEN_TTL_SEC', 600), // 10 minutes
    refreshTokenTtlDays: envInt('REFRESH_TOKEN_TTL_DAYS', 7),
    cookieSecure: envBool('COOKIE_SECURE', true),
    maxFailedLogins: envInt('MAX_FAILED_LOGINS', 5),
    lockoutMinutes: envInt('LOCKOUT_MINUTES', 15),
    auditUrl: env('AUDIT_SERVICE_URL', { optional: true }),
    internalToken: env('INTERNAL_SERVICE_TOKEN', { optional: !isProduction() }),
    seedDemoUsers: envBool('SEED_DEMO_USERS', false) && !isProduction(),
    demoPassword: env('DEMO_USER_PASSWORD', { optional: true }),
  };
}
