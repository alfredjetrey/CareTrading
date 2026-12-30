/**
 * auth-service entry point: wires real infrastructure into the app factory.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createLogger, createMetrics, createAuditClient, startServer } from '@caretrading/shared';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { createUserRepo, createTokenRepo } from './repositories.js';
import { loadSigningKeys } from './keys.js';
import { seedDemoUsers } from './seed.js';

const logger = createLogger('auth-service');
const config = loadConfig();

const pool = new pg.Pool({
  connectionString: config.databaseUrl, // undefined => pg reads PG* env vars
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 5_000,
  application_name: 'auth-service',
  // TLS with certificate verification in the cloud (RDS / Azure PG CA bundle).
  ssl: config.dbSsl ? { rejectUnauthorized: true, ...(config.dbSslCaPath ? { ca: readFileSync(config.dbSslCaPath, 'utf8') } : {}) } : false,
});
pool.on('error', (err) => logger.error({ err }, 'postgres pool error'));

const users = createUserRepo(pool);
const tokens = createTokenRepo(pool);
const keys = await loadSigningKeys(config.jwtPrivateKeyPem, logger);
const audit = createAuditClient({ url: config.auditUrl, token: config.internalToken, service: 'auth-service', logger });
const metrics = createMetrics('auth-service');

if (config.seedDemoUsers) await seedDemoUsers(users, config.demoPassword, logger);

// Hourly housekeeping of expired refresh tokens.
setInterval(() => tokens.purgeExpired().catch((err) => logger.error({ err }, 'token purge failed')), 3600_000).unref();

const app = createApp({ config, logger, users, tokens, keys, audit, metrics, readiness: { postgres: () => pool.query('SELECT 1') } });
startServer({ app, port: config.port, logger, onShutdown: () => pool.end() });
