import * as THREE from 'three';
import type { WorldPathLike } from '../../data/WorldData';
import type { StreetFurnitureOptions } from './StreetFurniture';

// Only the campus street network uses the navy blades. Borough signs,
// unnamed drives and service lanes should not inherit the campus design.
const CAMPUS_STREETS = new Set([
  'Allen Road', 'Bigler Road', 'Curtin Road', 'Shortlidge Road', 'Pollock Road', 'McKean Road',
  'Eisenhower Road', 'Fischer Road', 'University Drive', 'North Burrowes Road', 'Mifflin Road',
  'Porter Road', 'Commuter Drive', 'Hastings Road', 'McKee Street', 'West Campus Drive',
  'Stewardship Drive', 'Services Road', 'Tower Road', 'Dairy Complex Road', 'Scholarship Drive',
  'Science Drive', 'Old Coaly Way', 'Steam Drive', 'Homecoming Drive', 'Arboretum Service Road',
]);

type Blade = { name: string; angle: number };
type Post = { x: number; z: number; blades: Blade[] };

export function planStreetSigns(roads: readonly WorldPathLike[], options: StreetFurnitureOptions): Post[] {
  const nodes = new Map<string, Post>();
  for (const road of roads) {
    const name = road.name;
    if (!name || !CAMPUS_STREETS.has(name)) continue;
    const line = road.centerline;
    for (let i = 0; i < line.length; i++) {
      const x = line[i]![0]!, z = line[i]![1]!;
      const key = x + ',' + z;
      let node = nodes.get(key);
      if (!node) {
        node = { x, z, blades: [] };
        nodes.set(key, node);
      }
      if (node.blades.some(b => b.name === name)) continue;
      const a = line[Math.max(0, i - 1)]!, b = line[Math.min(line.length - 1, i + 1)]!;
      node.blades.push({ name, angle: Math.atan2(b[1]! - a[1]!, b[0]! - a[0]!) });
    }
  }
  const posts: Post[] = [];
  for (const node of nodes.values()) {
    if (node.blades.length !== 2) continue;
    const [a, b] = node.blades;
    if (Math.abs(Math.sin(a!.angle - b!.angle)) < 0.65) continue;
    // Search the four verges along the corner bisectors. Keep both the
    // post and the tips of the blades clear of buildings and low decks.
    const start = (a!.angle + b!.angle) / 2;
    search: for (let r = 7; r <= 18; r++) {
      for (let k = 0; k < 4; k++) {
        const t = start + k * Math.PI / 2;
        const x = node.x + Math.cos(t) * r, z = node.z + Math.sin(t) * r;
        if (options.onPavement?.(x, z) || options.blocked(x, z)) continue;
        if (options.located?.some(p => Math.abs(p.x - x) < 1.8 && Math.abs(p.z - z) < 1.8)) continue;
        if (posts.some(p => Math.hypot(p.x - x, p.z - z) < 24)) continue;
        if (node.blades.some(({ angle }) => [-1.2, 1.2].some(s => options.blocked(x + s * Math.cos(angle), z + s * Math.sin(angle))))) continue;
        posts.push({ x, z, blades: node.blades });
        break search;
      }
    }
  }
  return posts;
}

/** Both sides of every blade and every post form one static draw. */
export function streetSigns(posts: Post[], ground: StreetFurnitureOptions['groundAt']) {
  if (!posts.length || typeof document === 'undefined') return;
  const names = [...new Set(posts.flatMap(p => p.blades.map(b => b.name)))];
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = (names.length + 1) * 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#9098a2';
  ctx.fillRect(0, 0, 320, 64);
  for (const name of names) {
    const y = (names.indexOf(name) + 1) * 64;
    ctx.fillStyle = '#194b8b';
    ctx.fillRect(0, y, 320, 64);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 38px Arial, sans-serif';
    const text = name.replace(/ Road$/, ' Rd').replace(/ Drive$/, ' Dr').replace(/ Street$/, ' St');
    ctx.fillText(text.toUpperCase(), 160, y + 45, 294);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0x414954, roughness: 0.73 });
  const pos: number[] = [], uv: number[] = [];
  for (const p of posts) {
    const y = ground(p.x, p.z);
    function panel(angle: number, offset: number, width: number, low: number, high: number, row: number) {
      const c = Math.cos(angle), s = Math.sin(angle);
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const right = k === 1 || k === 2;
        const dx = right ? width / 2 : -width / 2;
        pos.push(p.x + c * dx - s * offset, y + (k < 2 ? low : high), p.z + s * dx + c * offset);
        uv.push(right ? 0.99 : 0.01, 1 - (row + (k < 2 ? 0.93 : 0.07)) / (names.length + 1));
      }
    }
    for (let i = 0; i < 4; i++) panel(i * Math.PI / 2, 0.045, 0.09, -0.08, 3.15, 0);
    p.blades.forEach(({ name, angle }, i) => {
      const bottom = 2.55 + i * 0.44;
      for (const a of [angle, angle + Math.PI]) panel(a, 0.049, 2.14, bottom, bottom + 0.4, names.indexOf(name) + 1);
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'CampusStreetSigns';
  mesh.receiveShadow = true;
  return { mesh, dispose() { geo.dispose(); mat.dispose(); map.dispose(); } };
}
