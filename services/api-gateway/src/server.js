/** api-gateway entry point. */
import { createLogger, createMetrics, startServer, env, envInt } from '@caretrading/shared';
import { createApp } from './app.js';

const logger = createLogger('api-gateway');
const config = {
  authUrl: env('AUTH_SERVICE_URL', { devDefault: 'http://localhost:4001' }),
  tradingUrl: env('TRADING_SERVICE_URL', { devDefault: 'http://localhost:4002' }),
  auditUrl: env('AUDIT_SERVICE_URL', { devDefault: 'http://localhost:4003' }),
  corsOrigins: env('CORS_ORIGINS', { devDefault: 'http://localhost:5173' })
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
};

const app = createApp({
  config,
  logger,
  auth: { jwksUrl: env('AUTH_JWKS_URL', { devDefault: `${config.authUrl}/.well-known/jwks.json` }) },
  metrics: createMetrics('api-gateway'),
});
startServer({ app, port: envInt('PORT', 8080), logger });
