-- =============================================================================
-- 003 - Least-privilege grants
-- Application roles get exactly the DML they need - no DDL, no TRUNCATE,
-- no access to other services' schemas.
-- =============================================================================

GRANT USAGE ON SCHEMA auth TO ct_auth_app;
GRANT SELECT, INSERT, UPDATE ON auth.users TO ct_auth_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON auth.refresh_tokens TO ct_auth_app;

GRANT USAGE ON SCHEMA trading TO ct_trading_app;
GRANT SELECT ON trading.instruments TO ct_trading_app;
GRANT SELECT, INSERT, UPDATE ON trading.accounts TO ct_trading_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON trading.holdings TO ct_trading_app;
GRANT SELECT, INSERT ON trading.orders TO ct_trading_app; -- immutable ledger
GRANT EXECUTE ON FUNCTION trading.current_user_id(), trading.current_app_role() TO ct_trading_app;

-- Guard rails against runaway / abusive queries.
ALTER ROLE ct_auth_app    SET statement_timeout = '5s';
ALTER ROLE ct_trading_app SET statement_timeout = '5s';
ALTER ROLE ct_auth_app    SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE ct_trading_app SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE ct_auth_app    SET search_path = auth;
ALTER ROLE ct_trading_app SET search_path = trading;
