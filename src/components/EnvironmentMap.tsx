import L from "leaflet";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import SiteBasemap, { type View } from "./SiteBasemap";
import { describe, layerQuery, names, type Layer, type Comparison, type Boundary } from "../environment";
import type { SitePoint, ParcelSource } from "../siteMap";
import { RotateCw } from "lucide-react";
const colors = { soil: "#ffdb77", ms4: "#bb9cff", wetlands: "#42ffc7", flood: "#ff956d" };
function Overlay({ map, layer }: { map: L.Map; layer: Layer }) {
  const [message, setMessage] = useState("Loading…");
  const [retry, again] = useState(0);
  useEffect(() => {
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let overlay: L.GeoJSON | undefined;
    function draw() {
      clearTimeout(timer);
      request?.abort();
      request = undefined;
      overlay?.remove();
      if (map.getZoom() < 15) {
        setMessage("Zoom in to see boundaries.");
        return;
      }
      const controller = new AbortController();
      request = controller;
      setMessage("Loading…");
      timer = setTimeout(async () => {
        const deadline = setTimeout(() => controller.abort(), 22000);
        try {
          const box = map.getBounds();
          const response = await fetch(
            layerQuery(layer, [box.getWest(), box.getSouth(), box.getEast(), box.getNorth()]),
            {
              signal: controller.signal,
              credentials: layer === "wetlands" ? "same-origin" : "omit",
              referrerPolicy: "no-referrer",
              redirect: "error",
            },
          );
          if (!response.ok) throw Error();
          const data = await response.json();
          if (request !== controller) return;
          if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw Error();
          if (
            data.features.length >= 300 ||
            data.exceededTransferLimit ||
            data.properties?.exceededTransferLimit
          ) {
            setMessage(map.getZoom() < 19 ? "Zoom in for more detail." : "Too many features. Check source.");
            return;
          }
          const color = colors[layer];
          overlay = L.geoJSON(data, {
            style(f) {
              const fillColor =
                layer === "soil"
                  ? ["#ffc65a", "#83f3db", "#ffe799", "#fda974"][
                      String(f?.properties?.MUSYM || "")
                        .split("")
                        .reduce((a, c) => a + c.charCodeAt(0), 0) % 4
                    ]
                  : color;
              return {
                color,
                fillColor,
                weight: layer === "soil" ? 1.5 : 2,
                fillOpacity: layer === "ms4" ? 0.17 : 0.32,
                className: "env-shape",
              };
            },
            onEachFeature(f, path) {
              const label = document.createElement("span");
              label.textContent = describe(layer, f.properties || {}) || names[layer];
              path.bindTooltip(label, { sticky: true });
            },
          }).addTo(map);
          setMessage(!data.features.length ? "No features returned in this view." : "");
        } catch {
          if (request === controller) setMessage("Unavailable.");
        } finally {
          clearTimeout(deadline);
        }
      }, 250);
    }
    map.on("moveend", draw);
    draw();
    return () => {
      map.off("moveend", draw);
      clearTimeout(timer);
      request?.abort();
      request = undefined;
      overlay?.remove();
    };
  }, [map, layer, retry]);
  return message ? (
    <div role="status">
      {names[layer]} · {message}
      {message === "Unavailable." && (
        <button type="button" onClick={() => again((n) => n + 1)}>
          <RotateCw size={13} /> Retry
        </button>
      )}
    </div>
  ) : null;
}
type Props = {
  point: SitePoint;
  view: MutableRefObject<View>;
  aerial: boolean;
  expanded: boolean;
  parcels?: ParcelSource;
  active: (keyof typeof names)[];
  comparison?: Comparison;
  boundary?: Boundary;
};
export default function EnvironmentMap({
  point,
  view,
  aerial,
  expanded,
  parcels,
  active,
  comparison,
  boundary,
}: Props) {
  const [map, setMap] = useState<L.Map | null>(null);
  const fitted = useRef<Comparison | undefined>(undefined);
  const [lat, lon] = point;
  useEffect(() => {
    if (!map || !comparison) return;
    const start: L.LatLngTuple = [lat, lon];
    const end = comparison.point;
    const group = L.layerGroup().addTo(map);
    L.polyline([start, end], { color: "white", weight: 3, dashArray: "5 6", interactive: false }).addTo(
      group,
    );
    L.marker(end, {
      icon: L.divIcon({ className: "env-second", iconSize: [24, 24], iconAnchor: [12, 12], html: "B" }),
      title: "Drawing address",
    }).addTo(group);
    if (fitted.current !== comparison) {
      fitted.current = comparison;
      map.fitBounds([start, end], {
        paddingTopLeft: [32, 66],
        paddingBottomRight: [70, 42],
        maxZoom: 17,
        animate: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
    }
    return () => {
      group.remove();
    };
  }, [map, comparison, lat, lon]);
  const limits = active.includes("boundary") ? boundary : undefined;
  useEffect(() => {
    if (!map || !limits) return;
    const line = L.polygon(
      limits.ring.map(([x, y]) => [y, x] as SitePoint),
      { weight: 3, color: "#f5ff78", fillOpacity: 0.07, dashArray: "10 4", interactive: false },
    ).addTo(map);
    return () => {
      line.remove();
    };
  }, [map, limits]);
  return (
    <>
      <SiteBasemap
        site={point}
        view={view}
        aerial={aerial}
        expanded={expanded}
        water={active.includes("water")}
        parcels={active.includes("parcels") ? parcels : undefined}
        onMap={setMap}
      />
      <div className="env-messages">
        {map &&
          active.map((key) => (key in colors ? <Overlay key={key} map={map} layer={key as Layer} /> : null))}
      </div>
    </>
  );
}
