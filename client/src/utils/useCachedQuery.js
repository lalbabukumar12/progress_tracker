import { useState, useEffect, useCallback, useRef } from 'react';

const clientCache = new Map();

export function invalidateQueryCache(prefix) {
  if (!prefix) {
    clientCache.clear();
    return;
  }
  for (const key of clientCache.keys()) {
    if (key.startsWith(prefix)) {
      clientCache.delete(key);
    }
  }
}

/**
 * Lightweight stale-while-revalidate hook.
 * Returns cached data immediately on revisit and refreshes in the background.
 */
export function useCachedQuery(key, fetcher, { enabled = true, ttlMs = 5 * 60 * 1000 } = {}) {
  const cachedEntry = key ? clientCache.get(key) : undefined;
  const [data, setData] = useState(cachedEntry ? cachedEntry.data : null);
  const [loading, setLoading] = useState(enabled && !cachedEntry);
  const [error, setError] = useState(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const refetch = useCallback(
    async ({ silent = false, force = false } = {}) => {
      if (!key || !enabled) return null;
      const existing = clientCache.get(key);
      if (!force && existing && Date.now() < existing.expiresAt && !silent) {
        setData(existing.data);
        setLoading(false);
        return existing.data;
      }

      if (!silent && !existing) {
        setLoading(true);
      }
      setError(null);

      try {
        const result = await fetcherRef.current();
        clientCache.set(key, {
          data: result,
          expiresAt: Date.now() + ttlMs,
        });
        setData(result);
        return result;
      } catch (err) {
        setError(err.message || 'Request failed');
        throw err;
      } finally {
        setLoading(false);
      }
    },
    [key, enabled, ttlMs]
  );

  useEffect(() => {
    if (!enabled || !key) return;
    const existing = clientCache.get(key);
    if (existing) {
      setData(existing.data);
      setLoading(false);
      // Background refresh without blocking UI
      refetch({ silent: true, force: true }).catch(() => {});
    } else {
      refetch({ silent: false, force: true }).catch(() => {});
    }
  }, [key, enabled, refetch]);

  return { data, setData, loading, error, refetch };
}
