/**
 * @caretrading/shared
 * -------------------
 * One import surface for the cross-cutting concerns every microservice needs:
 * config, logging, metrics, error handling, security hardening, authN/authZ,
 * validation, auditing and graceful shutdown. Keeping these in one audited
 * package guarantees every service applies the SAME security baseline.
 */
export * from './config.js';
export * from './logger.js';
export * from './metrics.js';
export * from './errors.js';
export * from './security.js';
export * from './threatGuard.js';
export * from './auth.js';
export * from './validate.js';
export * from './audit.js';
export * from './health.js';
export * from './server.js';
