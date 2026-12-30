/** In-memory fakes of the auth repositories (behave like the SQL versions). */
import { randomUUID } from 'node:crypto';

export function fakeUserRepo() {
  const rows = new Map();
  return {
    rows,
    async findByUsername(username) {
      return [...rows.values()].find((u) => u.username === username.toLowerCase()) ?? null;
    },
    async findById(id) {
      return rows.get(id) ?? null;
    },
    async create({ username, displayName, passwordHash, role = 'trader' }) {
      if (await this.findByUsername(username)) return null;
      const u = { id: randomUUID(), username, displayName, passwordHash, role, status: 'active', failedLogins: 0, lockedUntil: null, createdAt: new Date() };
      rows.set(u.id, u);
      return u;
    },
    async findByExternal(issuer, subject) {
      return [...rows.values()].find((u) => u.externalIssuer === issuer && u.externalSubject === subject) ?? null;
    },
    async createExternal({ issuer, subject, username, displayName, role }) {
      const u = await this.create({ username, displayName, passwordHash: null, role });
      return u && Object.assign(u, { identityProvider: 'oidc', externalIssuer: issuer, externalSubject: subject });
    },
    async syncExternal(id, { displayName, role }) {
      return Object.assign(rows.get(id), { displayName, role });
    },
    async recordFailedLogin(id, max, mins) {
      const u = rows.get(id);
      u.failedLogins += 1;
      if (u.failedLogins >= max) u.lockedUntil = new Date(Date.now() + mins * 60_000);
      return { failedLogins: u.failedLogins, lockedUntil: u.lockedUntil };
    },
    async recordSuccessfulLogin(id) {
      Object.assign(rows.get(id), { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() });
    },
    async updatePasswordHash(id, passwordHash) {
      rows.get(id).passwordHash = passwordHash;
    },
    async list() {
      return [...rows.values()];
    },
    async update(id, { role, status }) {
      const u = rows.get(id);
      if (!u) return null;
      if (role) u.role = role;
      if (status) u.status = status;
      return u;
    },
  };
}

export function fakeTokenRepo() {
  const rows = [];
  return {
    rows,
    async insert({ userId, tokenHash, familyId, expiresAt }) {
      const id = randomUUID();
      rows.push({ id, userId, tokenHash, familyId, expiresAt, revokedAt: null });
      return id;
    },
    async rotate(oldHash, newHash, expiresAt) {
      const row = rows.find((r) => r.tokenHash.equals(oldHash));
      if (!row) return { status: 'invalid' };
      if (row.revokedAt) {
        rows.filter((r) => r.familyId === row.familyId).forEach((r) => (r.revokedAt ??= new Date()));
        return { status: 'reused', userId: row.userId };
      }
      row.revokedAt = new Date();
      await this.insert({ userId: row.userId, tokenHash: newHash, familyId: row.familyId, expiresAt });
      return { status: 'ok', userId: row.userId, familyId: row.familyId };
    },
    async revokeByHash(hash) {
      const row = rows.find((r) => r.tokenHash.equals(hash));
      if (row) rows.filter((r) => r.familyId === row.familyId).forEach((r) => (r.revokedAt ??= new Date()));
    },
    async revokeAllForUser(userId) {
      rows.filter((r) => r.userId === userId).forEach((r) => (r.revokedAt ??= new Date()));
    },
  };
}
