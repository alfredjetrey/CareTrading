import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { auditApi, tradingApi } from '../api/endpoints';
import { ErrorMessage } from '../components/ErrorMessage';
import { Spinner } from '../components/Spinner';
import { fmtDate } from '../components/format';
import { OrdersTable } from './OrdersTable';
import { ResponsiveTable } from '../components/ResponsiveTable';

/** Read-only oversight for admins and auditors: audit trail + all orders. */
export default function OversightPage() {
  const [tab, setTab] = useState<'audit' | 'orders'>('audit');
  const [type, setType] = useState('');
  const [outcome, setOutcome] = useState('');

  const events = useQuery({ queryKey: ['audit', type, outcome], queryFn: () => auditApi.events({ type, outcome }), enabled: tab === 'audit' });
  const orders = useInfiniteQuery({
    queryKey: ['all-orders'],
    queryFn: ({ pageParam }) => tradingApi.allOrders(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: tab === 'orders',
  });

  return (
    <>
      <h1>Oversight</h1>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'audit'} className={tab === 'audit' ? 'active' : ''} onClick={() => setTab('audit')}>
          Audit trail
        </button>
        <button role="tab" aria-selected={tab === 'orders'} className={tab === 'orders' ? 'active' : ''} onClick={() => setTab('orders')}>
          All orders
        </button>
      </div>

      {tab === 'audit' && (
        <section>
          <div className="filters">
            <label>
              Event type
              <select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="">All</option>
                <option value="auth.login">auth.login</option>
                <option value="auth.sso_login">auth.sso_login</option>
                <option value="auth.register">auth.register</option>
                <option value="auth.refresh.reuse_detected">auth.refresh.reuse_detected</option>
                <option value="auth.password_change">auth.password_change</option>
                <option value="admin.user_update">admin.user_update</option>
                <option value="trading.order">trading.order</option>
                <option value="trading.licence_grant">trading.licence_grant</option>
                <option value="trading.licence_revoke">trading.licence_revoke</option>
                <option value="security.honeypot">security.honeypot</option>
              </select>
            </label>
            <label>
              Outcome
              <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                <option value="">All</option>
                <option value="success">success</option>
                <option value="failure">failure</option>
                <option value="denied">denied</option>
              </select>
            </label>
          </div>
          {events.isPending ? (
            <Spinner />
          ) : events.error ? (
            <ErrorMessage error={events.error} />
          ) : (
            <ResponsiveTable>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Event</th>
                    <th>Outcome</th>
                    <th>Actor</th>
                    <th>Service</th>
                    <th>Details</th>
                    <th>Integrity</th>
                  </tr>
                </thead>
                <tbody>
                  {events.data.events.length === 0 && (
                    <tr>
                      <td colSpan={7} className="muted">
                        No events match.
                      </td>
                    </tr>
                  )}
                  {events.data.events.map((e, i) => (
                    <tr key={`${e.ts}-${i}`}>
                      <td>{fmtDate(e.ts)}</td>
                      <td>
                        <code>{e.type}</code>
                      </td>
                      <td>
                        <span className={`badge badge--${e.outcome}`}>{e.outcome}</span>
                      </td>
                      <td>
                        {e.actorId ? <code title={e.actorId}>{e.actorId.slice(0, 8)}</code> : '-'} {e.actorRole && <span className="muted">({e.actorRole})</span>}
                      </td>
                      <td>{e.service}</td>
                      <td className="small">
                        {e.metadata
                          ? Object.entries(e.metadata)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(', ')
                          : ''}
                      </td>
                      <td>
                        <span className={`badge ${e.integrity === 'valid' ? 'badge--success' : 'badge--failure'}`}>{e.integrity === 'valid' ? '✓ verified' : '⚠ tampered'}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </ResponsiveTable>
          )}
        </section>
      )}

      {tab === 'orders' && (
        <section>
          {orders.isPending ? <Spinner /> : orders.error ? <ErrorMessage error={orders.error} /> : <OrdersTable orders={orders.data.pages.flatMap((p) => p.orders)} showUser />}
          {orders.hasNextPage && (
            <button className="btn" onClick={() => orders.fetchNextPage()} disabled={orders.isFetchingNextPage}>
              Load more
            </button>
          )}
        </section>
      )}
    </>
  );
}
