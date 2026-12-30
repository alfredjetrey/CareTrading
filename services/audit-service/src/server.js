/** audit-service entry point. */
import { MongoClient } from 'mongodb';
import { createLogger, createMetrics, startServer, env, envInt } from '@caretrading/shared';
import { createApp } from './app.js';
import { createAuditStore } from './store.js';

const logger = createLogger('audit-service');
const mongo = new MongoClient(env('MONGO_URL', { devDefault: 'mongodb://localhost:27017' }), {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 5_000,
  ...(process.env.MONGO_PASSWORD ? { auth: { username: process.env.MONGO_USERNAME, password: process.env.MONGO_PASSWORD } } : {}),
});
await mongo.connect();
const db = mongo.db(env('MONGO_DB', { devDefault: 'caretrading' }));

const app = createApp({
  logger,
  store: createAuditStore(db),
  hmacKey: env('AUDIT_HMAC_KEY'),
  internalToken: env('INTERNAL_SERVICE_TOKEN'),
  auth: { jwksUrl: env('AUTH_JWKS_URL', { devDefault: 'http://localhost:4001/.well-known/jwks.json' }) },
  metrics: createMetrics('audit-service'),
  readiness: { mongo: () => db.command({ ping: 1 }) },
});

startServer({ app, port: envInt('PORT', 4003), logger, onShutdown: () => mongo.close() });
