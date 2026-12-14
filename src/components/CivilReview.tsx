import type { CivilStatus } from "./useCivilStatus";
import { useState } from "react";
import { FileSearch } from "lucide-react";

const text = {
  waiting: "Waiting for drawings. You can add a PDF here without changing the order.",
  processing: "Reading the civil drawings in the background.",
  retry: "The review will retry. Check the plan link and PDF access.",
  ready: "Compare the saved order with the drawing references.",
};
export default function CivilReview({ review }: { review: CivilStatus }) {
  const { status: result, path, url, refresh, invalidate, unavailable, denied } = review;
  const [upload, setUpload] = useState<"idle" | "uploading" | "failed">("idle");

  async function supply(file?: File) {
    if (!file) return;
    if (file.size > 300 * 1024 * 1024 || !file.name.toLowerCase().endsWith(".pdf")) {
      setUpload("failed");
      return;
    }
    setUpload("uploading");
    invalidate();
    try {
      const response = await fetch(path + "/plan", {
        method: "POST",
        headers: {
          "X-Civil-Review": "plan",
          "Content-Type": "application/pdf",
        },
        body: file,
      });
      if (!response.ok) throw new Error();
      setUpload("idle");
    } catch {
      setUpload("failed");
    }
    invalidate();
  }
  if (denied) return <p role="status">Civil review access is unavailable.</p>;
  if (unavailable)
    return (
      <p role="status">
        Couldn’t confirm the current drawing revision.{" "}
        <button type="button" className="underline" onClick={refresh}>
          Retry review
        </button>
      </p>
    );
  if (!result && upload === "idle") return null;
  return (
    <section className="civil-review-panel flex flex-wrap items-center gap-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-slate-700">
      <FileSearch size={18} aria-hidden="true" />
      <div className="flex-1">
        <strong>Civil review</strong>
        <p>{upload === "uploading" ? "Copying PDF…" : result && text[result.state]}</p>
        {upload === "failed" && (
          <p role="alert" className="text-red-700">
            Couldn’t add the file. Check that the PDF is under 300 MB and try again.
          </p>
        )}
      </div>
      {(result?.state === "waiting" || result?.state === "retry") && (
        <label className="cursor-pointer rounded border border-sky-200 bg-white px-3 py-2 font-semibold text-sky-800 focus-within:ring-2">
          {upload === "uploading" ? "Copying PDF…" : "Add PDF for review only"}
          <input
            className="sr-only"
            type="file"
            accept=".pdf,application/pdf"
            disabled={upload === "uploading"}
            onChange={(event) => {
              void supply(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
      )}
      {url && upload !== "uploading" && (
        <a
          className="font-semibold text-sky-800 underline"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open review
        </a>
      )}
    </section>
  );
}
