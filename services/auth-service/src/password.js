/**
 * Password hashing with scrypt (memory-hard, built into Node - no native
 * add-on supply-chain risk). Parameters follow the OWASP Password Storage
 * Cheat Sheet: N=2^17, r=8, p=1. Encoded format is self-describing so cost
 * can be raised later and old hashes transparently upgraded on login.
 *
 *   scrypt$<N>$<r>$<p>$<salt b64>$<hash b64>
 */
import { scrypt as scryptCb, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const KEY_LEN = 64;
const DEFAULT_N = Number(process.env.SCRYPT_COST ?? 131072);
const R = 8;
const P = 1;

/** @param {number} n */
const maxmem = (n) => 128 * n * R * 2;

/** @param {string} password */
export async function hashPassword(password, n = DEFAULT_N) {
  const salt = randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, KEY_LEN, { N: n, r: R, p: P, maxmem: maxmem(n) });
  return `scrypt$${n}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

/**
 * @param {string} password
 * @param {string} encoded
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(password, encoded) {
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [n, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  const actual = await scrypt(password.normalize('NFKC'), salt, expected.length, { N: n, r, p, maxmem: 128 * n * r * 2 });
  return timingSafeEqual(actual, expected);
}

/** True when the stored hash uses weaker parameters than current policy. */
export const needsRehash = (encoded) => Number(encoded.split('$')[1]) < DEFAULT_N;

/**
 * A pre-computed hash used when the username does not exist, so the response
 * time is the same as for a real user (prevents username enumeration by timing).
 */
let dummyHash;
export async function dummyVerify(password) {
  dummyHash ??= await hashPassword('caretrading-dummy-password-for-timing');
  await verifyPassword(password, dummyHash);
  return false;
}

/** Top breached / guessable passwords (subset; production would use a k-anonymity breach API). */
const COMMON = new Set([
  'password1234', 'password12345', 'qwertyuiop12', '123456789012', 'letmein12345',
  'welcome12345', 'iloveyou1234', 'administrator', 'caretrading123', 'changeme1234',
]);

/**
 * NIST SP 800-63B aligned policy: length + blocklist, no arbitrary
 * composition rules (they push users towards predictable patterns).
 * @returns {string|null} error message or null when acceptable
 */
export function checkPasswordPolicy(password, username) {
  if (password.length < 12) return 'Password must be at least 12 characters';
  if (password.length > 128) return 'Password must be at most 128 characters';
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'Password is too common';
  if (username && lower.includes(username.toLowerCase())) return 'Password must not contain your username';
  if (/^(.)\1+$/.test(password)) return 'Password is too weak';
  return null;
}
