import { useLayoutEffect, useRef, useState } from "react";
import { ExternalLink, Layers, Minus, Plus, Scan } from "lucide-react";
import { pinGroups, type Sheet, type siteContext } from "../siteMap";
import type { useDrawingReview } from "./useDrawingReview";

type Index = ReturnType<typeof siteContext>["sheets"];
type Review = ReturnType<typeof useDrawingReview>;

export default function SiteDrawings({ review, sheets }: { review: Review; sheets: Index }) {
  const { url, data, page, failed, retry, change } = review;
  const sheet = data?.maps[page];
  return (
    <div className="site-plans">
      <div className="plan-heading">
        {sheet && data && (
          <select
            aria-label="Drawing page"
            value={page}
            onChange={(event) => change({ page: Number(event.target.value), selected: 0, zoom: 1 })}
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
            {data?.hasTerrain ? "Open civil review and terrain" : "Open civil review"}{" "}
            <ExternalLink size={14} />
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
      {data && !sheet && <p>No stormwater labels were located on the sheets.</p>}
      {sheet ? (
        <SheetViewer key={url + "-" + sheet.page} review={review} sheet={sheet} />
      ) : (
        sheets.length > 0 && (
          <>
            <p>Sheet references from the recorded plan analysis. Page numbers refer to the original PDF.</p>
            <ul>
              {sheets.map((row, i) => (
                <li key={i}>
                  <b>
                    {row.sheet || "Sheet"} · p. {row.page}
                  </b>{" "}
                  {row.title}
                </li>
              ))}
            </ul>
          </>
        )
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
  const [group, setGroup] = useState<number[]>();
  const ref = sheet.refs[selected];
  const { width, height } = dimensions;
  const markers = pinGroups(sheet.refs, width, height);
  const ids = group ?? sheet.refs.map((_, i) => i);
  useLayoutEffect(() => {
    const node = paper.current!;
    const observer = new ResizeObserver(() => {
      setDimensions({ width: node.clientWidth, height: node.clientHeight });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const box = viewport.current!;
    box.scrollLeft = ref.pin[0] * width - box.clientWidth / 2;
    box.scrollTop = ref.pin[1] * height - box.clientHeight / 2;
  }, [ref, width, height]);
  useLayoutEffect(() => {
    const box = list.current!;
    const button = box.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!button) return;
    const rect = button.getBoundingClientRect(),
      bounds = box.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) box.scrollTop += rect.top - bounds.top;
  }, [group, selected]);
  function chooseMarker(indices: number[]) {
    setGroup(indices.length > 1 ? indices : undefined);
    change({ selected: indices.includes(selected) ? selected : indices[0] });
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
        <div ref={viewport} className="plan-viewport" role="region" tabIndex={0} aria-label="Drawing sheet">
          <div ref={paper} className="site-paper" style={{ width: zoom * 100 + "%" }}>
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
            <button className="plan-link" type="button" onClick={() => setGroup(undefined)}>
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
              onClick={() => change({ selected: i })}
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
