-- =============================================================================
-- 001 - Schemas and tables
-- Each microservice OWNS its schema (database-per-service pattern inside one
-- PostgreSQL cluster). auth-service cannot read trading data and vice versa.
-- =============================================================================

-- Lock down the default schema: nobody may create objects in "public".
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Application login roles are created NOLOGIN here; the migrator grants LOGIN
-- and sets passwords from secrets at deploy time (never stored in SQL files).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ct_auth_app') THEN
    CREATE ROLE ct_auth_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ct_trading_app') THEN
    CREATE ROLE ct_trading_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS trading;
REVOKE ALL ON SCHEMA auth, trading FROM PUBLIC;

-- ---------------------------------------------------------------- auth schema
CREATE TABLE auth.users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Username (not e-mail) is the login id: data minimisation (PIPEDA principle 4.4).
  username        text NOT NULL CHECK (username ~ '^[a-z0-9._-]{3,32}$'),
  display_name    text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 64),
  password_hash   text NOT NULL,
  role            text NOT NULL DEFAULT 'trader' CHECK (role IN ('admin', 'trader', 'auditor')),
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  failed_logins   integer NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  locked_until    timestamptz,
  last_login_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_uq ON auth.users (lower(username));

-- Refresh tokens: only a SHA-256 HASH is stored, so a DB leak does not leak
-- usable sessions. family_id groups a rotation chain for reuse detection.
CREATE TABLE auth.refresh_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  token_hash   bytea NOT NULL,
  family_id    uuid NOT NULL,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  replaced_by  uuid REFERENCES auth.refresh_tokens (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX refresh_tokens_hash_uq ON auth.refresh_tokens (token_hash);
-- Partial index: only active tokens are looked up by user/family.
CREATE INDEX refresh_tokens_user_active_idx ON auth.refresh_tokens (user_id) WHERE revoked_at IS NULL;
CREATE INDEX refresh_tokens_family_idx ON auth.refresh_tokens (family_id);
CREATE INDEX refresh_tokens_expiry_idx ON auth.refresh_tokens (expires_at);

-- ------------------------------------------------------------- trading schema
CREATE TABLE trading.instruments (
  symbol     text PRIMARY KEY CHECK (symbol ~ '^[A-Z]{2,6}$'),
  name       text NOT NULL,
  sector     text NOT NULL,
  active     boolean NOT NULL DEFAULT true
);

CREATE TABLE trading.accounts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL UNIQUE, -- logical FK to auth.users (owned by another service)
  currency      char(3) NOT NULL DEFAULT 'CAD',
  -- numeric (not float) for money: exact decimal arithmetic.
  cash_balance  numeric(18, 2) NOT NULL CHECK (cash_balance >= 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trading.holdings (
  account_id  uuid NOT NULL REFERENCES trading.accounts (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL, -- denormalised for cheap row-level-security checks
  symbol      text NOT NULL REFERENCES trading.instruments (symbol),
  quantity    integer NOT NULL CHECK (quantity >= 0),
  avg_cost    numeric(18, 4) NOT NULL CHECK (avg_cost >= 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, symbol)
);
CREATE INDEX holdings_user_idx ON trading.holdings (user_id);

CREATE TABLE trading.orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES trading.accounts (id),
  user_id          uuid NOT NULL,
  symbol           text NOT NULL REFERENCES trading.instruments (symbol),
  side             text NOT NULL CHECK (side IN ('BUY', 'SELL')),
  quantity         integer NOT NULL CHECK (quantity BETWEEN 1 AND 10000),
  price            numeric(18, 4) NOT NULL CHECK (price > 0),
  status           text NOT NULL CHECK (status IN ('FILLED', 'REJECTED')),
  reject_reason    text,
  idempotency_key  uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- Idempotency: a retried request can never create a duplicate order.
CREATE UNIQUE INDEX orders_idempotency_uq ON trading.orders (user_id, idempotency_key);
-- Keyset pagination for "my orders, newest first".
CREATE INDEX orders_user_created_idx ON trading.orders (user_id, created_at DESC, id DESC);
-- Admin / auditor view of all orders, newest first.
CREATE INDEX orders_created_idx ON trading.orders (created_at DESC, id DESC);

-- Fictional instruments (reference data, no real securities).
INSERT INTO trading.instruments (symbol, name, sector) VALUES
  ('CARE', 'CareCo Health Holdings', 'Healthcare Services'),
  ('MEDX', 'MedExpress Logistics', 'Distribution'),
  ('PHRM', 'Pharmacore Labs', 'Pharmaceuticals'),
  ('WELL', 'Wellnest Consumer', 'Consumer Health'),
  ('VITA', 'Vitalink Diagnostics', 'Diagnostics'),
  ('BIOT', 'Biotera Therapeutics', 'Biotechnology'),
  ('RXGN', 'RxGen Digital', 'Health Technology'),
  ('NRSE', 'NurseNet Staffing', 'Healthcare Services');
