/**
 * Development-only demo users (one per role). Disabled in production by config.
 * Uses synthetic identities only - never real people's data.
 */
import { hashPassword } from './password.js';

const DEMO_USERS = [
  { username: 'admin.demo', displayName: 'Demo Administrator', role: 'admin' },
  { username: 'trader.demo', displayName: 'Demo Trader', role: 'trader' },
  { username: 'auditor.demo', displayName: 'Demo Auditor', role: 'auditor' },
];

/**
 * @param {ReturnType<import('./repositories.js').createUserRepo>} users
 * @param {string} password
 * @param {import('pino').Logger} logger
 */
export async function seedDemoUsers(users, password, logger) {
  if (!password || password.length < 12) {
    logger.warn('SEED_DEMO_USERS is on but DEMO_USER_PASSWORD is missing/too short - skipping seed');
    return;
  }
  for (const u of DEMO_USERS) {
    if (await users.findByUsername(u.username)) continue;
    await users.create({ ...u, passwordHash: await hashPassword(password) });
    logger.info({ username: u.username, role: u.role }, 'seeded demo user');
  }
}
