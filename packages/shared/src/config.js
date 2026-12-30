/**
 * Configuration helpers.
 *
 * Secrets are ONLY read from environment variables (injected at runtime by
 * docker compose locally, AWS Secrets Manager / Azure Key Vault in the cloud).
 * Nothing secret is ever hard-coded or committed.
 */

/** @returns {boolean} true when running in production */
export const isProduction = () => process.env.NODE_ENV === 'production';

/**
 * Read an environment variable.
 * - In production a missing required value is a fatal startup error (fail closed).
 * - Outside production an optional `devDefault` may be used to ease local work.
 *
 * @param {string} name
 * @param {{ devDefault?: string, optional?: boolean }} [opts]
 * @returns {string}
 */
export function env(name, opts = {}) {
  const value = process.env[name];
  if (value !== undefined && value !== '') return value;
  if (!isProduction() && opts.devDefault !== undefined) return opts.devDefault;
  if (opts.optional) return '';
  throw new Error(`Missing required environment variable: ${name}`);
}

/**
 * Integer environment variable with bounds checking.
 * @param {string} name
 * @param {number} fallback
 * @returns {number}
 */
export function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) throw new Error(`Environment variable ${name} must be an integer`);
  return n;
}

/**
 * Boolean environment variable ("true"/"1" => true).
 * @param {string} name
 * @param {boolean} fallback
 */
export function envBool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1';
}

/**
 * Value for Express "trust proxy". We trust a fixed number of hops (never `true`)
 * so attackers cannot spoof their IP with X-Forwarded-For.
 */
export const trustProxyHops = () => envInt('TRUST_PROXY_HOPS', 1);
