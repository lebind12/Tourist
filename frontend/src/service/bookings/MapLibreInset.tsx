import { LngLatBounds, Map as MapView, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import mapWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { FeatureCollection } from "geojson";
import { useEffect, useRef, useState } from "react";
import type { DrawnMark } from "./BookingMap";
import "maplibre-gl/dist/maplibre-gl.css";

setWorkerUrl(mapWorkerUrl);

function mapData(marks: DrawnMark[], selected?: string): FeatureCollection {
  const features: FeatureCollection["features"] = [];
  for (const { id, geometry, line } of marks) {
    const properties = { color: id === selected ? "#176271" : id === "original" ? "#ba6650" : "#749f8f",
      highlighted: id === selected, priority: id === selected ? 2 : id === "original" ? 1 : 0 };
    if (line) {
      features.push({ type: "Feature", properties, geometry: { type: "LineString", coordinates: geometry } });
      for (const point of [geometry[0], geometry[geometry.length - 1]]) {
        features.push({ type: "Feature", properties, geometry: { type: "Point", coordinates: point } });
      }
    } else features.push({ type: "Feature", properties, geometry: { type: "Point", coordinates: geometry[0] } });
  }
  return { type: "FeatureCollection", features };
}

export default function MapLibreInset({ marks, selected }: { marks: DrawnMark[]; selected?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<MapView | null>(null);
  const projection = useRef({ marks, selected });
  const [available, setAvailable] = useState(false);
  projection.current = { marks, selected };

  function fit(view: MapView, geometry: DrawnMark[]) {
    const bounds = new LngLatBounds();
    for (const mark of geometry) for (const point of mark.geometry) bounds.extend(point);
    if (!bounds.isEmpty()) view.fitBounds(bounds, { padding: 30, duration: 0, maxZoom: 15 });
  }

  useEffect(() => {
    if (!host.current) return;
    let view: MapView;
    try {
      view = new MapView({
        container: host.current, style: "https://tiles.openfreemap.org/styles/positron",
        center: [129.16, 35.16], zoom: 12, interactive: false,
      });
    } catch {
      return;
    }
    instance.current = view;
    fit(view, projection.current.marks);
    view.once("load", () => {
      const current = projection.current;
      for (const layer of view.getStyle().layers) {
        if (layer.type === "fill" && layer["source-layer"] === "water") view.setPaintProperty(layer.id, "fill-color", "#aed0d8");
      }
      view.addSource("itinerary", { type: "geojson", data: mapData(current.marks, current.selected) });
      view.addLayer({ id: "itinerary-lines", source: "itinerary", type: "line",
        filter: ["==", ["geometry-type"], "LineString"],
        paint: { "line-color": ["get", "color"], "line-width": ["case", ["get", "highlighted"], 5, 3] },
        layout: { "line-join": "round", "line-sort-key": ["get", "priority"] },
      });
      view.addLayer({ id: "itinerary-points", source: "itinerary", type: "circle",
        filter: ["==", ["geometry-type"], "Point"],
        layout: { "circle-sort-key": ["get", "priority"] },
        paint: { "circle-color": ["get", "color"], "circle-radius": ["case", ["get", "highlighted"], 8, 6], "circle-stroke-color": "#fffdf7", "circle-stroke-width": 2 },
      });
      fit(view, current.marks);
      view.once("idle", () => setAvailable(true));
    });
    return () => { instance.current = null; view.remove(); };
  }, []);

  useEffect(() => {
    const view = instance.current;
    if (view && available) fit(view, marks);
  }, [marks, available]);

  useEffect(() => {
    const source = instance.current?.getSource<GeoJSONSource>("itinerary");
    source?.setData(mapData(marks, selected));
  }, [marks, selected, available]);

  return <div className="booking-map-base" ref={host} data-map-ready={available} />;
}
