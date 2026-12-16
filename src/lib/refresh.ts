import { useIsFocused } from 'expo-router';
import { useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import type { RefetchOptions } from '@tanstack/react-query';

/** How often the screen in front asks the API for new data. */
export const LIVE_REFRESH_MS = 5_000;

function subscribeToAppState(onChange: () => void) {
  const subscription = AppState.addEventListener('change', onChange);
  return () => subscription.remove();
}

function isAppActive() {
  return AppState.currentState === 'active' || AppState.currentState == null;
}

/** True while this screen is in front and the app is open, the only time live data is requested. */
export function useScreenActive() {
  const focused = useIsFocused();
  const active = useSyncExternalStore(subscribeToAppState, isAppActive, () => true);
  return focused && active;
}

/**
 * Query options for information that changes while someone is looking at it, such as a booking the
 * clinic confirms. It is fetched when its screen opens and every few seconds after that.
 */
export function useLiveOptions(allowed = true) {
  const screenActive = useScreenActive();
  return {
    enabled: allowed && screenActive,
    staleTime: 0,
    // Data that never loaded keeps its error and "Try again" on screen instead of flashing back to loading.
    refetchInterval: (query: { state: { data?: unknown } }) => query.state.data === undefined ? false as const : LIVE_REFRESH_MS,
  };
}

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
