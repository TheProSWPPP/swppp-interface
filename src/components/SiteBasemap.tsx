import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Crosshair, Minus, Plus } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { parcelQuery, type SitePoint } from "../siteMap";

export type View = { center: SitePoint; zoom: number };
type Props = {
  site: SitePoint;
  view: MutableRefObject<View>;
  aerial: boolean;
  water: boolean;
  parcels: boolean;
  expanded: boolean;
};

function tiles(service: string) {
  return L.tileLayer(
    "https://basemap.nationalmap.gov/arcgis/rest/services/" + service + "/MapServer/tile/{z}/{y}/{x}",
    {
      minNativeZoom: 4,
      maxNativeZoom: 16,
      maxZoom: 19,
      noWrap: true,
      referrerPolicy: "no-referrer",
      updateWhenIdle: true,
      keepBuffer: 1,
    },
  );
}

export default function SiteBasemap({ site, view, aerial, water, parcels, expanded }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [lat, lon] = site;
  const [retry, setRetry] = useState(0);
  const [baseState, setBaseState] = useState("Loading map…");
  const [waterError, setWaterError] = useState(false);
  const [parcelState, setParcelState] = useState("");
  const [zoom, setZoom] = useState(view.current.zoom);

  useEffect(() => {
    const node = container.current!;
    const motion = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const instance = L.map(node, {
      center: view.current.center,
      zoom: view.current.zoom,
      minZoom: 5,
      maxZoom: 19,
      attributionControl: false,
      zoomControl: false,
      scrollWheelZoom: expanded,
      dragging: expanded || !window.matchMedia("(pointer: coarse)").matches,
      zoomAnimation: motion,
      fadeAnimation: motion,
      inertia: motion,
      markerZoomAnimation: motion,
    });
    map.current = instance;
    L.control.scale({ metric: false, maxWidth: 82 }).addTo(instance);
    L.marker([lat, lon], {
      icon: L.divIcon({ className: "site-pin", iconSize: [24, 24], iconAnchor: [12, 12] }),
      interactive: false,
      keyboard: false,
      title: "Order coordinates",
    }).addTo(instance);
    instance.on("moveend", () => {
      const center = instance.getCenter();
      const zoom = instance.getZoom();
      view.current = { center: [center.lat, center.lng], zoom };
      setZoom(zoom);
    });
    const observer = new ResizeObserver(() => instance.invalidateSize({ pan: true, animate: false }));
    observer.observe(node);
    return () => {
      observer.disconnect();
      instance.remove();
      map.current = null;
    };
  }, [lat, lon, expanded, view]);

  useEffect(() => {
    const instance = map.current!;
    setBaseState("Loading map…");
    const layer = tiles(aerial ? "USGSImageryOnly" : "USGSTopo");
    let failed = false;
    const timeout = setTimeout(() => setBaseState("Map is taking longer than usual."), 12000);
    layer.on("loading", () => {
      failed = false;
    });
    layer.on("tileerror", () => {
      failed = true;
    });
    layer.on("load", () => {
      clearTimeout(timeout);
      setBaseState(failed ? "Some map tiles are unavailable." : "");
    });
    layer.addTo(instance);
    return () => {
      clearTimeout(timeout);
      layer.off();
      layer.remove();
    };
  }, [lat, lon, expanded, view, aerial, retry]);

  useEffect(() => {
    setWaterError(false);
    if (!water) return;
    const layer = tiles("USGSHydroCached").setZIndex(4);
    layer.on("tileerror", () => setWaterError(true));
    layer.addTo(map.current!);
    return () => {
      layer.off();
      layer.remove();
    };
  }, [lat, lon, expanded, view, water, retry]);

  useEffect(() => {
    if (!parcels) return;
    const instance = map.current!;
    const outlines = L.geoJSON(undefined, {
      interactive: false,
      style: {
        color: "#ffda69",
        opacity: 0.93,
        weight: 1.75,
        fill: false,
      },
    }).addTo(instance);
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      request?.abort();
      clearTimeout(timer);
      outlines.clearLayers();
      if (instance.getZoom() < 16) {
        setParcelState("Zoom in for parcel lines.");
        return;
      }
      const bounds = instance.getBounds();
      const controller = new AbortController();
      request = controller;
      setParcelState("Loading parcels…");
      timer = setTimeout(async () => {
        try {
          const response = await fetch(
            parcelQuery(bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()),
            {
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
              credentials: "omit",
              referrerPolicy: "no-referrer",
            },
          );
          if (!response.ok) throw Error();
          const data = await response.json();
          if (controller.signal.aborted) return;
          if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw Error();
          if (data.features.length >= 1000 || data.properties?.exceededTransferLimit) {
            setParcelState("Zoom in for parcel lines.");
            return;
          }
          outlines.addData(data);
          setParcelState(data.features.length ? "" : "No parcel data here.");
        } catch {
          if (!controller.signal.aborted) setParcelState("Parcel lines unavailable.");
        }
      }, 180);
    }
    instance.on("moveend", update);
    update();
    return () => {
      instance.off("moveend", update);
      clearTimeout(timer);
      request?.abort();
      outlines.remove();
    };
  }, [lat, lon, expanded, view, parcels, retry]);

  const message = [baseState, water && waterError && "Water layer unavailable.", parcels && parcelState]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <div
        ref={container}
        className="site-canvas"
        role="region"
        aria-label="Project map. Use arrow keys to pan and plus or minus to zoom."
      />
      <div className="site-zoom">
        <button
          type="button"
          aria-label="Zoom in"
          disabled={zoom >= 19}
          onClick={() => map.current?.zoomIn()}
        >
          <Plus size={18} />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          disabled={zoom <= 5}
          onClick={() => map.current?.zoomOut()}
        >
          <Minus size={18} />
        </button>
        <button
          type="button"
          aria-label="Center on project"
          title="Center on project"
          onClick={() => map.current?.setView(site, 16, { animate: false })}
        >
          <Crosshair size={18} />
        </button>
      </div>
      {message && (
        <div role="status" className="site-status">
          {message}
          {/unavailable|longer/.test(message) && (
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              Retry
            </button>
          )}
        </div>
      )}
    </>
  );
}
