# CareTrading security design

This document lists every security control, explains why each one is there, and maps the controls to OWASP and to AI-driven attack techniques.

## 1. Principles
- **Defense in depth:** the edge, network, gateway, service, database and detection layers each stop an attack on their own. An attacker has to defeat all of them.
- **Zero trust:** every service verifies the JWT itself. Nothing trusts a request because it comes from the internal network.
- **Least privilege:** each service has its own DB schema and role, Mongo roles are custom, the ECS task role has no permissions, and secrets are scoped per service.
- **Fail closed:** missing secrets stop startup in production, roles are denied by default, and unknown fields are rejected.
- **Privacy by design (PIPEDA / PIPA):** usernames are used instead of e-mail addresses, no personal data is logged, demo data is synthetic, and data stays in a Canadian region (`ca-central-1` / `canadacentral`).

## 2. Control catalogue

| Layer | Control | Implementation |
|---|---|---|
| Edge | DDoS, TLS | CloudFront + Shield Standard, TLSv1.2_2021+, ALB TLS 1.3 policy |
| Edge | WAF | AWS managed Common, KnownBadInputs, SQLi, IP reputation and Anonymous IP rule groups |
| Edge | Bots / AI agents | WAF **Bot Control (targeted, ML)**, **Account Takeover Prevention** on `/api/auth/login` |
| Edge | Rate limiting | WAF: 100 req / 5 min / IP on `/api/auth/*`, 2000 overall; nginx 20 r/s; gateway 300/min and 10/min on auth; 30 orders/min per user |
| Edge | Origin protection | ALB SG allows only the CloudFront prefix list, and WAF blocks requests without the secret `X-Origin-Verify` header |
| Network | Segmentation | Public / private-app / isolated-data subnets; SG chain ALB → web → gateway → services → DB; Docker networks `internal: true` |
| Network | Egress control | No public IPs; VPC endpoints for AWS APIs; app SGs egress only inside the VPC |
| Identity | Passwords | scrypt N=2^17 r=8 p=1, NFKC normalised, NIST 800-63B policy (length + blocklist), transparent rehash |
| Identity | Tokens | ES256 JWT, 10 min, `typ=at+jwt`, issuer / audience / algorithm pinned, JWKS public key only |
| Identity | Sessions | Opaque 256-bit refresh token, SHA-256 hashed at rest, HttpOnly / Secure / SameSite=Strict, path `/api/auth`, rotation + reuse detection |
| Identity | Brute force | Lockout after 5 failures for 15 min, identical errors, dummy hash verification for unknown users (no timing oracle) |
| AuthZ | RBAC | `requireRole` at the gateway and in each service; Postgres RLS; admins cannot modify themselves; sessions revoked on a role change |
| Input | Validation | zod `.strict()` on body, query and params; regexes for ids and symbols; numeric bounds; 16 KB body limit; `simple` query parser |
| Input | Injection | Parameterised SQL only; `$` / `__proto__` keys rejected; Mongo filters built from validated primitives; `--disable-proto=throw` |
| Business logic | Tampering | Server-side price; idempotency key; atomic `UPDATE ... WHERE balance >= cost`; ledger is insert-only |
| Browser | XSS / clickjacking | Strict CSP (no inline script or style), React auto-escaping, `dangerouslySetInnerHTML` banned by lint, frame-ancestors none |
| Browser | CSRF | SameSite=Strict + mandatory `X-Requested-With` header + same-origin API |
| Browser | Token theft | Access token in memory only (never localStorage), no source maps in production |
| Errors | Information leakage | Uniform error envelope, no stack traces, `x-powered-by` removed, `server_tokens off` |
| Data | Encryption | KMS at rest (RDS, DocumentDB, logs, ECR, secrets); TLS in transit with CA verification |
| Data | Database hardening | `rds.force_ssl`, SCRAM, statement / idle timeouts, pgaudit, no DDL for app roles, schema per service |
| Audit | Integrity | HMAC-SHA256 per record, append-only Mongo role, server-assigned timestamps, tamper flag + alert |
| Secrets | Management | Secrets Manager / Key Vault; Terraform ephemeral resources + write-only attributes (never in state); `.env` generated locally |
| Runtime | Containers | Non-root, read-only rootfs, `cap_drop: ALL`, no-new-privileges, no ECS Exec, npm removed from runtime image |
| Detection | Monitoring | Security metrics + alarms, GuardDuty (runtime, RDS logins), Security Hub FSBP, VPC flow logs, WAF logs |
| Supply chain | CI | npm audit, gitleaks, CodeQL, Trivy (image + IaC), SBOM, Dependabot, CODEOWNERS, immutable tags, OIDC |

## 3. Resisting AI-driven attacks and penetration testing

AI tooling makes reconnaissance, fuzzing, credential stuffing and logic-abuse attacks fast, cheap and adaptive. The design answers each technique with automatic controls at more than one layer:

| AI / automated technique | How CareTrading resists it |
|---|---|
| Autonomous recon agents probing for admin panels, `.env`, `.git`, actuator endpoints | **Honeypot paths** at the gateway block the IP on the first hit and raise an alert. Internal endpoints (`/internal`, JWKS, `/metrics`) are never routable from the edge. Hidden files are denied by nginx. |
| LLM-generated payload fuzzing (SQLi, NoSQLi, prototype pollution, mass assignment) | Strict schemas **reject** unknown or extra fields. Parameterised SQL. `$` and `__proto__` keys are rejected. Node runs with `--disable-proto=throw`. WAF SQLi and KnownBadInputs rules. |
| Learning from error messages (adaptive probing) | One generic error envelope. Validation errors never echo the input. Login failures look identical whether the user is unknown, locked or disabled, and take the same time. |
| Credential stuffing / password spraying at scale | WAF **ATP** (compromised-credential checks), Bot Control, per-IP limits at four layers, account lockout, scrypt cost, and alerts on failure spikes. |
| Distributed bots rotating IPs | Per-**user** order limits, account lockout (which does not depend on IP), Bot Control browser fingerprinting, anonymous-IP list. |
| Form-filling bots on registration | Hidden **honeypot field**: the request gets a fake success response and the source is blocked. |
| Session hijacking / token replay | Short-lived access tokens, refresh rotation with **reuse detection** that revokes the family, HttpOnly cookies, CSP against XSS. |
| JWT attacks (alg=none, key confusion, forged role) | Algorithm, issuer, audience and `typ` are pinned. Asymmetric keys: services hold only the public key. The role must be in an allow-list. |
| Business-logic abuse (price manipulation, double spend, race conditions) | Server-side pricing, idempotency keys, row locks + conditional updates in one transaction, DB CHECK constraints, insert-only ledger. |
| Horizontal privilege escalation (IDOR) | Ids are never taken from the client for owned resources. **Row-level security** in Postgres enforces ownership even if the code has a bug. |
| Lateral movement after a foothold | SG chaining, internal Docker networks, no egress to the internet, task role with no permissions, read-only containers, GuardDuty runtime monitoring. |
| Covering tracks | HMAC-signed, append-only audit records, logs shipped off-host immediately, CloudTrail / WAF / flow logs. |
| Prompt injection / LLM abuse | The application deliberately contains **no LLM feature**, so there is no prompt-injection surface. If one is added, follow the OWASP Top 10 for LLM Applications: isolate it as its own service, give tools least privilege, never pass the model's output to SQL, shell or HTML, filter input and output, add per-user quotas, and log each model call to the audit trail. |

### Recommended ongoing validation
- Run an authenticated DAST scan (OWASP ZAP) against staging in CI. Add a nightly ZAP baseline job.
- Commission an annual third-party penetration test and red team exercise covering AI-assisted techniques.
- Run a bug bounty / responsible disclosure programme (`/.well-known/security.txt`).
- Run the security unit tests on every change. They encode several of the attacks listed above.

## 4. OWASP Top 10 (2021) mapping

| OWASP | Primary controls |
|---|---|
| A01 Broken access control | RBAC at gateway + service, RLS, deny by default, self-modification blocked |
| A02 Cryptographic failures | TLS 1.2/1.3 everywhere, KMS, scrypt, ES256, hashed refresh tokens |
| A03 Injection | Parameterised SQL, operator / prototype key rejection, strict schemas, CSP |
| A04 Insecure design | Threat model, idempotency, server pricing, immutable ledger |
| A05 Security misconfiguration | IaC, hardened headers, Trivy IaC scan, Security Hub |
| A06 Vulnerable components | npm audit gate, Dependabot, Trivy, SBOM |
| A07 Identification & authentication failures | Lockout, rotation + reuse detection, NIST password policy, short tokens |
| A08 Software & data integrity failures | CodeQL, signed provenance, immutable images, HMAC audit, migration checksums |
| A09 Logging & monitoring failures | Structured logs, audit trail, alarms, GuardDuty |
| A10 SSRF | Services never fetch user-supplied URLs; no egress to the internet |

## 5. Reporting a vulnerability
See the root [`SECURITY.md`](../SECURITY.md).
