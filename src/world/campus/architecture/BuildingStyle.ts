export type ArchitecturalStyleId =
  | 'historic_stone'
  | 'historic_brick'
  | 'modern_brick'
  | 'modern_glass'
  | 'residential'
  | 'utility';

export type RoofStyleId = 'flat' | 'gabled' | 'hipped';

export interface WindowLayout {
  /** Approximate floors used for window rows (excluding ground band). */
  floors: number;
  windowWidth: number;
  windowHeight: number;
  gapX: number;
  gapY: number;
  /** Inset from wall ends. */
  edgeMargin: number;
  /** Vertical offset of first row above building base (excluding foundation). */
  sillHeight: number;
  glassColor: number;
  frameColor: number;
  emissive: number;
  emissiveIntensity: number;
}

export interface BuildingStyle {
  id: ArchitecturalStyleId;
  label: string;
  wallColor: number;
  trimColor: number;
  roofColor: number;
  roofStyle: RoofStyleId;
  /** Extra roof rise above the wall top (eave→ridge). Wall extrusion height is preserved. */
  roofRise: number;
  window: WindowLayout;
  /** Optional cornice band thickness. */
  corniceHeight: number;
}

export interface StyleOverride {
  styleId?: ArchitecturalStyleId;
  roofStyle?: RoofStyleId;
  roofRise?: number;
  wallColor?: number;
  roofColor?: number;
  floors?: number;
  /** When true, skip generic extrusion and use a landmark builder. */
  landmark?: 'old_main' | 'schwab' | 'willard' | 'hub' | 'creamery' | 'beaver_stadium';
}
