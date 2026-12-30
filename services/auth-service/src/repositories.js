/**
 * PostgreSQL repositories for auth-service.
 * ALL queries are parameterised ($1, $2 ...) - user input is never
 * concatenated into SQL, eliminating SQL injection by construction.
 */

const USER_COLUMNS = `id, username, display_name AS "displayName", password_hash AS "passwordHash", role, status,
  failed_logins AS "failedLogins", locked_until AS "lockedUntil", last_login_at AS "lastLoginAt", created_at AS "createdAt",
  identity_provider AS "identityProvider"`;

/** @param {import('pg').Pool} pool */
export function createUserRepo(pool) {
  return {
    async findByUsername(username) {
      const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM auth.users WHERE lower(username) = lower($1)`, [username]);
      return rows[0] ?? null;
    },
    async findById(id) {
      const { rows } = await pool.query(`SELECT ${USER_COLUMNS} FROM auth.users WHERE id = $1`, [id]);
      return rows[0] ?? null;
    },
    /** @returns {Promise<object|null>} null when username already taken */
    async create({ username, displayName, passwordHash, role = 'trader' }) {
      const { rows } = await pool.query(
        `INSERT INTO auth.users (username, display_name, password_hash, role) VALUES ($1, $2, $3, $4)
         ON CONFLICT ((lower(username))) DO NOTHING RETURNING ${USER_COLUMNS}`,
        [username, displayName, passwordHash, role],
      );
      return rows[0] ?? null;
    },
    /** Federated accounts are matched ONLY on (issuer, subject). */
    async findByExternal(issuer, subject) {
      const { rows } = await pool.query(
        `SELECT ${USER_COLUMNS} FROM auth.users WHERE identity_provider = 'oidc' AND external_issuer = $1 AND external_subject = $2`,
        [issuer, subject],
      );
      return rows[0] ?? null;
    },
    /** Just-in-time provisioning. Returns null on any clash. */
    async createExternal({ issuer, subject, username, displayName, role }) {
      const { rows } = await pool.query(
        `INSERT INTO auth.users (username, display_name, role, identity_provider, external_issuer, external_subject)
         VALUES ($1, $2, $3, 'oidc', $4, $5) ON CONFLICT DO NOTHING RETURNING ${USER_COLUMNS}`,
        [username, displayName, role, issuer, subject],
      );
      return rows[0] ?? null;
    },
    /** The identity provider is the source of truth for name and role. */
    async syncExternal(id, { displayName, role }) {
      const { rows } = await pool.query(
        `UPDATE auth.users SET display_name = $2, role = $3, updated_at = now() WHERE id = $1 RETURNING ${USER_COLUMNS}`,
        [id, displayName, role],
      );
      return rows[0];
    },
    /** Atomically increments failures and applies the lockout window. */
    async recordFailedLogin(id, maxAttempts, lockMinutes) {
      const { rows } = await pool.query(
        `UPDATE auth.users SET failed_logins = failed_logins + 1,
           locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END,
           updated_at = now()
         WHERE id = $1 RETURNING failed_logins AS "failedLogins", locked_until AS "lockedUntil"`,
        [id, maxAttempts, lockMinutes],
      );
      return rows[0];
    },
    async recordSuccessfulLogin(id) {
      await pool.query(
        'UPDATE auth.users SET failed_logins = 0, locked_until = NULL, last_login_at = now(), updated_at = now() WHERE id = $1',
        [id],
      );
    },
    async updatePasswordHash(id, passwordHash) {
      await pool.query('UPDATE auth.users SET password_hash = $2, updated_at = now() WHERE id = $1', [id, passwordHash]);
    },
    async list({ limit, offset }) {
      const { rows } = await pool.query(
        `SELECT ${USER_COLUMNS} FROM auth.users ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
        [limit, offset],
      );
      return rows;
    },
    async update(id, { role, status }) {
      const { rows } = await pool.query(
        `UPDATE auth.users SET role = COALESCE($2, role), status = COALESCE($3, status),
           failed_logins = CASE WHEN $3 = 'active' THEN 0 ELSE failed_logins END,
           locked_until = CASE WHEN $3 = 'active' THEN NULL ELSE locked_until END,
           updated_at = now()
         WHERE id = $1 RETURNING ${USER_COLUMNS}`,
        [id, role ?? null, status ?? null],
      );
      return rows[0] ?? null;
    },
  };
}

/** @param {import('pg').Pool} pool */
export function createTokenRepo(pool) {
  return {
    async insert({ userId, tokenHash, familyId, expiresAt }) {
      const { rows } = await pool.query(
        'INSERT INTO auth.refresh_tokens (user_id, token_hash, family_id, expires_at) VALUES ($1, $2, $3, $4) RETURNING id',
        [userId, tokenHash, familyId, expiresAt],
      );
      return rows[0].id;
    },
    /**
     * Rotate inside ONE transaction with a row lock, so two concurrent refreshes
     * with the same token cannot both succeed.
     * @returns {Promise<{ status: 'ok'|'reused'|'invalid', userId?: string, familyId?: string }>}
     */
    async rotate(oldHash, newHash, expiresAt) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          `SELECT id, user_id AS "userId", family_id AS "familyId", revoked_at AS "revokedAt", expires_at AS "expiresAt"
           FROM auth.refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
          [oldHash],
        );
        const row = rows[0];
        if (!row) {
          await client.query('ROLLBACK');
          return { status: 'invalid' };
        }
        if (row.revokedAt) {
          // Replay of an already-rotated token => assume theft, kill the family.
          await client.query('UPDATE auth.refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL', [row.familyId]);
          await client.query('COMMIT');
          return { status: 'reused', userId: row.userId };
        }
        if (new Date(row.expiresAt) <= new Date()) {
          await client.query('ROLLBACK');
          return { status: 'invalid' };
        }
        const { rows: ins } = await client.query(
          'INSERT INTO auth.refresh_tokens (user_id, token_hash, family_id, expires_at) VALUES ($1, $2, $3, $4) RETURNING id',
          [row.userId, newHash, row.familyId, expiresAt],
        );
        await client.query('UPDATE auth.refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1', [row.id, ins[0].id]);
        await client.query('COMMIT');
        return { status: 'ok', userId: row.userId, familyId: row.familyId };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async revokeByHash(hash) {
      await pool.query(
        `UPDATE auth.refresh_tokens SET revoked_at = now()
         WHERE family_id = (SELECT family_id FROM auth.refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL`,
        [hash],
      );
    },
    async revokeAllForUser(userId) {
      await pool.query('UPDATE auth.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
    },
    /** Housekeeping: delete tokens expired for more than a day. */
    async purgeExpired() {
      const { rowCount } = await pool.query("DELETE FROM auth.refresh_tokens WHERE expires_at < now() - interval '1 day'");
      return rowCount;
    },
  };
}
