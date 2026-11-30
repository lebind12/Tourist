import { Layers, MapPin as PinIcon, X, ZoomIn } from "lucide-react";
import type { Map as LibreMap, MapMouseEvent } from "maplibre-gl";
import { useEffect, useId, useRef, useState } from "react";
import { attractionLabelHeight, layoutAttractions, type TourPin } from "./attraction-layout";
import { MapMarker } from "./MapMarker";

const controls = [
  ".service-header > *", ".map-search form", ".map-attraction", ".map-lodging-trigger",
  ".map-transport-edge", ".map-route-legend", ".maplibregl-ctrl-group", ".maplibregl-ctrl-attrib",
  ".service-chat-dock", ".map-screen > .ui-panel", ".map-canvas .map-marker",
].join(",");

export function TourMarkers({ map, pins, onPin }: {
  map: LibreMap; pins: TourPin[]; onPin: (pin: TourPin, trigger: HTMLElement) => void;
}) {
  const [groups, setGroups] = useState<ReturnType<typeof layoutAttractions>>([]);
  const [expanded, setExpanded] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();

  useEffect(() => {
    let frame = 0;
    const container = map.getContainer();
    const shell = container.closest(".service-shell");
    const layout = () => {
      frame = 0;
      const bounds = container.getBoundingClientRect();
      const reserved = Array.from(shell?.querySelectorAll(controls) ?? [], (node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left - bounds.left, right: rect.right - bounds.left,
          top: rect.top - bounds.top, bottom: rect.bottom - bounds.top };
      }).filter((rect) => rect.left < rect.right && rect.top < rect.bottom);
      setGroups(layoutAttractions(pins, (point) => map.project(point), bounds, reserved));
    };
    const schedule = () => { frame ||= requestAnimationFrame(layout); };
    const collapse = ({ originalEvent }: MapMouseEvent) => {
      if (!(originalEvent.target instanceof Element) || !originalEvent.target.closest(".map-tour-marker")) setExpanded(undefined);
    };
    const close = () => setExpanded(undefined);
    map.on("move", schedule);
    map.on("resize", schedule);
    map.on("idle", schedule);
    map.on("movestart", close);
    map.on("click", collapse);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      map.off("move", schedule);
      map.off("resize", schedule);
      map.off("idle", schedule);
      map.off("movestart", close);
      map.off("click", collapse);
    };
  }, [map, pins]);

  const group = groups.find(({ representative }) => representative.id === expanded);
  useEffect(() => {
    if (expanded) panel.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [expanded]);

  function dismiss() {
    setExpanded(undefined);
    opener.current?.focus({ preventScroll: true });
  }

  return <>
    {groups.map(({ representative: pin, members, width, offset }) => {
      const grouped = members.length > 1;
      const displaced = Math.abs(offset.x) > width / 2 || Math.abs(offset.y) > attractionLabelHeight / 2;
      return <MapMarker key={pin.id} map={map} coordinates={pin.point}>
        {displaced && <span className="map-tour-anchor" aria-hidden="true">
          <span style={{ width: Math.hypot(offset.x, offset.y), rotate: Math.atan2(offset.y, offset.x) + "rad" }} />
        </span>}
        <button type="button" className="map-tour-marker" data-selected={pin.selected} data-point={pin.point.join(",")}
          style={{ width, height: attractionLabelHeight, translate: `${offset.x}px ${offset.y}px` }}
          aria-label={grouped ? pin.label + " 주변 관광지" : pin.label} aria-description={pin.detail}
          aria-current={pin.selected} aria-expanded={grouped ? expanded === pin.id : undefined}
          aria-controls={expanded === pin.id ? panelId : undefined} title={pin.label}
          onClick={(event) => {
            event.stopPropagation();
            if (!grouped) { onPin(pin, event.currentTarget); return; }
            opener.current = event.currentTarget;
            setExpanded(pin.id);
          }}>
          <PinIcon size={15} aria-hidden />
          <span>{pin.label}</span>
          {grouped && <Layers size={13} aria-hidden />}
        </button>
      </MapMarker>;
    })}
    {group && <aside className="map-tour-list" id={panelId} ref={panel} aria-label="표시된 주변 관광지"
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); dismiss(); } }}>
      <header><strong>표시된 주변 관광지</strong><button type="button" aria-label="관광지 묶음 닫기" onClick={dismiss}><X size={17} aria-hidden /></button></header>
      <ul>{group.members.map((pin) => <li key={pin.id}><button type="button" onClick={(event) => {
        setExpanded(undefined);
        onPin(pin, opener.current ?? event.currentTarget);
      }}>{pin.label}</button></li>)}</ul>
      {map.getZoom() < map.getMaxZoom() && <button type="button" className="map-tour-expand" onClick={() => {
        dismiss();
        map.jumpTo({ center: group.representative.point, zoom: Math.min(map.getMaxZoom(), map.getZoom() + 1.5) });
      }}><ZoomIn size={16} aria-hidden /> 이 주변 확대</button>}
    </aside>}
  </>;
}
