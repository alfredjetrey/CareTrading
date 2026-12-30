/** trading-service configuration. */
import { env, envInt, envBool, isProduction } from '@caretrading/shared';

export function loadConfig() {
  return {
    port: envInt('PORT', 4002),
    // Either DATABASE_URL, or the standard PGHOST/PGUSER/PGPASSWORD/PGDATABASE variables
    // (used in AWS so the password can be injected alone from Secrets Manager).
    databaseUrl: env('DATABASE_URL', { optional: true }) || undefined,
    dbSsl: envBool('DB_SSL', false),
    dbSslCaPath: env('DB_SSL_CA_PATH', { optional: true }),
    mongoUrl: env('MONGO_URL', { optional: true }),
    mongoUsername: env('MONGO_USERNAME', { optional: true }),
    mongoPassword: env('MONGO_PASSWORD', { optional: true }),
    mongoDb: env('MONGO_DB', { devDefault: 'caretrading' }),
    jwksUrl: env('AUTH_JWKS_URL', { devDefault: 'http://localhost:4001/.well-known/jwks.json' }),
    auditUrl: env('AUDIT_SERVICE_URL', { optional: true }),
    internalToken: env('INTERNAL_SERVICE_TOKEN', { optional: !isProduction() }),
    startingCash: env('STARTING_CASH', { devDefault: '100000.00' }),
    tickIntervalMs: envInt('MARKET_TICK_MS', 2000),
  };
}
