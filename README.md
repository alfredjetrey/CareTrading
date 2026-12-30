# Care Trading Inc. — International Trading Platform (Enterprise Demo)

A secure, production-style **demo** platform for an international import, export and distribution business (rice, agricultural commodities, recycled paper, consumer products, logistics and East African supply chain): a React front end, Node.js microservices, PostgreSQL and MongoDB, with deployment code for **AWS** (Terraform) and **Azure** (Bicep), plus **GitHub Actions** CI/CD.

> Demo scope: the products are fictional, market data is simulated, and every account is synthetic. Never load real personal, patient or financial data into this system.

## Business alignment: Care Trading Inc.

The platform models how **Care Trading Inc.** works: a Canadian international trading company that imports, exports and distributes agricultural commodities and consumer products worldwide.

| Company fact | Where the app reflects it |
|---|---|
| Headquarters: Toronto, Ontario. Founded 2016, 11–50 employees | Footer; CAD as the account currency |
| Warehouse in Mississauga, Ontario | `PALLT` warehouse space and the delivery point for consumer-product imports |
| Operations in Canada, the USA, India and Africa | Every product has a **trade lane** (origin → destination) on those routes |
| Business model: buy from international suppliers, import/export, sell wholesale, run supply chains | Traders buy and sell wholesale lots, freight capacity and supply-chain services |

### The six business areas

| Business area | What trades | Example products (fictional prices) | Unit |
|---|---|---|---|
| **Rice Trading** | Rice from India, Thailand, Vietnam and Pakistan | `BASMT` basmati (India → Toronto), `JASMN` jasmine (Thailand → Toronto), `VNRIC` (Vietnam → Mombasa), `PKIRI` parboiled (Pakistan → Dar es Salaam) | tonne |
| **Agricultural Trading** | Agricultural products for African markets | `WHEAT`, `CANOL` canola, `LENTL` lentils, `PEAS` yellow peas (Canada → East Africa) | tonne |
| **Paper Recycling** | Recovered paper and paper commodities | `OCC` cardboard, `ONP` newsprint, `SOP` office paper (Canada/USA → India), `KRAFT` liner board (India → Nairobi) | tonne |
| **Consumer Products** | Food, beverages and personal care, imported and distributed | `SPICE`, `MANGO` nectar, `COCOW` coconut water, `SOAP` (India/Thailand → Mississauga) | case |
| **International Logistics** | Shipping, warehousing, cargo and distribution | `CONTR` 40 ft India → Canada, `CNTMB` 20 ft Canada → Kenya, `DRAYG` port drayage, `PALLT` Mississauga warehouse | slot, container, pallet-week |
| **Africa Supply Chain** | Services for businesses in East Africa | `MBWHS` bonded warehousing Mombasa, `EACUS` customs clearance, `EADST` regional trucking, `LMDAR` last-mile Dar es Salaam | pallet-week, shipment, truckload, block |

Domain features:
- **Business-area filter and badges** on the live market; the order form groups products by business area and shows each product's trade lane.
- **Inventory by business area** on the dashboard.
- **Recycling impact:** recovered-paper products carry an indicative CO₂e-avoided factor per tonne (vs. virgin fibre), and the dashboard totals the CO₂e avoided by what you hold.
- **Food-import compliance:** food imported into Canada (rice for Toronto, packaged food and beverages) requires a **Safe Food for Canadians (SFC) licence** (`SFC_LICENCE`, issued by the CFIA). An order without it is rejected with `LICENCE_REQUIRED`. Admins grant and revoke licences on the Users page after verifying them; they can never license themselves (checked in the API and by a PostgreSQL row-level-security policy). Every grant and revoke is written to the audit trail. Exports to Africa and non-food products need no SFC licence.

The catalogue lives in `database/postgres/migrations/004_multi_sector_catalog.sql` and `005_company_business_alignment.sql`. To add a product, add a row in a new migration; the market feed picks up its reference price on start-up. Earlier demo products are retired (`active = false`), not deleted, because the order ledger refers to them.

> This is a demo: products, prices, accounts and orders are fictional, and it is not connected to any Care Trading Inc. production system.

---

## Table of contents
1. [Architecture](#architecture)
2. [Requirements coverage](#requirements-coverage)
3. [Quick start (local)](#quick-start-local)
4. [Repository layout](#repository-layout)
5. [Roles & authorization](#roles--authorization)
6. [Security (incl. AI-attack resistance)](#security)
7. [Testing](#testing)
8. [Logging & monitoring](#logging--monitoring)
9. [Deploying to AWS / Azure](#deploying)
10. [CI/CD](#cicd)
11. [Using another front-end framework](#using-another-front-end-framework)
12. [Known limitations / roadmap](#known-limitations--roadmap)

---

## Architecture

**Interactive diagram:** open [`frontend/public/architecture/index.html`](frontend/public/architecture/index.html) (also served at `/architecture/` by the app).
You can switch between **Public-facing** and **Intranet** modes and turn **external user access** on or off. Click any component to see its security controls and why it was chosen, or play a request trace such as a login, an order or a bot attack.

```
 Users ──► [Public] CloudFront+Shield ─► WAF ─► ALB ─┐
       ──► [Intranet] VPN/Direct Connect ─► WAF ─► internal ALB ─┤
       ──► [Intranet+external] AWS Verified Access (ZTNA) ───────┤
                                                                 ▼
             ┌──────────── private app subnets (no public IPs) ────────────┐
             │ web (nginx: SPA + /api) ─► api-gateway ─► auth-service ──┐  │
             │                                     ├──► trading-service ─┼──┼─► RDS PostgreSQL (RLS)
             │                                     └──► audit-service ───┼──┼─► DocumentDB / MongoDB
             └──────────────────────────────────────────────────────────────┘
   KMS · Secrets Manager · CloudWatch · GuardDuty · Security Hub · VPC endpoints · GitHub OIDC
```

| Service | Responsibility | Data store |
|---|---|---|
| `frontend` (React 19 + Vite + TS) | UI, served by hardened nginx that also proxies `/api` | – |
| `api-gateway` | Edge policy: JWT pre-check, rate limits, CORS, honeypots, threat guard, routing | – |
| `auth-service` | Register, login, ES256 JWT, rotating refresh tokens, user/role admin | PostgreSQL `auth` schema |
| `trading-service` | Simulated market feed, portfolio, order execution | PostgreSQL `trading` schema (RLS) + MongoDB time series |
| `audit-service` | Append-only, HMAC-signed audit trail | MongoDB `audit_events` |
| `database` | Checksummed SQL migrations, least-privilege roles, Mongo bootstrap | – |

## Requirements coverage

| # | Requirement | Where |
|---|---|---|
| 1 | User-friendly React UI, framework-agnostic API layer, optimized, commented | `frontend/` (lazy routes, React Query caching, `src/api` has no React imports) |
| 2 | Node.js back end, microservices, security, best practices | `services/*`, `packages/shared` |
| 3 | PostgreSQL + MongoDB, efficient SQL, secure DB | `database/` (RLS, least-privilege roles, keyset pagination, indexes, TLS) |
| 4 | AWS deploy + GitHub CI/CD, back end deployable to Azure or AWS | `deploy/aws/terraform`, `deploy/azure`, `.github/workflows` |
| 5 | README | this file |
| 6 | Tests | 45 back-end tests + 9 front-end tests (`npm test`) |
| 7 | Sign-in / registration, authentication, role-based authorization | `auth-service`, `packages/shared/src/auth.js`, `RequireAuth.tsx` |
| 10 | Logging & monitoring | pino JSON logs, Prometheus metrics, Grafana, alert rules, CloudWatch alarms |
| 11 | SKILL.md in important sections | `SKILL.md` (root), `packages/shared/`, `services/auth-service/`, `database/`, `deploy/`, `frontend/` |
| 12 | Enterprise ready | IaC, CI gates, SBOM, OIDC deploys, graceful shutdown, health probes, autoscaling |
| 14 | Interactive diagram with secure networking, intranet / public / external options | `frontend/public/architecture/` |
| 15 | Resistant to AI-driven attacks and penetration attempts | [`docs/SECURITY.md`](docs/SECURITY.md) and [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) |

## Quick start (local)

Prerequisites: Node.js ≥ 20.19 (22/24 LTS recommended), Docker Desktop.

```powershell
npm install
```
```powershell
npm run setup
```
```powershell
docker compose up --build
```

- App: http://localhost:8080
- Grafana: http://127.0.0.1:3000 (user `admin`; the password is `GRAFANA_ADMIN_PASSWORD` in `.env`)
- Demo users: `admin.demo`, `trader.demo`, `auditor.demo`. The password is `DEMO_USER_PASSWORD` in `.env`.

`npm run setup` creates `.env` with fresh random secrets (DB passwords, JWT signing key, HMAC key, internal token). The file is git-ignored.

**Behind a corporate proxy (TLS inspection, e.g. Zscaler)?** If the build fails with `server certificate not trusted`, export the CA certificates Windows trusts and build again:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/export-corporate-ca.ps1
```

This writes `certs/extra-ca.pem` (git- and docker-ignored). Compose passes it to the build as a BuildKit **secret**: `apk` and `npm ci` trust it only while they run, and it is never stored in an image. Certificate checking stays on. `npm run setup` creates an empty file, which means no extra CAs.

**Front-end hot reload:** keep the compose stack running and start `npm run dev -w frontend`, then open http://localhost:5173. Vite proxies `/api` to http://localhost:8080 (the web container), which forwards the calls to the gateway.

## Repository layout

```
├─ frontend/                 React app, nginx config, interactive architecture diagram
├─ packages/shared/          Security baseline used by every service (logging, auth, validation, ...)
├─ services/
│  ├─ api-gateway/
│  ├─ auth-service/
│  ├─ trading-service/
│  └─ audit-service/
├─ database/                 SQL migrations + Mongo bootstrap (one-shot job)
├─ infra/monitoring/         Prometheus, alert rules, Grafana dashboards
├─ deploy/aws/terraform/     VPC, WAF, ECS Fargate, RDS, DocumentDB, CloudFront / Verified Access
├─ deploy/azure/             Container Apps, PostgreSQL Flexible, Cosmos DB (Mongo), Key Vault
├─ .github/                  CI, CodeQL, deploy workflows, Dependabot, CODEOWNERS
├─ docs/                     Security, threat model, OpenAPI
├─ Dockerfile.service        One hardened image recipe for all Node workspaces
└─ docker-compose.yml        Segmented, hardened local stack
```

## Single sign-on (OpenID Connect)

Optional sign-in through a company identity provider (Microsoft Entra ID, Okta, Keycloak, ...), alongside password accounts. `auth-service` runs the Authorization Code flow with PKCE and verifies the ID token (issuer, audience, signature, expiry, nonce); the browser never holds a provider token.

**Try it locally with Keycloak** (development only; test users `sso.admin`, `sso.trader`, `sso.auditor`, password = `DEMO_USER_PASSWORD`):

```powershell
npm run setup:sso
```
```powershell
docker compose --profile sso up -d
```

Keycloak takes about a minute to start the first time; a sign-in tried before then shows "did not complete".

**Use a real provider:** register a web application with redirect URI `https://<your-domain>/api/auth/sso/callback`, create three app roles (`CareTrading.Admin`, `CareTrading.Trader`, `CareTrading.Auditor`), then set:

| Setting | Meaning |
|---|---|
| `SSO_ENABLED` | `true` to switch on |
| `OIDC_ISSUER` | e.g. `https://login.microsoftonline.com/<tenant-id>/v2.0` |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | from the app registration (secret optional with PKCE) |
| `OIDC_REDIRECT_URI` | the callback URL above |
| `OIDC_ROLE_CLAIM` | claim listing roles (default `roles`; dot paths allowed) |
| `SSO_ROLE_ADMIN` / `_TRADER` / `_AUDITOR` | role values, if yours differ |
| `SSO_REQUIRE_MFA` | `true` to require `mfa` in the token's `amr` claim (check your provider sends it) |
| `SSO_SESSION_HOURS` | maximum session age (default 8) |

Behaviour: users are created on first sign-in; anyone without a mapped role is refused; role changes come from the provider; SSO accounts have no password and are never merged with local accounts. No e-mail address is stored. In the cloud use the `app_sso_*` Terraform variables or the `sso*` Bicep parameters. If a TLS-inspecting proxy sits between `auth-service` and the provider, give the service the proxy CA with `NODE_EXTRA_CA_CERTS`.

## Roles & authorization

| Capability | trader | auditor | admin |
|---|:-:|:-:|:-:|
| View live quotes | ✅ | ✅ | ✅ |
| Portfolio, place orders, own order history | ✅ | – | – |
| View **all** orders (oversight) | – | ✅ | ✅ |
| View audit trail | – | ✅ | ✅ |
| Manage users / roles / account status | – | – | ✅ |

- Self-registration always creates a `trader` account. The role is never taken from the client.
- RBAC is enforced at the gateway, enforced again in every service, and backed by PostgreSQL row-level security. The UI only hides links; hiding a link is not a security control.
- Admins cannot change their own role or status. A role change or account disable revokes all of that user's sessions.

## Security

See [`docs/SECURITY.md`](docs/SECURITY.md) for the full control catalogue and the OWASP Top 10, OWASP API Top 10 and AI-threat mapping. See [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) for the STRIDE threat model.

Highlights:
- **Identity:** ES256 JWTs (10 min) kept in memory only. The refresh token is opaque, sits in an HttpOnly + Secure + SameSite=Strict cookie, rotates on every use, and any reuse revokes the whole token family. Passwords use scrypt with OWASP parameters. Account lockout, timing-safe checks and identical error messages prevent account enumeration.
- **Application:** every schema is a strict zod schema (unknown fields are rejected). NoSQL-operator and prototype-pollution payloads are rejected. Execution prices are set by the server. Orders require idempotency keys. The front end runs under a strict CSP. A custom header protects against CSRF.
- **AI and bot resistance:** WAF Bot Control (ML) and Account Takeover Prevention, rate limits at four layers, an adaptive threat guard, honeypot URLs and a honeypot form field, and uniform errors that give fuzzers no signal.
- **Data:** each service owns its own schema with least-privilege roles. Row-level security, an insert-only order ledger, TLS everywhere and KMS encryption protect the data. The audit trail is append-only and HMAC-signed.
- **Platform:** containers run as non-root with read-only filesystems and no capabilities. Networks are segmented. Secrets never live in code, images or Terraform state. Deploys use OIDC, never static cloud keys.

## Testing

```powershell
npm test
```
```powershell
npm run test:coverage
```
```powershell
npm run lint
```

Back-end tests use `vitest` + `supertest` with in-memory repositories (no database needed). They cover authentication, RBAC, token rotation and reuse detection, lockout, the honeypot, operator injection, client price tampering, idempotency, JWT forgery (`alg=none`, wrong issuer or type, expired tokens), audit tamper detection, CORS, honeypot blocking and body-size limits. Front-end tests cover the API client (refresh-and-retry, no web-storage tokens), the route guard and registration validation.

## Logging & monitoring

- **Logs:** structured JSON (pino) on stdout. Every line carries a `service` name and a request id that is propagated across services. Authorization headers, cookies, passwords and tokens are redacted.
- **Metrics:** `/metrics` (Prometheus) on each service, reachable only on the private network. It exposes RED metrics and `security_events_total{type}`.
- **Dashboards & alerts:** Grafana dashboard plus Prometheus alert rules (`infra/monitoring`) for service down, 5xx rate, p95 latency, credential stuffing, refresh-token reuse, honeypot hits and audit tampering. In AWS the same signals are CloudWatch metric filters and alarms that notify an SNS topic, plus GuardDuty findings.
- **Health:** `/healthz` (liveness) and `/readyz` (dependency readiness) for ECS and Container Apps probes.

## Deploying

See [`deploy/SKILL.md`](deploy/SKILL.md).

- **AWS:** `deploy/aws/terraform`. The `exposure` variable (`public` | `intranet`) and the `allow_external_users` flag select the edge design shown in the diagram.
- **Azure:** `deploy/azure/main.bicep` maps the same containers to Container Apps, PostgreSQL Flexible Server, Cosmos DB for MongoDB and Key Vault.

## CI/CD

| Workflow | Trigger | What it does |
|---|---|---|
| `ci.yml` | PR, push to main | lint, tests + coverage, build, `npm audit`, gitleaks, Terraform validate, Trivy IaC + image scans, SBOM |
| `codeql.yml` | PR, push, weekly | CodeQL `security-extended` SAST |
| `deploy-aws.yml` | after CI on main / manual | OIDC → build arm64 images → ECR → `terraform apply` → migration task → wait for stable services |
| `deploy-azure.yml` | manual | OIDC → ACR → Bicep deployment |

Production deploys go through the GitHub `prod` environment, which should be configured with required reviewers.

## Using another front-end framework

The REST contract is documented in [`docs/openapi.yaml`](docs/openapi.yaml). `frontend/src/api/client.ts` and `endpoints.ts` contain no React code, so an Angular or Vue app can copy them unchanged and only rebuild the views. Keep three rules in any framework:
1. Keep the access token in memory only.
2. Send `X-Requested-With: caretrading` on every request.
3. Call `POST /api/auth/refresh` with `credentials: 'same-origin'` to restore the session.

## Known limitations / roadmap

- **MFA:** enforced by your identity provider for SSO users; local password accounts have no second factor.
- **SSO sign-out and deprovisioning:** signing out ends the CareTrading session only, not the provider session. A user removed at the provider keeps access until the SSO session limit (`SSO_SESSION_HOURS`, default 8, counted from their latest sign-in). Disabling them on the Users page is immediate (within the 10-minute access token).
- **Shared rate-limit and threat-guard state:** this state is kept per instance. For several replicas, move it to Redis or ElastiCache (the interface is ready). AWS WAF already enforces cluster-wide limits.
- **Breached-password checks:** a small blocklist is used. A production system should query a k-anonymity breach API.
- **Validation:** the Terraform and Bicep code is a reference design. It has not been applied to a real account. Run `terraform validate` and plan in a sandbox first. The Azure template creates the Front Door WAF policy, but you still need to attach it to a Front Door profile and route.
- **Local stack:** `docker compose up` could not be exercised here because Docker Desktop was not running. The compose file passes `docker compose config` validation.
