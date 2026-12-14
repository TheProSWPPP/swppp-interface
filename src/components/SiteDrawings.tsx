import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { readSheets, type Sheet, type siteContext } from "../siteMap";

type Index = ReturnType<typeof siteContext>["sheets"];

export default function SiteDrawings({ url, sheets }: { url?: string; sheets: Index }) {
  const [maps, setMaps] = useState<Sheet[]>([]);
  const [state, setState] = useState(url ? "Loading drawings…" : "");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(0);
  const sheet = maps[page];
  const ref = sheet?.refs[selected];
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(url!, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw Error();
        const pages = readSheets(await response.text());
        if (controller.signal.aborted) return;
        setMaps(pages);
        setState(pages.length ? "" : "No stormwater labels were located on the sheets.");
      } catch {
        if (!controller.signal.aborted)
          setState("Drawing preview unavailable. Check the current civil review.");
      }
    }
    void read();
    return () => controller.abort();
  }, [url]);
  return (
    <div className="site-plans">
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer">
          Open civil review and terrain <ExternalLink size={14} />
        </a>
      )}
      {state && <p role="status">{state}</p>}
      {sheet && ref ? (
        <>
          <select
            aria-label="Drawing page"
            value={page}
            onChange={(event) => {
              setPage(Number(event.target.value));
              setSelected(0);
            }}
          >
            {maps.map((m, i) => (
              <option key={m.page} value={i}>
                PDF page {m.page}
              </option>
            ))}
          </select>
          <p>Pins mark printed labels. Check the sheet for actual construction locations.</p>
          <div className="site-paper">
            <img src={sheet.image} alt={"Drawing page " + sheet.page} />
            {sheet.refs.map((r, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={i === selected}
                aria-label={r.topic}
                style={{ left: r.pin[0] * 100 + "%", top: r.pin[1] * 100 + "%" }}
                onClick={() => setSelected(i)}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <select
            aria-label="Drawing reference"
            value={selected}
            onChange={(event) => setSelected(Number(event.target.value))}
          >
            {sheet.refs.map((r, i) => (
              <option key={i} value={i}>
                {i + 1}. {r.topic}
              </option>
            ))}
          </select>
          <img className="site-crop" src={ref.image} alt={ref.label} />
        </>
      ) : (
        sheets.length > 0 && (
          <>
            <p>
              These are sheet references from the recorded plan analysis. They don’t include map coordinates.
            </p>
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
