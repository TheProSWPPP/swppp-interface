import {sdrFetch} from "../../lib/sdrApi";
import { useEffect, useMemo, useState } from "react";
import ReactQuill from "react-quill-new";
import "react-quill-new/dist/quill.snow.css";
import { getMsgpTemplate, putMsgpTemplate, createMsgpSequence, type MsgpTemplate } from "../../lib/permitApi";

const renewalDeadline = "February 9, 2027";
const guidance = "https://www.tceq.texas.gov/permitting/stormwater/industrial";

const MERGE_TAGS = [
  { label: "First name", token: "{{first_name}}" },
  { label: "Operator",   token: "{{operator}}" },
  { label: "Permit #",   token: "{{permit}}" },
  { label: "Expiry",     token: "{{expires}}" },
  { label: "Sender name", token: "{{sender_first}}" },
  { label: "Signature",   token: "{{signature}}" },
] as const;

export default function MsgpCopyView({
  pushToast,
  sendingActive = false,
}: {
  pushToast?: (m: string, k?: "success" | "error") => void;
  sendingActive?: boolean;
}) {
  const [review,setReview]=useState<{groups:{key:string,permits:string[],flags:string[]}[],unresolved:string[]}|null>(null);
  const reviewLists=async()=>{
    setBusy(true);
    setReview(null);
    try { setReview(await sdrFetch("/api/sdr/nurture/renewal-review")); }
    catch { pushToast?.("Could not check the lists. Sign in as an SDR admin and try again.","error"); }
    finally { setBusy(false); }
  };
  const [tpl, setTpl] = useState<MsgpTemplate | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [showSource, setShowSource] = useState(false);

  const modules = useMemo(() => ({
    toolbar: [
      [{ header: [1, 2, false] }],
      ["bold", "italic", "underline"],
      ["link"],
      [{ list: "ordered" }, { list: "bullet" }],
      ["clean"],
    ],
  }), []);

  useEffect(() => {
    getMsgpTemplate()
      .then(({ template }) => {
        setTpl(template);
        setSubject(template.subject);
        setBody(template.body_html);
        setLoaded(true);
      })
      .catch(() => {
        pushToast?.("Couldn't load email template", "error");
      });
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      const { template } = await putMsgpTemplate(subject, body, tpl);
      setTpl(template);
      pushToast?.("Copy saved", "success");
    } catch (e) {
      pushToast?.(e instanceof Error ? e.message : "Failed to save copy", "error");
    } finally {
      setBusy(false);
    }
  };

  const makeSeq = async () => {
    setBusy(true);
    try {
      const { apollo_sequence_id } = await createMsgpSequence();
      setTpl((t) => (t ? { ...t, apollo_sequence_id } : t));
      pushToast?.("Test sequence created", "success");
    } catch {
      pushToast?.("Failed to create sequence", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Sending status banner */}
      {sendingActive ? (
        <div className="rounded-xl border border-emerald-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          The permit engine is on. TXR050000 sending is held for review across Brevo and .co.
        </div>
      ) : (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Permit sending is OFF. This screen stores the email copy — nothing is emailed until sending is turned on.
        </div>
      )}

      <div className="space-y-1 text-sm text-slate-700">
        <p><strong>TXR050000 renewal deadline · {renewalDeadline}</strong> · <a className="underline" target="_blank" rel="noreferrer" href={guidance}>Check current TCEQ guidance</a></p>
        <p>Check for an existing filing and confirm whether the site needs an NOI or a No Exposure Certification. Verify permission and choose one contact per operator across both lists.</p>
        <p>All renewal outreach is on hold. Loading the draft below only changes this editor.</p>
      </div>
      <div className="space-y-2 rounded-xl border border-slate-200 p-4 text-sm">
        <button type="button" className="font-semibold text-brand-700 underline" disabled={busy} onClick={reviewLists}>Compare Brevo and .co operators</button>
        {review && <>
          <p>{review.groups.length} operators · {review.groups.filter(g=>g.flags.includes('Prior .co enrollment')).length} also in .co · {review.unresolved.length} unmatched permits · All held</p>
          <details><summary>Review operator history</summary>
            <div className="max-h-60 overflow-auto divide-y">
              {review.groups.map(g=><p key={g.key} className="py-2"><strong>{g.permits.join(', ')}</strong> · {g.flags.join(' · ')}</p>)}
            </div>
          </details>
          <details><summary>Unmatched permits</summary><p className="max-h-40 overflow-auto">{review.unresolved.join(', ')}</p></details>
        </>}
      </div>
      <button type="button" className="text-sm font-semibold text-brand-700 underline" disabled={!loaded || busy} onClick={()=>{
        setSubject("Texas stormwater renewal for {{operator}}");
        setBody(`<p>Hi {{first_name}},</p><p>Has your team already filed the renewal for {{permit}}?</p><p>TCEQ lists ${renewalDeadline} as the TXR050000 renewal deadline. If you still need help, reply with the site name and we can review what remains and quote the work.</p><p>{{signature}}</p>`);
      }}>Load suggested renewal copy for review</button>
      {/* Subject */}
      <div>
        <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Subject</label>
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          disabled={busy}
          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-brand-400 focus:outline-none focus:ring-1 focus:ring-brand-400"
        />
      </div>

      {/* Merge-tag inserter */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Insert token:</span>
        {MERGE_TAGS.map(({ label, token }) => (
          <button
            key={token}
            type="button"
            disabled={busy}
            onClick={() => setBody((b) => b + " " + token)}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50"
          >
            {label}
          </button>
        ))}
        <span className="text-xs text-slate-400 italic">Tokens like {"{{first_name}}"} are filled per recipient at send time.</span>
        <span className="text-xs text-slate-400 italic">{"{{sender_first}}"} and {"{{signature}}"} fill automatically with the sending team member.</span>
      </div>

      {/* Body editor + source toggle */}
      <div>
        <div className="mb-1 flex items-center justify-between">
          <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">Body</label>
          <button
            type="button"
            onClick={() => setShowSource((s) => !s)}
            className={
              "flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors " +
              (showSource
                ? "border-brand-300 bg-brand-50 text-brand-700"
                : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700")
            }
          >
            {"</>"} HTML source
          </button>
        </div>

        {showSource ? (
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={busy}
            rows={18}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs focus:border-brand-400 focus:outline-none focus:ring-1 focus:ring-brand-400"
          />
        ) : (
          <ReactQuill
            theme="snow"
            value={body}
            onChange={setBody}
            readOnly={busy}
            modules={modules}
          />
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-3">
        <button
          onClick={save}
          disabled={busy || !loaded}
          title={!loaded ? "Template not yet loaded — wait before saving" : undefined}
          className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Save copy
        </button>
        <button
          onClick={makeSeq}
          disabled={busy}
          className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
        >
          Create test sequence
        </button>
        {tpl?.apollo_sequence_id && (
          <span className="text-xs text-slate-500">
            Apollo sequence: <code>{tpl.apollo_sequence_id}</code>
          </span>
        )}
      </div>
    </div>
  );
}
