---
name: caretrading-database
description: Use when changing PostgreSQL schemas, migrations, roles, RLS policies, queries, indexes or MongoDB collections in CareTrading.
---

# Database: PostgreSQL + MongoDB

## Layout
- `postgres/migrations/NNN_*.sql`: applied in order by `src/migrate-postgres.js`, one transaction each, under an advisory lock, with SHA-256 checksums. **Never edit a migration that has been applied; add a new one instead.**
- `src/bootstrap-mongo.js`: idempotent creation of collections, validators, indexes, custom roles and users.
- `src/index.js`: one-shot job (compose `db-init`, the ECS task in AWS).

## Security model
| Item | Rule |
|---|---|
| Schemas | `auth` (owned by auth-service) and `trading` (owned by trading-service). `public` is locked (`REVOKE CREATE`). |
| Roles | `ct_auth_app` and `ct_trading_app`: DML only, no DDL, `statement_timeout 5s`, `idle_in_transaction_session_timeout 10s`. They are created NOLOGIN in SQL; the migrator enables login with passwords from secrets via `format('%L')`. |
| RLS | `trading.accounts`, `holdings`, `orders` and `account_licences` (only an admin may grant or revoke, never for themselves). Policies read `app.user_id` and `app.role`, which `withUserTx` sets per transaction with `set_config(..., true)`. |
| Catalogue | `trading.sectors` (Care Trading Inc.'s six business areas; `active` flag) and `trading.instruments` (products with `unit`, `base_price`, `required_licence`, `co2e_avoided_kg`, `origin`, `destination`). Retired products and sectors stay with `active = false` because the ledger references them. |
| Ledger | `trading.orders` is insert-only (no UPDATE / DELETE grant or policy). |
| Mongo | `ctAuditWriter` can insert and find on `audit_events` (append-only). `ctMarketData` can insert and find on `market_ticks`. |
| Transport | `DB_SSL=true` + CA bundle in the cloud; `rds.force_ssl=1`; DocumentDB `tls=enabled`. |

## Adding a table (checklist)
1. Add a new migration file `00N_description.sql`.
2. Add constraints (`CHECK`, `NOT NULL`, FKs) so invalid states cannot be stored.
3. Add indexes for each access path. Use composite indexes in sort order for keyset pagination, and partial indexes where they fit.
4. User-owned data: add `user_id`, `ENABLE ROW LEVEL SECURITY`, and policies for each command.
5. Grant only the needed DML to the owning service role.
6. If the table holds personal information, document its purpose and retention (PIPEDA). Prefer not to store it at all.

## Query guidelines
- Use `$1` parameters only. Dynamic SQL fragments may come only from constants in code.
- Paginate with keyset `(created_at, id) < ($cursor)`, never with a large `OFFSET`.
- Enforce money and quantity invariants in the `WHERE` clause of the `UPDATE` (atomic check-and-set) and use row locks (`FOR UPDATE`) for multi-step changes.
- Money is stored as `numeric`. In JavaScript use integer cents (`src/money.js` in trading-service).
- Check `EXPLAIN (ANALYZE, BUFFERS)` and `pg_stat_statements` (enabled locally and in RDS) when you add queries.
