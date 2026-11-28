import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { transportApi } from "./data";

export type Coordinate = [number, number];
export type MapMark = { id: string; point: number[]; label: string } | { id: string; routeId: string; label: string };
export type DrawnMark = { id: string; label: string; geometry: Coordinate[]; line: boolean };
const BaseMap = lazy(() => import("./MapLibreInset"));

function asCoordinate(values: number[]): Coordinate | undefined {
  const [x, y] = values;
  if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
}

export function BookingMap({ marks, selected, title }: { marks: readonly MapMark[]; selected?: string; title: string }) {
  const routeKey = JSON.stringify([...new Set(marks.flatMap((mark) => "routeId" in mark ? [mark.routeId] : []))]);
  const [loaded, setLoaded] = useState<{ key: string; routes: Record<string, Coordinate[]> }>();
  useEffect(() => {
    const ids = JSON.parse(routeKey) as string[];
    if (!ids.length) return;
    const controller = new AbortController();
    void Promise.all(ids.map(async (routeId) => {
      try {
        const { data } = await transportApi.GET("/transport/routes/{routeId}", {
          params: { path: { routeId } }, signal: controller.signal,
        });
        return [routeId, data?.geometry.coordinates.flatMap((point) => {
          const parsed = asCoordinate(point);
          return parsed ? [parsed] : [];
        }) ?? []] as const;
      } catch {
        return [routeId, []] as const;
      }
    })).then((entries) => {
      if (!controller.signal.aborted) setLoaded({ key: routeKey, routes: Object.fromEntries(entries) });
    });
    return () => controller.abort();
  }, [routeKey]);

  const features = useMemo(() => marks.flatMap((mark): DrawnMark[] => {
    if ("point" in mark) {
      const location = asCoordinate(mark.point);
      return location ? [{ id: mark.id, label: mark.label, geometry: [location], line: false }] : [];
    }
    const line = loaded?.key === routeKey ? loaded.routes[mark.routeId] : undefined;
    return line && line.length > 1 ? [{ id: mark.id, label: mark.label, geometry: line, line: true }] : [];
  }), [marks, loaded, routeKey]);

  return <figure className="booking-map" aria-label={title}>
    <div className="booking-map-canvas">
      {!features.length ? <p>{loaded?.key === routeKey || routeKey === "[]" ? "지도 정보를 표시할 수 없어요." : "지도 정보를 불러오는 중이에요."}</p> : <>
        <OutlineMap features={features} selected={selected} />
        <Suspense fallback={null}><BaseMap marks={features} selected={selected} /></Suspense>
      </>}
    </div>
    {marks.length > 1 && <figcaption><span>원래 예약</span><span>대안</span></figcaption>}
    <ul className="screen-reader-only">{marks.map((mark) => <li key={mark.id}>{mark.label}</li>)}</ul>
  </figure>;
}

function OutlineMap({ features, selected }: { features: DrawnMark[]; selected?: string }) {
  const points = features.flatMap(({ geometry }) => geometry);
  const xMin = Math.min(...points.map(([x]) => x));
  const xMax = Math.max(...points.map(([x]) => x));
  const yMin = Math.min(...points.map(([, y]) => y));
  const yMax = Math.max(...points.map(([, y]) => y));
  const xRange = Math.max(xMax - xMin, 0.002);
  const yRange = Math.max(yMax - yMin, 0.002);
  const scale = Math.min(300 / xRange, 145 / yRange);
  function screen([x, y]: Coordinate) {
    return [180 + (x - (xMin + xMax) / 2) * scale, 90 - (y - (yMin + yMax) / 2) * scale];
  }
  const priority = (mark: DrawnMark) => mark.id === selected ? 2 : mark.id === "original" ? 1 : 0;
  const strokes = [...features].sort((a, b) => priority(a) - priority(b));
  return <svg className="booking-map-outline" viewBox="0 0 360 180" aria-hidden="true">
    {strokes.map((mark) => {
      const points = mark.geometry.map(screen);
      const [x, y] = points[0];
      const tone = selected === mark.id ? "#176271" : mark.id === "original" ? "#ba6650" : "#749f8f";
      return mark.line
        ? <g key={mark.id}>
          <polyline points={points.map((point) => point.join(",")).join(" ")} stroke={tone} strokeWidth={selected === mark.id ? 5 : 3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          {[points[0], points[points.length - 1]].map(([cx, cy], index) =>
            <circle key={index} cx={cx} cy={cy} r="5" fill={tone} stroke="#fffdf7" strokeWidth="1.5" />)}
        </g>
        : <circle key={mark.id} cx={x} cy={y} r={selected === mark.id ? 8 : 6} fill={tone} stroke="#fffdf7" strokeWidth="2" />;
    })}
  </svg>;
}
