---
name: caretrading-auth
description: Use when changing sign-in, registration, tokens, sessions, password policy, roles or user administration in CareTrading's auth-service.
---

# auth-service: identity, sessions and RBAC administration

## Flows
| Flow | Endpoint | Key protections |
|---|---|---|
| Register | `POST /api/auth/register` | strict schema, role forced to `trader`, NIST policy, honeypot `website` field, 20 / 15 min / IP |
| Login | `POST /api/auth/login` | generic error, dummy-hash timing equalisation, lockout (5 failures → 15 min), rehash on login |
| Refresh | `POST /api/auth/refresh` | requires `X-Requested-With: caretrading`; rotation; **reuse ⇒ revoke the family** |
| Logout | `POST /api/auth/logout` | revokes the token family, clears the cookie |
| Me | `GET /api/auth/me` | JWT + active status check |
| Change password | `POST /api/auth/change-password` | verifies the current password, revokes all sessions |
| Admin | `GET /api/auth/users`, `PATCH /api/auth/users/:id` | admin only, cannot target self, revokes the target's sessions |
| JWKS | `GET /.well-known/jwks.json` | internal only (the gateway returns 404) |

## Tokens
- Access token: ES256 JWT, `typ: at+jwt`, 10 minutes, claims `sub`, `role`, `username`, `jti`.
- Refresh token: 32 random bytes (base64url, 43 chars) in cookie `__Secure-ct_rt` with Path `/api/auth`, HttpOnly, Secure and SameSite=Strict. The database stores only its SHA-256 hash.
- Key rotation: issue a new `JWT_PRIVATE_KEY`. Verifiers refetch the JWKS on an unknown `kid`. To avoid forced logouts, publish both keys during the overlap window by extending `keys.js` to load a previous public key.

## Changing the password policy
Edit `checkPasswordPolicy` in `src/password.js` **and** the client hint in `frontend/src/pages/RegisterPage.tsx`. The server is authoritative.

## Raising the scrypt cost
Change `SCRYPT_COST` (default 131072). Existing hashes are upgraded automatically at the next successful login (`needsRehash`).

## Adding MFA (roadmap)
Preferred: federate with the corporate IdP (OIDC) and keep local RBAC. Alternative: add TOTP / WebAuthn columns to `auth.users`, a `/login` step-up response (`mfa_required`) and a `/login/mfa` endpoint. Both must be rate-limited and audited.

## Tests
`test/auth.test.js` uses in-memory fakes (`test/fakes.js`) that mirror the SQL semantics, including reuse detection.

## Single sign-on (`src/sso.js`)
- Keep: PKCE, `state`, `nonce`, pinned issuer and audience, default-deny role mapping.
- Match federated users on `(issuer, subject)` only. Never link by username or e-mail, and never store e-mail addresses.
- The state cookie is `SameSite=Lax` on purpose (the provider redirects back); the refresh cookie stays `Strict`.
- Tests: `test/sso.test.js` runs the whole flow against an in-memory provider.
