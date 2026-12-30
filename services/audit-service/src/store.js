/**
 * MongoDB access for audit events. Query filters are built ONLY from
 * zod-validated primitive strings - never from raw request objects - so
 * operator injection ({ "$ne": ... }) is impossible.
 * @param {import('mongodb').Db} db
 */
export function createAuditStore(db) {
  const col = db.collection('audit_events');
  return {
    insert: (doc) => col.insertOne(doc),
    /**
     * @param {{ type?: string, actorId?: string, outcome?: string, before?: Date, limit: number }} q
     */
    async list(q) {
      const filter = {};
      if (q.type) filter.type = String(q.type);
      if (q.actorId) filter.actorId = String(q.actorId);
      if (q.outcome) filter.outcome = String(q.outcome);
      if (q.before) filter.ts = { $lt: q.before };
      return col.find(filter, { projection: { _id: 0 } }).sort({ ts: -1 }).limit(q.limit).toArray();
    },
  };
}
