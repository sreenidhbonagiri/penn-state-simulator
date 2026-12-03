import type { WorldBuilding } from '../../../data/WorldData';
import type {
  ArchitecturalStyleId,
  BuildingStyle,
  RoofStyleId,
  StyleOverride,
} from './BuildingStyle';

export const STYLE_CATALOG: Record<ArchitecturalStyleId, BuildingStyle> = {
  historic_stone: {
    id: 'historic_stone',
    label: 'Historic stone academic',
    wallColor: 0xe8dcc8,
    trimColor: 0xe5dccb,
    roofColor: 0x4a4f57,
    roofStyle: 'hipped',
    roofRise: 2.4,
    corniceHeight: 0.35,
    window: {
      floors: 4,
      windowWidth: 1.1,
      windowHeight: 1.6,
      gapX: 1.35,
      gapY: 1.15,
      edgeMargin: 1.2,
      sillHeight: 1.1,
      glassColor: 0x1c2833,
      frameColor: 0xe8e2d6,
      emissive: 0x2a1a0a,
      emissiveIntensity: 0.12,
    },
  },
  historic_brick: {
    id: 'historic_brick',
    label: 'Historic brick academic',
    // Warm buff / tan brick reads at walk distance (McAllister, Osmond, Sparks).
    wallColor: 0xb8956e,
    trimColor: 0xe2d6c4,
    roofColor: 0x5a4036,
    roofStyle: 'gabled',
    roofRise: 2.8,
    corniceHeight: 0.48,
    window: {
      floors: 4,
      // Taller panes + wider piers match ground-level Commons photos.
      windowWidth: 0.95,
      windowHeight: 1.75,
      gapX: 1.55,
      gapY: 0.95,
      edgeMargin: 1.15,
      // Raised sill leaves a blank masonry base band (water-table read).
      sillHeight: 1.35,
      glassColor: 0x1a2430,
      frameColor: 0xe4ddd0,
      emissive: 0x2a1a0a,
      emissiveIntensity: 0.1,
    },
  },
  modern_brick: {
    id: 'modern_brick',
    label: 'Modern brick academic',
    wallColor: 0x8f6a55,
    trimColor: 0xcfc6ba,
    roofColor: 0x5c5854,
    roofStyle: 'flat',
    roofRise: 0,
    corniceHeight: 0.25,
    window: {
      floors: 5,
      windowWidth: 1.5,
      windowHeight: 1.7,
      gapX: 0.9,
      gapY: 0.9,
      edgeMargin: 1.0,
      sillHeight: 0.9,
      glassColor: 0x24313d,
      frameColor: 0xd8d2c8,
      emissive: 0x1a2030,
      emissiveIntensity: 0.08,
    },
  },
  modern_glass: {
    id: 'modern_glass',
    label: 'Modern glass and concrete',
    wallColor: 0xb7c0c7,
    trimColor: 0xdce2e6,
    roofColor: 0x6e7580,
    roofStyle: 'flat',
    roofRise: 0,
    corniceHeight: 0.2,
    window: {
      floors: 4,
      windowWidth: 2.4,
      windowHeight: 2.0,
      gapX: 0.7,
      gapY: 0.55,
      edgeMargin: 0.8,
      sillHeight: 0.6,
      glassColor: 0x2b3a48,
      frameColor: 0xcfd6dc,
      emissive: 0x152033,
      emissiveIntensity: 0.1,
    },
  },
  residential: {
    id: 'residential',
    label: 'Residential',
    wallColor: 0xc3b19a,
    trimColor: 0xe8e0d2,
    roofColor: 0x5a4036,
    roofStyle: 'gabled',
    roofRise: 2.2,
    corniceHeight: 0.2,
    window: {
      floors: 2,
      windowWidth: 1.0,
      windowHeight: 1.3,
      gapX: 1.4,
      gapY: 1.0,
      edgeMargin: 1.0,
      sillHeight: 0.9,
      glassColor: 0x1c2833,
      frameColor: 0xf0ebe3,
      emissive: 0x2a1a0a,
      emissiveIntensity: 0.14,
    },
  },
  utility: {
    id: 'utility',
    label: 'Utility and service',
    wallColor: 0x8d8a84,
    trimColor: 0xa8a49c,
    roofColor: 0x5c5854,
    roofStyle: 'flat',
    roofRise: 0,
    corniceHeight: 0.15,
    window: {
      floors: 1,
      windowWidth: 1.2,
      windowHeight: 1.0,
      gapX: 2.0,
      gapY: 1.2,
      edgeMargin: 1.5,
      sillHeight: 1.2,
      glassColor: 0x2a3036,
      frameColor: 0xb0aca5,
      emissive: 0x000000,
      emissiveIntensity: 0,
    },
  },
};

/** Manual overrides keyed by stable OSM ids (way/relation). */
export const BUILDING_STYLE_OVERRIDES: Record<string, StyleOverride> = {
  // Old Main — custom landmark.
  w35026793: { landmark: 'old_main', styleId: 'historic_stone' },
  // Schwab Auditorium outline + primary part (outline is suppressExtrusion).
  w431238086: { landmark: 'schwab', styleId: 'historic_brick', roofStyle: 'hipped', roofRise: 3.2 },
  w388313955: { landmark: 'schwab', styleId: 'historic_brick', roofStyle: 'hipped', roofRise: 3.2 },
  w387040521: { styleId: 'historic_brick', roofStyle: 'hipped' },
  // Willard
  w431324439: {
    landmark: 'willard',
    styleId: 'historic_brick',
    roofStyle: 'flat',
    floors: 6,
  },
  // HUB-Robeson / Hetzel Union Building
  w431712457: {
    landmark: 'hub',
    styleId: 'modern_brick',
    roofStyle: 'flat',
    floors: 5,
    wallColor: 0x9b735c,
  },
  // Erickson Food Science / Berkey Creamery (Curtin Rd south storefront)
  w65372430: {
    landmark: 'creamery',
    styleId: 'modern_brick',
    roofStyle: 'flat',
    floors: 5,
    wallColor: 0xa86b52,
  },
  // Beaver Stadium multipolygon shell (open field hole; Curtin Rd south bays)
  r1637058: {
    landmark: 'beaver_stadium',
    styleId: 'utility',
    roofStyle: 'flat',
    floors: 1,
    wallColor: 0xb0aea6,
  },
};

function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 33 + id.charCodeAt(i)) >>> 0;
  }
  return h;
}

function roofFromTags(building: WorldBuilding): RoofStyleId | null {
  const shape = building.tags['roof:shape'];
  if (shape === 'gabled' || shape === 'hipped' || shape === 'flat') {
    return shape;
  }
  if (shape === 'pyramidal') return 'hipped';
  if (shape === 'skillion') return 'flat';
  return null;
}

export function inferStyleId(building: WorldBuilding): ArchitecturalStyleId {
  const override = BUILDING_STYLE_OVERRIDES[building.id];
  if (override?.styleId) return override.styleId;

  const material = (building.tags['building:material'] || building.tags.material || '').toLowerCase();
  const type = (building.building || '').toLowerCase();

  if (
    type === 'garage' ||
    type === 'shed' ||
    type === 'service' ||
    type === 'industrial' ||
    type === 'warehouse'
  ) {
    return 'utility';
  }
  if (type === 'dormitory' || type === 'apartments' || type === 'house' || type === 'residential') {
    return 'residential';
  }
  if (material === 'glass') return 'modern_glass';
  if (material === 'concrete') return 'modern_brick';
  if (material === 'brick') {
    return building.height >= 16 ? 'modern_brick' : 'historic_brick';
  }
  if (material === 'stone') return 'historic_stone';

  // Deterministic fallback among academic looks.
  const h = hashId(building.id);
  if (building.height >= 18) {
    return h % 2 === 0 ? 'modern_brick' : 'historic_stone';
  }
  const picks: ArchitecturalStyleId[] = [
    'historic_stone',
    'historic_brick',
    'modern_brick',
    'historic_brick',
  ];
  return picks[h % picks.length]!;
}

export function resolveBuildingStyle(building: WorldBuilding): BuildingStyle {
  const base = { ...STYLE_CATALOG[inferStyleId(building)] };
  const override = BUILDING_STYLE_OVERRIDES[building.id];
  const taggedRoof = roofFromTags(building);

  if (override?.styleId) {
    Object.assign(base, STYLE_CATALOG[override.styleId]);
  }
  if (override?.wallColor !== undefined) base.wallColor = override.wallColor;
  if (override?.roofColor !== undefined) base.roofColor = override.roofColor;
  if (override?.roofStyle) base.roofStyle = override.roofStyle;
  else if (taggedRoof) base.roofStyle = taggedRoof;
  if (override?.roofRise !== undefined) base.roofRise = override.roofRise;
  if (override?.floors !== undefined) {
    base.window = { ...base.window, floors: override.floors };
  } else if (building.levels && building.levels > 0) {
    base.window = {
      ...base.window,
      floors: Math.max(1, Math.min(6, Math.round(building.levels))),
    };
  } else {
    const estimated = Math.max(1, Math.round(building.height / 3.6));
    base.window = { ...base.window, floors: Math.min(5, estimated) };
  }

  // Keep pitched roofs only for compact-enough footprints later; registry stores intent.
  if (base.roofStyle !== 'flat' && building.footprint.outer.length > 12) {
    // Complex footprints default to flat unless manually overridden.
    if (!override?.roofStyle) base.roofStyle = 'flat';
  }

  return base;
}

export function getLandmarkKind(
  building: WorldBuilding,
): StyleOverride['landmark'] | null {
  return BUILDING_STYLE_OVERRIDES[building.id]?.landmark ?? null;
}
