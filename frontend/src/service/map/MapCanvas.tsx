import { BedDouble, TrainFront } from "lucide-react";
import { LngLatBounds, Map as LibreMap, NavigationControl, type GeoJSONSource, type MapMouseEvent } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import Supercluster from "supercluster";
import "../../common/map/maplibre";
import { useReducedMotionPreference } from "../../common/design/motion";
import { coincidentPoints, peninsulaBounds, point, type BrowseCamera, type MapPin, type Point, type Route, type RouteSelection, type Viewport } from "./model";
import type { TourPin } from "./attraction-layout";
import { MapMarker } from "./MapMarker";
import { clayStyle, loadTileStyle } from "./theme";
import { TourMarkers } from "./TourMarkers";

export type CameraTarget = { id: string | number; center: Point; zoom: number; bearing?: number };
type Props = {
  target?: CameraTarget;
  overview: boolean;
  initialCamera?: BrowseCamera;
  route?: Route;
  routeSelection?: RouteSelection;
  routeHighlighted: boolean;
  transportOpen: boolean;
  stayOpen: boolean;
  pins: MapPin[];
  hovered?: string;
  onPin: (pin: MapPin, trigger: HTMLElement) => void;
  onPinHover: (id?: string) => void;
  onViewport: (viewport: Viewport, zoom: number) => void;
};
const routeSource = "tourist-route";
const emptyLine = { type: "FeatureCollection", features: [] } as const;

function snapshot(map: LibreMap) {
  return { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), padding: map.getPadding() };
}
function panelPadding(map: LibreMap, transportOpen: boolean, stayOpen: boolean) {
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  return width <= 720
    ? { top: 0, bottom: transportOpen || stayOpen ? Math.round(height * 0.47) : 0, left: 0, right: 0 }
    : { top: 0, bottom: 0, left: transportOpen ? Math.min(420, width * 0.31) : 0, right: stayOpen ? Math.min(420, width * 0.31) : 0 };
}
function routePadding(container: HTMLElement, transportOpen: boolean, stayOpen: boolean) {
  const { clientWidth: width, clientHeight: height } = container;
  const screen = container.closest(".map-screen");
  const transport = transportOpen ? screen?.querySelector<HTMLElement>('.ui-panel[data-side="left"]') : null;
  const stay = stayOpen ? screen?.querySelector<HTMLElement>('.ui-panel[data-side="right"]') : null;
  if (width > 720) return {
    top: 135, bottom: 115, left: transport ? transport.offsetWidth + 40 : 120, right: stay ? stay.offsetWidth + 40 : 115,
  };
  const sheet = Math.max(transport?.offsetHeight ?? 0, stay?.offsetHeight ?? 0);
  // The sheet's layout height excludes the translation used while it slides into view.
  const inset = Number.parseFloat(getComputedStyle(transport ?? stay ?? container).bottom) || 0;
  const attribution = container.querySelector<HTMLElement>(".maplibregl-ctrl-attrib");
  const attributionBottom = attribution && attribution.offsetWidth > width / 2
    ? container.getBoundingClientRect().bottom - attribution.getBoundingClientRect().top + 12 : 0;
  const bottom = Math.min(height - 56, Math.max(72, sheet + inset + 22, attributionBottom));
  return { top: Math.min(144, Math.max(0, height - bottom - 80)), bottom, left: 35, right: 35 };
}
function mapViewport(map: LibreMap): Viewport {
  const bounds = map.getBounds();
  return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
}

export function MapCanvas({ target, overview, initialCamera, route, routeSelection, routeHighlighted, transportOpen, stayOpen, pins, hovered, onPin, onPinHover, onViewport }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<LibreMap>();
  const [ready, setReady] = useState(false);
  const [idle, setIdle] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [zoom, setZoom] = useState(14.9);
  const reduced = useReducedMotionPreference();
  const followed = useRef<CameraTarget | undefined>(undefined);
  const browseStart = useRef<ReturnType<typeof snapshot> | undefined>(undefined);
  const beforeRoute = useRef<ReturnType<typeof snapshot> | undefined>(undefined);
  const routeFocus = routeSelection ?? route;
  const latest = useRef({ onViewport, target, overview, initialCamera });
  latest.current = { onViewport, target, overview, initialCamera };
  const tourPins = useMemo(() => pins.filter((pin): pin is TourPin => pin.kind === "tour"), [pins]);
  const [selectedLng, selectedLat] = tourPins.find((pin) => pin.selected)?.point ?? [];
  const otherPins = useMemo(() => pins.filter((pin) => pin.kind !== "tour"), [pins]);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const controller = new AbortController();
    let instance: LibreMap | undefined;
    setFailed(false);
    setTileError(false);
    setReady(false);
    setIdle(false);
    async function initialize(container: HTMLDivElement) {
      const style = await loadTileStyle(controller.signal);
      if (controller.signal.aborted) return;
      const desktop = !matchMedia("(max-width: 720px)").matches;
      const arrival = latest.current.target;
      const camera = latest.current.initialCamera;
      const fitPeninsula = latest.current.overview && !arrival && !camera;
      const [west, south, east, north] = peninsulaBounds;
      const height = container.clientHeight;
      const padding = {
        top: desktop ? Math.min(74, height * 0.3) : Math.min(186, height * 0.5),
        bottom: Math.min(48, height * 0.15),
        left: 20,
        right: 20,
      };
      const view = new LibreMap({ container, style: clayStyle(style, desktop), center: arrival?.center ?? camera?.center ?? [127.9, 36.1],
        zoom: arrival?.zoom ?? camera?.zoom ?? 6.6, pitch: arrival && desktop ? 57 : 0, bearing: arrival?.bearing ?? 0,
        bounds: fitPeninsula ? [west, south, east, north] : undefined,
        fitBoundsOptions: { padding },
        minZoom: latest.current.overview ? 2 : 4.5, maxZoom: 19, maxPitch: desktop ? 65 : 0, renderWorldCopies: false,
        locale: { "NavigationControl.ZoomIn": "지도 확대", "NavigationControl.ZoomOut": "지도 축소",
          "NavigationControl.ResetBearing": "지도 방향 초기화" } });
      instance = view;
      followed.current = arrival;
      browseStart.current = !arrival ? snapshot(view) : undefined;
      beforeRoute.current = undefined;
      view.addControl(new NavigationControl({ visualizePitch: true }), "bottom-right");
      const report = () => {
        const bounds = mapViewport(view);
        const zoom = view.getZoom();
        if (latest.current.overview && !latest.current.target && !followed.current && !beforeRoute.current) {
          browseStart.current = snapshot(view);
        }
        setZoom(zoom);
        latest.current.onViewport(bounds, zoom);
      };
      view.on("error", () => { if (!controller.signal.aborted) setTileError(true); });
      view.on("moveend", report);
      view.on("movestart", () => setIdle(false));
      view.on("idle", () => setIdle(true));
      view.once("load", () => {
        const firstLabel = view.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
        view.addSource(routeSource, { type: "geojson", data: { type: "FeatureCollection", features: [] },
          attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>' });
        view.addLayer({ id: "tourist-route-shadow", source: routeSource, type: "line",
          paint: { "line-color": "#72644d", "line-opacity": 0.26, "line-width": 9, "line-blur": 1.5 },
          layout: { "line-cap": "round", "line-join": "round" } }, firstLabel);
        view.addLayer({ id: routeSource, source: routeSource, type: "line",
          paint: { "line-color": "#ad5847", "line-width": 5 },
          layout: { "line-cap": "round", "line-join": "round" } }, firstLabel);
        setReady(true);
      });
      setMap(view);
      report();
    }
    void initialize(container).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      instance?.remove();
      setMap(undefined);
    };
  }, [retry]);

  useEffect(() => {
    if (!map) return;
    if (!target && overview && followed.current && browseStart.current && !routeFocus) {
      followed.current = undefined;
      map.jumpTo(browseStart.current);
    }
    if (target && followed.current?.id !== target.id) {
      followed.current = target;
      beforeRoute.current = undefined;
      map.flyTo({ center: target.center, zoom: target.zoom, bearing: target.bearing ?? 0,
        pitch: map.getMaxPitch() ? 57 : 0, duration: reduced ? 0 : 950, padding: panelPadding(map, transportOpen, stayOpen) });
    }
  }, [map, target, overview, routeFocus, transportOpen, stayOpen, reduced]);

  useEffect(() => {
    if (!map) return;
    const minimum = overview ? 2 : 4.5;
    if (!routeFocus) {
      if (beforeRoute.current) {
        map.jumpTo(beforeRoute.current);
        beforeRoute.current = undefined;
      }
      if (map.getMinZoom() !== minimum) map.setMinZoom(minimum);
      return;
    }
    const bounds = new LngLatBounds();
    for (const coordinate of route?.geometry.coordinates ?? []) bounds.extend(point(coordinate));
    if (routeSelection) {
      bounds.extend(point(routeSelection.from.point));
      bounds.extend(point(routeSelection.to.point));
    }
    if (bounds.isEmpty()) return;
    if (selectedLng !== undefined && selectedLat !== undefined) bounds.extend([selectedLng, selectedLat]);
    beforeRoute.current ??= snapshot(map);
    const fit = (duration: number) => {
      const container = map.getContainer();
      const mobile = container.clientWidth <= 720;
      const padding = routePadding(container, transportOpen, stayOpen);
      const fitted = map.cameraForBounds(bounds, { absolutePadding: true, bearing: 0, padding, maxZoom: 13 });
      if (fitted?.zoom !== undefined) {
        // Leave room for the perspective tilt and the station labels around both endpoints.
        const zoom = mobile ? fitted.zoom : fitted.zoom - 0.4;
        const routeMinimum = Math.max(2, Math.min(minimum, zoom));
        if (map.getMinZoom() !== routeMinimum) map.setMinZoom(routeMinimum);
        map.flyTo({ ...fitted, zoom, pitch: mobile ? 0 : 34, duration });
      }
    };
    const resize = () => fit(0);
    fit(reduced ? 0 : 1080);
    map.on("resize", resize);
    return () => { map.off("resize", resize); };
  }, [map, route, routeSelection, routeFocus, selectedLng, selectedLat, transportOpen, stayOpen, reduced, overview]);

  useEffect(() => {
    if (!map || routeFocus) return;
    const desired = panelPadding(map, transportOpen, stayOpen);
    const actual = map.getPadding();
    if ((Object.keys(desired) as (keyof typeof desired)[]).some((side) => desired[side] !== actual[side])) {
      map.setPadding(desired);
    }
  }, [map, routeFocus, transportOpen, stayOpen]);

  useEffect(() => {
    if (!map || !ready) return;
    const source = map.getSource<GeoJSONSource>(routeSource);
    if (!source) return;
    source.setData(route ? { type: "Feature", properties: {}, geometry: route.geometry } :
      { ...emptyLine, features: [] });
    map.setPaintProperty(routeSource, "line-width", routeHighlighted ? 8 : 5);
    map.setPaintProperty(routeSource, "line-color", routeHighlighted ? "#a54334" : "#ad5847");
  }, [map, ready, route, routeHighlighted]);

  return <div className="map-viewport" data-map-ready={ready} data-route={route && ready ? "active" : "none"}
    data-map-idle={idle} data-zoom={zoom.toFixed(2)}>
    <div className="map-canvas" ref={host} />
    {map && <Pins map={map} pins={otherPins} zoom={zoom} hovered={hovered} onPin={onPin} onPinHover={onPinHover} />}
    {map && <TourMarkers map={map} pins={tourPins} onPin={onPin} />}
    {tileError && !failed && <p className="map-tile-warning" role="status">일부 지도 타일 또는 지형을 불러오지 못했어요.</p>}
    {failed && <div className="map-canvas-error" role="status">바탕 지도를 불러오지 못했어요.
      <button type="button" onClick={() => setRetry((n) => n + 1)}>다시 시도</button></div>}
  </div>;
}

function Pins({ map, pins, zoom, hovered, onPin, onPinHover }: {
  map: LibreMap; pins: MapPin[]; zoom: number; hovered?: string; onPin: Props["onPin"]; onPinHover: Props["onPinHover"];
}) {
  const groups = useMemo(() => coincidentPoints(pins), [pins]);
  const [expanded, setExpanded] = useState<string>();
  useEffect(() => {
    const collapse = ({ originalEvent }: MapMouseEvent) => {
      const target = originalEvent.target;
      if (!(target instanceof Element) || !target.closest(".maplibregl-marker")) setExpanded(undefined);
    };
    map.on("click", collapse);
    return () => { map.off("click", collapse); };
  }, [map]);
  const cluster = useMemo(() => {
    const source = new Supercluster<{ group: number }>({ radius: 54, maxZoom: 13 });
    return source.load(groups.map(({ point }, group) => ({
      type: "Feature", geometry: { type: "Point", coordinates: point }, properties: { group },
    })));
  }, [groups]);
  const elements = zoom >= 11 && zoom < 13.5
    ? cluster.getClusters([-180, -90, 180, 90], Math.min(13, Math.floor(zoom))) : undefined;

  function groupMarker(group: (typeof groups)[number]) {
    const { point: coordinates, pins: choices } = group;
    const first = choices[0];
    const key = coordinates.join(",");
    const active = choices.some((entry) => entry.kind === "stay" && entry.propertyId === hovered);
    const Icon = first.kind === "stay" ? BedDouble : TrainFront;
    return <MapMarker key={key} map={map} coordinates={coordinates}>
      <div className="map-marker-wrap" data-highlighted={active} data-pin-kind={first.kind}
        onMouseEnter={() => onPinHover(first.kind === "stay" && choices.length === 1 ? first.propertyId : undefined)}
        onMouseLeave={() => onPinHover()}>
        <button type="button" className={choices.length > 1 ? "map-marker map-cluster" : "map-marker"}
          aria-label={choices.length > 1 ? "같은 위치 " + choices.length + "곳" : first.label}
          aria-expanded={choices.length > 1 ? expanded === key : undefined}
          onKeyDown={(event) => { if (event.key === "Escape") setExpanded(undefined); }}
          onClick={(event) => {
            event.stopPropagation();
            if (choices.length > 1) {
              setExpanded((previous) => previous === key ? undefined : key);
            } else onPin(first, event.currentTarget);
          }}>
          {choices.length > 1 ? choices.length : first.kind === "stay" && first.price ? first.price
            : <><Icon size={14} aria-hidden />{first.kind === "stop" && <span>{first.label}</span>}</>}
        </button>
        {expanded === key && <div className="map-pin-popover" onKeyDown={(event) => {
          if (event.key === "Escape") { setExpanded(undefined); event.currentTarget.previousElementSibling instanceof HTMLElement
            && event.currentTarget.previousElementSibling.focus(); }
        }}>
          {choices.map((pin) => <button key={pin.id} type="button" onClick={(event) => {
            const opener = event.currentTarget.parentElement?.previousElementSibling;
            setExpanded(undefined);
            onPin(pin, opener instanceof HTMLElement ? opener : event.currentTarget);
          }}
            onFocus={() => onPinHover(pin.kind === "stay" ? pin.propertyId : undefined)} onBlur={() => onPinHover()}>
            {pin.label}{pin.kind === "stay" && pin.price && " · " + pin.price}
          </button>)}

        </div>}
      </div>
    </MapMarker>;
  }
  return elements ? elements.map((element) => {
    const { properties } = element;
    if ("cluster_id" in properties) {
      const groupId = properties.cluster_id;
      return <MapMarker key={"cluster-" + groupId} map={map} coordinates={point(element.geometry.coordinates)}>
        <button type="button" className="map-marker map-cluster" aria-label={properties.point_count + "개 묶음 확대"}
          onClick={() => map.jumpTo({ center: point(element.geometry.coordinates), zoom: cluster.getClusterExpansionZoom(groupId) })}>
          {properties.point_count}
        </button>
      </MapMarker>;
    }
    return groupMarker(groups[properties.group]);
  }) : groups.map(groupMarker);
}
