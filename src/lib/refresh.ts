import { useState } from 'react';
import type { RefetchOptions } from '@tanstack/react-query';

type Refetchable = { refetch: (options?: RefetchOptions) => Promise<unknown> };

/**
 * Pull-to-refresh for a screen's queries. The spinner shows only while a refresh the person
 * asked for is running; a query's own `isRefetching` also turns on for every background refetch.
 */
export function useManualRefresh(queries: readonly Refetchable[]) {
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try {
      // Join a poll that is already running instead of cancelling it.
      await Promise.all(queries.map((query) => query.refetch({ cancelRefetch: false })));
    } finally {
      setRefreshing(false);
    }
  }

  return { refreshing, refresh };
}
