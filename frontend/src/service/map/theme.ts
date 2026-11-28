import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";

export const tileStyle = "https://tiles.openfreemap.org/styles/liberty";
const dem = "tourist-elevation";
const clay = {
  land: "#f8edda", residential: "#f2e4cc", building: "#e6cfb0", sand: "#e8b674",
  ocean: "#489a9b", water: "#8cc7bd", park: "#c8d99f", grass: "#c3d29b", wood: "#a0ba87",
  road: "#fffaf0", roadOutline: "#dfcdb1", label: "#3e544d", labelHalo: "#fffcf3",
  hillshade: { shadow: "#667953", highlight: "#eee8ca", accent: "#82906d" },
  sky: "#c8dfe9", horizon: "#f4dfd1", fog: "#f3e2d0",
};

const fills: Record<string, string | ExpressionSpecification> = {
  water: ["match", ["get", "class"], "ocean", clay.ocean, clay.water],
  park: clay.park,
  landcover_wood: clay.wood,
  landcover_grass: clay.grass,
  landuse_residential: clay.residential,
  building: clay.building,
};

function tint(layer: LayerSpecification): LayerSpecification {
  if (layer.type === "background") return { ...layer, paint: { ...layer.paint, "background-color": clay.land } };
  if (layer.type === "fill" && Object.hasOwn(fills, layer.id)) {
    return { ...layer, paint: { ...layer.paint, "fill-color": fills[layer.id],
      ...(layer.id === "building" ? { "fill-outline-color": clay.building } : {}) } };
  }
  if (layer.type === "line" && /^(highway_|tunnel_|bridge_|road_)/.test(layer.id)) {
    const casing = layer.id.includes("casing");
    const width = /motorway|major/.test(layer.id) ? (casing ? 6.3 : 4.8) : 2.4;
    return { ...layer, paint: { ...layer.paint, "line-color": casing ? clay.roadOutline : clay.road,
      "line-opacity": casing ? 0.63 : 0.94,
      "line-width": ["interpolate", ["exponential", 1.28], ["zoom"], 8, 0.55, 12, width * 0.43, 15, width, 18, width * 2.3],
    } };
  }
  if (layer.type === "symbol" && layer.layout?.["text-field"]) {
    return { ...layer, layout: { ...layer.layout,
      "text-field": ["coalesce", ["get", "name:ko"], ["get", "name"], ["get", "name:latin"], ""],
    }, paint: { ...layer.paint, "text-color": clay.label, "text-halo-color": clay.labelHalo, "text-halo-width": 1.15 } };
  }
  return layer;
}

export function clayStyle(base: StyleSpecification, desktop: boolean): StyleSpecification {
  const layers = base.layers
    .filter((layer) => layer.type !== "fill-extrusion" && layer.type !== "hillshade" && !layer.id.includes("shield") && layer.id !== "poi_transit")
    .map(tint);
  if (base.sources.openmaptiles) {
    const aboveLand = layers.findIndex((layer) => layer.id === "water");
    layers.splice(Math.max(1, aboveLand), 0, { id: "tourist-sand", type: "fill", source: "openmaptiles",
      "source-layer": "landcover", filter: ["any", ["==", ["get", "class"], "sand"], ["==", ["get", "subclass"], "beach"]],
      paint: { "fill-color": clay.sand },
    });
  }
  if (!desktop) return { ...base, layers, terrain: undefined };
  const labelStart = layers.findIndex((layer) => layer.type === "symbol");
  layers.splice(labelStart < 0 ? layers.length : labelStart, 0, {
    id: "tourist-hillshade", type: "hillshade", source: dem,
    paint: { "hillshade-shadow-color": clay.hillshade.shadow, "hillshade-highlight-color": clay.hillshade.highlight,
      "hillshade-accent-color": clay.hillshade.accent, "hillshade-exaggeration": 0.31 },
  });
  return {
    ...base, layers,
    sources: { ...base.sources, [dem]: { type: "raster-dem", encoding: "terrarium", tileSize: 256, maxzoom: 13,
      tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      attribution: '<a href="https://registry.opendata.aws/terrain-tiles/">Mapzen DEM</a>',
    } },
    terrain: { source: dem, exaggeration: 1.12 },
    sky: { "sky-color": clay.sky, "horizon-color": clay.horizon, "fog-color": clay.fog },
  };
}
