import { useEffect, useState } from "react";
import { Building2, History, Mail } from "lucide-react";
import OperatorWorkspace from "./OperatorWorkspace";
import MsgpCopyView from "./MsgpCopyView";
import PermitSentLog from "./PermitSentLog";
import {
  getPermitSettings, patchPermitSettings, patchPermitMailbox, permitDataDate,
  type PermitSettings, type PermitMailbox,
} from "../../lib/permitApi";

type PermitSub = "leads" | "sent" | "email";

export default function PermitsTab({ pushToast }: { pushToast?: (m: string, k?: "success" | "error") => void }) {
  const [sub, setSub] = useState<PermitSub>("leads");
  const [settings, setSettings] = useState<PermitSettings | null>(null);
  const [mailboxes, setMailboxes] = useState<PermitMailbox[]>([]);
  const [dataAge, setDataAge] = useState<{ asOf: string | null; pulled: string | null }>({ asOf: null, pulled: null });

  useEffect(() => {
    getPermitSettings()
      .then((d) => { setSettings(d.settings); setMailboxes(d.mailboxes); setDataAge({ asOf: permitDataDate(d.dataAsOf), pulled: permitDataDate(d.pulledAt) }); })
      .catch(() => pushToast?.("Couldn't load permit settings", "error"));
  }, []);

  const toggleActive = async () => {
    if (!settings) return;
    if (!settings.active && !window.confirm(
      "Turn ON auto email outreach? It will send the renewal email to companies that have an email, using up to 20% of each inbox's daily limit (your Pipedrive sends keep the rest). Off = nothing sends.",
    )) return;
    try {
      const { settings: s } = await patchPermitSettings({ active: !settings.active });
      setSettings(s);
      pushToast?.(`Auto email outreach ${s.active ? "ON" : "OFF"}`, "success");
    } catch { pushToast?.("Failed to update setting", "error"); }
  };

  const enabledCount = mailboxes.filter((m) => m.permit_enabled).length;

  const btn = (v: PermitSub, label: string, icon: React.ReactNode) => (
    <button onClick={() => setSub(v)} aria-pressed={sub === v}
      className={"flex items-center gap-1 text-sm font-semibold px-3 py-1.5 rounded-lg " +
        (sub === v ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-700")}>
      {icon}{label}
    </button>
  );

  return (
    <div className="space-y-4">
      {dataAge.asOf && (
        <p className="text-xs text-slate-500">
          Data from {dataAge.asOf}{dataAge.pulled && dataAge.pulled !== dataAge.asOf ? ` (permit list pulled ${dataAge.pulled})` : ""}.
          The permit list is imported, not live.
        </p>
      )}
      {settings && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
          <div>
            <label className="flex min-h-8 w-fit items-center gap-2 cursor-pointer max-lg:min-h-11">
              <input type="checkbox" checked={settings.active} onChange={toggleActive} />
              <span className="font-medium">Auto email outreach {settings.active ? "ON" : "OFF"}</span>
            </label>
            <p className="mt-1 text-xs text-slate-500">
              When this is on, companies with an email address get the renewal email automatically, every day.
              Each inbox sends up to its <b>permit cap</b> a day, or 20% of its daily limit if no cap is set.
              These count toward the same daily limit as the other outreach emails.
            </p>
          </div>
          <details className="border-t border-slate-200 pt-2">
            <summary className="w-fit cursor-pointer py-1 text-slate-600">Sending inboxes ({enabledCount} on)</summary>
            {mailboxes.map((m) => {
              // Mirror lib/permitAuto.js: an explicit permit_daily_cap wins, else the legacy 20% share.
              const share = (m.permit_daily_cap ?? 0) > 0
                ? (m.permit_daily_cap as number)
                : Math.max(1, Math.ceil((m.daily_send_limit ?? 25) * 0.2));
              return (
                <div key={m.id} className="flex flex-wrap items-center gap-2 py-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={m.permit_enabled}
                      onChange={async () => {
                        try {
                          const { mailbox } = await patchPermitMailbox(m.id, !m.permit_enabled);
                          setMailboxes((xs) => xs.map((x) => x.id === mailbox.id ? { ...x, permit_enabled: mailbox.permit_enabled } : x));
                        } catch { pushToast?.("Failed to update mailbox", "error"); }
                      }} />
                    <span>{m.email}</span>
                  </label>
                  <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-500">
                    <span>Permit cap/day:</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      defaultValue={m.permit_daily_cap ?? ""}
                      placeholder={`auto (${share})`}
                      aria-label={`Permit daily cap for ${m.email}`}
                      onBlur={async (e) => {
                        const raw = e.target.value.trim();
                        const nextCap = raw === "" ? null : Math.max(0, Math.min(100, Math.round(Number(raw))));
                        if (nextCap === (m.permit_daily_cap ?? null) || (raw !== "" && !Number.isFinite(nextCap))) return;
                        try {
                          const { mailbox } = await patchPermitMailbox(m.id, { permit_daily_cap: nextCap });
                          setMailboxes((xs) => xs.map((x) => x.id === mailbox.id ? { ...x, permit_daily_cap: mailbox.permit_daily_cap } : x));
                          pushToast?.(`Permit cap updated for ${m.email}`, "success");
                        } catch { pushToast?.("Failed to update permit cap", "error"); }
                      }}
                      className="sdr-compact w-20 rounded border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-800"
                    />
                    <span className="text-slate-400">({m.daily_send_limit ?? "—"} total)</span>
                  </label>
                </div>
              );
            })}
            <p className="mt-1 text-xs text-slate-400">Inbox daily limits are set in SDR → Mailboxes.</p>
          </details>
        </div>
      )}

      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
        {btn("leads", "Leads", <Building2 className="h-4 w-4" />)}
        {btn("sent", "Sent emails", <History className="h-4 w-4" />)}
        {btn("email", "Email text", <Mail className="h-4 w-4" />)}
      </div>
      {sub === "leads" ? (
        <OperatorWorkspace pushToast={pushToast} />
      ) : sub === "sent" ? (
        <PermitSentLog pushToast={pushToast} />
      ) : (
        <MsgpCopyView pushToast={pushToast} sendingActive={Boolean(settings?.active)} />
      )}
    </div>
  );
}
