/**
 * Prometheus metrics (RED method: Rate, Errors, Duration).
 * Exposed on GET /metrics, which is reachable only on the private network
 * (the API gateway never proxies it to the internet).
 */
import client from 'prom-client';

/**
 * @param {string} service
 */
export function createMetrics(service) {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service });
  client.collectDefaultMetrics({ register: registry });

  const httpDuration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request latency in seconds',
    // Route *template* (not raw URL) keeps label cardinality bounded.
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });

  const securityEvents = new client.Counter({
    name: 'security_events_total',
    help: 'Security-relevant events (auth failures, blocks, honeypot hits, ...)',
    labelNames: ['type'],
    registers: [registry],
  });

  /** Express middleware recording request duration. */
  const middleware = (req, res, next) => {
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched';
      end({ method: req.method, route, status: String(res.statusCode) });
    });
    next();
  };

  /** GET /metrics handler. */
  const handler = async (_req, res) => {
    res.set('Content-Type', registry.contentType);
    res.end(await registry.metrics());
  };

  return { registry, middleware, handler, securityEvents };
}
