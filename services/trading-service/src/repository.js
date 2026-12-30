/**
 * PostgreSQL data access for trading-service.
 *
 * Every user-scoped operation runs inside `withUserTx`, which sets the
 * transaction-local settings app.user_id / app.role used by PostgreSQL
 * ROW-LEVEL SECURITY. The database itself therefore enforces tenant
 * isolation - a second, independent line of defence behind the API checks.
 */
import { centsToDecimal } from './money.js';

const ORDER_COLS = `id, symbol, side, quantity, price::text AS price, status, reject_reason AS "rejectReason",
  created_at AS "createdAt", user_id AS "userId"`;

/**
 * @param {import('pg').Pool} pool
 * @param {{ startingCash: string }} opts
 */
export function createTradingRepo(pool, { startingCash }) {
  /**
   * @template T
   * @param {{ userId: string, role: string }} ctx
   * @param {(c: import('pg').PoolClient) => Promise<T>} fn
   * @returns {Promise<T>}
   */
  const withUserTx = async (ctx, fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // set_config(..., true) => scoped to THIS transaction only (no leakage across pooled connections).
      await client.query("SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true)", [ctx.userId, ctx.role]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };

  /** Create the demo account on first use, then lock it for this transaction. */
  const lockAccount = async (c, ctx) => {
    await c.query('INSERT INTO trading.accounts (user_id, cash_balance) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING', [ctx.userId, startingCash]);
    const { rows } = await c.query(
      'SELECT id, currency, cash_balance::text AS "cashBalance" FROM trading.accounts WHERE user_id = $1 FOR UPDATE',
      [ctx.userId],
    );
    return rows[0];
  };

  return {
    withUserTx,

    /** Tradable products with their sector, unit of trade, trade lane and compliance flags. */
    async listInstruments() {
      const { rows } = await pool.query(
        `SELECT symbol, name, sector, unit, description,
                base_price::text AS "basePrice",
                required_licence AS "requiredLicence",
                co2e_avoided_kg::float8 AS "co2eAvoidedKg",
                origin, destination
         FROM trading.instruments WHERE active ORDER BY sector, symbol`,
      );
      return rows;
    },

    async listSectors() {
      const { rows } = await pool.query('SELECT code, name, description FROM trading.sectors WHERE active ORDER BY sort_order, code');
      return rows;
    },

    /** Licences held by the calling user (RLS limits the rows to their own). */
    async getLicences(ctx) {
      return withUserTx(ctx, async (c) => {
        const { rows } = await c.query('SELECT licence FROM trading.account_licences WHERE user_id = $1 ORDER BY licence', [ctx.userId]);
        return rows.map((r) => r.licence);
      });
    },

    /** Admin / auditor view of every licence grant. */
    async listAllLicences(ctx) {
      return withUserTx(ctx, async (c) => {
        const { rows } = await c.query(
          `SELECT user_id AS "userId", licence, granted_by AS "grantedBy", granted_at AS "grantedAt"
           FROM trading.account_licences ORDER BY granted_at DESC LIMIT 500`,
        );
        return rows;
      });
    },

    /** Grant a licence (admin only; RLS also blocks self-grants). Returns false if already held. */
    async grantLicence(ctx, userId, licence) {
      return withUserTx(ctx, async (c) => {
        const { rowCount } = await c.query(
          `INSERT INTO trading.account_licences (user_id, licence, granted_by) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, licence) DO NOTHING`,
          [userId, licence, ctx.userId],
        );
        return rowCount === 1;
      });
    },

    /** Revoke a licence. Returns false if it was not held. */
    async revokeLicence(ctx, userId, licence) {
      return withUserTx(ctx, async (c) => {
        const { rowCount } = await c.query('DELETE FROM trading.account_licences WHERE user_id = $1 AND licence = $2', [userId, licence]);
        return rowCount === 1;
      });
    },

    async getPortfolio(ctx) {
      return withUserTx(ctx, async (c) => {
        const account = await lockAccount(c, ctx);
        const { rows: holdings } = await c.query(
          `SELECT symbol, quantity, avg_cost::text AS "avgCost" FROM trading.holdings
           WHERE account_id = $1 AND quantity > 0 ORDER BY symbol`,
          [account.id],
        );
        return { account, holdings };
      });
    },

    /**
     * Execute a market order atomically. Balance and holding checks are done
     * in the UPDATE's WHERE clause, so they cannot be raced.
     */
    async placeMarketOrder(ctx, { symbol, side, quantity, priceCents, idempotencyKey, requiredLicence = null }) {
      return withUserTx(ctx, async (c) => {
        const prior = await c.query(`SELECT ${ORDER_COLS} FROM trading.orders WHERE user_id = $1 AND idempotency_key = $2`, [ctx.userId, idempotencyKey]);
        if (prior.rows[0]) return { order: prior.rows[0], replayed: true };

        const account = await lockAccount(c, ctx); // serialises concurrent orders per user
        const price = centsToDecimal(priceCents);
        let status = 'FILLED';
        let rejectReason = null;

        // Regulated goods (e.g. food imports need an SFC licence): the account must hold the
        // licence. Checked inside the same transaction as the trade.
        if (requiredLicence) {
          const lic = await c.query('SELECT 1 FROM trading.account_licences WHERE user_id = $1 AND licence = $2', [ctx.userId, requiredLicence]);
          if (lic.rowCount === 0) {
            status = 'REJECTED';
            rejectReason = 'LICENCE_REQUIRED';
          }
        }

        if (status === 'REJECTED') {
          // fall through to record the rejected order in the ledger
        } else if (side === 'BUY') {
          const debit = await c.query(
            `UPDATE trading.accounts SET cash_balance = cash_balance - ($1::numeric * $2::integer), updated_at = now()
             WHERE id = $3 AND cash_balance >= ($1::numeric * $2::integer)`,
            [price, quantity, account.id],
          );
          if (debit.rowCount === 0) {
            status = 'REJECTED';
            rejectReason = 'INSUFFICIENT_FUNDS';
          } else {
            await c.query(
              `INSERT INTO trading.holdings (account_id, user_id, symbol, quantity, avg_cost) VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (account_id, symbol) DO UPDATE SET
                 avg_cost = ((trading.holdings.quantity * trading.holdings.avg_cost) + (EXCLUDED.quantity * EXCLUDED.avg_cost))
                            / (trading.holdings.quantity + EXCLUDED.quantity),
                 quantity = trading.holdings.quantity + EXCLUDED.quantity,
                 updated_at = now()`,
              [account.id, ctx.userId, symbol, quantity, price],
            );
          }
        } else {
          const debit = await c.query(
            `UPDATE trading.holdings SET quantity = quantity - $1, updated_at = now()
             WHERE account_id = $2 AND symbol = $3 AND quantity >= $1 RETURNING quantity`,
            [quantity, account.id, symbol],
          );
          if (debit.rowCount === 0) {
            status = 'REJECTED';
            rejectReason = 'INSUFFICIENT_HOLDINGS';
          } else {
            await c.query(
              'UPDATE trading.accounts SET cash_balance = cash_balance + ($1::numeric * $2::integer), updated_at = now() WHERE id = $3',
              [price, quantity, account.id],
            );
            if (debit.rows[0].quantity === 0) {
              await c.query('DELETE FROM trading.holdings WHERE account_id = $1 AND symbol = $2', [account.id, symbol]);
            }
          }
        }

        const { rows } = await c.query(
          `INSERT INTO trading.orders (account_id, user_id, symbol, side, quantity, price, status, reject_reason, idempotency_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${ORDER_COLS}`,
          [account.id, ctx.userId, symbol, side, quantity, price, status, rejectReason, idempotencyKey],
        );
        return { order: rows[0], replayed: false };
      });
    },

    /**
     * Keyset ("seek") pagination - O(log n) regardless of page depth, unlike OFFSET.
     * @param {{ userId: string, role: string }} ctx
     * @param {{ limit: number, cursor?: { createdAt: string, id: string }, allUsers?: boolean }} q
     */
    async listOrders(ctx, { limit, cursor, allUsers = false }) {
      return withUserTx(ctx, async (c) => {
        const params = [limit, cursor?.createdAt ?? null, cursor?.id ?? null];
        let where = '($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))';
        if (!allUsers) {
          params.push(ctx.userId);
          where += ' AND user_id = $4';
        }
        const { rows } = await c.query(`SELECT ${ORDER_COLS} FROM trading.orders WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $1`, params);
        return rows;
      });
    },
  };
}
