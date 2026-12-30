/** auth-service configuration (all secrets come from the environment). */
import { env, envInt, envBool, isProduction } from '@caretrading/shared';

export function loadConfig() {
  return {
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
