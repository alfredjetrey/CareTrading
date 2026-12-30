/**
 * Liveness / readiness endpoints for container orchestrators
 * (ECS health checks, Kubernetes probes, Azure Container Apps probes).
 */
import { Router } from 'express';

/**
 * @param {Record<string, () => Promise<unknown>>} checks dependency checks for readiness
 */
export function healthRouter(checks = {}) {
  const router = Router();
  // Liveness: process is up. Never touches dependencies.
  router.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
  // Readiness: dependencies reachable. Returns only up/down - no internals.
  router.get('/readyz', async (_req, res) => {
    const results = {};
    let ok = true;
    for (const [name, check] of Object.entries(checks)) {
      try {
        await check();
        results[name] = 'up';
      } catch {
        results[name] = 'down';
        ok = false;
      }
    }
    res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'not_ready', checks: results });
  });
  return router;
}
