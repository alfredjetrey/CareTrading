---
name: caretrading-frontend
description: Use when building or changing CareTrading UI pages, auth handling in the browser, API calls, routing/role guards, styling, or porting the UI to Angular or Vue.
---

# Front end (React 19 + Vite + TypeScript)

## Structure
- `src/api/`: **framework-agnostic** client (`client.ts`), endpoints and types. It contains no React code; reuse it as-is in Angular or Vue.
- `src/auth/`: `AuthProvider` (silent restore, proactive refresh) and the `RequireAuth roles={[...]}` route guard.
- `src/pages/`: lazy-loaded pages (code splitting).
- `src/components/`: layout, error boundary, safe error rendering, formatting.
- `public/architecture/`: interactive security architecture diagram (plain JS + SVG).
- `nginx/`: production server config (CSP and security headers, `/api` proxy, caching).

## Rules
1. **Tokens:** never write tokens to `localStorage`, `sessionStorage`, cookies or logs. `session` in `client.ts` holds the access token in memory.
2. **API calls:** always go through `api()` / `endpoints.ts`, which add the CSRF header and handle refresh-and-retry.
3. **No HTML injection:** never use `dangerouslySetInnerHTML` or `innerHTML` (blocked by ESLint). Render text with React.
4. **CSP:** no inline `<script>` or `<style>` tags and no third-party CDNs. Put any new asset in the bundle or `public/`. If you add an external origin, the nginx CSP must be updated deliberately.
5. **RBAC in the UI is cosmetic:** still guard routes with `RequireAuth`, but the API is the real enforcement.
6. **Redirects:** only relative paths that start with a single `/` (see `LoginPage`), to prevent open redirects.
7. **Orders:** create one `crypto.randomUUID()` idempotency key per order intent and reuse it on retries.

## Performance
- Route-level `lazy()` splitting; the main bundle is about 93 KB gzipped.
- React Query caches and de-duplicates requests; polling pauses when the tab is hidden.
- Fingerprinted assets are cached for a year by nginx and CloudFront; `index.html` is `no-cache`.

## Commands
- `npm run dev -w frontend` starts http://localhost:5173 and proxies `/api` to :8080.
- `npm test -w frontend` runs vitest + Testing Library.
- `npm run lint -w frontend` runs ESLint + `tsc`.
