import { useEffect, useState } from "react";
import { FileSearch } from "lucide-react";

const text = {
  waiting:
    "Waiting for drawings. You can add a PDF here without changing the order.",
  processing: "Reading the civil drawings in the background.",
  retry: "The review will retry. Check the plan link and PDF access.",
  ready: "Compare the saved order with the drawing references.",
};
type Status = { state: keyof typeof text; version?: string; projectId: string };

export default function CivilReview({ projectId, onVersion }: {
  projectId: string;
  onVersion?: (version: string | undefined) => void;
}) {
  const path =
    "/api/projects/" + encodeURIComponent(projectId) + "/civil-review";
  const [result, setResult] = useState<Status | null>(null);
  const [upload, setUpload] = useState<"idle" | "uploading" | "failed">("idle");
  const [refresh, setRefresh] = useState(0);
  async function supply(file?: File) {
    if (!file) return;
    if (
      file.size > 300 * 1024 * 1024 ||
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setUpload("failed");
      return;
    }
    setUpload("uploading");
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
    setRefresh((n) => n + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.status === 204) {
          setResult(null);
          return;
        }
        if (!response.ok) throw new Error();
        const value = await response.json();
        if (controller.signal.aborted) return;
        if (!Object.hasOwn(text, value.state)) throw new Error();
        setResult({ ...value, projectId });
      } catch {
        if (!controller.signal.aborted) setResult(null);
      }
      if (!controller.signal.aborted) timer = setTimeout(check, 30000);
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, projectId, refresh]);
  const version = result?.projectId === projectId && result.state === "ready" ? result.version : undefined;
  useEffect(() => { onVersion?.(version); }, [version, onVersion]);
  if (!result || result.projectId !== projectId) return null;
  return (
    <section className="civil-review-panel flex flex-wrap items-center gap-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-slate-700">
      <FileSearch size={18} aria-hidden="true" />
      <div className="flex-1">
        <strong>Civil review</strong>
        <p>{text[result.state]}</p>
        {upload === "failed" && (
          <p role="alert" className="text-red-700">
            Couldn’t add the file. Check that the PDF is under 300 MB and try
            again.
          </p>
        )}
      </div>
      {(result.state === "waiting" || result.state === "retry") && (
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
      {result.state === "ready" && result.version && (
        <a
          className="font-semibold text-sky-800 underline"
          href={path + "?version=" + encodeURIComponent(result.version)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open review
        </a>
      )}
    </section>
  );
}
