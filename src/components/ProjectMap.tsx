import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import { AlertTriangle, Expand, Layers, MapPin, Shrink, Waves } from "lucide-react";
import type { Project } from "../data";
import { parcelCoverage, parcelsURL, siteContext, sitePoint, type SitePoint } from "../siteMap";
import { focusOrderSection } from "../orderSectionFocus";
import type { View } from "./SiteBasemap";
import SiteDrawings from "./SiteDrawings";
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
type Props = { project: Project; reviewUrl?: string };

export default function ProjectMap({ project, reviewUrl }: Props) {
  const site = sitePoint(project.latitude, project.longitude);
  if (!site)
    return (
      <div className="project-map-empty">
        <MapPin size={16} /> Check the site coordinates to load a U.S. map.
        <button type="button" onClick={() => focusOrderSection("order-field-coordinates")}>
          Review coordinates
        </button>
      </div>
    );
  return (
    <MapPanel key={[project.id, ...site].join(":")} site={site} project={project} reviewUrl={reviewUrl} />
  );
}

function MapPanel({ project, site, reviewUrl }: Props & { site: SitePoint }) {
  const view = useRef<View>({ center: site, zoom: 16 });
  const modal = useRef<HTMLDialogElement>(null);
  const expand = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [aerial, setAerial] = useState(true);
  const [water, setWater] = useState(false);
  const [parcels, setParcels] = useState(false);
  const [plans, setPlans] = useState(false);
  const { approximate, conflict, sheets } = siteContext(project);
  const hasPlans = !!reviewUrl || sheets.length > 0;
  const drawing = hasPlans && plans;
  const hasParcels = parcelCoverage(project, site);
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

  const panel = (
    <div className="site-view" data-expanded={expanded}>
      <div className="site-toolbar">
        <div role="group" aria-label="Map style">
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
        <SiteDrawings key={reviewUrl || "index"} url={reviewUrl} sheets={sheets} />
      ) : (
        <>
          <div className="site-window">
            <Suspense fallback={<div className="site-status">Opening map…</div>}>
              <Basemap
                site={site}
                view={view}
                aerial={aerial}
                expanded={expanded}
                water={water}
                parcels={hasParcels && parcels}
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
            {hasParcels && (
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
          {hasParcels && parcels && (
            <p className="site-info">
              <a href={parcelsURL} target="_blank" rel="noreferrer">
                LFUCG GIS · Fayette County PVA
              </a>{" "}
              · Yellow lines show approximate parcels. Confirm limits on the survey.
            </p>
          )}
        </>
      )}
      {conflict && (
        <p className="site-conflict">
          <AlertTriangle size={16} />
          <span>
            Check the site address. The drawing{conflict.page ? " on page " + conflict.page : ""} lists{" "}
            <b>{conflict.address}</b>. The pin uses the saved order coordinates.
          </span>
        </p>
      )}
    </div>
  );

  return (
    <section className="project-map" aria-label="Site map">
      {expanded ? (
        <dialog ref={modal} aria-label="Expanded site map" onCancel={() => setExpanded(false)}>
          {panel}
        </dialog>
      ) : (
        panel
      )}
    </section>
  );
}
