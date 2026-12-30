/**
 * Adaptive threat guard - lightweight in-process intrusion prevention.
 *
 * WHY: AI-driven attack tooling (automated recon, fuzzers, credential-stuffing
 * bots) produces a characteristic burst of 4xx responses as it probes. We score
 * each client IP on suspicious outcomes and temporarily block offenders.
 * Honeypot hits (requests to decoy URLs no legitimate user would ever call)
 * block immediately.
 *
 * This complements - it does not replace - the edge controls (AWS WAF with Bot
 * Control + rate-based rules, Azure Front Door WAF). For multi-instance
 * deployments the state should move to Redis/ElastiCache; the interface here
 * is deliberately tiny so that swap is trivial.
 */
import { tooMany } from './errors.js';

const SCORES = { 400: 1, 401: 2, 403: 3, 404: 1, 405: 1, 413: 3, 422: 1, 429: 1 };

/**
 * @param {{
 *   logger: import('pino').Logger,
 *   securityEvents?: import('prom-client').Counter,
 *   threshold?: number, windowMs?: number, blockMs?: number, maxEntries?: number,
 *   now?: () => number
 * }} opts
 */
export function createThreatGuard(opts) {
  const {
    logger,
    securityEvents,
    threshold = 40,
    windowMs = 60_000,
    blockMs = 15 * 60_000,
    maxEntries = 50_000,
    now = Date.now,
  } = opts;

  /** @type {Map<string, { score: number, windowStart: number, blockedUntil: number }>} */
  const state = new Map();

  const entry = (ip) => {
    let e = state.get(ip);
    if (!e) {
      // Bound memory: evict the oldest entry (Map preserves insertion order).
      if (state.size >= maxEntries) state.delete(state.keys().next().value);
      e = { score: 0, windowStart: now(), blockedUntil: 0 };
      state.set(ip, e);
    }
    if (now() - e.windowStart > windowMs) {
      e.score = 0;
      e.windowStart = now();
    }
    return e;
  };

  /** Immediately block an IP (e.g. honeypot hit). */
  const block = (ip, reason) => {
    const e = entry(ip);
    e.blockedUntil = now() + blockMs;
    securityEvents?.inc({ type: `block_${reason}` });
    logger.warn({ securityEvent: 'ip_blocked', ip, reason, blockMs }, 'Client blocked by threat guard');
  };

  const isBlocked = (ip) => (state.get(ip)?.blockedUntil ?? 0) > now();

  /** Express middleware. */
  const middleware = (req, res, next) => {
    const ip = req.ip ?? 'unknown';
    if (isBlocked(ip)) {
      securityEvents?.inc({ type: 'blocked_request' });
      return next(tooMany());
    }
    res.on('finish', () => {
      const add = SCORES[res.statusCode];
      if (!add) return;
      const e = entry(ip);
      e.score += add;
      if (e.score >= threshold && e.blockedUntil <= now()) block(ip, 'suspicious_activity');
    });
    next();
  };

  return { middleware, block, isBlocked, _state: state };
}

/** Decoy paths commonly probed by automated scanners and AI recon agents. */
export const HONEYPOT_PATHS = [
  '/.env',
  '/.git/config',
  '/wp-admin',
  '/wp-login.php',
  '/phpmyadmin',
  '/actuator/env',
  '/server-status',
  '/api/admin/backup',
  '/api/v1/debug',
  '/api/internal/keys',
  '/graphql/console',
];
