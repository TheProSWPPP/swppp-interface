import { countyLabel } from "../lib/countyLabel";
import { SurveyPrint } from "./SurveyHeader";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Building2,
  ChevronDown,
  Compass,
  Expand,
  Leaf,
  MapPin,
  Layers3,
  ScanLine,
  Shrink,
  Waves,
} from "lucide-react";
import type { Project } from "../data";
import type { OrderEnvironmentReview } from "../orderReview";
import {
  countyConflict,
  outsideState,
  parcelSource,
  siteContext,
  sitePoint,
  type SitePoint,
} from "../siteMap";
import {
  describe,
  feet,
  names,
  segments,
  sources,
  type Layer,
  type Research,
  type Comparison,
  type Boundary,
} from "../environment";
import { OrderLookupWarnings } from "./OrderReviewStatus";
import type { View } from "./SiteBasemap";
import "./environment.css";

const Atlas = lazy(() =>
  import("./EnvironmentMap").catch(() => ({
    default: () => <p role="status">Map unavailable. Refresh to try again.</p>,
  })),
);
type Key = keyof typeof names;
type Props = {
  project: Project;
  review: OrderEnvironmentReview;
  location: ReactNode;
  ms4: ReactNode;
  waterway: ReactNode;
  soil: ReactNode;
  species: ReactNode;
  reviewUrl?: string;
};
const icons = { waterway: Waves, soil: Layers3, species: Leaf, ms4: Building2 };
const links = { waterway: "water", soil: "soil", ms4: "ms4" } as const;
function request<T>(path: string, signal: AbortSignal, site: SitePoint) {
  return fetch(path, { signal, cache: "no-store", redirect: "error" }).then(async (response) => {
    if (response.status !== 200) throw Error();
    const data = await response.json();
    if (data.point?.[0] !== site[0] || data.point?.[1] !== site[1]) throw Error();
    return data as T;
  });
}
function PublicSource({ id }: { id: keyof typeof sources }) {
  return (
    <a target="_blank" rel="noreferrer" href={sources[id][1]}>
      {sources[id][0]} ↗
    </a>
  );
}
function Finding({ id, data }: { id: Layer; data?: Research | null }) {
  const rows = data?.results[id];
  const flag =
    Array.isArray(rows) &&
    rows.some(
      (row) =>
        id === "wetlands" ||
        (id === "flood" && row.SFHA_TF === "T") ||
        (id === "soil" && /poorly drained/i.test(row.drclassdcd || "")),
    );
  return (
    <div className="env-result" data-flag={flag}>
      <b>
        {names[id]}
        {flag && <small>Check site</small>}
      </b>
      {data === undefined
        ? "Checking pin…"
        : !data || rows === false
          ? "Source unavailable"
          : !rows
            ? "Coverage unavailable"
            : !rows.length
              ? "No feature returned at pin"
              : rows.map((r, i) => <span key={i}>{describe(id, r) || "Check source"}</span>)}
      <PublicSource id={id} />
    </div>
  );
}

export default function EnvironmentWorkspace(props: Props) {
  const { project, review, reviewUrl } = props;
  const [outline, setOutline] = useState<{ url: string; line: Boundary }>();
  const boundary = outline && outline.url === reviewUrl ? outline.line : undefined;
  const site = sitePoint(project.latitude, project.longitude);
  const { conflict, approximate } = siteContext(project);
  const invalid = !!countyConflict(project) || !!(site && outsideState(project, site));
  const parcels = site && !invalid ? parcelSource(project, site) : undefined;
  const ky = site && !invalid && /^(KY|Kentucky)$/i.test(project.state?.trim() || "");
  const [active, setActive] = useState<Key[]>([]);
  const [open, setOpen] = useState<string>();
  const [data, setData] = useState<Research | null>();
  const [compare, setCompare] = useState<Comparison | null>();
  const [expanded, setExpanded] = useState(false);
  const [aerial, setAerial] = useState(true);
  const [near, setNear] = useState(false);
  const [retry, again] = useState(0);
  const view = useRef<View>({ center: site || [0, 0], zoom: 16 });
  const section = useRef<HTMLElement>(null);
  const dialogWasOpen = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const expand = useRef<HTMLButtonElement>(null);
  const [lat, lon] = site || [];
  const address = conflict?.address;
  useEffect(() => {
    if (!near || invalid || !reviewUrl || lat === undefined || lon === undefined) return;
    const controller = new AbortController();
    fetch(reviewUrl + "&boundary=1", { signal: controller.signal, cache: "no-store", redirect: "error" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const line = data?.boundary as Boundary | undefined;
        if (
          !line ||
          controller.signal.aborted ||
          !Number.isInteger(line.page) ||
          line.page < 1 ||
          !Array.isArray(line.ring) ||
          line.ring.length < 4 ||
          line.ring.length > 1502
        )
          return;
        if (
          !line.ring.every(
            (p) =>
              Array.isArray(p) &&
              p.length === 2 &&
              Number.isFinite(p[0]) &&
              Number.isFinite(p[1]) &&
              feet([lat, lon], [p[1], p[0]]) < 16404,
          )
        )
          return;
        if (String(line.ring[0]) === String(line.ring.at(-1))) setOutline({ url: reviewUrl, line });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [near, invalid, reviewUrl, lat, lon]);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    observer.observe(section.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!near || lat === undefined || lon === undefined || invalid) return;
    const controller = new AbortController();
    const url = "/api/site-research/" + encodeURIComponent(project.id);
    const point: SitePoint = [lat, lon];
    const timeout = setTimeout(() => controller.abort(), 35000);
    let live = true;
    request<Research>(url, controller.signal, point)
      .then((result) => {
        if (!result.results || !Number.isFinite(Date.parse(result.checked))) throw Error();
        if (live) setData(result);
      })
      .catch(() => {
        if (live) setData(null);
      });
    if (address)
      request<{ match: Comparison | null }>(url + "?compare=1", controller.signal, point)
        .then(({ match }) => {
          if (live)
            setCompare(
              match && match.address.slice(0, 180) === address && sitePoint(...match.point) ? match : null,
            );
        })
        .catch(() => {
          if (live) setCompare(null);
        });
    return () => {
      live = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [project.id, lat, lon, address, near, retry, invalid]);
  useLayoutEffect(() => {
    if (!expanded) {
      if (dialogWasOpen.current) expand.current?.focus({ preventScroll: true });
      dialogWasOpen.current = false;
      return;
    }
    dialogWasOpen.current = true;
    const node = dialog.current!;
    node.showModal();
    return () => {
      node.close();
    };
  }, [expanded]);
  const show = (key: Key, toggle = false) =>
    setActive((old) => (old.includes(key) ? (toggle ? old.filter((i) => i !== key) : old) : [...old, key]));
  const checks = review.siteWarnings.length + review.checks.filter((row) => !row.resolved).length;
  const more = review.siteWarnings.length > 0;
  const options: Key[] = [
    "water",
    "soil",
    "flood",
    "wetlands",
    ...(ky ? ["ms4" as const] : []),
    ...(parcels ? ["parcels" as const] : []),
    ...(boundary ? ["boundary" as const] : []),
  ];
  const date = data
    ? new Date(data.checked).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";
  const map = site && (
    <div className="env-map" data-wide={expanded}>
      <div className="env-map-top">
        <span>
          <Compass size={18} />
          Site layers
        </span>
        <div>
          {["Aerial", "Topo"].map((item, i) => (
            <button
              type="button"
              key={item}
              aria-pressed={aerial === (i === 0)}
              onClick={() => setAerial(!i)}
            >
              {item}
            </button>
          ))}
        </div>
        <button
          ref={expanded ? undefined : expand}
          type="button"
          aria-label={expanded ? "Close environmental map" : "Expand environmental map"}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Shrink size={17} /> : <Expand size={17} />}
        </button>
      </div>
      <div className="site-window">
        {near && (
          <Suspense fallback={<div className="site-status">Opening map…</div>}>
            <Atlas
              point={site}
              view={view}
              aerial={aerial}
              expanded={expanded}
              parcels={parcels}
              comparison={compare || undefined}
              boundary={boundary}
              active={active.filter((k) => options.includes(k))}
            />
          </Suspense>
        )}
        <a className="site-credit" href={sources.water[1]} target="_blank" rel="noreferrer">
          USDA / USGS · The National Map
        </a>
      </div>
      <div className="env-switches">
        {options.map((k) => (
          <button type="button" key={k} aria-pressed={active.includes(k)} onClick={() => show(k, true)}>
            <i data-layer={k} />
            {names[k]}
          </button>
        ))}
      </div>
      {!!active.length && (
        <div className="env-attribution">
          {active
            .filter((k) => options.includes(k))
            .map((k) =>
              k === "boundary" ? (
                <span key={k}>Drawing · p. {boundary?.page}</span>
              ) : k === "parcels" ? (
                <a key={k} href={parcels?.url} target="_blank" rel="noreferrer">
                  {parcels?.label} ↗
                </a>
              ) : (
                <PublicSource key={k} id={k} />
              ),
            )}
        </div>
      )}
      {address && (
        <div className="env-compare">
          <strong>Compare addresses</strong>
          <p>
            <i>A</i>
            {project.projectAddress} · Order pin
          </p>
          <p>
            <i>B</i>
            {address} · Recorded drawing{conflict.page ? " p. " + conflict.page : ""}
          </p>
          {invalid ? (
            <small>Check the state and coordinates first.</small>
          ) : compare ? (
            <>
              <b>About {feet(site, compare.point).toLocaleString("en-US")} ft apart</b>
              {compare.same !== null && (
                <b>{compare.same ? "Same mapped parcel" : "Different mapped parcels"}</b>
              )}
              <small>
                {compare.source === "Lexington address points" ? (
                  <a
                    href="https://services1.arcgis.com/Mg7DLdfYcSWIaDnu/arcgis/rest/services/Address_Point/FeatureServer/0"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {compare.source} ↗
                  </a>
                ) : (
                  compare.source
                )}
                {compare.same !== null && parcels && (
                  <>
                    {" "}
                    ·{" "}
                    <a target="_blank" rel="noreferrer" href={parcels.url}>
                      Parcel source ↗
                    </a>
                  </>
                )}
                . Confirm work limits on the drawing.
              </small>
            </>
          ) : (
            <small>
              {compare === null
                ? "No unique address match. Check the original drawing."
                : "Locating drawing address…"}
            </small>
          )}
        </div>
      )}
    </div>
  );
  const operators = ky && data?.results.ms4;
  const differentOperator =
    operators &&
    operators.some(
      (row) =>
        row.Permittee && row.Permittee.toLowerCase().trim() !== project.ms4Operator?.trim().toLowerCase(),
    );
  const status = invalid
    ? "Check location"
    : !site
      ? "No usable pin"
      : approximate
        ? "Approximate"
        : more
          ? "Review location"
          : "Saved coordinates";
  return (
    <section
      ref={section}
      id="order-environment"
      aria-labelledby="order-environment-heading"
      tabIndex={-1}
      className="order-sheet env-workspace"
    >
      <header className="env-banner survey-header">
        <SurveyPrint />
        <div>
          <h4 id="order-environment-heading" aria-level={2}>
            <ScanLine size={22} />
            Location &amp; Environmental
          </h4>
          <p>
            {[
              project.city,
              countyLabel(project.county, project.state),
              project.state,
            ]
              .filter(Boolean)
              .join("  /  ") || "Site review"}
          </p>
        </div>
        <span>
          {checks
            ? checks + " lookup " + (checks === 1 ? "item" : "items") + " to review"
            : "Review site sources"}
        </span>
      </header>
      <div className="env-grid">
        <div className="env-readings">
          <article>
            <button
              className="env-row"
              type="button"
              aria-expanded={open === "location"}
              onClick={() => setOpen(open === "location" ? undefined : "location")}
            >
              <MapPin size={18} />
              Site location<em data-check={more || invalid || !site || approximate}>{status}</em>
              <ChevronDown size={16} />
            </button>
            <div hidden={open !== "location"}>
              <OrderLookupWarnings review={review} />
              <p className="env-evidence">
                Saved order coordinates · Original lookup date unavailable.{" "}
                {address && "The recorded drawing lists a different address."}
              </p>
            </div>
            {props.location}
          </article>
          {(["ms4", "waterway", "soil", "species"] as const).map((key) => {
            const row = review.checks.find((c) => c.key === key)!;
            const Icon = icons[key],
              linked = key === "species" ? undefined : links[key];
            const selected = open === key;
            const reveal = () => {
              setOpen(key);
              if (linked && options.includes(linked)) show(linked);
            };
            return (
              <article key={key} data-selected={selected}>
                <button
                  type="button"
                  className="env-row"
                  aria-expanded={selected}
                  onClick={() => (selected ? setOpen(undefined) : reveal())}
                >
                  <Icon size={18} />
                  {row.name}
                  <em data-check={!row.resolved}>
                    {row.resolved
                      ? project.environmentLookupStatus?.[key] === "approved-order-input"
                        ? "Order value"
                        : "Data retrieved"
                      : row.label === "Inferred operator or value"
                        ? "Needs confirmation"
                        : row.label}
                  </em>
                  <ChevronDown size={16} />
                </button>
                <div
                  className="env-value"
                  onClick={(e) => {
                    if (!(e.target as HTMLElement).closest("a,button")) reveal();
                  }}
                  onFocus={(e) => {
                    if ((e.target as HTMLElement).matches("input,textarea")) reveal();
                  }}
                >
                  {props[key]}
                </div>
                {key === "ms4" && differentOperator && (
                  <p className="env-check">
                    Map lists {operators && operators.map((row) => row.Permittee).join(", ")} at the saved
                    pin. Confirm the operator before delivery.
                  </p>
                )}
                <div hidden={!selected} className="env-evidence">
                  <p
                    aria-label={
                      !row.successful && project.environmentLookupStatus?.[key] !== undefined
                        ? "Lookup review · " + row.name
                        : undefined
                    }
                  >
                    {row.detail}
                  </p>
                  <small>Saved order · Original lookup date unavailable</small>
                  {linked && site && options.includes(linked) && (
                    <button
                      className="env-show"
                      type="button"
                      onClick={() => {
                        show(linked);
                        side.current?.scrollIntoView({
                          block: "start",
                          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
                            ? "instant"
                            : "smooth",
                        });
                      }}
                    >
                      Show {names[linked]} on map
                    </button>
                  )}
                  {key === "ms4" && !ky && (
                    <p>
                      No jurisdiction layer for this state.{" "}
                      <a target="_blank" rel="noreferrer" href="https://echo.epa.gov/">
                        Check EPA ECHO ↗
                      </a>
                    </p>
                  )}
                  {key === "waterway" && (
                    <>
                      {segments(project.waterway || "").map((s, i) => (
                        <div className="env-segment" key={i}>
                          {s.name}
                          <b>{s.code}</b>
                          {s.flag && <span>Source flag {s.flag}</span>}
                        </div>
                      ))}
                      <p>
                        {typeof project.waterbodyImpaired === "boolean"
                          ? project.waterbodyImpaired
                            ? "Order flags impairment. Check each segment."
                            : "No impairment flag recorded on the order. Verify each segment."
                          : typeof project.planAnalysisRaw?.waterbodyImpairment === "string" &&
                              project.planAnalysisRaw.waterbodyImpairment.trim()
                            ? "Recorded drawing · " +
                              project.planAnalysisRaw.waterbodyImpairment.slice(0, 300)
                            : "Impairment status unconfirmed. Check the source for each segment."}
                      </p>
                    </>
                  )}
                  {key === "soil" && (
                    <div className="env-units">
                      {project.soilData
                        ?.split(/[,;]\s*(?!\d)/)
                        .filter(Boolean)
                        .map((text, i) => <span key={i}>{text}</span>)}
                    </div>
                  )}
                  {(key === "soil" || (key === "ms4" && ky)) && site && !invalid && (
                    <Finding id={key} data={data} />
                  )}
                </div>
              </article>
            );
          })}
          {!site || invalid ? (
            <p className="env-check">Check the saved state and coordinates before running the map checks.</p>
          ) : (
            <div className="env-research">
              <strong>Public records at the saved pin</strong>
              <small>
                {date ? "Checked " + date : data === null ? "Lookup unavailable" : "Checking public layers…"}{" "}
                · Screening only. Check the full work area separately.
              </small>
              {ky && <Finding id="ms4" data={data} />}
              <Finding id="soil" data={data} />
              <Finding id="flood" data={data} />
              <Finding id="wetlands" data={data} />
              {(data === null ||
                (data && Object.values(data.results).includes(false)) ||
                compare === null) && (
                <button
                  type="button"
                  onClick={() => {
                    setData(undefined);
                    setCompare(undefined);
                    again((n) => n + 1);
                  }}
                >
                  Retry unavailable sources
                </button>
              )}
            </div>
          )}
        </div>
        <aside className="env-side">
          <div className="env-sticky" ref={side}>
            {expanded ? (
              <dialog
                aria-label="Environmental layers"
                ref={dialog}
                onCancel={() => setExpanded(false)}
                onClose={(e) => {
                  if (!e.currentTarget.open) setExpanded(false);
                }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) setExpanded(false);
                }}
              >
                {map}
              </dialog>
            ) : (
              map
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
