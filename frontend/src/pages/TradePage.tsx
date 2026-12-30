import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { tradingApi } from '../api/endpoints';
import type { Side } from '../api/types';
import { ErrorMessage } from '../components/ErrorMessage';
import { SectorBadge } from '../components/SectorTabs';
import { laneOf, licenceName, useCatalog } from '../components/catalog';
import { fmtMoney } from '../components/format';

/** Plain-language text for the reject reasons the trading engine returns. */
const REJECT_TEXT: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'not enough available funds',
  INSUFFICIENT_HOLDINGS: 'not enough inventory to sell',
  LICENCE_REQUIRED: 'your account does not hold the licence this product needs',
};

export default function TradePage() {
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const quotes = useQuery({ queryKey: ['quotes'], queryFn: tradingApi.quotes, refetchInterval: 3000 });
  const portfolio = useQuery({ queryKey: ['portfolio'], queryFn: tradingApi.portfolio });
  const licences = useQuery({ queryKey: ['my-licences'], queryFn: tradingApi.myLicences, staleTime: 60_000 });
  const catalog = useCatalog();

  const initial = params.get('symbol') ?? '';
  const [symbol, setSymbol] = useState(/^[A-Z]{2,6}$/.test(initial) ? initial : 'WHEAT');
  const [side, setSide] = useState<Side>('BUY');
  const [quantity, setQuantity] = useState(1);
  // One idempotency key per order INTENT: network retries reuse it, so a
  // double-click or flaky connection can never place the order twice.
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());

  const order = useMutation({
    mutationFn: () => tradingApi.placeOrder({ symbol, side, quantity }, idemKey),
    onSuccess: () => {
      setIdemKey(crypto.randomUUID());
      void qc.invalidateQueries({ queryKey: ['portfolio'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });

  const price = quotes.data?.quotes.find((q) => q.symbol === symbol)?.price ?? 0;
  const held = portfolio.data?.positions.find((p) => p.symbol === symbol)?.quantity ?? 0;
  const estimate = price * quantity;
  const insufficient = side === 'BUY' ? estimate > (portfolio.data?.cash ?? 0) : quantity > held;
  const product = catalog.product(symbol);
  const unit = product?.unit ?? 'unit';
  const needsLicence = !!product?.requiredLicence && !(licences.data?.licences ?? []).includes(product.requiredLicence);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    order.mutate();
  };

  return (
    <>
      <h1>Place an order</h1>
      <div className="grid-2">
        <form className="card form" onSubmit={onSubmit}>
          <label>
            Product
            <select value={symbol} onChange={(e) => setSymbol(e.target.value)}>
              {/* Grouped by sector so a long catalogue stays easy to scan. */}
              {catalog.sectors.map((sec) => (
                <optgroup key={sec.code} label={sec.name}>
                  {catalog.instruments
                    .filter((i) => i.sector === sec.code)
                    .map((i) => {
                      const q = quotes.data?.quotes.find((x) => x.symbol === i.symbol);
                      return (
                        <option key={i.symbol} value={i.symbol}>
                          {i.symbol} - {i.name}
                          {q ? ` - ${fmtMoney(q.price)} / ${i.unit}` : ''}
                        </option>
                      );
                    })}
                </optgroup>
              ))}
            </select>
          </label>
          {product && (
            <p className="small">
              <SectorBadge code={product.sector} name={catalog.sectorName(product.sector)} /> <span className="muted">{product.description}</span>
              {laneOf(product) && (
                <>
                  <br />
                  <span className="muted">Trade lane: {laneOf(product)}</span>
                </>
              )}
            </p>
          )}
          <fieldset className="segmented">
            <legend>Side</legend>
            {(['BUY', 'SELL'] as const).map((s) => (
              <label key={s} className={side === s ? 'active' : ''}>
                <input type="radio" name="side" value={s} checked={side === s} onChange={() => setSide(s)} />
                {s === 'BUY' ? 'Buy' : 'Sell'}
              </label>
            ))}
          </fieldset>
          <label>
            Quantity ({unit}s)
            <input type="number" min={1} max={10000} step={1} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.min(10000, Math.trunc(Number(e.target.value) || 1))))} />
          </label>
          <dl className="summary">
            <dt>Market price per {unit}</dt>
            <dd>{fmtMoney(price)}</dd>
            <dt>Estimated {side === 'BUY' ? 'cost' : 'proceeds'}</dt>
            <dd>{fmtMoney(estimate)}</dd>
            <dt>{side === 'BUY' ? 'Available funds' : 'In inventory'}</dt>
            <dd>{side === 'BUY' ? fmtMoney(portfolio.data?.cash ?? 0) : `${held} ${unit}`}</dd>
          </dl>
          {needsLicence && (
            <div className="alert alert--warn">
              This product is regulated. Your account needs a {licenceName(product!.requiredLicence!)}, which an administrator grants after
              verifying it. Orders without it are rejected.
            </div>
          )}
          {insufficient && <div className="alert alert--warn">{side === 'BUY' ? 'Not enough available funds for this order.' : 'You do not hold enough of this product.'}</div>}
          <ErrorMessage error={order.error} />
          <button className={`btn ${side === 'BUY' ? 'btn--primary' : 'btn--danger'}`} disabled={order.isPending || !price}>
            {order.isPending ? 'Submitting…' : `${side === 'BUY' ? 'Buy' : 'Sell'} ${quantity} ${unit}${quantity === 1 ? '' : 's'} of ${symbol}`}
          </button>
          <p className="muted small">Market orders execute at the live server price. Final price may differ slightly from the estimate.</p>
        </form>

        {order.data && (
          <section className="card" aria-live="polite">
            <h2>Order {order.data.order.status === 'FILLED' ? 'filled' : 'rejected'}</h2>
            <dl className="summary">
              <dt>Order id</dt>
              <dd>
                <code>{order.data.order.id.slice(0, 8)}</code>
              </dd>
              <dt>Product</dt>
              <dd>
                {order.data.order.side} {order.data.order.quantity} x {order.data.order.symbol}
              </dd>
              <dt>Price</dt>
              <dd>{fmtMoney(order.data.order.price)}</dd>
              <dt>Status</dt>
              <dd className={order.data.order.status === 'FILLED' ? 'up' : 'down'}>
                {order.data.order.status}
                {order.data.order.rejectReason
                  ? ` - ${REJECT_TEXT[order.data.order.rejectReason] ?? order.data.order.rejectReason.replaceAll('_', ' ').toLowerCase()}`
                  : ''}
              </dd>
            </dl>
          </section>
        )}
      </div>
    </>
  );
}
