import { useEffect, useState } from "react";
import { Download, FileText } from "lucide-react";

type Base = { ready: boolean; name?: string; uploadedAt?: string };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

const BASE = "/api/swppp-templates/texas";

// Fills the Word base file from the saved order and downloads it. Shows nothing until a base file has been added.
export default function SwpppDraft({ projectId, unsaved }: { projectId: string; unsaved: boolean }) {
  const [base, setBase] = useState<Base>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<{ name: string; checks: string[] }>();

  useEffect(() => {
    let current = true;
    call<Base>(BASE).then((found) => { if (current) setBase(found); }, () => {});
    return () => { current = false; };
  }, []);

  if (!base?.ready) return null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await work(); } catch (problem) { setError((problem as Error).message); } finally { setBusy(false); }
  };

  const download = () => run(async () => {
    setDraft(undefined);
    const made = await call<{ name: string; checks: string[]; file: string }>(`/api/projects/${encodeURIComponent(projectId)}/swppp-draft`);
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(made.file), (letter) => letter.charCodeAt(0))], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = made.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setDraft(made);
  });

  const replace = (file: File) => run(async () => {
    if (!confirm(`Use "${file.name}" as the Texas base file for every new draft?`)) return;
    setBase(await call<Base>(`${BASE}?name=${encodeURIComponent(file.name)}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file }));
  });

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-900"><FileText size={16} className="shrink-0 text-brand-600" />SWPPP draft</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">Word file filled in from this order. The yellow parts still need a person.</p>
        </div>
        <button type="button" onClick={download} disabled={busy || unsaved}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-brand-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60">
          <Download size={16} />{busy ? "Working…" : "Download"}
        </button>
      </div>
      {unsaved && <p className="mt-2 text-xs text-amber-800">Save your changes first so the draft includes them.</p>}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      {draft && <div role="status" className="mt-2 border-t border-slate-200 pt-2 text-xs leading-relaxed text-slate-700">
        <p className="font-semibold">Downloaded. Check these yellow parts:</p>
        <ul className="mt-1 list-disc pl-4">{draft.checks.map((item) => <li key={item}>{item}</li>)}</ul>
      </div>}
      <details className="mt-1 text-xs text-slate-600">
        <summary className="cursor-pointer py-2 font-semibold">Base file</summary>
        <p className="break-words">{base.name}{base.uploadedAt && ` · added ${new Date(base.uploadedAt).toLocaleDateString("en-US", { dateStyle: "medium" })}`}</p>
        <label className="mt-1 block">Use a newer one
          <input type="file" accept=".docm,.docx" disabled={busy} className="mt-1 block w-full text-xs"
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) replace(file); }} />
        </label>
      </details>
    </div>
  );
}
