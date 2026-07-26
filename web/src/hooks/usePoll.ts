import { useCallback, useEffect, useRef, useState } from "react";

interface PollState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  /** true once the first fetch has resolved (data or error) */
  ready: boolean;
}

/**
 * Poll `fetcher` every `intervalMs`, but only while the tab is visible — a
 * hidden tab stops fetching entirely and refetches immediately on return, so
 * a running ticket keeps ticking on screen without burning requests in the
 * background. `key` re-arms the loop (e.g. the open ticket ref changing).
 */
export function usePoll<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  intervalMs: number,
  key: string | number = "",
): PollState<T> & { refresh: () => void } {
  const [state, setState] = useState<PollState<T>>({
    data: undefined,
    error: undefined,
    loading: true,
    ready: false,
  });
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const run = useCallback(async (signal: AbortSignal) => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await fetcherRef.current(signal);
      if (!signal.aborted) setState({ data, error: undefined, loading: false, ready: true });
    } catch (err) {
      if (signal.aborted) return;
      setState((s) => ({ ...s, error: err as Error, loading: false, ready: true }));
    }
  }, []);

  const [manual, setManual] = useState(0);
  const refresh = useCallback(() => setManual((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setInterval> | undefined;

    const start = () => {
      void run(controller.signal);
      timer = setInterval(() => {
        if (!document.hidden) void run(controller.signal);
      }, intervalMs);
    };

    const onVisibility = () => {
      if (!document.hidden) void run(controller.signal);
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, key, manual, run]);

  return { ...state, refresh };
}
