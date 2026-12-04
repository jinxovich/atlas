import { Earth, LocateFixed, Map as MapIcon, Minus, Plus } from "lucide-react";
import type { Feature, FeatureCollection, Geometry, Point } from "geojson";
import {
  Map as MapLibre,
  LngLatBounds,
  Marker,
  Popup,
  setWorkerUrl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapMouseEvent,
  type StyleSpecification,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useRef, useState } from "react";
import type { Journal, Place } from "./api";
import { api, placeName } from "./api";
import { entryColor, entryStyles, type DestinationRule, type EntryMode } from "./entry";
import { prefersReducedMotion } from "./motion";
import type { RouteStop } from "./trip";

setWorkerUrl(workerUrl);

const HOME: [number, number] = [24, 28];
const HOME_ZOOM = 1.52;
const CITY_LAYERS = ["selected-point", "catalog-city-labels", "catalog-city-dots"];
const POINT_LAYERS = [...CITY_LAYERS, "places-points"];
const CITY_ZOOM = 2.7;
const GLOBE_BLEND = "globe-blend";
const ENTRY_FADE_MS = 280;
const EMPTY_POINTS: FeatureCollection = { type: "FeatureCollection", features: [] };
const visitedLand = "#ad91dc";
const selectedStroke = "#ae5222";
const journalLand: ExpressionSpecification = ["case",
  ["boolean", ["feature-state", "selected"], false], "#ffdabd",
  ["boolean", ["feature-state", "visited"], false], visitedLand,
  "#fcfaff",
];
const journalRegions: ExpressionSpecification = ["case",
  ["boolean", ["feature-state", "selected"], false], "rgba(238, 153, 93, .60)",
  ["boolean", ["feature-state", "visited"], false], "rgba(117, 69, 183, .58)",
  "rgba(109, 91, 134, .06)",
];

function entryLand(fallback: string): ExpressionSpecification {
  return ["to-color", ["feature-state", "entryColor"], fallback];
}

function setPlaceState(map: MapLibre, id: string, state: object) {
  const source = id.startsWith("country:") ? "countries" : id.startsWith("region:") ? "regions" : null;
  if (source && map.getSource(source)) map.setFeatureState({ source, id }, state);
}

function homeZoom(width: number) {
  return Math.min(HOME_ZOOM, Math.max(0.65, Math.log2(width / 185)));
}

function updateProjection(map: MapLibre, blend: number) {
  // Keep the globe's gradual switch to Mercator at high zoom.
  const zoomBlend = Math.min(1, Math.max(0, 12 - map.getZoom()));
  map.setGlobalStateProperty(GLOBE_BLEND, blend * zoomBlend);
}

function placePoints(places: Place[]): FeatureCollection<Point> {
  return {
    type: "FeatureCollection",
    features: places.map((place, rank) => ({
      type: "Feature", id: place.id,
      properties: { place_id: place.id, kind: place.kind, name: placeName(place), rank },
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
    selection: { type: "geojson", data: EMPTY_POINTS, promoteId: "place_id" },
    "trip-route": { type: "geojson", data: EMPTY_POINTS },
    bookmarks: { type: "geojson", data: EMPTY_POINTS, promoteId: "place_id" },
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
    { id: "entry-countries", type: "fill", source: "countries",
      paint: { "fill-color": entryLand(entryStyles.unknown.color), "fill-opacity": 0 } },
    {
      id: "country-lines", type: "line", source: "countries",
      paint: { "line-color": "#5c4d71", "line-opacity": 0.65,
        "line-width": ["interpolate", ["linear"], ["zoom"], 1, 0.6, 5, 1.1] },
    },
    {
      id: "regions-fill", type: "fill", source: "regions", minzoom: 3.7,
      paint: { "fill-color": journalRegions },
    },
    { id: "entry-regions", type: "fill", source: "regions", minzoom: 3.7,
      paint: { "fill-color": entryLand("transparent"), "fill-opacity": 0 } },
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
        "circle-radius": 4.5,
        "circle-color": ["case", ["==", ["get", "kind"], "airport"], "#382257", "#6c45b1"],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 1.5,
      },
    },
    { id: "selected-point", type: "circle", source: "selection",
      paint: { "circle-radius": 7, "circle-color": selectedStroke, "circle-stroke-width": 1.5, "circle-stroke-color": "#fff" } },
    { id: "trip-line", type: "line", source: "trip-route",
      paint: { "line-color": "#6242a3", "line-width": 2.5, "line-dasharray": [2, 2] } },
    { id: "bookmark-points", type: "circle", source: "bookmarks",
      paint: { "circle-radius": 6, "circle-color": "#896122", "circle-stroke-width": 2, "circle-stroke-color": "#fff" } },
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
  entryMode: boolean;
  entryRules?: DestinationRule[];
  routeStops?: RouteStop[];
  routeFocus?: { placeId?: string } | null;
  onRouteStop?: (index: number) => void;
  bookmarkPlaces?: Place[];
}

export function AtlasMap({ journal, selected, onPick, flightSelection = false, entryMode, entryRules,
  routeStops, routeFocus, onRouteStop, bookmarkPlaces }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const select = useRef(onPick);
  const guest = journal === undefined;
  const bookmarkMode = bookmarkPlaces !== undefined;
  const selectionMode = useRef({ entryMode, flightSelection, bookmarkMode });
  const entryTerritories = useRef(new Set<string>());
  const painted = useRef<string[]>([]);
  const entryColors = useRef(new Map<string, string>());
  const entryVisible = useRef(false);
  const fadedAt = useRef(0);
  const previous = useRef<Place | null>(null);
  const globeBlend = useRef(1);
  const [ready, setReady] = useState(false);
  const [projection, setProjection] = useState<"globe" | "mercator">("globe");
  const [mapError, setMapError] = useState("");
  const [cityError, setCityError] = useState(false);
  select.current = onPick;
  selectionMode.current = { entryMode, flightSelection, bookmarkMode };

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
      if (!guest) {
        const family = getComputedStyle(document.documentElement).getPropertyValue("--font-family").trim();
        if (family) {
          // Load both Latin and Cyrillic before the map rasterizes and caches its glyphs.
          void document.fonts.load(`400 16px ${family}`, "AaАа").catch(() => []).then(() => {
            if (map.current === current) current.setLayoutProperty("catalog-city-labels", "text-font", [family, "sans-serif"]);
          });
        }
      }
      setReady(true);
    });
    current.on("error", () => setMapError("Не удалось загрузить слой карты."));
    const tooltip = new Popup({
      closeOnClick: false, closeButton: false, offset: 12, className: "atlas-tooltip", focusAfterOpen: false,
    });
    const featureAt = (point: MapMouseEvent["point"], padding = 0) => {
      const { entryMode, flightSelection, bookmarkMode } = selectionMode.current;
      const layers = bookmarkMode ? ["bookmark-points"] : entryMode ? CITY_LAYERS : POINT_LAYERS;
      const markers = layers.filter((layer) => current.getLayer(layer));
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
      if (bookmarkMode) return undefined;
      const allowRegions = !guest && !flightSelection && (!entryMode || entryTerritories.current.size > 0);
      const boundaries = (allowRegions ? ["regions-fill", "countries-fill"] : ["countries-fill"])
        .filter((layer) => current.getLayer(layer));
      if (!boundaries.length) return undefined;
      return current.queryRenderedFeatures(point, { layers: boundaries }).find(({ layer, id }) =>
        !entryMode || layer.id === "countries-fill" || entryTerritories.current.has(String(id)));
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
      entryColors.current.clear();
      entryVisible.current = false;
      fadedAt.current = 0;
      entryTerritories.current.clear();
      previous.current = null;
      globeBlend.current = 1;
    };
  }, [guest]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current) return;
    const source = current.getSource<GeoJSONSource>("catalog-cities");
    let pending: AbortController | undefined;
    const loadCities = async () => {
      if (!source || bookmarkMode) return;
      pending?.abort();
      setCityError(false);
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
    if (source) current.on("moveend", loadCities);
    const from = globeBlend.current;
    const target = projection === "globe" ? 1 : 0;
    let frame = 0;
    if (from === target) {
      void loadCities();
    } else if (prefersReducedMotion()) {
      globeBlend.current = target;
      updateProjection(current, target);
      if (source) current.once("render", loadCities);
    } else {
      const start = performance.now();
      const animate = (now: number) => {
        const progress = Math.min(1, (now - start) / 300);
        const eased = progress * progress * (3 - 2 * progress);
        globeBlend.current = from + (target - from) * eased;
        updateProjection(current, globeBlend.current);
        if (progress < 1) frame = requestAnimationFrame(animate);
        else if (source) current.once("render", loadCities);
      };
      frame = requestAnimationFrame(animate);
    }
    return () => {
      cancelAnimationFrame(frame);
      current.off("render", loadCities);
      current.off("moveend", loadCities);
      pending?.abort();
    };
  }, [projection, ready, bookmarkMode]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current) return;
    const duration = prefersReducedMotion() ? 0 : ENTRY_FADE_MS;
    const opacity = (layer: string, property: "fill-opacity" | "line-opacity" | "circle-opacity" | "circle-stroke-opacity", value: number) => {
      if (!current.getLayer(layer)) return;
      current.setPaintProperty(layer, `${property}-transition`, { duration, delay: 0 });
      current.setPaintProperty(layer, property, value);
    };
    const showEntry = (visible: boolean) => {
      opacity("entry-countries", "fill-opacity", visible ? 1 : 0);
      opacity("entry-regions", "fill-opacity", visible ? 1 : 0);
      entryVisible.current = visible;
    };
    opacity("regions-fill", "fill-opacity", entryMode ? 0 : 1);
    opacity("region-lines", "line-opacity", entryMode ? 0 : 0.43);
    opacity("places-points", "circle-opacity", entryMode ? 0 : 1);
    opacity("places-points", "circle-stroke-opacity", entryMode ? 0 : 1);
    if (!entryMode || !entryRules) {
      entryTerritories.current.clear();
      if (entryVisible.current) {
        fadedAt.current = performance.now() + duration;
        showEntry(false);
      }
      return;
    }

    const colors = new Map(entryRules.map((rule) => [rule.country_id, entryColor(rule)]));
    const changed = colors.size !== entryColors.current.size
      || [...colors].some(([id, color]) => entryColors.current.get(id) !== color);
    const paintEntry = () => {
      if (changed) {
        for (const id of entryColors.current.keys()) {
          if (!colors.has(id)) setPlaceState(current, id, { entryColor: null });
        }
        for (const [id, color] of colors) {
          if (entryColors.current.get(id) !== color) setPlaceState(current, id, { entryColor: color });
        }
        entryColors.current = colors;
      }
      entryTerritories.current = new Set(entryRules.filter(({ country }) => country.kind === "region")
        .map(({ country_id }) => country_id));
      showEntry(true);
    };
    // Keep the previous colors on the overlay until it finishes fading out.
    const wait = changed && duration ? fadedAt.current - performance.now() : 0;
    if (wait <= 0) {
      paintEntry();
      return;
    }
    const timer = window.setTimeout(paintEntry, wait);
    return () => window.clearTimeout(timer);
  }, [entryMode, entryRules, ready]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current || !journal) return;
    const wasVisited = new Set(painted.current);
    const next = new Set(journal.visited_ids);
    for (const id of wasVisited) if (!next.has(id)) setPlaceState(current, id, { visited: false });
    for (const id of next) if (!wasVisited.has(id)) setPlaceState(current, id, { visited: true });
    painted.current = journal.visited_ids;
    const points = journal.entries.map(({ place }) => place).filter(({ kind }) => kind === "city" || kind === "airport");
    current.getSource<GeoJSONSource>("points")?.setData(placePoints(points));
  }, [journal, ready]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current) return;
    if (previous.current) setPlaceState(current, previous.current.id, { selected: false });
    if (selected) setPlaceState(current, selected.id, { selected: true });
    previous.current = selected;
    const marker = selected?.kind === "city" || (!entryMode && selected?.kind === "airport");
    current.getSource<GeoJSONSource>("selection")?.setData(marker ? placePoints([selected]) : EMPTY_POINTS);
  }, [journal, selected, entryMode, ready]);

  useEffect(() => {
    if (!selected || !ready) return;
    const zoom = selected.kind === "country" ? 2.75 : selected.kind === "region" ? 4.4 : 5.1;
    const current = map.current;
    const targetZoom = selected.kind === "city" && current ? Math.max(zoom, current.getZoom()) : zoom;
    current?.flyTo({ center: [selected.longitude, selected.latitude], zoom: targetZoom, duration: 850 });
  }, [selected, ready]);

  useEffect(() => {
    const current = map.current;
    if (!ready || !current?.getLayer("bookmark-points")) return;
    for (const layer of ["catalog-city-dots", "catalog-city-labels"]) {
      current.setLayoutProperty(layer, "visibility", bookmarkMode ? "none" : "visible");
    }
    if (bookmarkMode) setCityError(false);
  }, [bookmarkMode, ready]);

  useEffect(() => {
    if (!ready) return;
    map.current?.getSource<GeoJSONSource>("bookmarks")?.setData(placePoints(bookmarkPlaces ?? []));
  }, [bookmarkPlaces, ready]);

  useEffect(() => {
    const current = map.current;
    const source = current?.getSource<GeoJSONSource>("trip-route");
    if (!ready || !current || !source || !routeStops?.length || !onRouteStop) return;

    const bounds = new LngLatBounds();
    let target: [number, number] | undefined;
    const positions: [number, number][] = [];
    const grouped = new Map<string, { position: [number, number]; stops: RouteStop[] }>();
    let previousLongitude = routeStops[0].place.longitude;
    for (const stop of routeStops) {
      const { longitude, latitude } = stop.place;
      const shift = Math.round((previousLongitude - longitude) / 360) * 360;
      const position: [number, number] = [longitude + shift, latitude];
      previousLongitude = position[0];
      bounds.extend(position);
      positions.push(position);
      if (stop.place.id === routeFocus?.placeId) target = position;
      const key = position.join(",");
      const group = grouped.get(key) ?? { position, stops: [] };
      group.stops.push(stop);
      grouped.set(key, group);
    }

    if (positions.length > 1) {
      source.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: positions } });
    }
    const markers = [...grouped.values()].map(({ position, stops }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "trip-map-marker";
      button.textContent = stops.map(({ index }) => index + 1).join("·");
      button.title = stops.map(({ index, name }) => `${index + 1}. ${name}`).join("\n");
      button.setAttribute("aria-label", button.title);
      let next = 0;
      button.onclick = (event) => {
        event.stopPropagation();
        onRouteStop(stops[next].index);
        next = (next + 1) % stops.length;
      };
      return new Marker({ element: button }).setLngLat(position).addTo(current);
    });
    current.resize();
    const duration = prefersReducedMotion() ? 0 : 650;
    if (target) current.easeTo({ center: target, duration });
    else current.fitBounds(bounds, { padding: 66, maxZoom: 8, duration });
    return () => {
      for (const marker of markers) marker.remove();
      if (map.current === current) source.setData(EMPTY_POINTS);
    };
  }, [ready, routeStops, routeFocus, onRouteStop]);

  const modes = new Set(entryRules?.map(({ mode }) => mode));
  const keys = Object.entries(entryStyles)
    .filter(([name]) => name === "unknown" || modes.has(name as EntryMode))
    .map(([, item]) => item);

  return (
    <section className="map-card" aria-label={entryMode ? "Карта условий въезда" : guest ? "Карта мира" : routeStops?.length ? "Карта маршрута" : "Карта посещений"}>
      <div className="map-viewport">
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
        {!guest && <ul className="map-key" aria-label="Условные обозначения" aria-hidden={entryMode}>
          {bookmarkMode ? <li><span className="swatch" style={{ backgroundColor: "#896122" }} />Хочу сюда</li>
            : <li><span className="swatch" style={{ backgroundColor: visitedLand }} />Посещено</li>}
          {!!routeStops && routeStops.length > 1 && <li><span className="trip-line-swatch" />Порядок остановок</li>}
        </ul>}
        <ul className="map-key" aria-label="Условные обозначения" aria-hidden={!entryMode}>
          {keys.map(({ label, color }) =>
            <li key={label}><span className="swatch" style={{ backgroundColor: color }} />{label}</li>)}
          {entryRules?.some(({ verified }) => !verified) && <li>Справочные данные светлее</li>}
        </ul>
        <div className="map-credits">
          <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">Natural Earth</a>
          {!guest && <>
            <span>·</span><a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a>
            <span>·</span><a href="https://ourairports.com/" target="_blank" rel="noreferrer">OurAirports</a>
          </>}
        </div>
      </div>
    </section>
  );
}
