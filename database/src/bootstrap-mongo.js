/**
 * MongoDB bootstrap: collections, JSON-schema validators, indexes and
 * least-privilege users. Idempotent - safe to run on every deploy.
 *
 * Collections
 *  - audit_events  : append-only security/business audit trail (audit-service)
 *  - market_ticks  : time-series price history (trading-service)
 *
 * Roles (custom, least privilege)
 *  - ctAuditWriter : insert + find on audit_events (NO update / remove => append-only)
 *  - ctMarketData  : insert + find on market_ticks
 */
import { MongoClient } from 'mongodb';

const AUDIT_SCHEMA = {
  bsonType: 'object',
  required: ['ts', 'type', 'outcome', 'service', 'hmac'],
  additionalProperties: true,
  properties: {
    ts: { bsonType: 'date' },
    type: { bsonType: 'string', maxLength: 64 },
    outcome: { enum: ['success', 'failure', 'denied'] },
    service: { bsonType: 'string', maxLength: 32 },
    actorId: { bsonType: ['string', 'null'], maxLength: 64 },
    actorRole: { bsonType: ['string', 'null'], maxLength: 16 },
    target: { bsonType: ['string', 'null'], maxLength: 128 },
    requestId: { bsonType: ['string', 'null'], maxLength: 64 },
    hmac: { bsonType: 'string', minLength: 64, maxLength: 64 },
  },
};

/**
 * @param {{ adminUrl: string, adminAuth?: { username: string, password: string }, dbName: string, users: { audit?: string, trading?: string }, log?: (m: string) => void }} opts
 */
export async function bootstrapMongo({ adminUrl, adminAuth, dbName, users, log = console.log }) {
  const client = new MongoClient(adminUrl, { serverSelectionTimeoutMS: 10_000, ...(adminAuth ? { auth: adminAuth } : {}) });
  await client.connect();
  try {
    const db = client.db(dbName);
    const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));

    if (!existing.has('audit_events')) {
      await db.createCollection('audit_events', { validator: { $jsonSchema: AUDIT_SCHEMA }, validationLevel: 'strict' });
      log('created audit_events');
    }
    await db.collection('audit_events').createIndexes([
      { key: { ts: -1 }, name: 'ts_desc' },
      { key: { actorId: 1, ts: -1 }, name: 'actor_ts' },
      { key: { type: 1, ts: -1 }, name: 'type_ts' },
    ]);

    if (!existing.has('market_ticks')) {
      try {
        // Time-series collection: compressed, optimised for append + range scans.
        await db.createCollection('market_ticks', {
          timeseries: { timeField: 'ts', metaField: 'symbol', granularity: 'seconds' },
          expireAfterSeconds: 7 * 24 * 3600,
        });
      } catch {
        // Fallback for MongoDB-compatible services without time-series support (e.g. DocumentDB).
        await db.createCollection('market_ticks');
        await db.collection('market_ticks').createIndex({ ts: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });
      }
      log('created market_ticks');
    }
    await db.collection('market_ticks').createIndex({ symbol: 1, ts: -1 });

    // Least-privilege custom roles + users.
    const ensureRole = async (role, privileges) => {
      const info = await db.command({ rolesInfo: role });
      if (info.roles.length === 0) await db.command({ createRole: role, privileges, roles: [] });
      else await db.command({ updateRole: role, privileges, roles: [] });
    };
    const ensureUser = async (user, pwd, role) => {
      if (!pwd) return;
      const info = await db.command({ usersInfo: user });
      if (info.users.length === 0) await db.command({ createUser: user, pwd, roles: [{ role, db: dbName }] });
      else await db.command({ updateUser: user, pwd, roles: [{ role, db: dbName }] });
      log(`user ${user} ready`);
    };
    try {
      await ensureRole('ctAuditWriter', [{ resource: { db: dbName, collection: 'audit_events' }, actions: ['insert', 'find'] }]);
      await ensureRole('ctMarketData', [{ resource: { db: dbName, collection: 'market_ticks' }, actions: ['insert', 'find'] }]);
      await ensureUser('ct_audit_svc', users.audit, 'ctAuditWriter');
      await ensureUser('ct_trading_svc', users.trading, 'ctMarketData');
    } catch (err) {
      log(`WARNING: could not manage Mongo roles/users (${err.message}). Configure them in your managed service.`);
    }
  } finally {
    await client.close();
  }
}
