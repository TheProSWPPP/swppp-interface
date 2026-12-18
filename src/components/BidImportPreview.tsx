import { useEffect, useState } from "react";
import { ChevronRight, Mail, PauseCircle } from "lucide-react";

type Draft = { step: "e1" | "e2" | "e3"; sendAt: string; subject: string; bodyText: string };
type Project = {
  title: string; date: string; source: string; current: boolean; reason?: string; status: string;
  row: number; email?: string; address?: string; company?: string;
  messages?: Draft[]; skip?: string; note?: string;
};
export type BidGroup = { name: string; alerts: string[]; emails: string[]; projects: Project[] };

const when = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit",
});

function ProjectDrafts({ project: p }: { project: Project }) {
  return <section className="border-t border-slate-200 py-3 sm:pl-7">
    <div className="flex flex-wrap items-baseline gap-x-3">
      <strong className="text-brand-900">{p.title || "Missing project title"}</strong>
      <span className="text-xs text-slate-600">Row {p.row + 1} · {p.source}</span>
    </div>
    <p className="mt-1 text-xs text-slate-600">{[p.company, p.address, p.date && `Bid ${p.date}`].filter(Boolean).join(" · ")}</p>
    {p.skip && <p className="mt-2 text-amber-800"><b>Sample skipped</b> · {p.skip}</p>}
    {p.messages?.map(m => <details key={m.step} className="group/mail mt-2 rounded-lg border border-brand-100 bg-white">
      <summary className="grid min-h-11 cursor-pointer list-none grid-cols-[auto_1fr_auto] items-center gap-x-2 sm:flex rounded-lg px-3 py-2 text-brand-800 hover:bg-brand-50 focus-visible:outline-2">
        <Mail className="size-4 shrink-0" aria-hidden />
        <span className="font-semibold">{m.step === "e1" ? "First email" : `Optional email ${m.step.slice(1)}`}</span>
        <time dateTime={m.sendAt} className="col-start-2 text-xs text-slate-600">{when.format(new Date(m.sendAt))} CT</time>
        <ChevronRight className="col-start-3 row-start-1 ml-auto size-4 group-open/mail:rotate-90 motion-safe:transition-transform" aria-hidden />
      </summary>
      <div className="border-t border-brand-100 px-4 py-3">
        <p className="text-xs text-slate-600">To {p.email}</p>
        <p className="mt-1 font-semibold">{m.subject}</p>
        <p className="mt-3 max-w-prose whitespace-pre-line leading-relaxed">{m.bodyText}</p>
      </div>
    </details>)}
    {p.note && <p className="mt-2 text-sm text-brand-800">{p.note}</p>}
  </section>;
}

function EmailExamples({ jobId, token }: { jobId: string; token: string }) {
  const [sample, setSample] = useState<BidGroup[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/leads/upload/${jobId}/bids?sample=1&revision=${encodeURIComponent(token)}`, {
      signal: controller.signal, credentials: "include",
    }).then(async r => {
      if (!r.ok) throw Error(r.status === 409 ? "File changed. Reload the lead list." : "Samples unavailable. You can still review the import.");
      const data = await r.json();
      if (!controller.signal.aborted && data.token === token) setSample(data.groups);
    }).catch(e => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [jobId, token]);
  if (!sample) return <p role="status" className="py-3">{error || "Preparing examples…"}</p>;
  return <div className="pb-2 [overflow-wrap:anywhere]">
    <p className="py-2 text-xs text-slate-600">Up to three bids from this file. Times are examples in Central time. Nothing is scheduled.</p>
    {sample.flatMap(g => g.projects.map(p => <ProjectDrafts key={p.row} project={p} />))}
    {!sample.length && <p>No bids available for sampling.</p>}
  </div>;
}

type Props = { jobId: string; token: string; groups: BidGroup[]; search: string };

export default function BidImportPreview({ jobId, token, groups, search }: Props) {
  const [showSamples, setShowSamples] = useState(false);
  const [showGroups, setShowGroups] = useState(false);
  const projects = groups.flatMap(g => g.projects.filter(p => p.current));
  const issues = projects.filter(p => p.reason);
  const repeated = groups.filter(g => g.projects.length > 1 || g.alerts.length > 0);
  const visible = showGroups ? repeated.filter(g => !search ||
    [...g.emails, g.name, ...g.projects.flatMap(p => [p.title, p.company, p.address])]
      .some(t => t?.toLowerCase().includes(search.trim().toLowerCase()))) : [];
  return <div className="rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-brand-900">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{groups.length.toLocaleString()} {groups.length === 1 ? "contact" : "contacts"} · {projects.length.toLocaleString()} {projects.length === 1 ? "bid" : "bids"}</h3>
      <span className="flex items-center gap-1.5 text-xs font-medium text-brand-700"><PauseCircle className="size-4" aria-hidden />Bid emails off</span>
    </header>
    <p className="mt-1">Review the lead list below and approve the whole file once.</p>
    {!!issues.length && <div role="alert" className="my-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
      <strong>{issues.length} {issues.length === 1 ? "row needs" : "rows need"} attention before import</strong>
      <p>Correct or reject the flagged rows in the table.</p>
      <ul className="mt-1 max-h-40 overflow-auto [overflow-wrap:anywhere]">
        {issues.map(p => <li key={p.row}>Row {p.row + 1} · {p.reason} · {p.title || p.email}</li>)}
      </ul>
    </div>}
    <div className="flex flex-wrap items-center gap-x-6 text-brand-700">
      {!!repeated.length && <button type="button" className="min-h-11 font-medium underline underline-offset-4"
        aria-expanded={showGroups} onClick={() => setShowGroups(v => !v)}>
        {showGroups ? "Hide contact history" : `Contact history and multiple bids (${repeated.length})`}
      </button>}
      {projects.length > issues.length && <button type="button" className="flex min-h-11 items-center gap-2 font-medium underline underline-offset-4"
        aria-expanded={showSamples} onClick={() => setShowSamples(v => !v)}>
        <Mail className="size-4" aria-hidden />{showSamples ? "Hide email examples" : "View sample emails (optional)"}
      </button>}
    </div>
    {showGroups && <div className="mb-2 max-h-64 divide-y divide-slate-200 overflow-auto rounded-lg bg-white [overflow-wrap:anywhere]">
      {visible.map(g => <details className="p-3" key={g.emails.join(",") || g.projects[0].row}>
        <summary className="cursor-pointer font-medium">{g.name} · {g.emails.join(", ") || "Missing email"}
          {g.alerts.length > 0 && <span className="ml-2 text-slate-600">{g.alerts.join(" · ")}</span>}
        </summary>
        {g.projects.map((p,i) => <p key={i} className="mt-2">{p.current ? `Row ${p.row + 1}` : `Other file · ${p.status}`} · {p.title} · {p.date} · {p.source}</p>)}
      </details>)}
      {!visible.length && <p className="p-3">No contacts match your search.</p>}
    </div>}
    {showSamples && <EmailExamples jobId={jobId} token={token} />}
  </div>;
}
