import { InlineNotice } from '@/components/Button';

/**
 * One quiet line when information on screen could not be refreshed. The queries keep trying, and it then goes away.
 * Pass each query's `isRefetchError`, not the query: React reads every field of a prop in development, and a query
 * whose fields have all been read redraws its screen on every poll, even when nothing changed.
 */
export function RefreshNotice({ failed }: { failed: readonly boolean[] }) {
  return failed.includes(true) ? <InlineNotice>Could not refresh just now. You are seeing the last saved information.</InlineNotice> : null;
}
