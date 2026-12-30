/**
 * Dashboard: the trader's inventory (goods and capacity they hold), sector
 * exposure, recycling impact, and the live market across Care Trading Inc.'s
 * six business areas.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { tradingApi } from '../api/endpoints';
import { useAuth } from '../auth/AuthContext';
import { ErrorMessage } from '../components/ErrorMessage';
import { Spinner } from '../components/Spinner';
import { SectorBadge, SectorTabs } from '../components/SectorTabs';
import { laneOf, licenceName, useCatalog } from '../components/catalog';
import { fmtMoney, fmtPct } from '../components/format';
import { ResponsiveTable } from '../components/ResponsiveTable';

const kg = new Intl.NumberFormat('en-CA', { maximumFractionDigits: 0 });

export default function DashboardPage() {
  const { user, hasRole } = useAuth();
  const isTrader = hasRole('trader');
  const [sector, setSector] = useState('ALL');
  const catalog = useCatalog();

  // Live quotes, polled every 3s (pauses automatically when the tab is hidden).
  const quotes = useQuery({ queryKey: ['quotes'], queryFn: tradingApi.quotes, refetchInterval: 3000 });
  const portfolio = useQuery({ queryKey: ['portfolio'], queryFn: tradingApi.portfolio, enabled: isTrader, refetchInterval: 5000 });

  const rows = (quotes.data?.quotes ?? [])
    .map((q) => ({ q, p: catalog.product(q.symbol) }))
    .filter(({ p }) => p && (sector === 'ALL' || p.sector === sector));

  return (
    <>
      <h1>Welcome, {user?.displayName}</h1>
      <p className="muted">
        Import, export and distribution across Care Trading&apos;s business areas: rice, agricultural commodities for African markets, recycled
        paper, consumer products, international logistics and East African supply chain services.
      </p>

      {isTrader && (
        <section aria-labelledby="portfolio-h">
          <h2 id="portfolio-h">My inventory</h2>
          {portfolio.isPending ? (
            <Spinner />
          ) : portfolio.error ? (
            <ErrorMessage error={portfolio.error} />
          ) : (
            <>
              <div className="kpis">
                <div className="kpi card">
                  <span className="kpi__label">Total value</span>
                  <span className="kpi__value">{fmtMoney(portfolio.data.totalValue)}</span>
                </div>
                <div className="kpi card">
                  <span className="kpi__label">Available funds</span>
                  <span className="kpi__value">{fmtMoney(portfolio.data.cash)}</span>
                </div>
                <div className="kpi card">
                  <span className="kpi__label">Inventory value</span>
                  <span className="kpi__value">{fmtMoney(portfolio.data.marketValue)}</span>
                </div>
                <div className="kpi kpi--green card" title="Estimated emissions avoided by the recovered paper you hold, compared with virgin fibre">
                  <span className="kpi__label">CO₂e avoided</span>
                  <span className="kpi__value">{kg.format(portfolio.data.sustainability.co2eAvoidedKg)} kg</span>
                </div>
              </div>

              {portfolio.data.sectors.length > 0 && (
                <div className="sector-cards" aria-label="Inventory value by business area">
                  {portfolio.data.sectors.map((s) => (
                    <div key={s.sector} className="card sector-card">
                      <SectorBadge code={s.sector} name={catalog.sectorName(s.sector)} />
                      <strong>{fmtMoney(s.marketValue)}</strong>
                    </div>
                  ))}
                </div>
              )}

              <ResponsiveTable>
                  <caption className="sr-only">Inventory positions</caption>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Business area</th>
                      <th className="num">Qty</th>
                      <th className="num">Avg cost</th>
                      <th className="num">Price</th>
                      <th className="num">Value</th>
                      <th className="num">Unrealized P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {portfolio.data.positions.length === 0 && (
                      <tr>
                        <td colSpan={7} className="muted">
                          No inventory yet. <Link to="/trade">Place your first order</Link>.
                        </td>
                      </tr>
                    )}
                    {portfolio.data.positions.map((p) => (
                      <tr key={p.symbol}>
                        <td>
                          <strong>{p.symbol}</strong> <span className="muted">{p.name}</span>
                        </td>
                        <td>
                          <SectorBadge code={p.sector} name={catalog.sectorName(p.sector)} />
                        </td>
                        <td className="num">
                          {p.quantity} <span className="unit">{p.unit}</span>
                        </td>
                        <td className="num">{fmtMoney(p.avgCost)}</td>
                        <td className="num">{fmtMoney(p.price)}</td>
                        <td className="num">{fmtMoney(p.marketValue)}</td>
                        <td className={`num ${p.unrealizedPnl >= 0 ? 'up' : 'down'}`}>{fmtMoney(p.unrealizedPnl)}</td>
                      </tr>
                    ))}
                  </tbody>
                </ResponsiveTable>
            </>
          )}
        </section>
      )}

      <section aria-labelledby="market-h">
        <h2 id="market-h">
          Market <span className="live">live</span>
        </h2>
        <SectorTabs sectors={catalog.sectors} value={sector} onChange={setSector} />
        {quotes.isPending || catalog.isPending ? (
          <Spinner />
        ) : quotes.error || catalog.error ? (
          <ErrorMessage error={quotes.error ?? catalog.error} />
        ) : (
          <ResponsiveTable>
              <caption className="sr-only">Live prices</caption>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Product</th>
                  <th>Trade lane</th>
                  <th>Business area</th>
                  <th className="num">Price</th>
                  <th className="num">Change</th>
                  {isTrader && <th aria-label="Actions" />}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ q, p }) => (
                  <tr key={q.symbol}>
                    <td>
                      <strong>{q.symbol}</strong>
                    </td>
                    <td>
                      {p!.name}
                      {p!.requiredLicence && (
                        <span className="licence-tag" title={`Requires a ${licenceName(p!.requiredLicence)}`}>
                          Licensed
                        </span>
                      )}
                    </td>
                    <td className="small">{laneOf(p!)}</td>
                    <td>
                      <SectorBadge code={p!.sector} name={catalog.sectorName(p!.sector)} />
                    </td>
                    <td className="num">
                      {fmtMoney(q.price)} <span className="unit">/ {p!.unit}</span>
                    </td>
                    <td className={`num ${q.change >= 0 ? 'up' : 'down'}`}>{fmtPct(q.changePct)}</td>
                    {isTrader && (
                      <td className="num">
                        <Link className="btn btn--small" to={`/trade?symbol=${q.symbol}`}>
                          Trade
                        </Link>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </ResponsiveTable>
        )}
      </section>
    </>
  );
}
