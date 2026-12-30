/**
 * HTTP server bootstrap with timeouts (slowloris protection) and graceful
 * shutdown (zero-downtime rolling deploys on ECS / Container Apps).
 */

/**
 * @param {{ app: import('express').Express, port: number, logger: import('pino').Logger, onShutdown?: () => Promise<void> }} opts
 */
export function startServer({ app, port, logger, onShutdown }) {
  const server = app.listen(port, () => logger.info({ port }, 'service listening'));
  server.headersTimeout = 10_000; // max time to receive headers
  server.requestTimeout = 30_000; // max time for the whole request
  server.keepAliveTimeout = 65_000; // > ALB idle timeout (60s) to avoid 502s

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down gracefully');
    server.close(async () => {
      try {
        await onShutdown?.();
      } finally {
        process.exit(0);
      }
    });
    // Force exit if connections do not drain in time.
    setTimeout(() => process.exit(1), 25_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => logger.error({ err: reason }, 'unhandled rejection'));
  return server;
}
