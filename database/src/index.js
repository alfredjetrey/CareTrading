/**
 * One-shot database initialisation job (docker compose "db-init" service,
 * ECS run-task / GitHub Actions step in the cloud). Exits non-zero on failure
 * so the deployment pipeline stops before new application code goes live.
 */
import { readFileSync } from 'node:fs';
import { migratePostgres } from './migrate-postgres.js';
import { bootstrapMongo } from './bootstrap-mongo.js';

const required = (name) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
};

const ssl =
  process.env.DB_SSL === 'true'
    ? { rejectUnauthorized: true, ...(process.env.DB_SSL_CA_PATH ? { ca: readFileSync(process.env.DB_SSL_CA_PATH, 'utf8') } : {}) }
    : false;

try {
  await migratePostgres({
    connectionString: process.env.MIGRATOR_DATABASE_URL || undefined, // else PGHOST/PGUSER/PGPASSWORD
    ssl,
    rolePasswords: {
      ct_auth_app: process.env.AUTH_DB_PASSWORD,
      ct_trading_app: process.env.TRADING_DB_PASSWORD,
    },
  });
  await bootstrapMongo({
    adminUrl: required('MONGO_ADMIN_URL'),
    adminAuth: process.env.MONGO_ADMIN_PASSWORD ? { username: process.env.MONGO_ADMIN_USERNAME, password: process.env.MONGO_ADMIN_PASSWORD } : undefined,
    dbName: process.env.MONGO_DB ?? 'caretrading',
    users: { audit: process.env.MONGO_AUDIT_PASSWORD, trading: process.env.MONGO_TRADING_PASSWORD },
  });
  console.log('database initialisation complete');
} catch (err) {
  console.error('database initialisation failed:', err.message);
  process.exit(1);
}
