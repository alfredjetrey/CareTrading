import { useInfiniteQuery } from '@tanstack/react-query';
import { tradingApi } from '../api/endpoints';
import { ErrorMessage } from '../components/ErrorMessage';
import { Spinner } from '../components/Spinner';
import { OrdersTable } from './OrdersTable';

export default function OrdersPage() {
  // Cursor (keyset) pagination - stays fast however deep the history is.
  const q = useInfiniteQuery({
    queryKey: ['orders'],
    queryFn: ({ pageParam }) => tradingApi.orders(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  return (
    <>
      <h1>My orders</h1>
      {q.isPending ? <Spinner /> : q.error ? <ErrorMessage error={q.error} /> : <OrdersTable orders={q.data.pages.flatMap((p) => p.orders)} />}
      {q.hasNextPage && (
        <button className="btn" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
          {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </>
  );
}
