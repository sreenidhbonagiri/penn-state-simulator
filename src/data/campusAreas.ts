/**
 * Places that announce themselves when the player walks in: a title at the
 * top of the screen and the name under the minimap. Each zone is built from
 * baked footprints (by OSM id) and named lawns, so it follows the data.
 */
export interface CampusAreaDef {
  id: string;
  title: string;
  subtitle: string;
  /** Building footprints (OSM ids) that make up the zone, padded by `pad`. */
  buildings?: string[];
  /** Named areas (OSM ids) included as they are. */
  areas?: string[];
  /** Or a circle round the centroid of these buildings (residence clusters). */
  circle?: { around: string[]; radius: number };
  /** Metres round a footprint that already counts as arriving (default 10). */
  pad?: number;
}

export const CAMPUS_AREAS: readonly CampusAreaDef[] = [
  { id: 'old-main', title: 'Old Main', subtitle: 'Heart of University Park', buildings: ['w35026793'], areas: ['w264202223'], pad: 45 },
  { id: 'hub', title: 'HUB–Robeson Center', subtitle: 'Student union', buildings: ['w431712457'], areas: ['w45891209'] },
  { id: 'westgate', title: 'Westgate Building', subtitle: 'College of Information Sciences and Technology', buildings: ['w431220608'] },
  { id: 'libraries', title: 'Pattee and Paterno Library', subtitle: 'University Libraries', buildings: ['r359265', 'w431940744'] },
  { id: 'creamery', title: 'Berkey Creamery', subtitle: 'Erickson Food Science Building', buildings: ['w65372430'] },
  { id: 'beaver-stadium', title: 'Beaver Stadium', subtitle: 'Penn State Football', buildings: ['r1637058'], pad: 18 },
  { id: 'bjc', title: 'Bryce Jordan Center', subtitle: 'Arena', buildings: ['w432216054'], pad: 14 },
  { id: 'pegula', title: 'Pegula Ice Arena', subtitle: 'Penn State Hockey', buildings: ['w242166985'] },
  { id: 'rec-hall', title: 'Rec Hall', subtitle: 'Athletics', buildings: ['r362636'] },
  { id: 'millennium', title: 'Millennium Science Complex', subtitle: 'Materials and life sciences', buildings: ['r5760727'], areas: ['w260949197'] },
  { id: 'ecore', title: 'ECoRE Building', subtitle: 'College of Engineering', buildings: ['w1204345414'] },
  { id: 'eisenhower', title: 'Eisenhower Auditorium', subtitle: 'Center for the Performing Arts', buildings: ['w55880032'] },
  { id: 'schwab', title: 'Schwab Auditorium', subtitle: 'Performance hall', buildings: ['w431238086'] },
  { id: 'willard', title: 'Willard Building', subtitle: 'Classrooms', buildings: ['w431324439'] },
  { id: 'innovation-hub', title: 'Innovation Hub', subtitle: 'Eric J. Barron Innovation Hub', buildings: ['w746708375'] },
  { id: 'east-halls', title: 'East Halls', subtitle: 'Residence halls', circle: { around: ['w37917859', 'w292388548'], radius: 150 } },
  { id: 'pollock-halls', title: 'Pollock Halls', subtitle: 'Residence halls', circle: { around: ['w430434716'], radius: 110 } },
  { id: 'south-halls', title: 'South Halls', subtitle: 'Residence halls', circle: { around: ['w430400186'], radius: 100 } },
];

/** Name under the minimap when the player is in none of the zones. */
export const CAMPUS_FALLBACK_PLACE = 'University Park Campus';
