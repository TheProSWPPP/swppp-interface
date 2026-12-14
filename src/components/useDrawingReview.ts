import { useEffect, useMemo, useRef, useState } from "react";
import { readReview } from "../siteMap";
import type { CivilStatus } from "./useCivilStatus";

type Review = ReturnType<typeof readReview>;
type Result = { visit: object; data?: Review; failed?: boolean };
const initial = { page: 0, selected: 0, zoom: 1, grouped: false, focus: 0 };

// Keep a single version in memory. An inline/modal switch shares the visit.
// Returning from Aerial or Topo requires a fresh status check before reuse.
export function useDrawingReview(civil: CivilStatus | undefined, visible: boolean) {
  const url = civil?.url,
    path = civil?.path,
    refresh = civil?.refresh;
  const [attempt, setAttempt] = useState(0);
  const visit = useMemo(() => ({ url, visible, attempt }), [url, visible, attempt]);
  const source = useMemo(() => ({ url }), [url]);
  const cache = useRef<{ source: object; data: Review } | null>(null);
  const [result, setResult] = useState<Result>();
  const [session, setSession] = useState({ source, ...initial });
  const position = session.source === source ? session : initial;
  const pan = useRef<{
    source: object;
    page: number;
    zoom: number;
    focus: number;
    x: number;
    y: number;
  } | null>(null);
  const current = result?.visit === visit ? result : undefined;
  useEffect(() => {
    if (cache.current?.source !== source) cache.current = null;
    if (!visible || !url || !path) return;
    let disposed = false;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 20000);
    async function load(versioned: string, statusPath: string) {
      const options: RequestInit = { cache: "no-store", signal: controller.signal };
      try {
        const cached = cache.current;
        if (cached?.source === source) {
          const response = await fetch(statusPath, options);
          const status = response.status === 200 ? await response.json() : undefined;
          if (disposed) return;
          if (status?.state !== "ready" || statusPath + "?version=" + status.version !== versioned) {
            cache.current = null;
            refresh?.();
            throw Error();
          }
          setResult({ visit, data: cached.data });
          return;
        }
        const response = await fetch(versioned, options);
        if (!response.ok) {
          if (!disposed && [401, 403, 404].includes(response.status)) refresh?.();
          throw Error();
        }
        const data = readReview(await response.text());
        if (disposed) return;
        cache.current = { source, data };
        setResult({ visit, data });
      } catch {
        if (!disposed) setResult({ visit, failed: true });
      } finally {
        clearTimeout(deadline);
      }
    }
    void load(url, path);
    return () => {
      disposed = true;
      clearTimeout(deadline);
      controller.abort();
    };
  }, [source, visit, visible, url, path, refresh]);
  return {
    url,
    source,
    pan,
    data: current?.data,
    failed: current?.failed,
    retry: () => setAttempt((n) => n + 1),
    ...position,
    change: (patch: Partial<typeof initial>) => setSession({ ...position, source, ...patch }),
  };
}
