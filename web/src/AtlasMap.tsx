import { Earth, LocateFixed, Map as MapIcon, Minus, Plus } from "lucide-react";
import type { Feature, FeatureCollection, Geometry, Point } from "geojson";
import {
  Map as MapLibre,
  Popup,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapMouseEvent,
  type StyleSpecification,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { Journal, Place } from "./api";
import { api, placeName } from "./api";
import { entryColor, entryStyles, type DestinationRule, type EntryMode } from "./entry";
import { prefersReducedMotion } from "./motion";

setWorkerUrl(workerUrl);

const HOME: [number, number] = [24, 28];
const HOME_ZOOM = 1.52;
const POINT_LAYERS = ["places-points", "catalog-city-labels", "catalog-city-dots"];
const CITY_ZOOM = 2.7;
const GLOBE_BLEND = "globe-blend";
const EMPTY_POINTS: FeatureCollection = { type: "FeatureCollection", features: [] };
const visitedLand = "#ad91dc";
const selectedStroke = "#ae5222";
const journalLand: ExpressionSpecification = ["case",
  ["boolean", ["feature-state", "selected"], false], "#ffdabd",
  ["boolean", ["feature-state", "visited"], false], visitedLand,
  "#fcfaff",
];
const journalRegions: ExpressionSpecification = ["case",
  ["boolean", ["feature-state", "selected"], false], "#ee995d",
  ["boolean", ["feature-state", "visited"], false], "#7545b7",
  "#6d5b86",
];
const journalRegionOpacity: ExpressionSpecification = ["case",
  ["boolean", ["feature-state", "selected"], false], 0.60,
  ["boolean", ["feature-state", "visited"], false], 0.58,
  0.06,
];

function entryLand(rules: DestinationRule[]): string | ExpressionSpecification {
  const [first, ...others] = rules;
  return first ? [
    "match", ["get", "place_id"], first.country_id, entryColor(first),
    ...others.flatMap((rule) => [rule.country_id, entryColor(rule)]), entryStyles.unknown.color,
  ] : entryStyles.unknown.color;
}

function homeZoom(width: number) {
  return Math.min(HOME_ZOOM, Math.max(0.65, Math.log2(width / 185)));
}

function updateProjection(map: MapLibre, blend: number) {
  // Keep the globe's gradual switch to Mercator at high zoom.
  const zoomBlend = Math.min(1, Math.max(0, 12 - map.getZoom()));
  map.setGlobalStateProperty(GLOBE_BLEND, blend * zoomBlend);
}

function placePoints(places: Place[], selectedId?: string): FeatureCollection<Point> {
  return {
    type: "FeatureCollection",
    features: places.map((place, rank) => ({
      type: "Feature", id: place.id,
      properties: { place_id: place.id, kind: place.kind, name: placeName(place), rank, selected: place.id === selectedId },
      geometry: { type: "Point", coordinates: [place.longitude, place.latitude] },
    })),
  };
}

function cityQuery(map: MapLibre) {
  const zoom = map.getZoom();
  if (zoom < CITY_ZOOM) return null;
  const bounds = map.getBounds();
  const west = bounds.getWest();
  const east = bounds.getEast();
  const fullWidth = Math.abs(east - west) >= 360;
  const wrap = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;
  return new URLSearchParams({
    west: String(fullWidth ? -180 : wrap(west)),
    south: String(Math.max(-90, bounds.getSouth())),
    east: String(fullWidth ? 180 : wrap(east)),
    north: String(Math.min(90, bounds.getNorth())),
    limit: zoom < 3.8 ? "50" : zoom < 6 ? "125" : "200",
  });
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
  state: { [GLOBE_BLEND]: { default: 1 } },
  projection: { type: [
    "interpolate", ["linear"], ["number", ["global-state", GLOBE_BLEND], 1],
    0, "mercator", 1, "vertical-perspective",
  ] },
  sky: {
    "sky-color": "#f0ebf9",
    "horizon-color": "#e5dcf4",
    "fog-color": "#f5f0fc",
    "atmosphere-blend": 0.1,
  },
  sources: {
    grid: { type: "geojson", data: grid() },
    countries: { type: "geojson", data: "/geo/countries.geojson", promoteId: "place_id" },
    regions: { type: "geojson", data: "/geo/regions.geojson", tolerance: 1.2, promoteId: "place_id" },
    "catalog-cities": { type: "geojson", data: EMPTY_POINTS, promoteId: "place_id" },
    points: { type: "geojson", data: EMPTY_POINTS, promoteId: "place_id" },
  },
  layers: [
    { id: "ocean", type: "background", paint: { "background-color": "#e0d6f2" } },
    { id: "ocean-grid", type: "line", source: "grid",
      paint: { "line-width": 0.7, "line-color": "#6e5697", "line-opacity": 0.25 } },
    {
      id: "countries-fill", type: "fill", source: "countries",
      paint: {
        "fill-color": journalLand,
      },
    },
    {
      id: "country-lines", type: "line", source: "countries",
      paint: { "line-color": "#5c4d71", "line-opacity": 0.65,
        "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.6, 5, 1.1] },
    },
    {
      id: "regions-fill", type: "fill", source: "regions", minzoom: 3.7,
      paint: {
        "fill-color": journalRegions,
        "fill-opacity": journalRegionOpacity,
      },
    },
    { id: "region-lines", type: "line", source: "regions", minzoom: 3.7,
      paint: { "line-color": "#6d5b86", "line-opacity": 0.43, "line-width": 0.6 } },
    { id: "country-selected", type: "line", source: "countries",
      paint: { "line-color": selectedStroke, "line-width": 2,
        "line-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 1, 0] } },
    {
      id: "catalog-city-dots", type: "circle", source: "catalog-cities", minzoom: CITY_ZOOM,
      paint: {
        "circle-color": "#5d4978",
        "circle-radius": ["interpolate", ["linear"], ["zoom"], CITY_ZOOM, 1.8, 8, 3.1],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 0.65,
      },
    },
    {
      id: "catalog-city-labels", type: "symbol", source: "catalog-cities", minzoom: 3.8,
      layout: {
        "symbol-sort-key": ["get", "rank"],
        "text-field": ["get", "name"],
        "text-font": ["sans-serif"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 3.8, 11, 8, 13],
        "text-anchor": "top",
        "text-offset": [0, 0.5],
        "text-padding": 4,
        "text-max-width": 14,
      },
      paint: { "text-color": "#271c36", "text-halo-color": "#fff", "text-halo-width": 1.25 },
    },
    {
      id: "places-points", type: "circle", source: "points",
      paint: {
        "circle-radius": ["case", ["get", "selected"], 7, 4.5],
        "circle-color": ["case", ["get", "selected"], selectedStroke,
          ["==", ["get", "kind"], "airport"], "#382257", "#6c45b1"],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 1.5,
      },
    },
  ],
};

const guestStyle: StyleSpecification = {
  ...style,
  sources: { grid: style.sources.grid, countries: style.sources.countries },
  layers: style.layers.filter((layer) => !("source" in layer) || layer.source === "grid" || layer.source === "countries"),
};

interface Props {
  journal?: Journal;
  selected: Place | null;
  onPick: (id: string) => void;
  flightSelection?: boolean;
  entryRules?: DestinationRule[];
}

export function AtlasMap({ journal, selected, onPick, flightSelection = false, entryRules }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const select = useRef(onPick);
  const guest = journal === undefined;
  const entryMode = entryRules !== undefined;
  const regionSelection = useRef(false);
  const painted = useRef<string[]>([]);
  const previous = useRef<Place | null>(null);
  const globeBlend = useRef(1);
  const [ready, setReady] = useState(false);
  const [projection, setProjection] = useState<"globe" | "mercator">("globe");
  const [mapError, setMapError] = useState("");
  const [cityError, setCityError] = useState(false);
  select.current = onPick;
  regionSelection.current = !guest && !flightSelection && (!entryMode || entryRules.some(({ country }) => country.kind === "region"));

  useEffect(() => {
    if (!container.current) return;
    let current: MapLibre;
    try {
      current = new MapLibre({
        container: container.current, style: guest ? guestStyle : style, center: HOME, zoom: homeZoom(container.current.clientWidth),
        minZoom: 0.5, maxZoom: 12, dragRotate: false, pitchWithRotate: false,
        attributionControl: false, locale: { "Map.Title": "Карта" },
      });
    } catch {
      setMapError(guest ? "Карта недоступна в этом браузере." : "Карта недоступна в этом браузере. Поиск и журнал доступны в списке.");
      return;
    }
    map.current = current;
    current.on("load", () => {
      current.on("zoom", () => updateProjection(current, globeBlend.current));
      setReady(true);
    });
    current.on("error", () => setMapError("Не удалось загрузить слой карты."));
    const tooltip = new Popup({
      closeOnClick: false, closeButton: false, offset: 12, className: "atlas-tooltip", focusAfterOpen: false,
    });
    const featureAt = (point: MapMouseEvent["point"], padding = 0) => {
      const markers = POINT_LAYERS.filter((layer) => current.getLayer(layer));
      const marker = markers.length && current.queryRenderedFeatures(point, { layers: markers })[0];
      if (marker) return marker;
      if (padding) {
        const dots = markers.filter((layer) => layer !== "catalog-city-labels");
        const area: [[number, number], [number, number]] = [
          [point.x - padding, point.y - padding], [point.x + padding, point.y + padding],
        ];
        const nearby = dots.length && current.queryRenderedFeatures(area, { layers: dots })[0];
        if (nearby) return nearby;
      }
      const boundaries = (regionSelection.current ? ["regions-fill", "countries-fill"] : ["countries-fill"])
        .filter((layer) => current.getLayer(layer));
      return boundaries.length ? current.queryRenderedFeatures(point, { layers: boundaries })[0] : undefined;
    };
    current.on("click", (event) => {
      const feature = featureAt(event.point, 6);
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
      globeBlend.current = 1;
    };
  }, [guest]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current) return;
    let pending: AbortController | undefined;
    const loadCities = async () => {
      pending?.abort();
      setCityError(false);
      const source = current.getSource<GeoJSONSource>("catalog-cities");
      if (!source) return;
      const query = cityQuery(current);
      if (!query) {
        source.setData(EMPTY_POINTS);
        return;
      }
      const controller = new AbortController();
      pending = controller;
      try {
        const cities = await api<Place[]>("/places/cities?" + query.toString(), { signal: controller.signal });
        if (!controller.signal.aborted) source.setData(placePoints(cities));
      } catch {
        if (!controller.signal.aborted) {
          source.setData(EMPTY_POINTS);
          setCityError(true);
        }
      }
    };
    if (!guest) current.on("moveend", loadCities);
    const from = globeBlend.current;
    const target = projection === "globe" ? 1 : 0;
    let frame = 0;
    if (from === target) {
      void loadCities();
    } else if (prefersReducedMotion()) {
      globeBlend.current = target;
      updateProjection(current, target);
      current.once("render", loadCities);
    } else {
      const start = performance.now();
      const animate = (now: number) => {
        const progress = Math.min(1, (now - start) / 300);
        const eased = progress * progress * (3 - 2 * progress);
        globeBlend.current = from + (target - from) * eased;
        updateProjection(current, globeBlend.current);
        if (progress < 1) frame = requestAnimationFrame(animate);
        else current.once("render", loadCities);
      };
      frame = requestAnimationFrame(animate);
    }
    return () => {
      cancelAnimationFrame(frame);
      current.off("render", loadCities);
      current.off("moveend", loadCities);
      pending?.abort();
    };
  }, [guest, projection, ready]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current) return;
    current.setPaintProperty("countries-fill", "fill-color", entryRules
      ? entryLand(entryRules.filter(({ country }) => country.kind === "country")) : journalLand);
    if (guest) return;
    const territories = entryRules?.filter(({ country }) => country.kind === "region") ?? [];
    current.setLayoutProperty("region-lines", "visibility", entryMode ? "none" : "visible");
    current.setLayoutProperty("regions-fill", "visibility", entryMode && !territories.length ? "none" : "visible");
    current.setFilter("regions-fill", territories.length
      ? ["in", ["get", "place_id"], ["literal", territories.map(({ country_id }) => country_id)]] : undefined);
    current.setPaintProperty("regions-fill", "fill-color", entryMode ? entryLand(territories) : journalRegions);
    current.setPaintProperty("regions-fill", "fill-opacity", entryMode ? 1 : journalRegionOpacity);
  }, [entryMode, entryRules, guest, ready]);

  useEffect(() => {
    if (!guest && ready && entryMode && container.current && map.current) {
      map.current.flyTo({ center: HOME, zoom: homeZoom(container.current.clientWidth), duration: 650 });
    }
  }, [entryMode, guest, ready]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current) return;
    const setState = (id: string, state: object) => {
      const source = id.startsWith("country:") ? "countries" : id.startsWith("region:") ? "regions" : "";
      if (source && current.getSource(source)) current.setFeatureState({ source, id }, state);
    };
    if (journal) {
      const next = new Set(journal.visited_ids);
      for (const id of painted.current) if (!next.has(id)) setState(id, { visited: false });
      for (const id of next) setState(id, { visited: true });
      painted.current = journal.visited_ids;
    }
    if (previous.current) setState(previous.current.id, { selected: false });
    if (selected) setState(selected.id, { selected: true });
    previous.current = selected;

    if (!journal) return;
    const places = entryMode ? [] : journal.entries.map((entry) => entry.place);
    if (selected && !places.some((place) => place.id === selected.id)) places.push(selected);
    const points = places.filter(({ kind }) => kind === "city" || (!entryMode && kind === "airport"));
    current.getSource<GeoJSONSource>("points")?.setData(placePoints(points, selected?.id));
  }, [journal, selected, entryMode, ready]);

  useEffect(() => {
    if (!selected || !ready) return;
    const zoom = selected.kind === "country" ? 2.75 : selected.kind === "region" ? 4.4 : 5.1;
    const current = map.current;
    const targetZoom = selected.kind === "city" && current ? Math.max(zoom, current.getZoom()) : zoom;
    current?.flyTo({ center: [selected.longitude, selected.latitude], zoom: targetZoom, duration: 850 });
  }, [selected, ready]);

  const modes = new Set(entryRules?.map(({ mode }) => mode));
  const keys = Object.entries(entryStyles)
    .filter(([name]) => name === "unknown" || modes.has(name as EntryMode))
    .map(([, item]) => item);

  return (
    <section className="map-card" aria-label={entryMode ? "Карта условий въезда" : guest ? "Карта мира" : "Карта посещений"}>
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
      {cityError && !mapError && <div className="map-message" role="status">Не удалось загрузить города. Поиск доступен в списке.</div>}
      <div className="map-navigation" role="group" aria-label="Управление картой">
        <button type="button" aria-label="Приблизить" onClick={() => map.current?.zoomIn()}><Plus size={19} /></button>
        <button type="button" aria-label="Отдалить" onClick={() => map.current?.zoomOut()}><Minus size={19} /></button>
        <button type="button" aria-label="Весь мир" onClick={() => {
          if (container.current) map.current?.flyTo({ center: HOME, zoom: homeZoom(container.current.clientWidth) });
        }}><LocateFixed size={18} /></button>
      </div>
      {(entryMode || !guest) && <ul className="map-key" aria-label="Условные обозначения">
        {(entryMode ? keys : [{ label: "Посещено", color: visitedLand }]).map(({ label, color }) =>
          <li key={label}><span className="swatch" style={{ backgroundColor: color }} />{label}</li>)}
        {entryRules?.some(({ verified }) => !verified) && <li>Справочные данные светлее</li>}
      </ul>}
      <div className="map-credits">
        <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a>
        {!guest && <><span>·</span><a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a></>}
        {!guest && !entryMode && <>
          <span>·</span><a href="https://ourairports.com/" target="_blank" rel="noreferrer">OurAirports</a>
        </>}
      </div>
    </section>
  );
}
