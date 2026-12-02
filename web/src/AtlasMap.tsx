import { Earth, LocateFixed, Map as MapIcon, Minus, Plus } from "lucide-react";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import {
  Map as MapLibre,
  setWorkerUrl,
  type GeoJSONSource,
  type StyleSpecification,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef, useState } from "react";
import type { Journal, Place } from "./api";
import { placeName } from "./api";

setWorkerUrl(workerUrl);

const HOME: [number, number] = [24, 28];
const HOME_ZOOM = 1.52;
const PICK_LAYERS = ["places-points", "regions-fill", "countries-fill"];
const EMPTY_POINTS: FeatureCollection = { type: "FeatureCollection", features: [] };

function grid(): FeatureCollection {
  const lines: Feature<Geometry>[] = [];
  for (let lon = -165; lon < 180; lon += 15) {
    lines.push({
      type: "Feature", properties: {},
      geometry: { type: "LineString", coordinates: Array.from({ length: 35 },
        (_, index) => [lon, -85 + index * 5]) },
    });
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    lines.push({
      type: "Feature", properties: {},
      geometry: { type: "LineString", coordinates: Array.from({ length: 73 },
        (_, index) => [-180 + index * 5, lat]) },
    });
  }
  return { type: "FeatureCollection", features: lines };
}

const style: StyleSpecification = {
  version: 8,
  projection: { type: "globe" },
  sky: { "sky-color": "#0d1926", "horizon-color": "#24394e", "fog-color": "#142437" },
  sources: {
    grid: { type: "geojson", data: grid() },
    countries: { type: "geojson", data: "/geo/countries.geojson", promoteId: "place_id" },
    regions: { type: "geojson", data: "/geo/regions.geojson", tolerance: 1.2, promoteId: "place_id" },
    points: { type: "geojson", data: EMPTY_POINTS, promoteId: "place_id" },
  },
  layers: [
    { id: "ocean", type: "background", paint: { "background-color": "#15283d" } },
    { id: "ocean-grid", type: "line", source: "grid",
      paint: { "line-width": 0.65, "line-color": "#556f86", "line-opacity": 0.32 } },
    {
      id: "countries-fill", type: "fill", source: "countries",
      paint: {
        "fill-color": ["case",
          ["boolean", ["feature-state", "selected"], false], "#8dccaa",
          ["boolean", ["feature-state", "visited"], false], "#9dce6d",
          ["match", ["get", "continent"], "Europe", "#385261", "Asia", "#405866",
            "Africa", "#516365", "North America", "#3f5769", "South America", "#416064",
            "Oceania", "#435d67", "#536776"],
        ],
        "fill-opacity": 0.97,
      },
    },
    {
      id: "country-lines", type: "line", source: "countries",
      paint: { "line-color": "#87a8ae", "line-opacity": 0.46,
        "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.65, 5, 1.1] },
    },
    {
      id: "regions-fill", type: "fill", source: "regions", minzoom: 3.7,
      paint: {
        "fill-color": ["case",
          ["boolean", ["feature-state", "selected"], false], "#9edcbc",
          ["boolean", ["feature-state", "visited"], false], "#d2ef92",
          "#263d4e",
        ],
        "fill-opacity": ["case",
          ["boolean", ["feature-state", "selected"], false], 0.60,
          ["boolean", ["feature-state", "visited"], false], 0.58,
          0.06,
        ],
      },
    },
    { id: "region-lines", type: "line", source: "regions", minzoom: 3.7,
      paint: { "line-color": "#a0bfb9", "line-opacity": 0.3, "line-width": 0.55 } },
    {
      id: "places-points", type: "circle", source: "points",
      paint: {
        "circle-radius": ["case", ["get", "selected"], 7, 4.5],
        "circle-color": ["case", ["==", ["get", "kind"], "airport"], "#9bcdfb", "#d3f589"],
        "circle-stroke-color": "#112133",
        "circle-stroke-width": 2,
      },
    },
  ],
};

interface Props {
  journal: Journal;
  selected: Place | null;
  onPick: (id: string) => void;
}

export function AtlasMap({ journal, selected, onPick }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const select = useRef(onPick);
  const painted = useRef<string[]>([]);
  const previous = useRef<Place | null>(null);
  const [ready, setReady] = useState(false);
  const [projection, setProjection] = useState<"globe" | "mercator">("globe");
  const [mapError, setMapError] = useState("");
  select.current = onPick;

  useEffect(() => {
    if (!container.current) return;
    let current: MapLibre;
    try {
      current = new MapLibre({
        container: container.current, style, center: HOME, zoom: HOME_ZOOM,
        minZoom: 0.5, maxZoom: 12, dragRotate: false, pitchWithRotate: false,
        attributionControl: false,
      });
    } catch {
      setMapError("Карта недоступна в этом браузере. Поиск и журнал доступны в списке.");
      return;
    }
    map.current = current;
    current.on("load", () => setReady(true));
    current.on("error", () => setMapError("Не удалось загрузить слой карты."));
    current.on("click", (event) => {
      const layers = PICK_LAYERS.filter((layer) => current.getLayer(layer));
      const feature = current.queryRenderedFeatures(event.point, { layers })[0];
      if (feature?.id !== undefined) select.current(String(feature.id));
    });
    current.on("mousemove", (event) => {
      const layers = PICK_LAYERS.filter((layer) => current.getLayer(layer));
      current.getCanvas().style.cursor = current.queryRenderedFeatures(event.point, { layers }).length
        ? "pointer" : "";
    });
    return () => {
      current.remove();
      map.current = null;
      painted.current = [];
      previous.current = null;
    };
  }, []);

  useEffect(() => {
    if (ready) map.current?.setProjection({ type: projection });
  }, [projection, ready]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current) return;
    const setState = (id: string, state: object) => {
      const source = id.startsWith("country:") ? "countries" : id.startsWith("region:") ? "regions" : "";
      if (source) current.setFeatureState({ source, id }, state);
    };
    const next = new Set(journal.visited_ids);
    for (const id of painted.current) if (!next.has(id)) setState(id, { visited: false });
    for (const id of next) setState(id, { visited: true });
    painted.current = journal.visited_ids;
    if (previous.current) setState(previous.current.id, { selected: false });
    if (selected) setState(selected.id, { selected: true });
    previous.current = selected;

    const places = journal.entries.map((entry) => entry.place);
    if (selected && !places.some((place) => place.id === selected.id)) places.push(selected);
    const features = places.filter(({ kind }) => kind === "city" || kind === "airport").map((place) => ({
      type: "Feature" as const, id: place.id,
      properties: { place_id: place.id, kind: place.kind, name: placeName(place), selected: place.id === selected?.id },
      geometry: { type: "Point" as const, coordinates: [place.longitude, place.latitude] },
    }));
    current.getSource<GeoJSONSource>("points")?.setData({ type: "FeatureCollection", features });
  }, [journal, selected, projection, ready]);

  useEffect(() => {
    if (!selected || !ready) return;
    const zoom = selected.kind === "country" ? 2.75 : selected.kind === "region" ? 4.4 : 5.1;
    map.current?.flyTo({ center: [selected.longitude, selected.latitude], zoom, duration: 850 });
  }, [selected, ready]);

  return (
    <section className="map-card" aria-label="Карта посещений">
      <div ref={container} className="map-canvas" />
      <div className="projection" role="group" aria-label="Проекция карты">
        <button type="button" aria-pressed={projection === "mercator"} onClick={() => setProjection("mercator")}>
          <MapIcon size={16} /> 2D
        </button>
        <button type="button" aria-pressed={projection === "globe"} onClick={() => setProjection("globe")}>
          <Earth size={16} /> Глобус
        </button>
      </div>
      {mapError && <div className="map-message" role="status">{mapError}</div>}
      {!ready && !mapError && <div className="map-message" role="status">Открываю карту…</div>}
      <div className="map-navigation" role="group" aria-label="Управление картой">
        <button type="button" aria-label="Приблизить" onClick={() => map.current?.zoomIn()}><Plus size={19} /></button>
        <button type="button" aria-label="Отдалить" onClick={() => map.current?.zoomOut()}><Minus size={19} /></button>
        <button type="button" aria-label="Весь мир" onClick={() => map.current?.flyTo({ center: HOME, zoom: HOME_ZOOM })}><LocateFixed size={18} /></button>
      </div>
      <div className="map-key"><span /> Посещено</div>
      <div className="map-credits">
        <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a>
        <span>·</span><a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a>
        <span>·</span><a href="https://ourairports.com/" target="_blank" rel="noreferrer">OurAirports</a>
      </div>
    </section>
  );
}
