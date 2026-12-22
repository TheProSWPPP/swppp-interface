import { useRef, useState } from "react";
import { Check, Copy, Mail, X } from "lucide-react";
import type { Project } from "../data";
import { missingInfoDraft } from "../missingInfoDraft";
import "./missing-info-draft.css";

type Part = "Email address" | "Subject" | "Message";

export default function MissingInfoDraft({ project, pending }: { project: Project; pending: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const draft = missingInfoDraft(project);
  if (!draft) return null;
  return (
    <>
      <button
        className="request-trigger"
        type="button"
        disabled={pending}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <Mail size={16} />
        Draft customer email
      </button>
      <dialog ref={dialog} className="request-dialog" aria-labelledby="request-heading" aria-describedby="request-help">
        <div className="request-top">
          <h3 id="request-heading">Ask the customer for missing details</h3>
          <button type="button" aria-label="Close draft" onClick={() => dialog.current?.close()}>
            <X size={19} />
          </button>
        </div>
        <p id="request-help">
          Check the plans and earlier emails first. Then copy each part into your email app.
        </p>
        {/* Edits stay when the window closes. A change to what the order is missing starts a new draft. */}
        <DraftFields key={JSON.stringify([project.id, draft])} draft={draft} close={() => dialog.current?.close()} />
      </dialog>
    </>
  );
}

function CopyButton({ part, copied, onCopy }: { part: Part; copied: Part | null; onCopy: () => void }) {
  const done = copied === part;
  return (
    <button type="button" onClick={onCopy}>
      {done ? <Check size={15} /> : <Copy size={15} />}
      {done ? "Copied" : "Copy " + part.toLowerCase()}
    </button>
  );
}

function DraftFields({ draft, close }: {
  draft: { subject: string; body: string; recipient: string };
  close: () => void;
}) {
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState<Part | null>(null);
  const subjectBox = useRef<HTMLInputElement>(null);
  const bodyBox = useRef<HTMLTextAreaElement>(null);
  const edited = subject !== draft.subject || body !== draft.body;
  const say = (text: string, part: Part | null = null) => {
    setNotice(text);
    setCopied(part);
  };
  async function copy(part: Part, value: string, box?: HTMLInputElement | HTMLTextAreaElement | null) {
    if (!value.trim()) return say("Enter text before copying.");
    try {
      await navigator.clipboard.writeText(value);
      say(part + " copied", part);
    } catch {
      box?.focus();
      box?.select();
      say(box ? "Text selected. Use your device’s Copy command." : "Select the address and copy it.");
    }
  }
  return (
    <form onSubmit={(e) => e.preventDefault()} autoComplete="off">
      <div className="request-contact">
        <span>
          To <strong>{draft.recipient || "No email on file"}</strong>
        </span>
        {draft.recipient && <CopyButton part="Email address" copied={copied} onCopy={() => void copy("Email address", draft.recipient)} />}
      </div>
      <div>
        <label htmlFor="request-subject">Subject</label>
        <CopyButton part="Subject" copied={copied} onCopy={() => void copy("Subject", subject, subjectBox.current)} />
      </div>
      <input id="request-subject" ref={subjectBox} value={subject}
        onChange={(e) => { setSubject(e.target.value); say(""); }} />
      <div>
        <label htmlFor="request-body">Message</label>
        <CopyButton part="Message" copied={copied} onCopy={() => void copy("Message", body, bodyBox.current)} />
      </div>
      <textarea id="request-body" rows={12} ref={bodyBox} value={body}
        onChange={(e) => { setBody(e.target.value); say(""); }} />
      <footer>
        <span role="status">{notice || (edited ? "Your edits stay here while this order is open." : "Nothing is sent from here.")}</span>
        {edited && (
          <button type="button" onClick={() => { setSubject(draft.subject); setBody(draft.body); say("Original text is back"); }}>
            Undo my edits
          </button>
        )}
        <button type="button" className="request-done" onClick={close}>Done</button>
      </footer>
    </form>
  );
}
