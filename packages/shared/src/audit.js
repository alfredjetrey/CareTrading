/**
 * Audit client - sends security/business events to audit-service.
 *
 * Fire-and-forget with a short timeout so auditing never blocks or breaks the
 * user flow; failures are logged locally (and still land in CloudWatch), so
 * there is always a second copy of the trail.
 */

/**
 * @typedef {object} AuditEvent
 * @property {string} type        e.g. "auth.login.success", "order.placed"
 * @property {'success'|'failure'|'denied'} outcome
 * @property {string} [actorId]
 * @property {string} [actorRole]
 * @property {string} [target]
 * @property {string} [requestId]
 * @property {Record<string, string|number|boolean|null>} [metadata] - NO PII / secrets
 */

/**
 * @param {{ url?: string, token?: string, service: string, logger: import('pino').Logger }} opts
 */
export function createAuditClient({ url, token, service, logger }) {
  /** @param {AuditEvent} event */
  const record = (event) => {
    const payload = { ...event, service };
    logger.info({ audit: payload }, 'audit');
    if (!url) return Promise.resolve();
    return fetch(`${url}/internal/audit-events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': token ?? '' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2000),
    })
      .then((r) => {
        if (!r.ok) logger.error({ status: r.status }, 'audit-service rejected event');
      })
      .catch((err) => logger.error({ err: err.message }, 'audit-service unreachable'));
  };
  return { record };
}
