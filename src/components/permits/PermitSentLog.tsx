import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { getPermitSent, type PermitSentResponse } from "../../lib/permitApi";

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " CT";

export default function PermitSentLog({ pushToast }: { pushToast?: (m: string, k?: "success" | "error") => void }) {
  const [data, setData] = useState<PermitSentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "emailed" | "skipped">("all");

  const load = useCallback(() => {
    setLoading(true);
    getPermitSent()
      .then(setData)
      .catch((e) => pushToast?.(`Couldn't load sent log: ${(e as Error).message}`, "error"))
      .finally(() => setLoading(false));
  }, [pushToast]);

  useEffect(() => { load(); }, [load]);

  if (loading && !data) return <div className="py-10 text-center text-sm text-slate-400">Loading sent log…</div>;
  if (!data) return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">Sent log unavailable.</div>;

  const rows = filter === "all" ? data.sends : data.sends.filter((s) => s.status === filter);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Sent today</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-brand-700">{data.counts.sent_today.toLocaleString()}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total emailed</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{data.counts.total_sent.toLocaleString()}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Skipped</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-amber-700">{data.counts.skipped.toLocaleString()}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
          {(["all", "emailed", "skipped"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`sdr-compact rounded-lg px-3 py-1.5 capitalize ${filter === k ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}
            >
              {k}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          No {filter === "all" ? "permit send" : filter} entries recorded yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-400">
                <th className="px-4 py-2.5 text-left font-semibold">Company</th>
                <th className="px-4 py-2.5 text-left font-semibold">Email</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                <th className="px-4 py-2.5 text-left font-semibold">Note</th>
                <th className="px-4 py-2.5 text-right font-semibold">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s, idx) => (
                <tr key={`${s.operator_key}:${s.created_at}:${idx}`}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{s.operator_name || s.operator_key}</td>
                  <td className="px-4 py-2.5 text-slate-600">{s.email || "—"}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${
                        s.status === "emailed" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                      }`}
                    >
                      {s.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{s.note || "—"}</td>
                  <td className="px-4 py-2.5 text-right text-xs text-slate-400 whitespace-nowrap">{fmt(s.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
