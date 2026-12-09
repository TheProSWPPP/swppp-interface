import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Search, Trash2, UserX } from "lucide-react";
import { isAdmin, nurtureApi, type NurtureContact, type NurtureList } from "../../lib/nurtureApi";

type Toast = (kind: "success" | "error", text: string) => void;
const PAGE = 50;

export default function ContactsView({
  listId,
  onSelectList,
  pushToast,
}: {
  listId: number | null;
  onSelectList?: (id: number) => void;
  pushToast?: Toast;
}) {
  const [localListId, setLocalListId] = useState<number | null>(null);
  const [lists, setLists] = useState<NurtureList[] | null>(null);
  const [listsError, setListsError] = useState<string | null>(null);
  const [contacts, setContacts] = useState<NurtureContact[] | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const request = useRef(0);
  const [offset, setOffset] = useState(0);
  const [searchQ, setSearchQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const admin = isAdmin();
  const toast: Toast = (k, t) => pushToast?.(k, t);
  const activeListId = listId ?? localListId;

  const chooseList = useCallback((id: number) => {
    setLocalListId(id);
    onSelectList?.(id);
  }, [onSelectList]);

  useEffect(() => {
    if (activeListId != null) return;
    let cancelled = false;
    setListsError(null);
    nurtureApi.lists()
      .then((d) => { if (!cancelled) setLists(d.lists || []); })
      .catch((e) => { if (!cancelled) setListsError((e as Error).message); });
    return () => { cancelled = true; };
  }, [activeListId]);

  const invalidate = useCallback(() => { request.current++; }, []);
  const load = useCallback((id: number, off: number) => {
    const current = ++request.current;
    setError(null);
    setContacts(null);
    nurtureApi.listContacts(id, off).then((d) => { if (current === request.current) { setContacts(d.contacts); setCount(d.count); } }).catch((e) => { if (current === request.current) setError(e.message); });
  }, []);

  useEffect(() => { if (activeListId == null) return; setOffset(0); setSearchQ(""); load(activeListId, 0); return invalidate; }, [activeListId, load, invalidate]);

  // If a page goes empty after a removal/delete but more contacts exist on earlier pages, step back.
  useEffect(() => {
    if (activeListId != null && contacts && contacts.length === 0 && (count == null || count > 0) && offset > 0) {
      const o = Math.max(0, offset - PAGE);
      setOffset(o);
      load(activeListId, o);
    }
  }, [contacts, count, offset, activeListId, load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast("success", ok); if (activeListId != null) load(activeListId, offset); } catch (e) { toast("error", (e as Error).message); } finally { setBusy(false); }
  };

  if (activeListId == null) return (
    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-4">
      <div>
        <div className="text-sm font-semibold text-slate-800">Choose an audience list</div>
        <p className="text-xs text-slate-500 mt-1">Select a list below to browse or manage its contacts.</p>
      </div>
      {listsError ? (
        <div className="text-xs text-rose-600">Could not load lists: {listsError}</div>
      ) : !lists ? (
        <div className="text-xs text-slate-400">Loading lists…</div>
      ) : lists.length === 0 ? (
        <div className="text-xs text-slate-500">No audience lists found in Brevo.</div>
      ) : (
        <div className="mx-auto flex max-w-md flex-wrap justify-center gap-2">
          {lists.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => chooseList(l.id)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
            >
              {l.name}
              {typeof l.count === "number" && (
                <span className="ml-1.5 text-xs text-slate-400">({l.count.toLocaleString()})</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
  if (error) return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">Contacts could not be loaded. {error}<button onClick={() => load(activeListId, offset)} className="ml-3 min-h-11 font-semibold underline">Try again</button></div>;
  if (!contacts) return <div className="text-center text-slate-400 py-12">Loading…</div>;

  const attrName = (c: NurtureContact, ...keys: string[]) => {
    for (const key of keys) {
      const value = c.attributes?.[key];
      if (typeof value === "string" || typeof value === "number") return String(value);
    }
    return "";
  };

  const needle = searchQ.trim().toLowerCase();
  const visibleContacts = needle
    ? contacts.filter((c) => {
        const name = `${attrName(c, "FIRSTNAME", "FIRST_NAME")} ${attrName(c, "LASTNAME", "LAST_NAME")}`.toLowerCase();
        const company = attrName(c, "COMPANY", "COMPANY_NAME").toLowerCase();
        return c.email.toLowerCase().includes(needle) || name.includes(needle) || company.includes(needle);
      })
    : contacts;

  return (
    <div className="space-y-3">
      {admin ? <div className="flex items-center gap-2">
        <input aria-label="Contact email to add" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="Add contact email to this list…" className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 min-h-11 text-sm focus:border-emerald-400 focus:outline-none" />
        <button disabled={busy || !newEmail.trim()} onClick={() => run(async () => { await nurtureApi.listAddContacts(activeListId, [newEmail.trim()]); setNewEmail(""); }, "Contact added to list.")}
          className="rounded-xl bg-emerald-600 px-3 py-2 min-h-11 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 inline-flex items-center gap-1.5"><Plus className="h-4 w-4" /> Add</button>
      </div> : <p className="text-sm text-slate-500">Admins manage audience membership.</p>}
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="text-sm text-slate-600">{count == null ? "Total contacts unavailable" : `${count.toLocaleString()} contacts`}</div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              aria-label="Filter contacts on this page"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Filter this page…"
              className="w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 py-1.5 text-xs focus:border-emerald-400 focus:outline-none"
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button aria-label="Previous contacts page" disabled={offset === 0} onClick={() => { const o = Math.max(0, offset - PAGE); setOffset(o); load(activeListId, o); }} className="min-h-11 min-w-11 rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 disabled:opacity-40 hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
          <span className="text-xs text-slate-500">{contacts.length ? offset + 1 : 0}–{offset + contacts.length}</span>
          <button aria-label="Next contacts page" disabled={count == null ? contacts.length < PAGE : offset + PAGE >= count} onClick={() => { const o = offset + PAGE; setOffset(o); load(activeListId, o); }} className="min-h-11 min-w-11 rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 disabled:opacity-40 hover:bg-slate-50"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
      {contacts.length === 0 && <p className="p-6 text-center text-sm text-slate-500">This list has no contacts.</p>}
      {contacts.length > 0 && visibleContacts.length === 0 && <p className="p-6 text-center text-sm text-slate-500">No contacts on this page match “{searchQ}”.</p>}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-slate-400 uppercase tracking-wide border-b border-slate-100">
            <th className="text-left font-semibold px-4 py-2">Email</th><th className="text-left font-semibold px-4 py-2">Name</th>
            <th className="text-left font-semibold px-4 py-2">Company</th><th className="text-right font-semibold px-4 py-2">Status</th>
            {admin && <th className="text-right font-semibold px-4 py-2">Actions</th>}
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {visibleContacts.map((c) => (
              <tr key={c.email}>
                <td className="px-4 py-2 text-slate-900">{c.email}</td>
                <td className="px-4 py-2 text-slate-600">{`${attrName(c, "FIRSTNAME", "FIRST_NAME")} ${attrName(c, "LASTNAME", "LAST_NAME")}`.trim() || "—"}</td>
                <td className="px-4 py-2 text-slate-600">{attrName(c, "COMPANY", "COMPANY_NAME") || "—"}</td>
                <td className="px-4 py-2 text-right">{c.emailBlacklisted == null ? <span className="text-xs text-slate-500">unknown</span> : c.emailBlacklisted ? <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">email blocked</span> : <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">email enabled</span>}</td>
                {admin && <td className="px-4 py-2 text-right whitespace-nowrap">
                  <button disabled={busy} onClick={() => run(() => nurtureApi.listRemoveContacts(activeListId, [c.email]), "Removed from list.")} className="min-h-11 text-xs text-slate-400 hover:text-slate-700 mr-3">remove</button>
                  {admin && !c.emailBlacklisted && <button disabled={busy} title="Unsubscribe" onClick={() => { if (confirm(`Unsubscribe ${c.email}? They won't receive future emails.`)) run(() => nurtureApi.contactBlocklist(c.email, true), "Unsubscribed."); }} className="min-h-11 min-w-11 text-amber-400 hover:text-amber-600 mr-3"><UserX className="h-4 w-4 inline" /></button>}
                  {admin && <button disabled={busy} title="Delete contact" onClick={() => { if (confirm(`Delete ${c.email} from Brevo entirely? This can't be undone.`)) run(() => nurtureApi.contactDelete(c.email), "Contact deleted."); }} className="min-h-11 min-w-11 text-rose-400 hover:text-rose-600"><Trash2 className="h-4 w-4 inline" /></button>}
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
