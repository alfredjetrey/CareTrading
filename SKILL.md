---
name: caretrading-overview
description: How to work in the CareTrading monorepo safely - layout, commands, the security baseline every change must keep, and where each concern lives. Read first before changing anything.
---

# CareTrading: working in this repository

## Map
| Concern | Location | Its own SKILL.md |
|---|---|---|
| Shared security baseline (auth, validation, logging, threat guard) | `packages/shared` | yes |
| Identity, tokens, RBAC administration | `services/auth-service` | yes |
| Multi-sector trading (catalogue, orders, licences) | `services/trading-service` | yes |
| Audit trail | `services/audit-service` | – |
| Edge routing / policies | `services/api-gateway` | – |
| Schemas, migrations, DB security | `database` | yes |
| UI | `frontend` | yes |
| Cloud + CI/CD | `deploy`, `.github` | yes (`deploy/SKILL.md`) |

## Everyday commands
- `npm install` installs every workspace.
- `npm test` runs back-end and front-end tests. `npm run lint` lints everything.
- `npm run setup && docker compose up --build` runs the full local stack on :8080.

## Non-negotiable rules for any change
1. **New endpoint:** `requireAuth` + `requireRole(...)` + a `validate({ ... })` with `.strict()` zod schemas. Read inputs from `req.valid`, never from raw `req.body` or `req.query`.
2. **Never trust the client** for identity, role, price, owner id or timestamps.
3. **SQL:** parameterised only. User-scoped trading queries must run inside `withUserTx` so row-level security applies.
4. **Errors:** throw `AppError` helpers. Never return internal messages.
5. **Logging:** no secrets, tokens or personal data. Security-relevant actions call `audit.record(...)`.
6. **Secrets:** environment variables only. Add placeholders to `.env.example` and real values to `scripts/generate-env.mjs` and Terraform `data.tf`.
7. **Data:** synthetic test data only. Never paste real customer or patient data into code, tests, logs or prompts.
8. **Tests:** add a test for the happy path **and** for the abuse case (wrong role, bad input, replay).

## Adding a microservice (checklist)
- [ ] Create the workspace under `services/<name>` with the `createApp(deps)` factory + `server.js` pattern.
- [ ] Call `hardenApp`, `httpLogger`, `metrics`, `createThreatGuard`, `healthRouter`, then `notFoundHandler` + `errorHandler`.
- [ ] Add the gateway proxy route and a JWT pre-check in `services/api-gateway/src/app.js`.
- [ ] Add the service to `docker-compose.yml` (hardening anchors, correct networks) and to `infra/monitoring/prometheus.yml`.
- [ ] Add a Terraform entry in `local.services` (`deploy/aws/terraform/compute.tf`), the CI matrix and the deploy workflows.
- [ ] Add its own DB role or schema; never reuse another service's credentials.
