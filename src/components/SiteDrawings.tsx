import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import { ExternalLink, Layers, Minus, Plus, Scan } from "lucide-react";
import { pinGroups, type Sheet, type siteContext } from "../siteMap";
import type { useDrawingReview } from "./useDrawingReview";

const DrawingReader = lazy(() =>
  import("./DrawingReader").catch(() => ({
    default: () => <p role="status">PDF viewer unavailable. Refresh to try again.</p>,
  })),
);

type Index = ReturnType<typeof siteContext>["sheets"];
type Review = ReturnType<typeof useDrawingReview>;

export default function SiteDrawings({
  review,
  sheets,
  recorded,
  separate,
}: {
  review: Review;
  sheets: Index;
  recorded?: string;
  separate?: boolean;
}) {
  const { url, data, page, failed, retry, change } = review;
  const sheet = data?.maps[page];
  const [local, setLocal] = useState<File>();
  const [reading, setReading] = useState<{ url?: string; file?: File; page: number }>();
  const chooser = useRef<HTMLInputElement>(null);
  const target = useRef(1);
  function openSheet(page: number) {
    if (local) setReading({ file: local, page });
    else {
      target.current = page;
      chooser.current?.click();
    }
  }
  return (
    <div className="site-plans">
      <div className="civil-title">
        <strong>Civil Drawings</strong>
        {data?.hasTerrain && url && (
          <a href={url + "#terrain"} target="_blank" rel="noopener noreferrer">
            3D terrain ↗
          </a>
        )}
      </div>
      {!url && !separate && (
        <p className="plan-coverage">
          Only the sheet list is saved here. Choose the original PDF to open a page on this device. Nothing is
          uploaded or saved to the order.
        </p>
      )}
      {((!url && !separate) || (data && !data.hasTerrain)) && (
        <p className="plan-coverage">
          <b>3D terrain unavailable</b> ·{" "}
          {data
            ? "This review has no usable grading surface."
            : "No terrain review is attached. Terrain needs linked elevations and a drawing scale."}
        </p>
      )}
      <div className="plan-heading">
        {sheet && data && (
          <select
            aria-label="Drawing page"
            value={page}
            onChange={(event) =>
              change({
                page: Number(event.target.value),
                selected: 0,
                zoom: 1,
                grouped: false,
                focus: review.focus + 1,
              })
            }
          >
            {data.maps.map((m, i) => (
              <option key={m.page} value={i}>
                PDF page {m.page}
              </option>
            ))}
          </select>
        )}
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer">
            Open civil review <ExternalLink size={14} />
          </a>
        )}
      </div>
      {url &&
        !data &&
        (failed ? (
          <div role="status">
            Drawing preview unavailable.{" "}
            <button type="button" className="plan-link" onClick={retry}>
              Retry
            </button>
          </div>
        ) : (
          <p role="status">Loading drawings…</p>
        ))}
      {data && url && (
        <button
          type="button"
          className="reader-open"
          onClick={() => setReading({ url, page: sheet?.page || 1 })}
        >
          Browse full PDF{data.pages ? " · " + data.pages + " pages" : ""}
        </button>
      )}
      {data && (
        <div className="plan-coverage">
          {sheet ? (
            <p>
              Showing {data.maps.length}
              {data.pages ? " of " + data.pages : ""} PDF{" "}
              {data.pages === 1 || (!data.pages && data.maps.length === 1) ? "page" : "pages"}. This preview
              includes up to six pages and one example per label type.
            </p>
          ) : (
            <p>No labels available in this preview. Check the original PDF.</p>
          )}
          {data.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </div>
      )}
      {sheet && <SheetViewer key={url + "-" + sheet.page} review={review} sheet={sheet} />}
      {sheets.length > 0 && (
        <details className="site-history" key={String(separate)} open={!separate}>
          <summary>
            Saved sheet list{recorded ? " · " + recorded : ""} · {sheets.length}
          </summary>
          <p>
            Page numbers refer to the original PDF used for the recorded analysis.
            {separate && " This may be a different revision. Check the source before using these pages."}
          </p>
          <input
            ref={chooser}
            hidden
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) {
                setLocal(file);
                setReading({ file, page: target.current });
              }
            }}
          />
          <button
            type="button"
            className="reader-open"
            onClick={() => {
              target.current = 1;
              chooser.current?.click();
            }}
          >
            {local ? "Choose another PDF" : "Choose original PDF"}
          </button>
          {local && <p>Local file · {local.name}. Confirm this is the same revision.</p>}
          <ul>
            {sheets.map((row, i) => (
              <li key={i}>
                <button type="button" onClick={() => openSheet(row.page)}>
                  <b>
                    {row.sheet || "Sheet"} · p. {row.page}
                  </b>{" "}
                  {row.title}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {reading && (reading.file || reading.url === url) && (
        <Suspense fallback={<p>Opening PDF…</p>}>
          <DrawingReader source={reading} onClose={() => setReading(undefined)} />
        </Suspense>
      )}
    </div>
  );
}

function SheetViewer({ review, sheet }: { review: Review; sheet: Sheet }) {
  const { zoom, selected, change } = review;
  const paper = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const { source, page, focus, pan: panRef } = review;
  const ref = sheet.refs[selected];
  const { width, height } = dimensions;
  const markers = pinGroups(sheet.refs, width, height);
  const active = markers.find((m) => m.ids.includes(selected));
  const group = review.grouped && active && active.ids.length > 1 ? active.ids : undefined;
  const ids = group ?? sheet.refs.map((_, i) => i);
  useLayoutEffect(() => {
    const node = paper.current!,
      box = viewport.current!,
      image = node.querySelector("img")!;
    function measure() {
      if (!image.naturalWidth || !box.clientWidth) return;
      const limit = parseFloat(getComputedStyle(box).maxHeight) || window.innerHeight;
      const fit = Math.min(box.clientWidth, (limit * image.naturalWidth) / image.naturalHeight);
      node.style.width = Math.floor(fit * zoom) + "px";
      const w = node.clientWidth,
        h = node.clientHeight;
      setDimensions((old) => (old.width === w && old.height === h ? old : { width: w, height: h }));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    image.addEventListener("load", measure);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      image.removeEventListener("load", measure);
      window.removeEventListener("resize", measure);
    };
  }, [zoom]);
  useLayoutEffect(() => {
    const box = viewport.current!;
    if (!width || !height || paper.current?.clientWidth !== width) return;
    const saved = panRef.current;
    if (saved?.source === source && saved.page === page && saved.zoom === zoom && saved.focus === focus) {
      box.scrollLeft = saved.x * (box.scrollWidth - box.clientWidth);
      box.scrollTop = saved.y * (box.scrollHeight - box.clientHeight);
    } else {
      box.scrollLeft = ref.pin[0] * width - box.clientWidth / 2;
      box.scrollTop = ref.pin[1] * height - box.clientHeight / 2;
    }
  }, [width, height, ref, focus, page, source, zoom, panRef]);
  function rememberPan() {
    const box = viewport.current;
    if (!box?.clientWidth || !width || paper.current?.clientWidth !== width) return;
    panRef.current = {
      source,
      page,
      zoom,
      focus,
      x: box.scrollLeft / Math.max(1, box.scrollWidth - box.clientWidth),
      y: box.scrollTop / Math.max(1, box.scrollHeight - box.clientHeight),
    };
  }
  useLayoutEffect(() => {
    const box = list.current!;
    const button = box.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!button) return;
    const rect = button.getBoundingClientRect(),
      bounds = box.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) box.scrollTop += rect.top - bounds.top;
  }, [group, selected]);
  function chooseMarker(indices: number[]) {
    change({
      grouped: indices.length > 1,
      focus: focus + 1,
      selected: indices.includes(selected) ? selected : indices[0],
    });
    if (indices.length > 1)
      requestAnimationFrame(() => {
        const box = list.current;
        box?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus({ preventScroll: true });
        box?.scrollIntoView({ block: "nearest" });
      });
  }
  return (
    <div className="plan-layout">
      <div className="plan-stage">
        <div className="plan-tools-row">
          <button
            type="button"
            aria-label="Zoom out drawing"
            disabled={zoom <= 1}
            onClick={() => change({ zoom: zoom - 1 })}
          >
            <Minus size={17} />
          </button>
          <span aria-live="polite">{zoom * 100}%</span>
          <button
            type="button"
            aria-label="Zoom in drawing"
            disabled={zoom >= 4}
            onClick={() => change({ zoom: zoom + 1 })}
          >
            <Plus size={17} />
          </button>
          <button type="button" aria-label="Fit drawing" onClick={() => change({ zoom: 1 })}>
            <Scan size={17} />
          </button>
        </div>
        <div
          ref={viewport}
          onScroll={rememberPan}
          className="plan-viewport"
          role="region"
          tabIndex={0}
          aria-label="Drawing sheet"
        >
          <div ref={paper} className="site-paper">
            <img src={sheet.image} alt={"Drawing page " + sheet.page} draggable={false} />
            {width > 0 &&
              height > 0 &&
              markers.map(({ ids, x, y }) => {
                const multi = ids.length > 1;
                return (
                  <button
                    type="button"
                    key={ids.join("-")}
                    className="sheet-marker"
                    aria-pressed={ids.includes(selected)}
                    data-count={ids.length}
                    aria-label={
                      multi
                        ? "Show " + ids.length + " grouped references"
                        : "Reference " + (ids[0] + 1) + ", " + sheet.refs[ids[0]].topic
                    }
                    style={{ left: x, top: y }}
                    onClick={() => chooseMarker(ids)}
                  >
                    <span>
                      {multi ? (
                        <>
                          <Layers size={13} />
                          {ids.length}
                        </>
                      ) : (
                        ids[0] + 1
                      )}
                    </span>
                  </button>
                );
              })}
          </div>
        </div>
        <p>
          {markers.some((m) => m.ids.length > 1) && <>Select a stacked marker to see nearby labels. </>}Check
          the drawing for construction locations.
        </p>
      </div>
      <aside className="plan-sidebar" aria-label="Drawing references">
        <div className="plan-index-title">
          <strong>
            {group ? "Grouped labels" : "References"} · {ids.length}
          </strong>
          {group && (
            <button className="plan-link" type="button" onClick={() => change({ grouped: false })}>
              Show all
            </button>
          )}
        </div>
        <div className="plan-ref-list" ref={list}>
          {ids.map((i) => (
            <button
              key={i}
              type="button"
              aria-pressed={selected === i}
              onClick={() => change({ selected: i, focus: focus + 1 })}
            >
              <span>{i + 1}</span>
              {sheet.refs[i].topic}
            </button>
          ))}
        </div>
        <div className="plan-detail" aria-live="polite">
          <strong>
            {selected + 1}. {ref.topic} · p. {sheet.page}
          </strong>
          <img className="site-crop" src={ref.image} alt={ref.label} />
        </div>
      </aside>
    </div>
  );
}
