/**
 * Simulated market-data feed (demo only - fictional products and prices).
 *
 * Prices follow a bounded random walk. The trading engine ALWAYS executes at
 * the server-side price from this feed; clients cannot submit a price, which
 * removes a whole class of tampering attacks.
 */

/**
 * @param {{
 *   symbols: string[],
 *   basePrices?: Record<string, number>,   reference price in CENTS per symbol (from the catalogue)
 *   intervalMs?: number,
 *   random?: () => number,
 *   onTick?: (ticks: object[]) => void,
 * }} opts
 */
export function createMarket({ symbols, basePrices = {}, intervalMs = 2000, random = Math.random, onTick }) {
  /** @type {Map<string, { symbol: string, priceCents: number, openCents: number, ts: Date }>} */
  const quotes = new Map();
  for (const symbol of symbols) {
    const base = basePrices[symbol] ?? 5000;
    quotes.set(symbol, { symbol, priceCents: base, openCents: base, ts: new Date() });
  }

  const tick = () => {
    const now = new Date();
    const batch = [];
    for (const q of quotes.values()) {
      // +/- 0.6% step, price floor of $1.00; drift capped at +/- 30% of the
      // reference price so physical goods stay in a realistic band.
      const step = Math.round(q.priceCents * (random() - 0.5) * 0.012);
      const floor = Math.max(100, Math.round(q.openCents * 0.7));
      const ceiling = Math.round(q.openCents * 1.3);
      q.priceCents = Math.min(ceiling, Math.max(floor, q.priceCents + step));
      q.ts = now;
      batch.push({ symbol: q.symbol, priceCents: q.priceCents, ts: now });
    }
    onTick?.(batch);
  };

  let timer;
  return {
    start() {
      timer = setInterval(tick, intervalMs);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
    },
    tick,
    has: (symbol) => quotes.has(symbol),
    /** @param {string} symbol */
    getQuote(symbol) {
      const q = quotes.get(symbol);
      return q ? toDto(q) : null;
    },
    getQuotes: () => [...quotes.values()].map(toDto),
    priceCents: (symbol) => quotes.get(symbol)?.priceCents ?? null,
  };
}

const toDto = (q) => ({
  symbol: q.symbol,
  price: q.priceCents / 100,
  change: (q.priceCents - q.openCents) / 100,
  changePct: Number((((q.priceCents - q.openCents) / q.openCents) * 100).toFixed(2)),
  ts: q.ts.toISOString(),
});
