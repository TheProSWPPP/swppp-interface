import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Crosshair, Minus, Plus } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { parcelImage, parcelQuery, type ParcelSource, type SitePoint } from "../siteMap";

export type View = { center: SitePoint; zoom: number };
type Props = {
  site: SitePoint;
  view: MutableRefObject<View>;
  aerial: boolean;
  water: boolean;
  parcels?: ParcelSource;
  expanded: boolean;
  onMap?: (map: L.Map | null) => void;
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

export default function SiteBasemap({ site, view, aerial, water, parcels, expanded, onMap }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [lat, lon] = site;
  const [retryBase, setRetryBase] = useState(0);
  const [retryWater, setRetryWater] = useState(0);
  const [retryParcels, setRetryParcels] = useState(0);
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
    onMap?.(instance);
    return () => {
      observer.disconnect();
      onMap?.(null);
      instance.remove();
      map.current = null;
    };
  }, [lat, lon, expanded, view, onMap]);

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
  }, [lat, lon, expanded, view, aerial, retryBase]);

  useEffect(() => {
    setWaterError(false);
    if (!water) return;
    const layer = tiles("USGSHydroCached").setZIndex(4);
    let failed = false;
    layer.on("loading", () => {
      failed = false;
    });
    layer.on("tileerror", () => {
      failed = true;
      setWaterError(true);
    });
    layer.on("load", () => setWaterError(failed));
    layer.addTo(map.current!);
    return () => {
      layer.off();
      layer.remove();
    };
  }, [lat, lon, expanded, view, water, retryWater]);

  useEffect(() => {
    if (!parcels) return;
    const source = parcels;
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
    let overlay: L.ImageOverlay | undefined;
    function clear() {
      outlines.clearLayers();
      overlay?.remove();
      overlay = undefined;
    }
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      request?.abort();
      clearTimeout(timer);
      clear();
      if (instance.getZoom() < 16) {
        setParcelState("Zoom in for parcel lines.");
        return;
      }
      const size = instance.getSize();
      if (size.x <= 0 || size.y <= 0) return;
      const bounds = instance.getBounds();
      const controller = new AbortController();
      request = controller;
      setParcelState("Loading parcels…");
      timer = setTimeout(async () => {
        const timeout = setTimeout(() => {
          if (!controller.signal.aborted) {
            controller.abort();
            setParcelState("Parcel lines unavailable.");
          }
        }, 22000);
        try {
          const options: RequestInit = {
            signal: controller.signal,
            credentials: "omit",
            referrerPolicy: "no-referrer",
          };
          if (source.format === "image") {
            const sw = L.CRS.EPSG3857.project(bounds.getSouthWest());
            const ne = L.CRS.EPSG3857.project(bounds.getNorthEast());

            const response = await fetch(
              parcelImage(source, [sw.x, sw.y, ne.x, ne.y], size.x, size.y),
              options,
            );
            if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) throw Error();
            const blob = await response.blob();
            if (controller.signal.aborted) return;
            const url = URL.createObjectURL(blob);
            controller.signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
            overlay = L.imageOverlay(url, bounds, { interactive: false });
            overlay.on("error", () => {
              if (!controller.signal.aborted) setParcelState("Parcel lines unavailable.");
            });
            overlay.on("load", () => {
              if (!controller.signal.aborted) setParcelState("");
            });
            overlay.addTo(instance);
            return;
          }
          const response = await fetch(
            parcelQuery(source, bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()),
            options,
          );
          if (!response.ok) throw Error();
          const data = await response.json();
          if (controller.signal.aborted) return;
          if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) throw Error();
          if (
            data.features.length >= 2000 ||
            data.exceededTransferLimit ||
            data.properties?.exceededTransferLimit
          ) {
            setParcelState(
              instance.getZoom() >= 19
                ? "Too many parcels here. Check the local parcel source."
                : "Zoom in for parcel lines.",
            );
            return;
          }
          outlines.addData(data);
          setParcelState(data.features.length ? "" : "No parcel data here.");
        } catch {
          if (!controller.signal.aborted) setParcelState("Parcel lines unavailable.");
        } finally {
          clearTimeout(timeout);
        }
      }, 180);
    }
    instance.on("moveend", update);
    update();
    return () => {
      instance.off("moveend", update);
      clearTimeout(timer);
      request?.abort();
      clear();
      outlines.remove();
    };
  }, [lat, lon, expanded, view, parcels, retryParcels]);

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
          {parcels && parcelState.startsWith("Zoom in") && zoom < 19 && (
            <button type="button" onClick={() => map.current?.setZoom(Math.max(16, zoom + 1))}>
              Zoom to parcels
            </button>
          )}
          {/unavailable|longer/.test(message) && (
            <button
              type="button"
              onClick={() => {
                if (/unavailable|longer/.test(baseState)) setRetryBase((n) => n + 1);
                if (water && waterError) setRetryWater((n) => n + 1);
                if (parcels && parcelState.includes("unavailable")) setRetryParcels((n) => n + 1);
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}
    </>
  );
}
