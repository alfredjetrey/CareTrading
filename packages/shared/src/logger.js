/**
 * Structured JSON logging (pino) with automatic redaction of secrets.
 *
 * Logs are shipped to stdout and collected by the platform (CloudWatch Logs on
 * AWS, Log Analytics on Azure, `docker logs` locally). Every log line carries
 * the service name and the request correlation id so a single user action can
 * be traced across all microservices.
 */
import { randomUUID } from 'node:crypto';
import pino from 'pino';
import pinoHttp from 'pino-http';

/** Paths that must never reach a log sink (credentials, tokens, cookies). */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-internal-token"]',
  'res.headers["set-cookie"]',
  'password',
  'newPassword',
  'currentPassword',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
];

/**
 * @param {string} service logical service name, e.g. "auth-service"
 * @returns {import('pino').Logger}
 */
export function createLogger(service) {
  return pino({
    name: service,
    level: process.env.LOG_LEVEL ?? 'info',
    base: { service, env: process.env.NODE_ENV ?? 'development' },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * HTTP access logging + correlation id.
 * Accepts an incoming X-Request-Id only if it is a well-formed UUID (prevents
 * log-injection), otherwise generates a fresh one, and echoes it back.
 *
 * @param {import('pino').Logger} logger
 */
export function httpLogger(logger) {
  return pinoHttp({
    logger,
    genReqId: (req, res) => {
      const incoming = req.headers['x-request-id'];
      const id = typeof incoming === 'string' && UUID_RE.test(incoming) ? incoming : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
    // Keep health/metrics probes out of the logs to reduce noise and cost.
    autoLogging: { ignore: (req) => ['/healthz', '/readyz', '/metrics'].includes(req.url ?? '') },
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    // Log only what we need: no bodies, no query strings with potential secrets.
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, url: req.url?.split('?')[0], remoteAddress: req.remoteAddress }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  });
}
