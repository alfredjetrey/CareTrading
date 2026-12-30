/**
 * Tamper evidence for audit records.
 *
 * Each record carries an HMAC-SHA256 over its canonical content, keyed with a
 * secret that only audit-service holds. Anyone who edits a record directly in
 * the database (even a DBA) cannot produce a valid HMAC, so the change is
 * detected on read. Combined with the append-only Mongo role (insert + find,
 * no update/remove) and, in AWS, a nightly export to S3 Object Lock (WORM),
 * this gives a defensible audit trail.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const FIELDS = ['ts', 'type', 'outcome', 'service', 'actorId', 'actorRole', 'target', 'requestId', 'metadata'];

/** Deterministic serialisation (stable key order, dates as ISO). */
export function canonical(event) {
  const pick = {};
  for (const f of FIELDS) {
    const v = event[f];
    pick[f] = v instanceof Date ? v.toISOString() : v ?? null;
  }
  if (pick.metadata && typeof pick.metadata === 'object') {
    pick.metadata = Object.fromEntries(Object.entries(pick.metadata).sort(([a], [b]) => a.localeCompare(b)));
  }
  return JSON.stringify(pick);
}

/** @param {string} key @param {object} event */
export const sign = (key, event) => createHmac('sha256', key).update(canonical(event)).digest('hex');

/** @param {string} key @param {object} event */
export function verify(key, event) {
  if (typeof event.hmac !== 'string' || event.hmac.length !== 64) return false;
  return timingSafeEqual(Buffer.from(sign(key, event), 'hex'), Buffer.from(event.hmac, 'hex'));
}
