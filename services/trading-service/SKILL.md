---
name: caretrading-trading-service
description: How the multi-sector trading engine works (catalogue, server-side pricing, orders, regulated-goods licences, CO2e metric) and the rules for changing it safely. Read before adding products, sectors, licences or trading endpoints.
---

# trading-service

The platform models Care Trading Inc.'s six business areas: Rice Trading, Agricultural Trading (to African markets), Paper Recycling, Consumer Products, International Logistics and Africa Supply Chain. Products are goods (tonnes, cases) or services (container slots, pallet-weeks, shipments, truckloads), each on a trade lane (`origin` → `destination`). Every price is per unit of trade.

## Files
| File | Purpose |
|---|---|
| `src/app.js` | Routes, validation, role checks, audit events. Caches the catalogue in memory. |
| `src/repository.js` | SQL. Every user-scoped query runs in `withUserTx` so PostgreSQL row-level security applies. |
| `src/market.js` | Simulated price feed. Starts from each product's `base_price`; moves stay within ±30 %. |
| `src/ticks.js` | Batches price ticks into the MongoDB time-series collection. |
| `src/money.js` | Integer-cent helpers. Never use floats for money. |

## Rules
1. **The server sets the price.** The order body has no price field (`.strict()` schema).
2. **Regulated products:** if `required_licence` is set, the licence check runs inside the order transaction. A missing licence gives a `REJECTED` order with reason `LICENCE_REQUIRED`, which is recorded in the ledger and the audit trail.
3. **Licences:** only an admin grants or revokes them, never for themselves (API check plus RLS policy). Grantable values are the `LICENCES` constant in `app.js`; keep it in step with the catalogue and the OpenAPI enum.
4. **Food imports into Canada** need `SFC_LICENCE` (Safe Food for Canadians licence). Set `required_licence` on every food product delivered to Canada; exports and non-food products leave it NULL.
5. **Business data only.** Counterparties are businesses; never store personal data about individuals beyond the login account.

## Adding a product or sector
1. Write a new migration (never edit an applied one): `INSERT INTO trading.instruments (symbol, name, sector, unit, base_price, required_licence, co2e_avoided_kg, origin, destination, description) ...`. Symbols are 2-6 capital letters.
2. A new business area goes into `trading.sectors`, plus the `SectorCode` type, `SECTOR_LABELS` and a `.sector-badge--<code>` colour in the front end.
3. A new licence: add it to `LICENCES` and to the OpenAPI enum. The admin Users page picks it up automatically.
4. Restart the service so the market feed and catalogue cache load the new rows.
