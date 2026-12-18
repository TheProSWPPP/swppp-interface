import { useState } from "react";
import { ChevronRight, Mail, MailCheck, PauseCircle } from "lucide-react";

type Draft = { step: "e1" | "e2" | "e3"; sendAt: string; subject: string; bodyText: string };
type Project = {
  title: string; date: string; source: string; current: boolean; reason?: string; status: string;
  row: number; email?: string; address?: string; company?: string; startDate?: string;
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
    <p className="mt-1 text-xs text-slate-600">{[p.company, p.address, p.date && `Bid ${p.date}`,
      p.startDate && `Start ${p.startDate}`].filter(Boolean).join(" · ")}</p>
    {p.skip && <p className="mt-2 text-amber-800"><b>Skipped</b> · {p.skip}</p>}
    {!p.startDate && !p.skip && <p className="mt-2 text-amber-800">Start date missing. Check the project timing before outreach.</p>}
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

export default function BidImportPreview({ groups, search }: { groups: BidGroup[]; search: string }) {
  const [skipped, setSkipped] = useState(false);
  const projects = groups.flatMap(g => g.projects.filter(p => p.current));
  const held = projects.filter(p => p.skip).length;
  const visible = groups.filter(g => (!skipped || g.projects.some(p => p.skip)) &&
    (!search || [...g.emails, g.name, ...g.projects.flatMap(p => [p.title, p.company, p.address])]
      .some(t => t?.toLowerCase().includes(search.trim().toLowerCase()))));
  return <div className="overflow-hidden rounded-xl border border-brand-100 bg-white text-sm text-slate-800">
    <header className="flex flex-wrap items-center justify-between gap-2 bg-brand-900 px-4 py-3 text-white">
      <h3 className="flex items-center gap-2 font-semibold"><MailCheck className="size-5" aria-hidden />Bid email preview</h3>
      <span className="flex items-center gap-1.5 text-xs font-medium text-teal-100"><PauseCircle className="size-4" aria-hidden />Sending off</span>
    </header>
    <div className="space-y-2 bg-brand-50 px-4 py-3">
      <p>Open a contact to read the drafts. This preview sends no emails.</p>
      <p className="text-xs leading-relaxed text-slate-600">Estimated times for this file, in Central time. Follow-ups need approval.
        Replies stop outreach. Prior emails, customer checks and mailbox availability can change these times.</p>
      <div className="flex flex-wrap items-center gap-x-4">
        <span className="font-semibold text-brand-900">{groups.length} {groups.length === 1 ? "contact" : "contacts"} · {projects.length} {projects.length === 1 ? "bid" : "bids"}</span>
        <button type="button" aria-pressed={skipped} onClick={() => setSkipped(!skipped)}
          className="min-h-11 font-medium text-brand-700 underline underline-offset-4">
          {skipped ? "Show all contacts" : `Skipped bids (${held})`}
        </button>
      </div>
    </div>
    <div className="max-h-[55vh] divide-y divide-slate-200 overflow-auto overscroll-contain [overflow-wrap:anywhere]">
      {visible.map(g => {
        const current = g.projects.filter(p => p.current);
        const history = g.projects.filter(p => !p.current);
        const count = current.filter(p => p.skip).length;
        return <details key={g.emails.join(",") || current[0].row} className="group/contact px-4 open:bg-slate-50">
          <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 py-3 focus-visible:outline-2">
            <ChevronRight className="size-4 shrink-0 text-brand-600 group-open/contact:rotate-90 motion-safe:transition-transform" aria-hidden />
            <span className="min-w-0 flex-1">
              <strong className="text-brand-900">{g.name || "Unnamed contact"}</strong>
              <span className="block text-xs text-slate-600">{g.emails.join(", ") || "Missing email"}</span>
              {!!g.alerts.length && <span className="block text-xs text-amber-800">{g.alerts.join(" · ")}</span>}
            </span>
            <span className="text-right text-xs">{current.length} {current.length === 1 ? "bid" : "bids"}
              {count > 0 && <span className="block text-amber-800">{count} skipped</span>}
              {current.some(p => p.reason) && <b className="block text-amber-800">Needs review</b>}
            </span>
          </summary>
          {current.map(p => <ProjectDrafts key={p.row} project={p} />)}
          {history.map((p,i) => <p key={i} className="pb-2 text-xs text-slate-600">Other file · {p.status} · {p.title} · {p.date} · {p.source}</p>)}
        </details>;
      })}
      {!visible.length && <p className="p-4 text-slate-600">{search ? "No contacts match your search." : skipped ? "No bids were skipped." : "No bids to preview."}</p>}
    </div>
  </div>;
}
