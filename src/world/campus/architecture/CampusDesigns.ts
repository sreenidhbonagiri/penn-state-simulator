import type { WorldBuilding } from '../../../data/WorldData';
import type { FacadeArchetype, FacadeArchetypeId } from './PennStateFacades';

/** Elevation estimates from campus photos. The footprint, survey height and
 * tagged levels stay authoritative. One design is shared by a construction
 * family, including any building:part children. No per-building materials. */
type Design = Pick<FacadeArchetype, 'id'> & Partial<Pick<FacadeArchetype,
  'wall' | 'bay' | 'sill' | 'winW' | 'winH' | 'floorH' | 'groundH' | 'stairWidth' | 'glassEdges' | 'windowRows'>>;
const designs = new Map<string, Design>();
function group(names: string, id: FacadeArchetypeId, wall: number, details: Omit<Design, 'id'> = {}) {
  const design = { id, wall, ...details };
  for (const name of names.split('|')) designs.set(name, design);
}
function halls(names: string, id: FacadeArchetypeId, wall: number, details: Omit<Design, 'id'> = {}) {
  group(names.split(' ').map(n => n + ' Hall').join('|'), id, wall, details);
}

// Residence areas. Paired sash in the west, a pale grid and glazed stairs
// in East, continuous dark infill in Pollock and brick gables at Eastview.
halls('Hamilton', 'west_hall', 0x86433a, { windowRows: 5 });
// Fit six bays on Thompson's repeated 18.8 m wings.
halls('Thompson', 'west_hall', 0x87483d, { windowRows: 5, bay: 3.02, winW: 1.18 });
halls('McKee', 'west_hall', 0x8f473a, { windowRows: 5, bay: 3.48, winW: 1.36 });
halls('Watts Jordan Irvin', 'west_hall', 0x824238, { windowRows: 4, bay: 3.3 });
halls('McElwain', 'west_hall', 0x9e5644, { windowRows: 5, bay: 3.4 });
halls('Simmons', 'west_hall', 0x985344, { windowRows: 5, bay: 3.56, winW: 1.29 });
group('Frances Atherton Hall', 'west_hall', 0x874339, { windowRows: 5, bay: 3.45 });
// Keep repeated wings in the same family. Use broader panes on the low
// blocks, narrower paired lights on the towers and wider new stair bays.
halls('Pennypacker McKean', 'east_hall', 0xb56851, { stairWidth: 5.6 });
halls('Geary Stuart', 'east_hall', 0xae6049, { stairWidth: 5.4, winW: 1.96 });
halls('Curtin Packer Bigler', 'east_hall', 0xad6046, { stairWidth: 5.25, bay: 3.45, winH: 1.62 });
halls('Snyder Hastings Stone', 'east_hall', 0xb86b51, { stairWidth: 5.9, bay: 3.55, winW: 2.13 });
halls('Tener Pinchot Brumbaugh', 'east_hall', 0xa95c46, { stairWidth: 4.8, bay: 3.45, winW: 1.7, windowRows: 9 });
halls('Sproul', 'east_hall', 0xa05243, { stairWidth: 4.65, bay: 3.12, winW: 1.62, windowRows: 9 });
halls('Martin', 'east_hall', 0x994e3c, { stairWidth: 5.8, bay: 3.85, winW: 2.14 });
halls('Earle', 'east_hall', 0xa4553e, { stairWidth: 6.1, bay: 3.72, winW: 2.25 });
halls('Hiester Porter Shulze Wolf Ritner', 'pollock_hall', 0xb56450);
halls('Hartranft Mifflin Shunk', 'pollock_hall', 0xa75a49, { windowRows: 6, winH: 1.72 });
halls('Beaver', 'pollock_hall', 0xa65542, { bay: 3.62, winW: 1.76 });
halls('Beam Leete Runkle Holmes', 'midcentury_plain', 0x965344, { bay: 3.35, winW: 1.95, winH: 1.58, stairWidth: 5, windowRows: 4 });
halls('Cooper Cross Ewing Haller Hibbs Lyons Stephens', 'midcentury_plain', 0xb16952, { winW: 2.38, bay: 3.65, stairWidth: 4.5, windowRows: 4 });
halls('Robinson Chace', 'east_hall', 0x944939, { stairWidth: 5.5 });
halls('Curry Harris Hoyt Miller Nelson Panofsky Brill Young', 'west_hall', 0x914835, { bay: 3.7, winW: 1.64 });
group('Waring Commons', 'west_hall', 0x8d4838, { winW: 1.65, windowRows: 3 });
group('Redifer Commons|Pollock Commons|Warnock Commons|Findlay Commons|Johnston Commons|Fisher Hall|Nittany Community Center',
  'commons', 0x934437, { stairWidth: 6.8 });
group('Nittany Hall', 'midcentury_plain', 0x934736, { windowRows: 2, bay: 3.65 });
group('Nittany Lion Inn', 'west_hall', 0xe4ddce, { windowRows: 3, bay: 3.65, winW: 1.34 });
const apartments: Design = { id: 'midcentury_plain', wall: 0x92493b, bay: 3.85, winW: 1.6, winH: 1.4, windowRows: 2 };

// The Mall and historic academic core.
group('Schwab Auditorium', 'auditorium', 0xc9bda1, { windowRows: 1 });
group('Willard Building', 'georgian_brick', 0x96503c, { windowRows: 4, bay: 3.3, winW: 1.7, winH: 2.23 });
group('Sparks Building', 'classical', 0xd0b58a, { windowRows: 3, bay: 3.48, winW: 2.28, winH: 2.85 });
group('Burrowes Building', 'classical', 0xcdb898, { windowRows: 4, bay: 3.65, winW: 2.13 });
group('Carnegie Building', 'classical', 0xd4c29f, { windowRows: 2, bay: 3.8, winW: 2.38, winH: 3.9 });
group('Sackett Building|Steidle Building|Henderson Building|Weaver Building|Electrical Engineering West|Armsby Building',
  'georgian_brick', 0x96513e, { windowRows: 3, bay: 3.32, winW: 1.46, winH: 2.65 });
group('Grange Building|Ferguson Building|Patterson Building|Ritenour Building|Borland Building|Buckhout Laboratory|Frear North Building|Frear South Building|Tyson Building|Pond Laboratory|Pavilion Theartre|Hallowell Building',
  'georgian_brick', 0x965040, { bay: 3.25, winW: 1.42, winH: 2.23 });
group('White Building|McCoy Natatorium|Intramural Building', 'commons', 0x974e3b, { stairWidth: 8.8, bay: 3.7 });
group('Rec Hall', 'rec_hall', 0x9d5038, { windowRows: 2 });
group('Chambers Building', 'commons', 0xa95742, { windowRows: 2, bay: 3.55 });
group('Forum Building', 'midcentury_plain', 0x99593b, { windowRows: 1, winW: 1.3, bay: 2.6 });
group('Hintz Family Alumni Center|Eisenhower Chapel|Pasquerilla Spiritual Center',
  'limestone_hall', 0xb9ad96, { bay: 3.5, winW: 1.1, winH: 2.5 });

// Engineering, science, arts and the northern academic blocks. Edge indices
// refer to mapped outer wall runs, so a glazed front can turn to brick sides.
group('Deike Building|Agricultural Administration Building|Agricultural Science and Industries Building|Electrical Engineering East',
  'pier_lab', 0xa05746, { bay: 3.6, winW: 2.75 });
group('Walker Building|Ford Building|Kern Graduate Building', 'pier_lab', 0xbfa482, { bay: 3.12, winW: 2.06 });
group('Hammond Building|Reber Building|Leonhard Building|Engineering Units|Engineering Design and Innovation Building|Earth and Engineering Sciences Building',
  'modern_ribbon', 0xbba994, { bay: 1.65, winW: 1.55, winH: 2.1 });
group('Boucke Building|Hosler Building|Keller Building|Moore Building|Rackley Building|Carpenter Buidling|Mateer Building|Noll Lab|Nursing Sciences Building|Wagner Building|Shields Building|Althouse Laboratory|Whitmore Laboratory|Wartik Laboratory|Mueller Laboratory|Chandlee Laboratory|Agricultural Engineering Building',
  'midcentury_plain', 0x9a5140, { bay: 3.44, winW: 2.25, winH: 1.84 });
group('Business Building', 'commons', 0x914633, { glassEdges: [4, 5, 7, 23, 27, 28], bay: 3.5, winW: 1.52, windowRows: 5 });
group('Pegula Ice Arena', 'commons', 0xa7583e, { glassEdges: [4, 11, 16, 24, 32], bay: 6.2, winW: 1.25, windowRows: 3 });
group('Stuckeman Family Building', 'modern_ribbon', 0x729a93, { bay: 1.62, winW: 1.54, winH: 1.65, stairWidth: 9 });
group('Palmer Museum at the Arboretum', 'limestone_hall', 0xbfa581, { bay: 12.8, winW: 2.5, winH: 4, windowRows: 2 });
group('Palmer Museum of Art|Visual Arts Building|Music Building|Music Building II|Theatre Building|CEDAR Building|Forest Resources Building|Joab L Thomas Building|Bank of America Career Services Center|Student Health Center|Biobehavioral Health Building|Health and Human Development Building|Animal, Veterinary and Biomedical Sciences Building Construction|Susan Welch Liberal Arts Building|East Classroom Building|Chemical and Biomedical Engineering Building',
  'commons', 0x974838, { stairWidth: 8.5, bay: 3.15, winW: 2.23 });
group('Huck Life Sciences Building|Benkovic Building|Lewis Katz Building|Eric J. Barron Innovation Hub',
  'modern_glass', 0x889795, { bay: 1.7, winW: 1.58 });
group('Holuba Hall|Multi-Sport Indoor Facility|Greenberg Indoor Sports Complex|Tennis Court Building|Indoor Practice Structure',
  'field_house', 0xa05840, { windowRows: 1 });
group('East Area Locker Room|Lasch Football Building|Jeffrey Field Men\'s Team Building|Jeffrey Field Women\'s Team Building|Sarni Tennis Facility|Lubrano Park|Nittany Lion Softball Park',
  'commons', 0x8e4635, { bay: 3.8 });
group('West Campus Steam Plant|East Campus Heating Plant', 'pier_lab', 0x834939, { windowRows: 2, winH: 5.2, winW: 1.95 });

// Smaller buildings use the same material families as the nearest campus
// counterparts. These are typological estimates, not individual surveys.
group('Pollock Building|Telecommunications Building|Oak Building|Calorimeter Building|College Heights Elementary|Elliott Building|300 Building|Rider House Building|Rider Building|Administration A|The Learning Factory|Visual Arts Ceramics Studio',
  'midcentury_plain', 0x974e3d, { bay: 3.58, winW: 1.82, winH: 1.74 });
group('Bennett Family Center|The Child Care Center at Hort Woods|Centre County Visitors Bureau|O. Richard Bundy Blue Band Building|Center for Sustainibility|Jeffrey Field Soccer Complex|Field Hockey Stadium|West Campus Simplex|Sweet Tooth Bakery',
  'commons', 0x95503f, { bay: 3.48, winW: 2.21 });
group('Butler Building (Farm 13)|Processing (P-6)|Farm Service Building (Farm 3)|Quonset Hut I',
  'field_house', 0xaaa499, { windowRows: 1, sill: 1.6 });
group('Turfgrass Museum|Arboretum Overlook Pavilion|Blue Band Building Restroom Building|Pool Office Building|Timing Stand|Blue Band Tower|Birdhouse|Shake Smart|Halal Cart|Limestone Cave',
  'utility', 0xaca291, { windowRows: 1, winW: 1.12 });
group('Fleet Operations Facilities|Police Command Post|HazMat Building|Lion Surplus|Lion\'s Pantry|Garfield Water Tunnel|Supplemental Mail Room|Compressed Natural Gas Building|Coal Slurry Preparation Facility',
  'utility', 0xa69586, { winW: 1.64, bay: 4.8 });

const service: Design = { id: 'utility', wall: 0xb2a796, bay: 6.2, winW: 1.28, winH: 1.04 };
const barn: Design = { id: 'field_house', wall: 0xc9bdaa, windowRows: 1, bay: 4.25, winH: 1.15, sill: 1.25 };
const research: Design = { id: 'midcentury_plain', wall: 0x964d3c, bay: 3.8, winW: 2.3 };
const cottage: Design = { id: 'residential', wall: 0xd5c5ad, winW: 1.12, bay: 3.1 };
const smallHall: Design = { id: 'midcentury_plain', wall: 0xa15443, bay: 3.55, winW: 1.88 };
const glasshouse: Design = { id: 'greenhouse' };

// OPP building polygons overlapping unnamed OSM outlines at the service
// yards, farms, athletic fields and treatment plant.
const serviceIds = new Set([
  'w249794090', 'w249794094', 'w260652086', 'w260652454', 'w260652905', 'w260652907', 'w260658504',
  'w260658506', 'w289656862', 'w289828841', 'w290775675', 'w291671482', 'w291671483', 'w291671484',
  'w292617617', 'w431079369', 'w431079373', 'w431092411', 'w433302808', 'w444985700', 'w444985701',
  'w966530509', 'w1524139779', 'w1524139781', 'w1524139783', 'w1524139784', 'w1524139785', 'w1524139786',
]);
const southAnnexes = new Set(['w261002826', 'w261002828', 'w261002830', 'w261002833', 'w430391740']);

export function campusDesign(b: WorldBuilding): Design | undefined {
  const name = b.name ?? '';
  const exact = designs.get(name);
  if (exact) return exact;
  if (b.building === 'apartments') return b.levels === 1 ? { ...apartments, windowRows: 1 } : apartments;
  if (southAnnexes.has(b.id)) return smallHall;
  if (serviceIds.has(b.id)) return service;
  if (b.id === 'w344089801' || b.id === 'w344089803') return designs.get('Nittany Lion Softball Park');
  if (b.id === 'w292616989') return barn;
  if (b.id === 'w966530510') return glasshouse;
  if (b.building === 'greenhouse' || /Greenhouse|Gothic I|Headhouse/.test(name) || b.id === 'w310424667') return glasshouse;
  if (/Barn|Free Stall|Swine|Heifer|Milking|Pullet|Meatbird|Breeder|Cage Layer|Tie Stall|Feed Center|Pole Building/.test(name) || b.id === 'w966530507') return barn;
  if (b.building === 'house' || /Cottage|House$|Residence$|Solar Home|Former Fraternity/.test(name)) return cottage;
  if (/Storage|Warehouse|Services|Equipment|Pump|Mechanical|Heating|Chiller|Chilled Water|Physical Plant|Shed|Garage|Depot|Shop|Waste|Renovation|Utility|Utilities|Maintenance|Substation|Plant$|General Stores|Laundry|Distribution|Water Treatment|Compressor|Support|Salvage|Steel Building|Sewage|Chemical Accumulation|Feed|Cellar|Data Center/.test(name)
    || ['industrial', 'shed', 'warehouse', 'service', 'garage'].includes(b.building ?? '')) return service;
  if (/Research|Laboratory|Lab\b|Academic|Smith Building|Environment|Science|Computer Building|Reactor|Transportation/.test(name)) return research;
  return undefined;
}
