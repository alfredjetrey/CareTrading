# Threat model (STRIDE)

**Assets:** user credentials and sessions, account balances and holdings, the order ledger, the audit trail, signing keys and secrets.

**Trust boundaries:**
1. Internet / corporate network → edge (CloudFront / VPN / Verified Access)
2. Edge → ALB / web tier
3. Web tier → API gateway
4. Gateway → microservices
5. Microservices → databases
6. CI/CD → cloud account

| STRIDE | Threat | Boundary | Mitigation | Residual risk |
|---|---|---|---|---|
| **S**poofing | Stolen password used to log in | 1–4 | ATP, lockout, rate limits, alerts; *add MFA via IdP* | Medium until MFA is enabled |
| Spoofing | Forged JWT | 3–4 | ES256 with pinned alg / iss / aud / typ; private key only in auth-service | Low |
| Spoofing | Service impersonation on `/internal` | 4 | Internal token (constant-time compare) + SG isolation | Low (mTLS would make it lower) |
| **T**ampering | Client changes the order price | 3–4 | No price field accepted; server-side quote | Low |
| Tampering | Audit record edited in the DB | 5 | HMAC + append-only role + off-host logs | Low |
| Tampering | Migration file altered after release | 6 | SHA-256 checksum verification + CODEOWNERS | Low |
| **R**epudiation | User denies placing an order | 4–5 | Signed audit event with actor, request id and server timestamp | Low |
| **I**nformation disclosure | Reading another user's orders (IDOR) | 4–5 | Owner taken from the JWT, RLS policies | Low |
| Information disclosure | Error / stack trace leakage | 3 | Uniform error handler, no stack traces, redacted logs | Low |
| Information disclosure | Token theft via XSS | 2 | CSP, no innerHTML, access token in memory, HttpOnly refresh cookie | Low |
| **D**enial of service | Volumetric / L7 flood | 1–3 | Shield, WAF rate rules, nginx limits, autoscaling, timeouts | Medium (cost) |
| Denial of service | Expensive queries | 5 | Statement timeouts, keyset pagination, bounded limits | Low |
| **E**levation of privilege | Self-registering as admin | 3–4 | Strict schema; role fixed to `trader` | Low |
| Elevation of privilege | Container escape / lateral movement | 4 | Non-root, read-only, no capabilities, no egress, GuardDuty runtime | Low |
| Elevation of privilege | CI credential theft | 6 | OIDC short-lived roles, environment approvals, gitleaks | Low |

Review this model whenever a new endpoint, data store, integration or AI feature is added.
