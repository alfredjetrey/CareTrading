---
name: caretrading-shared-security
description: Use when building or changing any Node.js service in CareTrading. Explains the shared security baseline (hardenApp, auth/RBAC, validation, threat guard, logging, metrics, audit) and how to use each piece correctly.
---

# @caretrading/shared: the security baseline

Every service gets the **same** protections from this package. If you change it, every service changes.

## Bootstrap order (copy this)
```js
const app = express();
hardenApp(app);                 // helmet, no-store, 16kb JSON, trust proxy hops, rejects $ / __proto__ keys
app.use(httpLogger(logger));    // JSON access log + X-Request-Id (UUID-validated)
app.use(metrics.middleware);    // RED metrics labelled by route template
app.use(guard.middleware);      // adaptive IP blocking on 4xx bursts
app.use(healthRouter(checks));  // /healthz, /readyz
// ... routes ...
app.use(notFoundHandler);
app.use(errorHandler(logger));  // uniform envelope, no internals leaked
```

## Modules
| Module | Use it for | Pitfalls |
|---|---|---|
| `auth.js` `createAuthMiddleware`, `requireRole` | Verify ES256 JWT (pinned alg / iss / aud / typ), RBAC | Always put `requireAuth` **before** `requireRole`. Roles: `admin`, `trader`, `auditor`. |
| `validate.js` | zod validation into `req.valid.{params,query,body}` | Use `.strict()`. Express 5 `req.query` is read-only, so read `req.valid.query`. |
| `errors.js` | `badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict`, `tooMany` | Messages are shown to clients, so keep them generic. |
| `security.js` | `hardenApp`, `requireInternalToken`, `safeEqual` | The internal token must be ≥ 32 chars. Compare secrets only with `safeEqual`. |
| `threatGuard.js` | `createThreatGuard`, `HONEYPOT_PATHS` | State is per instance; use Redis when scaled out. `block(ip, reason)` blocks immediately. |
| `logger.js` | pino with redaction | Never log request bodies. Add new secret field names to `REDACT_PATHS`. |
| `metrics.js` | Prometheus registry + `securityEvents` counter | Use bounded label values only (never user ids). |
| `audit.js` | `createAuditClient().record(event)` | Fire-and-forget. Flat metadata, no PII, ≤ 12 keys. |
| `config.js` | `env`, `envInt`, `envBool` | Required values throw in production (fail closed). |
| `server.js` | `startServer` with timeouts + graceful SIGTERM | `keepAliveTimeout` must exceed the ALB idle timeout. |

## Testing
`npx vitest run packages/shared --config vitest.workspace.config.js`. The tests include `alg=none` forgery, expired and wrong-issuer tokens, operator injection and the threat-guard block/unblock cycle.
