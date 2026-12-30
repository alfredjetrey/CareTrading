/** trading-service entry point. */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { MongoClient } from 'mongodb';
import { createLogger, createMetrics, createAuditClient, startServer } from '@caretrading/shared';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { createTradingRepo } from './repository.js';
import { createMarket } from './market.js';
import { createTickStore } from './ticks.js';
import { decimalToCents } from './money.js';

const logger = createLogger('trading-service');
const config = loadConfig();

const pool = new pg.Pool({
  connectionString: config.databaseUrl, // undefined => pg reads PG* env vars
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 5_000,
  application_name: 'trading-service',
  ssl: config.dbSsl ? { rejectUnauthorized: true, ...(config.dbSslCaPath ? { ca: readFileSync(config.dbSslCaPath, 'utf8') } : {}) } : false,
});
pool.on('error', (err) => logger.error({ err }, 'postgres pool error'));

let mongo = null;
if (config.mongoUrl) {
  mongo = new MongoClient(config.mongoUrl, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5_000,
    // Credentials kept out of the URL when injected separately (AWS Secrets Manager).
    ...(config.mongoPassword ? { auth: { username: config.mongoUsername, password: config.mongoPassword } } : {}),
  });
  await mongo.connect();
}
const db = mongo?.db(config.mongoDb) ?? null;

const repo = createTradingRepo(pool, { startingCash: config.startingCash });
const ticks = createTickStore(db, logger);
const instruments = await repo.listInstruments();
const market = createMarket({
  symbols: instruments.map((i) => i.symbol),
  basePrices: Object.fromEntries(instruments.map((i) => [i.symbol, decimalToCents(i.basePrice)])),
  intervalMs: config.tickIntervalMs, onTick: (t) => ticks.add(t),
});
market.start();
const flushTimer = setInterval(() => ticks.flush(), 10_000);
flushTimer.unref();

const app = createApp({
  logger,
  repo,
  market,
  ticks,
  audit: createAuditClient({ url: config.auditUrl, token: config.internalToken, service: 'trading-service', logger }),
  auth: { jwksUrl: config.jwksUrl },
  metrics: createMetrics('trading-service'),
  readiness: {
    postgres: () => pool.query('SELECT 1'),
    ...(db ? { mongo: () => db.command({ ping: 1 }) } : {}),
  },
});

startServer({
  app,
  port: config.port,
  logger,
  onShutdown: async () => {
    market.stop();
    clearInterval(flushTimer);
    await ticks.flush();
    await Promise.allSettled([pool.end(), mongo?.close()]);
  },
});
