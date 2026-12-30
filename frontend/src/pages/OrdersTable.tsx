import type { Order } from '../api/types';
import { fmtDate, fmtMoney } from '../components/format';
import { ResponsiveTable } from '../components/ResponsiveTable';

/** Shared orders table (own orders and oversight view). */
export function OrdersTable({ orders, showUser = false }: { orders: Order[]; showUser?: boolean }) {
  return (
    <ResponsiveTable>
        <thead>
          <tr>
            <th>Time</th>
            {showUser && <th>User</th>}
            <th>Symbol</th>
            <th>Side</th>
            <th className="num">Qty</th>
            <th className="num">Price</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {orders.length === 0 && (
            <tr>
              <td colSpan={showUser ? 7 : 6} className="muted">
                No orders yet.
              </td>
            </tr>
          )}
          {orders.map((o) => (
            <tr key={o.id}>
              <td>{fmtDate(o.createdAt)}</td>
              {showUser && (
                <td>
                  <code title={o.userId}>{o.userId?.slice(0, 8)}</code>
                </td>
              )}
              <td>
                <strong>{o.symbol}</strong>
              </td>
              <td className={o.side === 'BUY' ? 'up' : 'down'}>{o.side}</td>
              <td className="num">{o.quantity}</td>
              <td className="num">{fmtMoney(o.price)}</td>
              <td>
                <span className={`badge badge--${o.status.toLowerCase()}`}>{o.status}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </ResponsiveTable>
  );
}
