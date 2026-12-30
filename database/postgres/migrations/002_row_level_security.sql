-- =============================================================================
-- 002 - Row-Level Security (RLS)
-- Even if an application bug forgets a "WHERE user_id = ?" clause (or an attacker
-- finds an injection), the DATABASE refuses to return or modify other users' rows.
-- trading-service sets app.user_id / app.role per transaction from the VERIFIED JWT.
-- =============================================================================

CREATE OR REPLACE FUNCTION trading.current_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION trading.current_app_role() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT COALESCE(NULLIF(current_setting('app.role', true), ''), 'none') $$;

ALTER TABLE trading.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE trading.holdings ENABLE ROW LEVEL SECURITY;
ALTER TABLE trading.orders   ENABLE ROW LEVEL SECURITY;

-- Read: owner, or privileged read roles (admin / auditor).
CREATE POLICY accounts_read ON trading.accounts FOR SELECT
  USING (user_id = trading.current_user_id() OR trading.current_app_role() IN ('admin', 'auditor'));
CREATE POLICY holdings_read ON trading.holdings FOR SELECT
  USING (user_id = trading.current_user_id() OR trading.current_app_role() IN ('admin', 'auditor'));
CREATE POLICY orders_read ON trading.orders FOR SELECT
  USING (user_id = trading.current_user_id() OR trading.current_app_role() IN ('admin', 'auditor'));

-- Write: ONLY the owner may change their own rows (admins cannot trade for users).
CREATE POLICY accounts_insert ON trading.accounts FOR INSERT WITH CHECK (user_id = trading.current_user_id());
CREATE POLICY accounts_update ON trading.accounts FOR UPDATE
  USING (user_id = trading.current_user_id()) WITH CHECK (user_id = trading.current_user_id());
CREATE POLICY holdings_insert ON trading.holdings FOR INSERT WITH CHECK (user_id = trading.current_user_id());
CREATE POLICY holdings_update ON trading.holdings FOR UPDATE
  USING (user_id = trading.current_user_id()) WITH CHECK (user_id = trading.current_user_id());
CREATE POLICY holdings_delete ON trading.holdings FOR DELETE USING (user_id = trading.current_user_id());
-- Orders are an immutable ledger: insert only, never update or delete.
CREATE POLICY orders_insert ON trading.orders FOR INSERT WITH CHECK (user_id = trading.current_user_id());
