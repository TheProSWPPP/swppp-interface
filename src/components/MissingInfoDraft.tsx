import { useRef, useState } from "react";
import { Copy, Mail, X } from "lucide-react";
import type { Project } from "../data";
import { missingInfoDraft } from "../missingInfoDraft";
import "./missing-info-draft.css";

export default function MissingInfoDraft({ project, pending }: { project: Project; pending: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState("");
  const draft = missingInfoDraft(project);
  if (!draft) return null;
  async function copy(field: HTMLInputElement | HTMLTextAreaElement, label: string) {
    const value = field.value;
    if (!value.trim()) {
      setNotice("Enter text before copying.");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      if (value === field.value) setNotice(label + " copied");
    } catch {
      field.focus();
      field.select();
      setNotice("Text selected. Use your device’s Copy command.");
    }
  }
  return (
    <>
      <button
        className="request-trigger"
        type="button"
        disabled={pending}
        aria-haspopup="dialog"
        onClick={() => {
          setNotice("");
          dialog.current?.showModal();
        }}
      >
        <Mail size={16} />
        Draft customer email
      </button>
      <dialog
        ref={dialog}
        className="request-dialog"
        aria-labelledby="request-heading"
        aria-describedby="request-help"
        onClose={() => {
          dialog.current?.querySelector("form")?.reset();
          setNotice("");
        }}
      >
        <div className="request-top">
          <h3 id="request-heading">Request missing details</h3>
          <button type="button" aria-label="Close draft" onClick={() => dialog.current?.close()}>
            <X size={19} />
          </button>
        </div>
        <p id="request-help">
          Check the plans and prior emails first. Edit the draft, then copy it to your email app. Closing
          discards edits.
        </p>
        <p className="request-contact">
          Contact <strong>{draft.recipient || "No email on file"}</strong>
        </p>
        <DraftFields
          key={JSON.stringify([project.id, draft])}
          draft={draft}
          copy={copy}
          reset={() => setNotice("")}
        />
        <footer>
          <span role="status">{notice || "Draft only. Nothing sent."}</span>
          <button type="button" onClick={() => dialog.current?.close()}>
            Done
          </button>
        </footer>
      </dialog>
    </>
  );
}

function DraftFields({
  draft,
  copy,
  reset,
}: {
  draft: { subject: string; body: string };
  copy: (field: HTMLInputElement | HTMLTextAreaElement, label: string) => void;
  reset: () => void;
}) {
  const subject = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  return (
    <form onSubmit={(e) => e.preventDefault()} onInput={reset} autoComplete="off">
      <div>
        <label htmlFor="request-subject">Subject</label>
        <button type="button" onClick={() => subject.current && copy(subject.current, "Subject")}>
          <Copy size={14} />
          Copy subject
        </button>
      </div>
      <input id="request-subject" ref={subject} defaultValue={draft.subject} />
      <div>
        <label htmlFor="request-body">Message</label>
        <button type="button" onClick={() => body.current && copy(body.current, "Message")}>
          <Copy size={14} />
          Copy message
        </button>
      </div>
      <textarea id="request-body" rows={12} ref={body} defaultValue={draft.body} />
    </form>
  );
}
