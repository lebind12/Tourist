import { Marker, type Map as LibreMap } from "maplibre-gl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Point } from "./model";

export function MapMarker({ map, coordinates, children }: { map: LibreMap; coordinates: Point; children: ReactNode }) {
  const [element] = useState(() => document.createElement("div"));
  const marker = useRef<Marker>(null);
  const [lng, lat] = coordinates;
  useEffect(() => {
    const instance = new Marker({ element, anchor: "center", opacity: 1, opacityWhenCovered: 1, subpixelPositioning: true });
    marker.current = instance;
    return () => { instance.remove(); marker.current = null; };
  }, [map, element]);
  useEffect(() => { marker.current?.setLngLat([lng, lat]).addTo(map); }, [map, lng, lat]);
  return createPortal(children, element);
}
