import { useEffect, useState } from "react";
import { readReview } from "../siteMap";

type Review = ReturnType<typeof readReview>;
type Result = { url: string; data?: Review; failed?: boolean };
const initial = { page: 0, selected: 0, zoom: 1 };

// The panel survives the switch between the inline view and the modal. Never
// reuse another order's data or an older version of the review.
export function useDrawingReview(url: string | undefined, visible: boolean) {
  const [result, setResult] = useState<Result>();
  const [session, setSession] = useState({ url, ...initial });
  const current = result?.url === url ? result : undefined;
  const position = session.url === url ? session : initial;
  useEffect(() => {
    if (!visible || !url || current) return;
    const controller = new AbortController();
    async function read(path: string) {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        });
        if (!response.ok) throw Error();
        const data = readReview(await response.text());
        if (!controller.signal.aborted) setResult({ url: path, data });
      } catch {
        if (!controller.signal.aborted) setResult({ url: path, failed: true });
      }
    }
    void read(url);
    return () => controller.abort();
  }, [url, visible, current]);
  return {
    url,
    data: current?.data,
    failed: current?.failed,
    retry: () => setResult(undefined),
    ...position,
    change: (patch: Partial<typeof initial>) => setSession({ url, ...position, ...patch }),
  };
}
