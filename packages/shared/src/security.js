/**
 * Baseline HTTP hardening applied to EVERY service (defense in depth: even
 * though only the gateway is reachable from outside, internal services are
 * hardened as if they were internet-facing - zero-trust networking).
 */
import express from 'express';
import helmet from 'helmet';
import { timingSafeEqual, createHash } from 'node:crypto';
import { badRequest, unauthorized } from './errors.js';
import { trustProxyHops } from './config.js';

/** Keys that enable prototype pollution or NoSQL operator injection. */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_DEPTH = 8;

/**
 * Recursively check a parsed JSON value for dangerous keys.
 * Rejects (does not silently strip) so attacks are visible in logs/metrics.
 * @param {unknown} value
 * @param {number} depth
 * @returns {string|null} offending key or null
 */
export function findDangerousKey(value, depth = 0) {
  if (depth > MAX_DEPTH) return '<max-depth>';
  if (value === null || typeof value !== 'object') return null;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key) || key.startsWith('$') || key.includes('\u0000')) return key;
    const nested = findDangerousKey(value[key], depth + 1);
    if (nested) return nested;
  }
  return null;
}

/** Middleware rejecting NoSQL-operator / prototype-pollution payloads. */
export function rejectDangerousPayloads(req, _res, next) {
  const bad = findDangerousKey(req.body) ?? findDangerousKey(req.query);
  if (bad) return next(badRequest('Request contains forbidden keys'));
  next();
}

/**
 * Apply the standard security baseline to an Express app.
 * @param {import('express').Express} app
 * @param {{ bodyLimit?: string }} [opts]
 */
export function hardenApp(app, opts = {}) {
  app.disable('x-powered-by'); // do not advertise the framework
  app.set('trust proxy', trustProxyHops());
  app.set('query parser', 'simple'); // no nested objects from query strings (?a[b]=c)
  app.use(
    helmet({
      // APIs return JSON only: lock the CSP down completely.
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use((_req, res, next) => {
    // API responses may contain personal/financial data: never cache.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // Strict JSON only, small body limit (mitigates DoS and large-payload fuzzing).
  app.use(express.json({ limit: opts.bodyLimit ?? '16kb', strict: true, type: 'application/json' }));
  app.use(rejectDangerousPayloads);
}

/**
 * Constant-time string comparison (prevents timing attacks on secrets).
 * Hashing first makes inputs equal length so length is not leaked either.
 */
export function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a)).digest();
  const hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Service-to-service authentication for /internal/* endpoints.
 * In AWS this is layered with security groups (network) and, optionally, mTLS
 * via App Mesh / VPC Lattice.
 * @param {string} expectedToken
 */
export function requireInternalToken(expectedToken) {
  if (!expectedToken || expectedToken.length < 32) {
    throw new Error('INTERNAL_SERVICE_TOKEN must be at least 32 characters');
  }
  return (req, _res, next) => {
    const presented = req.headers['x-internal-token'];
    if (typeof presented !== 'string' || !safeEqual(presented, expectedToken)) return next(unauthorized());
    next();
  };
}
