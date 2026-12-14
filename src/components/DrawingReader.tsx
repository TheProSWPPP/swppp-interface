import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getDocument, GlobalWorkerOptions, Util, type PDFDocumentProxy } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ChevronLeft, ChevronRight, Minus, Plus, X } from "lucide-react";
import "./drawing-reader.css";
GlobalWorkerOptions.workerSrc = worker;
type Source = { url?: string; file?: File; page: number };
const labels = [
  ["Entrances", /construction (access|entrance)|vehicle tracking/i],
  ["Drainage", /drain(age)?|flow (line|direction)|flowline|swale|inlet|pond/i],
  ["Controls", /silt fence|inlet protection|erosion control|sediment|washout|filter sock/i],
] as const;
type Hit = { x: number; y: number; width: number; height: number; type: string; text: string };
export default function DrawingReader({ source, onClose }: { source: Source; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [page, go] = useState(source.page);
  const [error, setError] = useState("");
  const [zoom, scale] = useState(1);
  const [filter, setFilter] = useState("All");
  const [resize, measure] = useState(0);
  useEffect(() => {
    const update = () => measure((n) => n + 1);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const [hits, setHits] = useState<Hit[]>([]);
  const [ready, setReady] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = dialog.current!;
    box.showModal();
    return () => box.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let job: ReturnType<typeof getDocument> | undefined;
    async function load() {
      try {
        const response = source.url
          ? await fetch(source.url.replace("?version=", "/source?version="), {
              signal: controller.signal,
              cache: "no-store",
              redirect: "error",
            })
          : undefined;
        if (response && !response.ok) throw Error();
        const bytes = await (source.file || response)?.arrayBuffer();
        if (controller.signal.aborted || !bytes) return;
        job = getDocument({ data: new Uint8Array(bytes), enableXfa: false, useSystemFonts: true });
        const pdf = await job.promise;
        if (!controller.signal.aborted) setDoc(pdf);
      } catch {
        if (!controller.signal.aborted)
          setError("This PDF could not be opened. Check the file or refresh the review.");
      }
    }
    void load();
    return () => {
      controller.abort();
      void job?.destroy();
    };
  }, [source]);
  useEffect(() => {
    if (!doc || page > doc.numPages) return;
    const box = container.current!,
      inner = paper.current!;
    let active = true,
      stop: (() => void) | undefined;
    const canvas = document.createElement("canvas");
    inner.replaceChildren(canvas);
    async function draw(pdf: PDFDocumentProxy) {
      const sheet = await pdf.getPage(page);
      if (!active) return;
      const base = sheet.getViewport({ scale: 1 });
      const fit = Math.min((box.clientWidth - 16) / base.width, (box.clientHeight - 16) / base.height);
      const size = sheet.getViewport({ scale: Math.max(0.05, fit) * zoom });
      const density = Math.min(
        2,
        Math.sqrt(10000000 / (size.width * size.height)),
        8192 / Math.max(size.width, size.height),
      );
      const viewport = sheet.getViewport({ scale: size.scale * density });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      inner.parentElement!.style.width = size.width + "px";
      inner.style.height = size.height + "px";
      const job = sheet.render({ canvas, viewport });
      stop = () => job.cancel();
      await job.promise;
      if (!active) return;
      const items = await sheet
        .getTextContent()
        .then((c) => c.items)
        .catch(() => []);
      if (!active) return;
      const found: Hit[] = [];
      for (const item of items) {
        if (!("str" in item)) continue;
        const match = labels.find(([, regex]) => regex.test(item.str));
        if (!match) continue;
        const [a, b, , , x, y] = Util.transform(size.transform, item.transform);
        const h = Math.max(4, item.height * size.scale),
          w = item.width * size.scale;
        const angle = Math.atan2(b, a),
          c = Math.cos(angle),
          s = Math.sin(angle);
        const xs = [x, x + w * c, x + h * s, x + w * c + h * s],
          ys = [y, y + w * s, y - h * c, y + w * s - h * c];
        found.push({
          type: match[0],
          text: item.str,
          x: Math.min(...xs),
          y: Math.min(...ys),
          width: Math.max(...xs) - Math.min(...xs),
          height: Math.max(...ys) - Math.min(...ys),
        });
        if (found.length === 400) break;
      }
      setHits(found);
      setReady(true);
    }
    void draw(doc).catch(() => {
      if (active) setError("Could not render this page. Try another page.");
    });
    return () => {
      active = false;
      stop?.();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [doc, page, zoom, resize]);
  function update(n: number, z: number) {
    if (n === page && z === zoom) return;
    setHits([]);
    setError("");
    setReady(false);
    go(n);
    scale(z);
  }
  const shown = hits.filter((h) => filter === "All" || h.type === filter);
  return (
    <dialog
      ref={dialog}
      className="drawing-reader"
      aria-label="Civil drawing viewer"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="reader-shell">
        <header>
          <strong>
            {source.file ? "Local preview · " + source.file.name : "Civil review · Original PDF"}
          </strong>
          <button type="button" aria-label="Close drawing" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {doc && (
          <div className="reader-tools">
            <button
              type="button"
              aria-label="Previous PDF page"
              disabled={page <= 1 || page > doc.numPages}
              onClick={() => update(page - 1, 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <select aria-label="PDF page" value={page} onChange={(e) => update(Number(e.target.value), 1)}>
              {page > doc.numPages && <option value={page}>Missing page {page}</option>}
              {Array.from({ length: doc.numPages }, (_, i) => (
                <option key={i} value={i + 1}>
                  Page {i + 1} of {doc.numPages}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="Next PDF page"
              disabled={page >= doc.numPages}
              onClick={() => update(page + 1, 1)}
            >
              <ChevronRight size={17} />
            </button>
            <button
              type="button"
              aria-label="Zoom out PDF"
              disabled={zoom <= 1}
              onClick={() => update(page, zoom - 1)}
            >
              <Minus size={17} />
            </button>
            <button type="button" onClick={() => update(page, 1)}>
              Fit · {zoom}×
            </button>
            <button
              type="button"
              aria-label="Zoom in PDF"
              disabled={zoom >= 6}
              onClick={() => update(page, zoom + 1)}
            >
              <Plus size={17} />
            </button>
            <select aria-label="Highlight labels" value={filter} onChange={(e) => setFilter(e.target.value)}>
              {["All", ...labels.map(([name]) => name), "Off"].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </div>
        )}
        <div className="reader-scroll" ref={container} tabIndex={0}>
          <div className="reader-stack">
            <div className="reader-paper" ref={paper} />
            {ready && (
              <div className="reader-ink">
                {shown.map((r, i) => (
                  <i
                    key={i}
                    data-type={r.type}
                    title={r.text}
                    style={{ left: r.x, top: r.y, width: r.width, height: r.height }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
        <footer role="status">
          {error ||
            (doc && page > doc.numPages
              ? "Page missing. Check the PDF revision."
              : ready
                ? filter === "Off"
                  ? "Highlights off"
                  : (shown.length ? shown.length + " text matches. " : "No matching searchable text. ") +
                    "Check locations on the drawing. Scanned labels may be missed."
                : "Opening drawing…")}
        </footer>
      </div>
    </dialog>
  );
}
