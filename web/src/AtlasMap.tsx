import { Earth, LocateFixed, Map as MapIcon, Minus, Plus } from "lucide-react";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import {
  Map as MapLibre,
  Popup,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type StyleSpecification,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef, useState } from "react";
import type { Journal, Place } from "./api";
import { placeName } from "./api";
import { entryStyles, type DestinationRule, type EntryMode } from "./entry";

setWorkerUrl(workerUrl);

const HOME: [number, number] = [24, 28];
const HOME_ZOOM = 1.52;
const PICK_LAYERS = ["places-points", "regions-fill", "countries-fill"];
const DETAIL_LAYERS = ["places-points", "regions-fill", "region-lines"];
const EMPTY_POINTS: FeatureCollection = { type: "FeatureCollection", features: [] };
const visitedLand = "#80a78a";
const journalLand: ExpressionSpecification = ["case",
  ["boolean", ["feature-state", "selected"], false], "#adc7a5",
  ["boolean", ["feature-state", "visited"], false], visitedLand,
  "#e8e3d1",
];

function homeZoom(width: number) {
  return Math.min(HOME_ZOOM, Math.max(0.65, Math.log2(width / 185)));
}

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
  sky: { "sky-color": "#dce7e3", "horizon-color": "#cedfda", "fog-color": "#e3ece8" },
  sources: {
    grid: { type: "geojson", data: grid() },
    countries: { type: "geojson", data: "/geo/countries.geojson", promoteId: "place_id" },
    regions: { type: "geojson", data: "/geo/regions.geojson", tolerance: 1.2, promoteId: "place_id" },
    points: { type: "geojson", data: EMPTY_POINTS, promoteId: "place_id" },
  },
  layers: [
    { id: "ocean", type: "background", paint: { "background-color": "#c8dedb" } },
    { id: "ocean-grid", type: "line", source: "grid",
      paint: { "line-width": 0.7, "line-color": "#668d89", "line-opacity": 0.26 } },
    {
      id: "countries-fill", type: "fill", source: "countries",
      paint: {
        "fill-color": journalLand,
      },
    },
    {
      id: "country-lines", type: "line", source: "countries",
      paint: { "line-color": "#6f7b68", "line-opacity": 0.65,
        "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.6, 5, 1.1] },
    },
    {
      id: "regions-fill", type: "fill", source: "regions", minzoom: 3.7,
      paint: {
        "fill-color": ["case",
          ["boolean", ["feature-state", "selected"], false], "#59866b",
          ["boolean", ["feature-state", "visited"], false], "#457759",
          "#7d8773",
        ],
        "fill-opacity": ["case",
          ["boolean", ["feature-state", "selected"], false], 0.60,
          ["boolean", ["feature-state", "visited"], false], 0.58,
          0.06,
        ],
      },
    },
    { id: "region-lines", type: "line", source: "regions", minzoom: 3.7,
      paint: { "line-color": "#697a63", "line-opacity": 0.43, "line-width": 0.6 } },
    { id: "country-selected", type: "line", source: "countries",
      paint: { "line-color": "#284d3c", "line-width": 2,
        "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 1, 0] } },
    {
      id: "places-points", type: "circle", source: "points",
      paint: {
        "circle-radius": ["case", ["get", "selected"], 7, 4.5],
        "circle-color": ["case", ["==", ["get", "kind"], "airport"], "#3a7087", "#32664d"],
        "circle-stroke-color": "#f7f4eb",
        "circle-stroke-width": 1.5,
      },
    },
  ],
};

interface Props {
  journal: Journal;
  selected: Place | null;
  onPick: (id: string) => void;
  entryRules?: DestinationRule[];
}

export function AtlasMap({ journal, selected, onPick, entryRules }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const select = useRef(onPick);
  const entryMode = entryRules !== undefined;
  const mode = useRef(entryMode);
  const painted = useRef<string[]>([]);
  const previous = useRef<Place | null>(null);
  const [ready, setReady] = useState(false);
  const [projection, setProjection] = useState<"globe" | "mercator">("globe");
  const [mapError, setMapError] = useState("");
  select.current = onPick;
  mode.current = entryMode;

  useEffect(() => {
    if (!container.current) return;
    let current: MapLibre;
    try {
      current = new MapLibre({
        container: container.current, style, center: HOME, zoom: homeZoom(container.current.clientWidth),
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
    const tooltip = new Popup({
      closeOnClick: false, closeButton: false, offset: 12, className: "atlas-tooltip", focusAfterOpen: false,
    });
    const featureAt = (point: Parameters<MapLibre["queryRenderedFeatures"]>[0]) => {
      const layers = (mode.current ? ["countries-fill"] : PICK_LAYERS).filter((layer) => current.getLayer(layer));
      return layers.length ? current.queryRenderedFeatures(point, { layers })[0] : undefined;
    };
    current.on("click", (event) => {
      const feature = featureAt(event.point);
      if (feature?.id !== undefined) select.current(String(feature.id));
    });
    current.on("mousemove", (event) => {
      const feature = featureAt(event.point);
      current.getCanvas().style.cursor = feature ? "pointer" : "";
      const name = feature?.properties?.name;
      if (typeof name === "string" && name && !current.isMoving()) {
        tooltip.setText(name).setLngLat(event.lngLat);
        if (!tooltip.isOpen()) tooltip.addTo(current);
      } else tooltip.remove();
    });
    current.on("mouseout", () => tooltip.remove());
    current.on("movestart", () => tooltip.remove());
    return () => {
      tooltip.remove();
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
    let land: string | ExpressionSpecification = journalLand;
    if (entryRules) {
      const [first, ...others] = entryRules;
      land = first ? [
        "match", ["get", "place_id"], first.country_id, entryStyles[first.mode].color,
        ...others.flatMap(({ country_id, mode }) => [country_id, entryStyles[mode].color]),
        entryStyles.unknown.color,
      ] : entryStyles.unknown.color;
    }
    current.setPaintProperty("countries-fill", "fill-color", land);
    for (const layer of DETAIL_LAYERS) current.setLayoutProperty(layer, "visibility", entryMode ? "none" : "visible");
  }, [entryMode, entryRules, projection, ready]);

  useEffect(() => {
    if (ready && entryMode && container.current && map.current) {
      map.current.flyTo({ center: HOME, zoom: homeZoom(container.current.clientWidth), duration: 650 });
    }
  }, [entryMode, ready]);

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

  const modes = new Set(entryRules?.map(({ mode }) => mode));
  const keys = Object.entries(entryStyles)
    .filter(([name]) => name === "unknown" || modes.has(name as EntryMode))
    .map(([, item]) => item);

  return (
    <section className="map-card" aria-label={entryMode ? "Карта условий въезда" : "Карта посещений"}>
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
        <button type="button" aria-label="Весь мир" onClick={() => {
          if (container.current) map.current?.flyTo({ center: HOME, zoom: homeZoom(container.current.clientWidth) });
        }}><LocateFixed size={18} /></button>
      </div>
      <ul className="map-key" aria-label="Условные обозначения">
        {(entryMode ? keys : [{ label: "Посещено", color: visitedLand }]).map(({ label, color }) =>
          <li key={label}><span className="swatch" style={{ backgroundColor: color }} />{label}</li>)}
      </ul>
      <div className="map-credits">
        <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a>
        {!entryMode && <>
          <span>·</span><a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a>
          <span>·</span><a href="https://ourairports.com/" target="_blank" rel="noreferrer">OurAirports</a>
        </>}
      </div>
    </section>
  );
}
