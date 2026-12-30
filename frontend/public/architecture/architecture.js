/**
 * CareTrading interactive security architecture diagram.
 *
 * Plain JavaScript + SVG, no dependencies, no inline handlers, no innerHTML:
 * it runs under the same strict Content-Security-Policy as the application.
 *
 * Model
 *   state.exposure  : 'public' | 'intranet'   (mirrors Terraform var.exposure)
 *   state.external  : boolean                 (mirrors var.allow_external_users)
 * Every node/edge declares in which modes it exists; the diagram, the
 * rationale panel and the request traces are all derived from that state.
 */
(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const state = { exposure: 'public', external: false, selected: null, showControls: true, showPorts: true, playing: false };

  // Mode predicates ----------------------------------------------------------
  const always = () => true;
  const isPublic = (s) => s.exposure === 'public';
  const isIntranet = (s) => s.exposure === 'intranet';
  const ztna = (s) => s.exposure === 'intranet' && s.external;

  // ---------------------------------------------------------------- zones
  const ZONES = [
    { x: 10, y: 40, w: 195, h: 560, cls: 'internet', label: () => (isPublic(state) ? 'Internet' : 'Users') },
    { x: 215, y: 40, w: 195, h: 560, cls: 'public', label: () => (isPublic(state) ? 'AWS global edge' : 'Corporate / zero-trust access') },
    { x: 420, y: 40, w: 810, h: 560, cls: '', label: () => 'AWS ca-central-1 · VPC 10.42.0.0/16 (2 AZs)' },
    { x: 432, y: 75, w: 166, h: 510, cls: () => (isPublic(state) ? 'public' : 'private'), label: () => (isPublic(state) ? 'Public subnets' : 'Private subnets') },
    { x: 606, y: 75, w: 394, h: 510, cls: 'private', label: () => 'Private app subnets (no public IPs)' },
    { x: 1008, y: 75, w: 212, h: 510, cls: 'data', label: () => 'Isolated data subnets' },
    { x: 10, y: 615, w: 1220, h: 175, cls: 'ops', label: () => 'Security operations, secrets, observability & delivery (account-wide)' },
  ];

  // ---------------------------------------------------------------- nodes
  const W = 150;
  const H = 56;
  const NODES = [
    // users / threats
    { id: 'employees', x: 30, y: 100, kind: 'user', title: 'Employees', sub: () => (isPublic(state) ? 'via internet (HTTPS)' : 'corporate network / VPN'), when: always,
      badges: ['SSO-ready', 'RBAC'],
      what: 'Internal staff: traders, administrators and auditors.',
      controls: ['Role-based access: admin, trader, auditor (deny by default)', 'Short-lived access tokens (10 min) held in memory only', 'Account lockout + rate limits on sign-in', 'All privileged actions written to the tamper-evident audit trail'],
      why: 'Identity is the new perimeter: even employees on the corporate network are authenticated and authorised on every request (zero trust).' },
    { id: 'customers', x: 30, y: 230, kind: 'user', title: 'Customers', sub: () => 'public users (browser)', when: isPublic,
      badges: ['TLS 1.3', 'HttpOnly cookie'],
      what: 'External customers using the public website.',
      controls: ['HTTPS only (HSTS preload), TLS 1.2+ at the edge', 'Refresh token in HttpOnly + Secure + SameSite=Strict cookie', 'Strict CSP blocks injected scripts (XSS)', 'Self-registration always receives the least-privileged role'],
      why: 'A public site must assume hostile clients: every protection is enforced server-side; the browser only gets what it needs.' },
    { id: 'partners', x: 30, y: 360, kind: 'user', title: 'External users', sub: () => 'partners / remote staff', when: ztna,
      badges: ['IdP + MFA', 'per-request policy'],
      what: 'Users outside the corporate network who still need the intranet app.',
      controls: ['Authenticate with the corporate IdP (OIDC, MFA, device posture)', 'AWS Verified Access evaluates a Cedar policy on EVERY request', 'No network-level access: they reach one application, not the VPC', 'Then the normal app login + RBAC applies (two independent checks)'],
      why: 'Zero-Trust Network Access beats a VPN for third parties: no lateral movement, no network credentials to steal, full per-request logs.' },
    { id: 'attackers', x: 30, y: 500, kind: 'threat', title: 'Bots & AI attackers', sub: () => 'scanners, stuffing, fuzzers', when: always,
      badges: ['blocked'],
      what: 'Automated and AI-driven attack tooling: reconnaissance agents, credential stuffing, fuzzers, scrapers, prompt-generated exploit attempts.',
      controls: ['Edge: WAF Bot Control (ML) + IP reputation + anonymous-IP lists', 'Edge: Account Takeover Prevention on /api/auth/login', 'Edge + app: layered rate limits (WAF, nginx, gateway, per-user)', 'App: adaptive threat guard scores 4xx bursts and blocks the source', 'App: honeypot URLs and a hidden form field instantly flag bots', 'App: strict schemas reject unknown fields; uniform error messages give fuzzers nothing to learn'],
      why: 'AI makes attacks cheaper and faster, so defence must be automatic and layered: no single control has to be perfect.' },

    // edge
    { id: 'cloudfront', x: 235, y: 170, kind: 'edge', title: 'CloudFront + Shield', sub: () => 'CDN · DDoS · TLS', when: isPublic,
      badges: ['Shield', 'TLS1.2+', 'HTTP/3'],
      what: 'Global edge network in front of the application.',
      controls: ['AWS Shield Standard absorbs network/transport DDoS', 'Terminates TLS (TLSv1.2_2021 minimum policy)', 'Caches only fingerprinted static assets; API and HTML never cached', 'Adds a secret origin header; the ALB rejects anything without it'],
      why: 'Users never touch the origin directly; attacks are absorbed at hundreds of edge locations, far from the VPC.' },
    { id: 'vpn', x: 235, y: 100, kind: 'edge', title: 'VPN / Direct Connect', sub: () => 'via Transit Gateway', when: isIntranet,
      badges: ['private', 'no public IP'],
      what: 'Private connectivity from corporate offices and VPN users.',
      controls: ['No internet-facing endpoint exists at all in intranet mode', 'ALB security group allows only corporate CIDRs', 'Traffic encrypted (IPsec / MACsec) and still TLS end to end'],
      why: 'An attack surface that does not exist cannot be attacked: the app has no public DNS target or IP.' },
    { id: 'waf', x: 235, y: 330, kind: 'edge', title: 'AWS WAF', sub: () => 'Bot Control · ATP · rate', when: always,
      badges: ['OWASP', 'Bot ML', 'rate-limit'],
      what: 'Web application firewall attached to the load balancer.',
      controls: ['AWS managed rules: Common (OWASP Top 10), Known Bad Inputs, SQLi', 'IP reputation + anonymous IP (Tor / VPS) lists', 'Bot Control (targeted, machine learning) against AI-driven bots', 'Account Takeover Prevention: stolen-credential & login-anomaly detection', 'Rate-based rules: 100 auth req / 5 min / IP, 2000 total', 'Full logs to CloudWatch (auth headers redacted)'],
      why: 'Stops commodity and automated attacks before they consume application resources, and is updated by AWS as threats evolve.' },
    { id: 'va', x: 235, y: 470, kind: 'edge', title: 'AWS Verified Access', sub: () => 'zero-trust (ZTNA)', when: ztna,
      badges: ['Cedar policy', 'IdP group'],
      what: 'Identity-aware proxy for external users of the intranet application.',
      controls: ['Trust provider: corporate OIDC IdP (groups, MFA)', 'Policy: allow only the "caretrading-external-users" group', 'Signed identity context per request; access logs for every request', 'Reaches only the internal ALB on 443'],
      why: 'Gives external users exactly one application, never the network - the recommended pattern instead of partner VPNs.' },

    // vpc
    { id: 'alb', x: 440, y: 330, kind: 'edge', title: 'Application LB', sub: () => (isPublic(state) ? 'internet-facing' : 'internal'), when: always,
      badges: ['TLS1.3', 'desync: strictest'],
      what: 'Layer-7 load balancer across two Availability Zones.',
      controls: ['TLS 1.3 policy ELBSecurityPolicy-TLS13-1-2-Res-2021-06', 'Drops invalid headers, strictest HTTP desync mitigation (request smuggling)', () => (isPublic(state) ? 'Security group: CloudFront managed prefix list only' : 'Security group: corporate CIDRs / Verified Access only'), 'Access logs to encrypted S3 bucket'],
      why: 'Single, hardened entry point into the VPC; everything behind it has no public IP.' },
    { id: 'web', x: 625, y: 230, kind: 'app', title: 'Web tier (nginx)', sub: () => 'React SPA + /api proxy', when: always,
      badges: ['CSP', 'non-root', 'read-only FS'],
      what: 'Serves the React single-page app and proxies /api to the gateway (same origin).',
      controls: ['Strict Content-Security-Policy, HSTS, X-Frame-Options DENY, nosniff', 'Per-IP request and connection limits', 'Unprivileged nginx, read-only root filesystem, all Linux capabilities dropped', 'No source maps shipped; hidden files never served'],
      why: 'Same-origin API means no CORS exposure and SameSite=Strict cookies, the strongest CSRF posture.' },
    { id: 'gateway', x: 625, y: 420, kind: 'app', title: 'API gateway', sub: () => 'Node.js · Express 5', when: always,
      badges: ['JWT pre-check', 'honeypots'],
      what: 'The only backend component the web tier can reach.',
      controls: ['Validates ES256 JWTs (pinned alg, issuer, audience, type)', 'Rate limits, CORS allow-list, body-size guard', 'Adaptive threat guard + honeypot routes (/.env, /wp-admin, ...)', 'Blocks internal paths (/internal, JWKS, /metrics) from the edge', 'Correlation id on every request for tracing'],
      why: 'Centralises edge policy so every microservice gets the same protection, while services still re-verify (zero trust).' },
    { id: 'auth', x: 830, y: 130, kind: 'app', title: 'auth-service', sub: () => 'identity & RBAC', when: always,
      badges: ['scrypt', 'token rotation'],
      what: 'Registration, login, token issuance, user & role administration.',
      controls: ['scrypt password hashing (OWASP parameters), NIST 800-63B policy', 'Generic errors + timing equalisation (no user enumeration)', 'Lockout after 5 failures; strict per-IP limits', 'Refresh-token rotation with reuse detection (revokes the whole family)', 'Signing key in Secrets Manager; only the public JWKS is shared'],
      why: 'Isolating identity in its own service and database schema limits the blast radius of any other compromise.' },
    { id: 'trading', x: 830, y: 300, kind: 'app', title: 'trading-service', sub: () => 'trade catalogue & orders', when: always,
      badges: ['RLS', 'idempotent'],
      what: 'Market data, portfolios and order execution.',
      controls: ['Server-side pricing only (clients cannot submit a price)', 'Idempotency keys prevent duplicate orders', 'Atomic balance/holding checks inside SQL transactions', 'PostgreSQL row-level security enforces tenant isolation', 'Per-user order rate limit'],
      why: 'Business-logic abuse is the attack AI tools find fastest; invariants are enforced in the database, not just the UI.' },
    { id: 'audit', x: 830, y: 470, kind: 'app', title: 'audit-service', sub: () => 'tamper-evident trail', when: always,
      badges: ['HMAC', 'append-only'],
      what: 'Collects security and business events from all services.',
      controls: ['Internal endpoint requires a service token + network isolation', 'Each record HMAC-signed; tampering is flagged on read', 'Mongo role allows insert + find only (no update/delete)', 'Read API restricted to admin and auditor roles'],
      why: 'Non-repudiation: investigators can trust the trail even if a database administrator account is compromised.' },
    { id: 'postgres', x: 1040, y: 170, kind: 'data', title: 'RDS PostgreSQL 17', sub: () => 'Multi-AZ · KMS', when: always,
      badges: ['TLS forced', 'RLS', 'KMS'],
      what: 'Relational store for identities, accounts, holdings and the order ledger.',
      controls: ['Isolated subnet, SG allows only the services tier', 'rds.force_ssl=1, SCRAM-SHA-256, encryption at rest with a customer KMS key', 'Schema per service + least-privilege roles (no DDL for apps)', 'Row-level security; orders table is insert-only', 'Statement timeouts, pgaudit, Performance Insights, 35-day PITR (prod)'],
      why: 'Defense in depth at the data layer: even a SQL injection or app bug cannot read another customer\u2019s rows.' },
    { id: 'docdb', x: 1040, y: 420, kind: 'data', title: 'DocumentDB', sub: () => 'MongoDB API · KMS', when: always,
      badges: ['TLS', 'least-priv roles'],
      what: 'Document store for the audit trail and time-series market data.',
      controls: ['TLS enforced, encrypted with KMS, isolated subnet', 'Custom roles per service (audit writer, market data)', 'JSON-schema validators; operator-injection blocked in the app', 'Audit + profiler logs to CloudWatch'],
      why: 'Using the right engine per workload (relational ledger vs. append-only events) while applying one security baseline.' },

    // ops
    { id: 'kms', x: 40, y: 660, kind: 'ops', title: 'KMS + Secrets Mgr', sub: () => 'keys & credentials', when: always,
      badges: ['rotation', 'no secrets in state'],
      what: 'Encryption keys and application secrets.',
      controls: ['Customer-managed KMS key with automatic rotation', 'DB master passwords managed and rotated by AWS', 'App secrets generated ephemerally - never in Terraform state', 'Tasks read only their own secrets via the execution role'],
      why: 'Secrets never live in code, images, CI variables or state files.' },
    { id: 'observe', x: 280, y: 660, kind: 'ops', title: 'CloudWatch', sub: () => 'logs · metrics · alarms', when: always,
      badges: ['JSON logs', 'redaction'],
      what: 'Centralised structured logs, metrics and alarms (Prometheus/Grafana locally).',
      controls: ['Structured JSON logs with request correlation ids', 'Secrets and tokens redacted before logging', 'Metric filters turn security events into alarms (stuffing, token reuse, honeypot, tampering)', '365-day encrypted retention; SNS alerting'],
      why: 'You cannot defend what you cannot see: every security signal becomes an alert within minutes.' },
    { id: 'guardduty', x: 520, y: 660, kind: 'ops', title: 'GuardDuty + Sec Hub', sub: () => 'threat detection', when: always,
      badges: ['runtime', 'RDS logins'],
      what: 'Managed threat detection and security posture.',
      controls: ['GuardDuty: VPC flow logs, DNS, ECS runtime monitoring, RDS login anomalies', 'Security Hub: AWS Foundational Security Best Practices', 'High-severity findings routed to SNS'],
      why: 'Detects what preventive controls miss (compromised credentials, crypto-mining, exfiltration).' },
    { id: 'cicd', x: 760, y: 660, kind: 'ops', title: 'GitHub Actions', sub: () => 'OIDC → ECR → ECS', when: always,
      badges: ['SAST', 'SBOM', 'no static keys'],
      what: 'Continuous integration and delivery.',
      controls: ['Lint, tests, coverage gates, npm audit, gitleaks, CodeQL', 'Trivy image + IaC scans, CycloneDX SBOM, provenance', 'OIDC federation: short-lived AWS role, no stored keys', 'Immutable image tags; prod requires manual approval; auto-rollback'],
      why: 'A secure supply chain prevents attackers from shipping their code through yours.' },
    { id: 'flowlogs', x: 1000, y: 660, kind: 'ops', title: 'VPC endpoints', sub: () => 'private AWS APIs', when: always,
      badges: ['no egress', 'flow logs'],
      what: 'Private connectivity to ECR, Secrets Manager, Logs, KMS, S3.',
      controls: ['Tasks reach AWS APIs without internet', 'App security groups only allow traffic inside the VPC', 'VPC flow logs retained 365 days'],
      why: 'Blocks data exfiltration and command-and-control channels from a compromised container.' },
  ];

  // ---------------------------------------------------------------- edges
  const EDGES = [
    { from: 'employees', to: 'cloudfront', label: 'HTTPS 443', when: isPublic },
    { from: 'customers', to: 'cloudfront', label: 'HTTPS 443', when: isPublic },
    { from: 'employees', to: 'vpn', label: 'IPsec / DX', when: isIntranet },
    { from: 'partners', to: 'va', label: 'HTTPS + OIDC', when: ztna, cls: 'ztna' },
    { from: 'attackers', to: 'waf', label: 'blocked', when: isPublic, cls: 'blocked' },
    { from: 'attackers', to: 'vpn', label: 'no public endpoint', when: isIntranet, cls: 'blocked' },
    { from: 'cloudfront', to: 'waf', label: '443 + origin secret', when: isPublic },
    { from: 'vpn', to: 'waf', label: '443', when: isIntranet },
    { from: 'va', to: 'waf', label: '443', when: ztna, cls: 'ztna' },
    { from: 'waf', to: 'alb', label: 'inspected', when: always },
    { from: 'alb', to: 'web', label: '8080', when: always },
    { from: 'web', to: 'gateway', label: '/api → 8080', when: always },
    { from: 'gateway', to: 'auth', label: '4001', when: always },
    { from: 'gateway', to: 'trading', label: '4002', when: always },
    { from: 'gateway', to: 'audit', label: '4003', when: always },
    { from: 'trading', to: 'audit', label: 'events', when: always },
    { from: 'auth', to: 'postgres', label: '5432 TLS', when: always },
    { from: 'trading', to: 'postgres', label: '5432 TLS', when: always },
    { from: 'trading', to: 'docdb', label: '27017 TLS', when: always },
    { from: 'audit', to: 'docdb', label: '27017 TLS', when: always },
  ];

  // ------------------------------------------------------------- scenarios
  const SCENARIOS = [
    { id: 'login', name: 'Customer signs in', when: isPublic, steps: [
      ['customers', 'User submits username + password over HTTPS.'],
      ['cloudfront', 'CloudFront terminates TLS, absorbs DDoS, adds the secret origin header.'],
      ['waf', 'WAF: Bot Control, IP reputation, Account Takeover Prevention, rate limits.'],
      ['alb', 'ALB accepts only CloudFront traffic carrying the origin header.'],
      ['web', 'nginx applies per-IP limits and proxies /api to the gateway.'],
      ['gateway', 'Gateway: threat guard, auth rate limit, size guard, correlation id.'],
      ['auth', 'auth-service: strict schema, scrypt verify, lockout, issues 10-min ES256 token + rotating HttpOnly cookie.'],
      ['postgres', 'Parameterised queries over TLS with a least-privilege role.'],
      ['audit', 'Login outcome recorded as an HMAC-signed audit event.'],
      ['docdb', 'Stored append-only in the audit collection.'] ] },
    { id: 'trade', name: 'Trader places an order', when: always, steps: [
      ['employees', 'Trader clicks "Buy" - the browser sends the in-memory bearer token and an Idempotency-Key.'],
      [(s) => (isPublic(s) ? 'cloudfront' : 'vpn'), (s) => (isPublic(s) ? 'Edge: TLS + DDoS protection.' : 'Private path from the corporate network.')],
      ['waf', 'WAF inspection and rate limiting.'],
      ['alb', 'Hardened load balancer.'],
      ['web', 'Same-origin proxy to the API.'],
      ['gateway', 'JWT pre-validated at the edge of the backend.'],
      ['trading', 'trading-service re-verifies the JWT (zero trust), checks role = trader, checks the licence for regulated goods (e.g. the SFC food-import licence), prices the order server-side.'],
      ['postgres', 'One transaction: lock account, atomic balance check, insert into the immutable ledger - under row-level security.'],
      ['audit', 'Order event signed and stored.'] ] },
    { id: 'partner', name: 'External partner (zero trust)', when: ztna, steps: [
      ['partners', 'Partner opens the app URL - no VPN client required.'],
      ['va', 'Verified Access redirects to the corporate IdP (MFA), then evaluates the Cedar policy on every request.'],
      ['waf', 'Same WAF protections as internal users.'],
      ['alb', 'Internal ALB - only reachable from Verified Access and corporate CIDRs.'],
      ['web', 'Application login + RBAC still apply (two independent checks).'],
      ['gateway', 'Requests scoped to the application only - no network access to anything else.'] ] },
    { id: 'attack', name: 'AI-driven bot attack', when: always, steps: [
      ['attackers', 'An AI agent scans for weaknesses: hidden paths, credential stuffing, fuzzed payloads.'],
      [(s) => (isPublic(s) ? 'waf' : 'vpn'), (s) => (isPublic(s)
        ? 'WAF Bot Control fingerprints the client; ATP flags stolen credentials; rate rules block bursts.'
        : 'Intranet mode: there is no public endpoint to attack - the request never reaches AWS.')],
      [(s) => (isPublic(s) ? 'gateway' : null), () => 'Anything that slips through hits honeypot URLs or trips the adaptive threat guard and is blocked for 15 minutes.'],
      [(s) => (isPublic(s) ? 'auth' : null), () => 'Generic errors, equalised timing and account lockout give the attacker nothing to learn.'],
      ['observe', 'Security metrics fire alarms (credential stuffing, honeypot hits) to the on-call team.'],
      ['guardduty', 'GuardDuty correlates network and runtime signals for anything that got further.'] ] },
    { id: 'deploy', name: 'Release to production', when: always, steps: [
      ['cicd', 'PR checks: tests, CodeQL, gitleaks, npm audit, Trivy, SBOM. Prod needs manual approval.'],
      ['kms', 'OIDC → short-lived role. Secrets are created ephemerally, never written to state.'],
      ['postgres', 'One-shot migration task: checksummed SQL migrations under an advisory lock.'],
      ['gateway', 'ECS rolling deploy; circuit breaker auto-rolls back unhealthy releases.'],
      ['observe', 'Alarms watch error rate and latency of the new version.'] ] },
  ];

  // ------------------------------------------------------------- rationale
  function rationale() {
    if (isPublic(state)) {
      return {
        title: 'Public-facing website - recommended design',
        points: [
          'CloudFront + Shield in front: DDoS absorbed at the edge, origin never exposed.',
          'ALB accepts only CloudFront\u2019s managed prefix list AND a secret origin header - direct-to-origin bypass is impossible.',
          'WAF with Bot Control (ML), Account Takeover Prevention and rate limits handles automated / AI-driven abuse.',
          'Every tier behind the ALB has no public IP; data tier has no internet route at all.',
          'External users are first-class here: same hardened path, MFA/SSO can be added at the IdP.',
        ],
        why: 'Internet exposure is assumed hostile, so we stack independent controls (edge, WAF, app, database) - an attacker must defeat all of them, and each layer logs and alerts.',
      };
    }
    if (state.external) {
      return {
        title: 'Intranet + external users - recommended design',
        points: [
          'Internal ALB only: no public IP or DNS target for the application.',
          'Employees arrive via VPN / Direct Connect / Transit Gateway.',
          'External users use AWS Verified Access (ZTNA): identity + group policy checked on every request, no network-level access.',
          'WAF still inspects all traffic - insiders and partners are not implicitly trusted.',
        ],
        why: 'Zero-trust access gives partners exactly one application instead of a VPN into the network, eliminating lateral movement and providing per-request audit logs.',
      };
    }
    return {
      title: 'Intranet only - recommended design',
      points: [
        'Internal ALB in private subnets; security group allows corporate CIDRs only.',
        'The application has no internet-reachable endpoint, so internet-borne bots cannot even find it.',
        'WAF, authentication, RBAC and row-level security still apply (assume-breach / insider threat).',
        'Enable "external users" only when needed - it adds Verified Access rather than opening the network.',
      ],
      why: 'The smallest attack surface is no attack surface; internal controls remain because most breaches start from a compromised internal device.',
    };
  }

  const LAYERS = [
    ['1 · Edge', 'CloudFront/Shield, WAF managed rules, Bot Control, ATP, rate limits, geo options.'],
    ['2 · Network', '3-tier VPC, SG chaining, no public IPs, isolated data subnets, VPC endpoints, flow logs.'],
    ['3 · Transport', 'TLS 1.3 at ALB, TLS to RDS/DocumentDB with CA verification, HSTS preload.'],
    ['4 · Identity', 'ES256 JWT (10 min), rotating HttpOnly refresh cookie with reuse detection, scrypt, lockout, RBAC.'],
    ['5 · Application', 'Strict schemas, CSP, CSRF header, honeypots, adaptive threat guard, idempotency, server-side pricing.'],
    ['6 · Data', 'Schema per service, least-privilege roles, row-level security, immutable ledger, KMS encryption, backups.'],
    ['7 · Detection', 'Structured logs, HMAC audit trail, metric alarms, GuardDuty, Security Hub.'],
    ['8 · Supply chain', 'CodeQL, gitleaks, npm audit, Trivy, SBOM, OIDC deploys, immutable images, CODEOWNERS.'],
  ];

  // ================================================================ render
  const svg = document.getElementById('diagram');
  const el = (name, attrs = {}, parent) => {
    const e = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (parent) parent.appendChild(e);
    return e;
  };
  const resolve = (v) => (typeof v === 'function' ? v(state) : v);
  const visibleNodes = () => NODES.filter((n) => n.when(state));
  const nodeById = (id) => NODES.find((n) => n.id === id);

  function defs() {
    const d = el('defs', {}, svg);
    for (const [id, color] of [['arrow', '#7b93a6'], ['arrow-red', '#c2362f']]) {
      const m = el('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, d);
      el('path', { d: 'M0,0 L10,5 L0,10 z', fill: color }, m);
    }
  }

  /** Clip the centre-to-centre line to the rectangle border of each node. */
  function anchor(n, toward) {
    const cx = n.x + W / 2;
    const cy = n.y + H / 2;
    const dx = toward.x - cx;
    const dy = toward.y - cy;
    const sx = dx === 0 ? Infinity : W / 2 / Math.abs(dx);
    const sy = dy === 0 ? Infinity : H / 2 / Math.abs(dy);
    const s = Math.min(sx, sy);
    return { x: cx + dx * s, y: cy + dy * s };
  }

  function render() {
    while (svg.lastChild && svg.lastChild.nodeName !== 'title') svg.removeChild(svg.lastChild);
    defs();

    for (const z of ZONES) {
      const g = el('g', {}, svg);
      el('rect', { class: `zone ${resolve(z.cls)}`, x: z.x, y: z.y, width: z.w, height: z.h, rx: 12 }, g);
      el('text', { class: 'zone-label', x: z.x + 10, y: z.y + 20 }, g).textContent = z.label();
    }

    const ids = new Set(visibleNodes().map((n) => n.id));
    const edgeLayer = el('g', {}, svg);
    for (const e of EDGES) {
      if (!e.when(state) || !ids.has(e.from) || !ids.has(e.to)) continue;
      const a = nodeById(e.from);
      const b = nodeById(e.to);
      const p1 = anchor(a, { x: b.x + W / 2, y: b.y + H / 2 });
      const p2 = anchor(b, { x: a.x + W / 2, y: a.y + H / 2 });
      el('line', { class: `edge ${e.cls ?? ''}`, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, 'data-edge': `${e.from}>${e.to}` }, edgeLayer);
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      if (state.showPorts) el('text', { class: 'edge-label', x: mx, y: my - 4, 'text-anchor': 'middle' }, edgeLayer).textContent = e.label;
      if (e.cls === 'blocked') el('text', { class: 'blocked-x', x: p2.x - 14, y: p2.y + 6 }, edgeLayer).textContent = '✕';
    }

    for (const n of visibleNodes()) {
      const g = el('g', { class: `node kind-${n.kind}${state.selected === n.id ? ' selected' : ''}`, tabindex: 0, role: 'button', 'data-id': n.id, 'aria-label': `${n.title}: details` }, svg);
      el('rect', { x: n.x, y: n.y, width: W, height: H }, g);
      el('text', { class: 'title', x: n.x + 10, y: n.y + 23 }, g).textContent = n.title;
      el('text', { class: 'subtitle', x: n.x + 10, y: n.y + 41 }, g).textContent = resolve(n.sub);
      if (state.showControls) {
        let bx = n.x;
        for (const b of n.badges.slice(0, 3)) {
          const width = b.length * 6.2 + 12;
          const bg = el('g', { class: 'badge' }, g);
          el('rect', { class: 'pill', x: bx, y: n.y + H + 3, width, height: 15 }, bg);
          el('text', { x: bx + 5, y: n.y + H + 14 }, bg).textContent = b;
          bx += width + 4;
        }
      }
      g.addEventListener('click', () => select(n.id));
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          select(n.id);
        }
      });
    }
    renderRationale();
    renderScenarioOptions();
  }

  // ---------------------------------------------------------- side panels
  const h = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };

  function select(id) {
    state.selected = id;
    const n = nodeById(id);
    const box = document.getElementById('details');
    box.replaceChildren(h('h2', n.title), h('p', n.what), h('h3', 'Security controls'));
    const ul = h('ul');
    for (const c of n.controls) ul.appendChild(h('li', resolve(c)));
    box.append(ul, h('h3', 'Why this is the best approach'), h('p', n.why, 'why'));
    render();
  }

  function renderRationale() {
    const r = rationale();
    const box = document.getElementById('rationale');
    const ul = h('ul');
    for (const p of r.points) ul.appendChild(h('li', p));
    box.replaceChildren(h('h2', r.title), ul, h('p', r.why, 'why'));

    const extFs = document.getElementById('external-fs');
    const ext = document.getElementById('external');
    ext.disabled = isPublic(state);
    extFs.classList.toggle('disabled', isPublic(state));
    document.getElementById('external-hint').textContent = isPublic(state)
      ? 'Public mode already serves external users through the hardened edge.'
      : state.external
        ? 'External users enter through AWS Verified Access (zero trust).'
        : 'Only the corporate network can reach the app.';
  }

  function renderLayers() {
    const box = document.getElementById('layers');
    for (const [title, text] of LAYERS) {
      const d = h('div', undefined, 'layer');
      d.append(h('strong', title), h('div', text));
      box.appendChild(d);
    }
  }

  function renderScenarioOptions() {
    const sel = document.getElementById('scenario');
    const current = sel.value;
    const available = SCENARIOS.filter((s) => s.when(state));
    sel.replaceChildren(...available.map((s) => {
      const o = h('option', s.name);
      o.value = s.id;
      return o;
    }));
    if (available.some((s) => s.id === current)) sel.value = current;
  }

  // ------------------------------------------------------------ animation
  async function play() {
    if (state.playing) return;
    const sc = SCENARIOS.find((s) => s.id === document.getElementById('scenario').value);
    if (!sc) return;
    state.playing = true;
    const btn = document.getElementById('play');
    btn.disabled = true;
    const caption = document.getElementById('caption');
    const steps = sc.steps.map(([id, text]) => [resolve(id), resolve(text)]).filter(([id]) => id && nodeById(id)?.when(state));
    let prev = null;
    for (const [id, text] of steps) {
      svg.querySelectorAll('.node.active, .edge.active').forEach((x) => x.classList.remove('active'));
      svg.querySelector(`.node[data-id="${id}"]`)?.classList.add('active');
      if (prev) svg.querySelector(`[data-edge="${prev}>${id}"], [data-edge="${id}>${prev}"]`)?.classList.add('active');
      caption.textContent = `${nodeById(id).title}: ${text}`;
      prev = id;
      await new Promise((r) => setTimeout(r, 1900));
    }
    svg.querySelectorAll('.active').forEach((x) => x.classList.remove('active'));
    caption.textContent = `Trace complete - "${sc.name}". Click any component for details.`;
    btn.disabled = false;
    state.playing = false;
  }

  // ---------------------------------------------------------------- wiring
  document.querySelectorAll('input[name="exposure"]').forEach((r) =>
    r.addEventListener('change', (e) => {
      state.exposure = e.target.value;
      if (state.selected && !nodeById(state.selected).when(state)) state.selected = null;
      render();
    }),
  );
  document.getElementById('external').addEventListener('change', (e) => {
    state.external = e.target.checked;
    render();
  });
  document.getElementById('show-controls').addEventListener('change', (e) => {
    state.showControls = e.target.checked;
    render();
  });
  document.getElementById('show-ports').addEventListener('change', (e) => {
    state.showPorts = e.target.checked;
    render();
  });
  document.getElementById('play').addEventListener('click', play);

  renderLayers();
  render();
  select('waf');
})();
