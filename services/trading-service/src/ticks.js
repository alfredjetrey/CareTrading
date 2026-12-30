/**
 * Market tick persistence in MongoDB (time-series collection).
 * Ticks are buffered and written in batches (one round-trip every few
 * seconds instead of one per price change) - cheap and fast.
 */

/**
 * @param {import('mongodb').Db | null} db
 * @param {import('pino').Logger} logger
 */
export function createTickStore(db, logger) {
  const buffer = [];
  const MAX_BUFFER = 10_000; // backpressure: drop oldest if Mongo is unavailable

  return {
    /** @param {{ symbol: string, priceCents: number, ts: Date }[]} ticks */
    add(ticks) {
      buffer.push(...ticks);
      if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER);
    },
    async flush() {
      if (!db || buffer.length === 0) return;
      const batch = buffer.splice(0, buffer.length);
      try {
        await db.collection('market_ticks').insertMany(batch, { ordered: false });
      } catch (err) {
        logger.error({ err: err.message, dropped: batch.length }, 'failed to persist ticks');
      }
    },
    /**
     * @param {string} symbol already validated against the instrument list
     * @param {number} limit
     */
    async history(symbol, limit) {
      if (!db) return [];
      const docs = await db
        .collection('market_ticks')
        .find({ symbol }, { projection: { _id: 0, priceCents: 1, ts: 1 } })
        .sort({ ts: -1 })
        .limit(limit)
        .toArray();
      return docs.reverse().map((d) => ({ ts: d.ts.toISOString(), price: d.priceCents / 100 }));
    },
  };
}
