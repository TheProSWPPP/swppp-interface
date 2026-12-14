import { useCallback, useEffect, useMemo, useState } from "react";
import type { Project } from "../data";

type Status = { state: "ready" | "waiting" | "processing" | "retry"; version?: string };
type Result = { scope: object; status?: Status; unavailable?: boolean; denied?: boolean };

// Match the inputs of the server's review revision, including source changes
// while an order is still being edited. Never send these values for a lookup.
export function reviewKey(p: Project) {
  return JSON.stringify([
    p.id,
    p.civilDrawingsLink || "",
    p.folderLink || "",
    p.projectName,
    p.projectAddress,
    p.landDisturbanceArea,
    p.projectDescription,
    p.sequenceActivities,
  ]);
}

export function useCivilStatus(project: Project, blocked: boolean) {
  const path = "/api/projects/" + encodeURIComponent(project.id) + "/civil-review";
  const key = reviewKey(project);
  const [generation, bump] = useState(0);
  const [request, trigger] = useState(0);
  const [result, setResult] = useState<Result>();
  const refresh = useCallback(() => trigger((n) => n + 1), []);
  const invalidate = useCallback(() => bump((n) => n + 1), []);
  const scope = useMemo(() => ({ key, blocked, generation }), [key, blocked, generation]);
  const current = result?.scope === scope ? result : undefined;
  useEffect(() => {
    if (blocked) return;
    let disposed = false;
    let poll: ReturnType<typeof setTimeout>;
    let inFlight: AbortController | undefined;
    async function check() {
      if (disposed || inFlight) return;
      clearTimeout(poll);
      const controller = new AbortController();
      inFlight = controller;
      const deadline = setTimeout(() => controller.abort(), 12000);
      let delay = 30000;
      try {
        const r = await fetch(path, { cache: "no-store", signal: controller.signal });
        if (disposed) return;
        if ([401, 403, 404].includes(r.status)) {
          setResult({ scope, denied: true });
          return;
        }
        if (r.status === 204) {
          setResult({ scope });
          delay = 120000;
          return;
        }
        if (!r.ok) throw Error();
        const status: Status = await r.json();
        if (
          !["ready", "waiting", "processing", "retry"].includes(status.state) ||
          (status.state === "ready" && !/^[a-f0-9]{64}$/.test(status.version || ""))
        )
          throw Error();
        if (!disposed) setResult({ scope, status });
      } catch {
        if (!disposed)
          setResult((old) => ({
            scope,
            unavailable: true,
            status: old?.scope === scope && old.status?.state === "ready" ? old.status : undefined,
          }));
      } finally {
        clearTimeout(deadline);
        inFlight = undefined;
        if (!disposed) poll = setTimeout(check, delay);
      }
    }
    void check();
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    return () => {
      disposed = true;
      clearTimeout(poll);
      inFlight?.abort();
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
    };
  }, [scope, blocked, path, request]);
  const status = current?.status;
  const url = status?.state === "ready" ? path + "?version=" + status.version : undefined;
  return {
    path,
    status,
    url,
    blocked,
    refresh,
    invalidate,
    unavailable: current?.unavailable,
    denied: current?.denied,
    pending: !blocked && !current,
  };
}
export type CivilStatus = ReturnType<typeof useCivilStatus>;
