import { AnimatePresence } from "motion/react";
import { BedDouble, MapPin as PinIcon, TrainFront, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router";
import type { RunRequest } from "../bookings/booking-retry";
import { useBookingData, won } from "../bookings/data";
import { isLodgingDemoDetail } from "../lodging-demo";
import { attractionDetail, routeDetail, searchAttractions, stayDetail, stayResults, nearbyStops, tourPins } from "./api";
import { AttractionSearch } from "./AttractionSearch";
import { CartDock, useMapCart } from "./CartDock";
import { LodgingPanel } from "./LodgingPanel";
import { MapCanvas, type CameraTarget } from "./MapCanvas";
import { browseCamera, initialFilters, pinMode, point, tourPoint, lodgingBounds, searchCount, searchDate, type Attraction, type AttractionDetail,
  demoStayDates, type MapPin, type Point, type RouteSelection, type StayDates, type Viewport } from "./model";
import { TransportPanel } from "./TransportPanel";
import "./map.css";

function AttractionCard({ place, onStays }: { place: AttractionDetail; onStays: (trigger: HTMLElement) => void }) {
  const [expanded, setExpanded] = useState(false);
  const forecast = place.crowdForecast?.[0];
  return <div className="map-attraction">
    <button type="button" className="map-attraction-toggle" aria-expanded={expanded} aria-label={place.name}
      onClick={() => setExpanded(!expanded)}>
      <PinIcon size={15} aria-hidden />
      <span><strong>{place.name}</strong><small>{place.address}
        {forecast && <> · {forecast.date.slice(5).replace("-", "/")} 혼잡 예측 {forecast.level} {Math.round(forecast.rate)}%</>}</small></span>
    </button>
    {expanded && <div className="map-attraction-detail">
      {place.imageUrl && <img src={place.imageUrl} alt={place.name} />}
      {place.overview && <p>{place.overview}</p>}
      {!!place.nearestStations.length && <ul>{place.nearestStations.map((stop) => <li key={stop.sourceId}>
        {stop.name ?? stop.sourceId} · {stop.kind === "rail" ? "철도역" : "버스"} {(stop.distanceM / 1000).toFixed(1)}km
      </li>)}</ul>}
      <button type="button" className="service-text-link" onClick={(event) => onStays(event.currentTarget)}>주변 숙소 보기</button>
    </div>}
  </div>;
}

function cameraFor(place: Attraction, revision: number): CameraTarget {
  const coastal = place.name.replace(/\s/g, "") === "해운대해수욕장";
  return { id: place.id + "-" + revision, center: coastal ? [place.lng + 0.00197, place.lat - 0.000334] : tourPoint(place),
    zoom: 14.9, bearing: coastal ? 154 : place.name.includes("감천") ? -21 : 0 };
}

function searchCenter(value: string | null): Point | undefined {
  if (!value) return undefined;
  const coordinates = value.split(",");
  const [longitude, latitude] = coordinates.map(Number);
  if (coordinates.length !== 2 || coordinates.some((part) => !part.trim())) return undefined;
  if (Math.abs(longitude) <= 180 && Math.abs(latitude) <= 90) return [longitude, latitude];
}

function usePanelReturn(open: boolean) {
  const trigger = useRef<HTMLElement>(null);
  const fallback = useRef<HTMLButtonElement>(null);
  const restoring = useRef(false);
  useLayoutEffect(() => {
    if (open || !restoring.current) return;
    restoring.current = false;
    if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
    if (document.activeElement !== trigger.current) fallback.current?.focus({ preventScroll: true });
    trigger.current = null;
  }, [open]);
  return {
    fallback,
    remember: (element: HTMLElement) => { trigger.current = element; },
    restore: () => { restoring.current = true; },
  };
}

export default function MapPage({ overview }: { overview: boolean }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigationType = useNavigationType();
  const query = params.get("q") ?? "";
  const explicitId = Number(params.get("attractionId")) || undefined;
  const linkedStay = params.get("lodgingId") ?? undefined;
  const linkedRoute = params.get("routeId") ?? undefined;
  const searchView = params.get("view");
  const cameraParam = overview ? params.get("camera") : null;
  const initialCamera = useMemo(() => browseCamera(cameraParam), [cameraParam]);
  const stayDatesOpen = searchView === "stay-dates";
  const nearbyStays = searchView === "nearby-stays";
  const transportSearch = searchView === "transport";
  const demoDetail = isLodgingDemoDetail(params);
  const [lodging, setLodging] = useState(Boolean(linkedStay) || stayDatesOpen || nearbyStays);
  const [stayId, setStayId] = useState<string | undefined>(nearbyStays ? undefined : linkedStay);
  const [hovered, setHovered] = useState<string>();
  const [transport, setTransport] = useState(transportSearch);
  const lodgingFocus = usePanelReturn(lodging);
  const transportFocus = usePanelReturn(transport);
  const [route, setRoute] = useState<RouteSelection>();
  const [showLinkedRoute, setShowLinkedRoute] = useState(Boolean(linkedRoute));
  const [highlight, setHighlight] = useState(false);
  const [edge, setEdge] = useState(false);
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState<{ bounds: Viewport; zoom: number }>();
  const [filters, setFilters] = useState(() => {
    const defaults = initialFilters();
    if (demoDetail || !stayDatesOpen && !nearbyStays) return defaults;
    const checkIn = searchDate(params.get("checkIn"));
    const checkOut = searchDate(params.get("checkOut"));
    const guests = searchCount(params.get("guests"));
    return checkIn && checkOut && checkIn < checkOut ? { ...defaults, checkIn, checkOut, guests } : { ...defaults, guests };
  });
  const near = params.get("near");
  const cart = useMapCart(location.pathname + location.search);
  const demoDates = useMemo(() => demoDetail ? demoStayDates(params) : undefined, [demoDetail, params]);

  useEffect(() => {
    if (demoDetail && navigationType !== "REPLACE") {
      setLodging(true);
      setStayId(linkedStay);
    }
  }, [demoDetail, linkedStay, location.key, navigationType]);

  function changeDemoDates(dates: StayDates) {
    const next = new URLSearchParams(params);
    next.set("checkIn", dates.checkIn);
    next.set("checkOut", dates.checkOut);
    next.set("guests", String(dates.guests));
    setParams(next, { replace: true, preventScrollReset: true });
  }

  const attractionKey = explicitId ? "id-" + explicitId : "query-" + query;
  const loadAttraction = useCallback(async (signal: AbortSignal) => {
    if (linkedRoute || linkedStay || stayDatesOpen || nearbyStays || transportSearch || !query && !explicitId) return undefined;
    const id = explicitId ?? (await searchAttractions(query, signal))[0]?.id;
    return { key: attractionKey, place: id ? await attractionDetail(id, signal) : undefined };
  }, [attractionKey, explicitId, query, linkedStay, linkedRoute, stayDatesOpen, nearbyStays, transportSearch]);
  const detail = useBookingData(loadAttraction);
  const loaded = detail.result.state === "ready" ? detail.result.data : undefined;
  const place = loaded?.key === attractionKey ? loaded.place : undefined;
  const linkedProperty = useBookingData(useCallback((signal: AbortSignal, run: RunRequest) =>
    linkedStay ? stayDetail(linkedStay, { checkIn: "", checkOut: "", guests: 1 }, signal, run) : Promise.resolve(undefined), [linkedStay]));
  const linkedLine = useBookingData(useCallback((signal) =>
    linkedRoute ? routeDetail(linkedRoute, signal) : Promise.resolve(undefined), [linkedRoute]));
  const linkedRouteResult = showLinkedRoute && linkedLine.result.state === "ready" ? linkedLine.result : undefined;
  const displayedRoute = route ? route.route : linkedRouteResult?.data;
  const networkLabel = route?.from.mode === "RAIL" ? "철도망 기준 경로"
    : route?.from.mode === "BUS" ? "도로망 기준 경로" : "철도·도로망 기준 경로";

  const target = useMemo(() => {
    if (place) return cameraFor(place, revision);
    if (linkedProperty.result.state === "ready" && linkedProperty.result.data) {
      return { id: linkedProperty.result.data.id, center: point(linkedProperty.result.data.point), zoom: 14.9 };
    }
    const center = searchCenter(near);
    return center ? { id: near ?? "", center, zoom: 14.9 } : undefined;
  }, [place, linkedProperty.result, revision, near]);
  const lodgingSearch = stayDatesOpen || nearbyStays;
  const waitingForStayLocation = lodgingSearch && linkedStay && !target && linkedProperty.result.state === "loading";

  const mode = pinMode(view?.zoom ?? 14.9);
  const bounds = view && lodgingBounds(view.bounds);
  const locationKey = place ? String(place.id) : bounds;
  const showStays = mode !== "tour" || lodging;
  const stay = useBookingData(useCallback((signal: AbortSignal, run: RunRequest) => {
    if (!locationKey || !showStays || waitingForStayLocation) return Promise.resolve({ items: [], total: 0, page: 1, limit: 20 });
    return stayResults(place ? { attractionId: locationKey } : { bounds: locationKey }, filters, signal, run);
  }, [locationKey, place, filters, showStays, waitingForStayLocation]));
  const stays = stay.result.state === "ready" ? stay.result.data : { items: [], total: 0, page: 1, limit: 20 };
  const scope = view?.bounds;
  const arrivals = useBookingData(useCallback((signal) => scope ? tourPins(scope, signal) : Promise.resolve([]), [scope]));
  const stationHints = mode !== "tour" ? place?.nearestStations : undefined;
  const stops = useBookingData(useCallback((signal) =>
    stationHints ? nearbyStops(stationHints, signal) : Promise.resolve([]), [stationHints]));

  const pins = useMemo(() => {
    const rows: MapPin[] = [];
    if (place) rows.push({
      id: "tour-" + place.id, kind: "tour", point: tourPoint(place), label: place.name, attractionId: place.id,
      routeTarget: Boolean(route), selected: true,
    });
    if (!route || !place) {
      const tours = arrivals.result.state === "ready" ? arrivals.result.data : [];
      const nearby = mode === "detail" ? place?.nearbyAttractions : undefined;
      const withDetails = new Map(nearby?.map((item) => [item.id, item.description]));
      const places = new Map([...tours, ...(nearby ?? [])].map((item) => [item.id, item]));
      places.delete(place?.id ?? 0);
      for (const item of places.values()) rows.push({
        id: "tour-" + item.id, kind: "tour", point: tourPoint(item), label: item.name,
        attractionId: item.id, detail: withDetails.get(item.id),
      });
    }
    if (mode !== "tour" && stay.result.state === "ready") for (const property of stay.result.data.items) {
      const total = property.totalPrice;
      const price = total === null ? "₩" + Math.round(property.nightlyPrice / 1000) + "k~" : won(total);
      rows.push({ id: "stay-" + property.id, kind: "stay", propertyId: property.id, label: property.name,
        point: point(property.point), price: mode === "detail" ? price : undefined });
    }
    if (mode !== "tour" && stops.result.state === "ready") for (const item of stops.result.data) {
      if (route?.from.id === item.id || route?.to.id === item.id) continue;
      rows.push({ id: "stop-" + item.id, kind: "stop", point: point(item.point), label: item.name });
    }
    if (route) for (const item of [route.from, route.to]) rows.push({
      id: "stop-" + item.id, kind: "stop", point: point(item.point), label: item.name,
    });
    return rows;
  }, [arrivals.result, mode, place, route, stay.result, stops.result]);

  useEffect(() => {
    const detect = (event: MouseEvent) => setEdge(event.clientX <= window.innerWidth * 0.05);
    window.addEventListener("mousemove", detect, { passive: true });
    return () => window.removeEventListener("mousemove", detect);
  }, []);

  function choose(item: { id: number; name: string }) {
    setLodging(false); setStayId(undefined); setHovered(undefined); setFilters(initialFilters());
    setTransport(false); setRoute(undefined); setHighlight(false); setShowLinkedRoute(false);
    setRevision((n) => n + 1);
    const next = new URLSearchParams({ q: item.name, attractionId: String(item.id) });
    if (overview) next.set("view", "nationwide");
    if (cameraParam) next.set("camera", cameraParam);
    setParams(next);
  }
  function openLodging(trigger: HTMLElement, id?: string) {
    if (!lodging) lodgingFocus.remember(trigger);
    setLodging(true); setStayId(id);
  }
  function openTransport(trigger: HTMLElement) {
    if (!transport) transportFocus.remember(trigger);
    setTransport(true);
  }
  function closeLodging() { lodgingFocus.restore(); setLodging(false); setStayId(undefined); setHovered(undefined); }
  function closeTransport() { transportFocus.restore(); setTransport(false); setRoute(undefined); setHighlight(false); setEdge(false); }
  function onPin(pin: MapPin, trigger: HTMLElement) {
    if (pin.kind === "stay") openLodging(trigger, pin.propertyId);
    else if (pin.kind === "tour") choose({ id: pin.attractionId, name: pin.label });
    else openTransport(trigger);
  }
  const onViewport = useCallback((bounds: Viewport, zoom: number) => setView({ bounds, zoom }), []);

  return <section className="map-screen" aria-label="여행 지도" data-right-open={lodging} data-left-open={transport}>
    <MapCanvas target={target} overview={overview} initialCamera={initialCamera} route={displayedRoute} routeSelection={route} routeHighlighted={highlight} transportOpen={transport}
      stayOpen={lodging} pins={pins} hovered={hovered ?? stayId} onPin={onPin} onPinHover={setHovered} onViewport={onViewport} />
    <AttractionSearch name={place?.name ?? query} navigationKey={location.key} onChoose={choose} />
    {!transport && place && <AttractionCard key={place.id} place={place} onStays={openLodging} />}
    {detail.result.state === "error" && <p className="map-attraction map-panel-message" role="status">
      {detail.result.message} <button type="button" onClick={detail.retry}>다시 시도</button></p>}
    {!place && loaded?.key === attractionKey && query && <p className="map-attraction map-panel-message" role="status">관광지를 찾지 못했어요.</p>}
    {arrivals.result.state === "error" && scope && (!route || !place) && <p className="map-bounds-error" role="status">{arrivals.result.message}
      <button type="button" onClick={arrivals.retry}>다시 시도</button></p>}
    {!lodging && <button ref={lodgingFocus.fallback} className="map-lodging-trigger" type="button" onClick={(event) => openLodging(event.currentTarget)}>
      <BedDouble size={16} aria-hidden /> 숙소 목록
    </button>}
    {!transport && <button ref={transportFocus.fallback} className="map-transport-edge" data-edge={edge} type="button" aria-label="교통편 검색"
      onClick={(event) => openTransport(event.currentTarget)}><span>교통편 검색</span><TrainFront size={15} aria-hidden /></button>}
    {(route || linkedRouteResult) && <div className="map-route-legend" data-has-line={Boolean(displayedRoute)}>
      <span role="status">{displayedRoute ? displayedRoute.approximate ? "개략 경로" : networkLabel
        : route ? `${route.from.name} → ${route.to.name} · 경로 데이터 없음` : "경로 데이터 없음"}</span>
      {showLinkedRoute && !route && <button type="button" aria-label="경로 닫기" onClick={() => setShowLinkedRoute(false)}><X size={14} aria-hidden /></button>}
    </div>}
    <AnimatePresence>{lodging && <LodgingPanel attractionId={place && String(place.id)} name={place?.name ?? "지도 범위"} selected={stayId} hovered={hovered} openDates={stayDatesOpen}
      detailDates={demoDates && stayId === linkedStay ? { values: demoDates, onChange: changeDemoDates } : undefined}
      onSelect={(id) => setStayId(id)} onHover={setHovered} filters={filters} onFilter={setFilters} items={stays.items}
      pageSize={stays.limit} retry={stay.retry} result={{ total: stays.total, retryAt: stay.retryAt, loading: stay.result.state === "loading",
        error: stay.result.state === "error" ? stay.result.message : undefined }} close={closeLodging} cart={cart} />}</AnimatePresence>
    <AnimatePresence>{transport && <TransportPanel close={closeTransport} onRoute={(value) => { setRoute(value); setShowLinkedRoute(false); }}
      initialDate={transportSearch ? searchDate(params.get("date")) : undefined}
      initialPassengers={transportSearch ? searchCount(params.get("passengers")) : undefined}
      onHighlight={setHighlight} cart={cart} />}</AnimatePresence>
    <CartDock {...cart} />
  </section>;
}
