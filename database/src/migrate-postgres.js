/**
 * Minimal, auditable PostgreSQL migrator.
 *
 * - Applies ./postgres/migrations/*.sql in lexical order, each in its own
 *   transaction, recording a SHA-256 checksum so an already-applied migration
 *   that was edited afterwards is detected (tamper / drift detection).
 * - Uses an advisory lock so concurrent deploys cannot race.
 * - Activates the application login roles with passwords taken from secrets.
 *   Passwords are passed through format('%L') - never string-concatenated.
 */
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'postgres', 'migrations');
const LOCK_ID = 727_001;

/**
 * @param {{ connectionString?: string, ssl?: object|false, rolePasswords?: Record<string, string>, log?: (m: string) => void }} opts
 */
export async function migratePostgres({ connectionString, ssl = false, rolePasswords = {}, log = console.log }) {
  const client = new pg.Client({ connectionString, ssl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);

    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    const { rows } = await client.query('SELECT name, checksum FROM public.schema_migrations');
    const applied = new Map(rows.map((r) => [r.name, r.checksum]));

    for (const file of files) {
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (applied.has(file)) {
        if (applied.get(file) !== checksum) throw new Error(`Migration ${file} was modified after being applied`);
        continue;
      }
      log(`applying ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    // Enable LOGIN for app roles with secret-managed passwords.
    for (const [role, password] of Object.entries(rolePasswords)) {
      if (!password) continue;
      if (!/^ct_[a-z_]+_app$/.test(role)) throw new Error(`Refusing to manage unexpected role ${role}`);
      if (password.length < 16) throw new Error(`Password for ${role} is too short (min 16)`);
      const { rows: stmt } = await client.query("SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', $1::text, $2::text) AS sql", [role, password]);
      await client.query(stmt[0].sql);
      log(`role ${role} enabled for login`);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    await client.end();
  }
}
