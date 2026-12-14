import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, Expand, Layers, MapPin, Shrink, Waves } from "lucide-react";
import type { Project } from "../data";
import {
  countyConflict,
  outsideState,
  parcelSource,
  siteContext,
  sitePoint,
  type SitePoint,
} from "../siteMap";
import { focusOrderSection } from "../orderSectionFocus";
import type { CivilStatus } from "./useCivilStatus";
import type { View } from "./SiteBasemap";
import SiteDrawings from "./SiteDrawings";
import { useDrawingReview } from "./useDrawingReview";
import "./project-map.css";

const Basemap = lazy(() =>
  import("./SiteBasemap").catch(() => ({
    default: () => (
      <div role="status" className="site-status">
        Map unavailable. Refresh to try again.
      </div>
    ),
  })),
);
type Props = { project: Project; civil?: CivilStatus };

export default function ProjectMap({ project, civil }: Props) {
  const site = sitePoint(project.latitude, project.longitude);
  return <MapPanel key={JSON.stringify([project.id, site])} site={site} project={project} civil={civil} />;
}

function MapPanel({ project, site, civil }: Props & { site: SitePoint | null }) {
  const view = useRef<View>({ center: site ?? [0, 0], zoom: 16 });
  const modal = useRef<HTMLDialogElement>(null);
  const expand = useRef<HTMLButtonElement>(null);
  const [expandRequested, setExpanded] = useState(false);
  const [aerial, setAerial] = useState(true);
  const [water, setWater] = useState(false);
  const [parcels, setParcels] = useState(false);
  const [plans, setPlans] = useState(false);
  const { approximate, conflict, sheets } = siteContext(project);
  const hasPlans = !!civil?.url || sheets.length > 0 || !!civil?.unavailable;
  const separate =
    !!civil && !!(civil.status || civil.blocked || civil.pending || civil.unavailable || civil.denied);
  const recorded = project.planAnalysisDate?.slice(0, 10);
  const outlier = site && outsideState(project, site);
  const expanded = expandRequested && !!(site || hasPlans);
  if (expandRequested && !expanded) setExpanded(false);
  if (plans && !hasPlans) setPlans(false);
  const drawing = hasPlans && (plans || !site);
  const mismatch = countyConflict(project);
  const source = site && !mismatch && !outlier ? parcelSource(project, site) : undefined;
  const review = useDrawingReview(civil, drawing);

  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!expanded) {
      if (restoreFocus.current) expand.current?.focus({ preventScroll: true });
      restoreFocus.current = false;
      return;
    }
    restoreFocus.current = true;
    const dialog = modal.current!;
    dialog.showModal();
    return () => {
      dialog.close();
    };
  }, [expanded]);

  const addressNote = conflict && (
    <div className="site-conflict">
      <AlertTriangle size={17} />
      <div>
        <strong>Check the site address</strong>
        <div>Order · {project.projectAddress}</div>
        <div>
          Recorded analysis{recorded ? " · " + recorded : ""}
          {conflict.page ? " · p. " + conflict.page : ""} · {conflict.address}
        </div>
        {site && <div>The pin uses the saved order coordinates.</div>}
      </div>
    </div>
  );
  const notices = (
    <>
      {!separate && addressNote}
      {separate && addressNote && (
        <details className="site-history">
          <summary>Check the site address in the recorded analysis</summary>
          <p>This recorded analysis may refer to a different PDF. Check its revision separately.</p>
          {addressNote}
        </details>
      )}
      {outlier && !mismatch && (
        <div className="site-conflict">
          <AlertTriangle size={17} />
          <div>
            <strong>Check the site location</strong>
            <div>The saved coordinates fall outside the geographic range of {project.state}.</div>
          </div>
        </div>
      )}
      {civil?.blocked && (
        <p className="site-info" role="status">
          Drawing source changing. The preview will refresh after the update.
        </p>
      )}
      {civil?.unavailable && (
        <div className="site-conflict" role="status">
          <AlertTriangle size={17} />
          <div>
            Couldn’t confirm the latest PDF. {civil.url && "The last confirmed version may be out of date. "}
            <button type="button" className="plan-link" onClick={civil.refresh}>
              Retry status
            </button>
          </div>
        </div>
      )}
      {mismatch && (
        <div className="site-conflict">
          <AlertTriangle size={17} />
          <div>
            <strong>Check the site location</strong>
            <div>
              The order lists {project.state}. The saved county code points to {mismatch}.
            </div>
          </div>
        </div>
      )}
      {!site && (
        <div className="project-map-empty">
          <MapPin size={16} /> Site coordinates are missing or outside map coverage.
          <button
            type="button"
            onClick={() => {
              if (expanded) setExpanded(false);
              requestAnimationFrame(() => focusOrderSection("order-field-coordinates"));
            }}
          >
            Review coordinates
          </button>
        </div>
      )}
    </>
  );
  if (!site && !hasPlans) return <div className="site-messages">{notices}</div>;
  const panel = (
    <>
      {notices}
      <div className="site-view" data-expanded={expanded}>
        <div className="site-toolbar">
          <div role="group" aria-label="Map style">
            {site && (
              <>
                <button
                  type="button"
                  aria-pressed={!drawing && aerial}
                  onClick={() => {
                    setPlans(false);
                    setAerial(true);
                  }}
                >
                  Aerial
                </button>
                <button
                  type="button"
                  aria-pressed={!drawing && !aerial}
                  onClick={() => {
                    setPlans(false);
                    setAerial(false);
                  }}
                >
                  Topo
                </button>
              </>
            )}
            {hasPlans && (
              <button type="button" aria-pressed={drawing} onClick={() => setPlans(true)}>
                Plans
              </button>
            )}
          </div>
          <button
            type="button"
            ref={expanded ? undefined : expand}
            aria-label={expanded ? "Close expanded map" : "Expand map"}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Shrink size={18} /> : <Expand size={18} />}
          </button>
        </div>
        {drawing ? (
          <SiteDrawings key={civil?.url||"history"} review={review} sheets={sheets} recorded={recorded} separate={separate} />
        ) : (
          site && (
            <>
              <div className="site-window">
                <Suspense fallback={<div className="site-status">Opening map…</div>}>
                  <Basemap
                    site={site}
                    view={view}
                    aerial={aerial}
                    expanded={expanded}
                    water={water}
                    parcels={parcels ? source : undefined}
                  />
                </Suspense>
                <a
                  className="site-credit"
                  href="https://www.usgs.gov/programs/national-geospatial-program/national-map"
                  target="_blank"
                  rel="noreferrer"
                >
                  {aerial ? "USDA / USGS" : "USGS"} · The National Map
                </a>
              </div>
              <div className="site-layers">
                <button type="button" aria-pressed={water} onClick={() => setWater(!water)}>
                  <Waves size={16} />
                  Waterways
                </button>
                {source && (
                  <button type="button" aria-pressed={parcels} onClick={() => setParcels(!parcels)}>
                    <Layers size={16} />
                    Parcels
                  </button>
                )}
                <span>
                  <MapPin size={14} />
                  {approximate ? "Approximate location" : "Order coordinates"}
                </span>
              </div>
              {water && (
                <p className="site-info">
                  USGS surface water. Zoom out to see nearby streams.
                  {project.waterway && (
                    <>
                      {" "}
                      <b>Listed on the order</b> {project.waterway}
                    </>
                  )}
                </p>
              )}
              {source && parcels && (
                <p className="site-info">
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.label}
                  </a>{" "}
                  · Yellow lines show approximate parcels where available. Confirm limits on the survey.
                </p>
              )}
            </>
          )
        )}
      </div>
    </>
  );

  return (
    <section className="project-map" aria-label="Site map">
      {expanded ? (
        <dialog
          ref={modal}
          aria-label="Expanded site map"
          onCancel={() => setExpanded(false)}
          onClose={(event) => {
            if (!event.currentTarget.open) setExpanded(false);
          }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (
              event.clientX < rect.left ||
              event.clientX > rect.right ||
              event.clientY < rect.top ||
              event.clientY > rect.bottom
            )
              setExpanded(false);
          }}
        >
          {panel}
        </dialog>
      ) : (
        panel
      )}
    </section>
  );
}
