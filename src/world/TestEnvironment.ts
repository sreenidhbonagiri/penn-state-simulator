import * as THREE from 'three';
import {
  rectangleFootprint,
  type PolygonFootprint,
} from './Collision';

export interface TestBuildingSpec {
  id: string;
  centerX: number;
  centerZ: number;
  width: number;
  depth: number;
  height: number;
  color: number;
}

export interface TestEnvironmentResult {
  group: THREE.Group;
  footprints: PolygonFootprint[];
  spawn: THREE.Vector3;
}

const BUILDINGS: readonly TestBuildingSpec[] = [
  {
    id: 'north-hall',
    centerX: -8,
    centerZ: -14,
    width: 14,
    depth: 8,
    height: 8,
    color: 0xb7b0a4,
  },
  {
    id: 'east-lab',
    centerX: 12,
    centerZ: -6,
    width: 8,
    depth: 12,
    height: 6,
    color: 0xa8a39a,
  },
  {
    id: 'west-wing',
    centerX: -14,
    centerZ: 4,
    width: 10,
    depth: 7,
    height: 5,
    color: 0xc2bbb0,
  },
  {
    id: 'south-block',
    centerX: 4,
    centerZ: 12,
    width: 12,
    depth: 6,
    height: 7,
    color: 0x9e9890,
  },
  {
    // Non-rectangular footprint to exercise polygon collision early.
    id: 'l-building',
    centerX: 0,
    centerZ: 0,
    width: 0,
    depth: 0,
    height: 5,
    color: 0xb0a99e,
  },
];

/**
 * Temporary outdoor sandbox. One unit = one meter.
 * +X east, +Y up, -Z north.
 */
export function createTestEnvironment(): TestEnvironmentResult {
  const group = new THREE.Group();
  group.name = 'TestEnvironment';
  const footprints: PolygonFootprint[] = [];

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 120),
    new THREE.MeshStandardMaterial({
      color: 0x4f7d4a,
      roughness: 0.95,
      metalness: 0.0,
    }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  const path = new THREE.Mesh(
    new THREE.PlaneGeometry(4, 40),
    new THREE.MeshStandardMaterial({
      color: 0x8a8680,
      roughness: 0.9,
      metalness: 0.0,
    }),
  );
  path.rotation.x = -Math.PI / 2;
  path.position.set(0, 0.01, -2);
  path.receiveShadow = true;
  group.add(path);

  const pathEast = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 3.2),
    new THREE.MeshStandardMaterial({
      color: 0x8a8680,
      roughness: 0.9,
      metalness: 0.0,
    }),
  );
  pathEast.rotation.x = -Math.PI / 2;
  pathEast.position.set(6, 0.012, 0);
  pathEast.receiveShadow = true;
  group.add(pathEast);

  for (const building of BUILDINGS) {
    if (building.id === 'l-building') {
      const lFootprint: PolygonFootprint = {
        id: building.id,
        vertices: [
          { x: -3, z: -3 },
          { x: 3, z: -3 },
          { x: 3, z: -1 },
          { x: -1, z: -1 },
          { x: -1, z: 3 },
          { x: -3, z: 3 },
        ],
      };
      footprints.push(lFootprint);
      group.add(createExtrudedBuilding(lFootprint, building.height, building.color));
      continue;
    }

    const footprint = rectangleFootprint(
      building.id,
      building.centerX,
      building.centerZ,
      building.width,
      building.depth,
    );
    footprints.push(footprint);
    group.add(
      createBoxBuilding(
        building.centerX,
        building.centerZ,
        building.width,
        building.depth,
        building.height,
        building.color,
      ),
    );
  }

  const treePositions: Array<[number, number]> = [
    [-4, -4],
    [6, -16],
    [-18, -8],
    [16, 4],
    [-6, 14],
    [10, 16],
    [-20, 10],
    [18, -12],
  ];
  for (const [x, z] of treePositions) {
    group.add(createTree(x, z));
  }

  return {
    group,
    footprints,
    spawn: new THREE.Vector3(0, 0, 8),
  };
}

function createBoxBuilding(
  centerX: number,
  centerZ: number,
  width: number,
  depth: number,
  height: number,
  color: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.85,
      metalness: 0.05,
    }),
  );
  mesh.position.set(centerX, height * 0.5, centerZ);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createExtrudedBuilding(
  footprint: PolygonFootprint,
  height: number,
  color: number,
): THREE.Mesh {
  const shape = new THREE.Shape();
  const [first, ...rest] = footprint.vertices;
  if (!first) {
    return new THREE.Mesh();
  }
  shape.moveTo(first.x, -first.z);
  for (const vertex of rest) {
    shape.lineTo(vertex.x, -vertex.z);
  }
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, 0);

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.85,
      metalness: 0.05,
    }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createTree(x: number, z: number): THREE.Group {
  const tree = new THREE.Group();
  tree.position.set(x, 0, z);

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.2, 1.2, 6),
    new THREE.MeshStandardMaterial({ color: 0x6b4f2a, roughness: 0.9 }),
  );
  trunk.position.y = 0.6;
  trunk.castShadow = true;
  tree.add(trunk);

  const foliage = new THREE.Mesh(
    new THREE.SphereGeometry(1.1, 10, 10),
    new THREE.MeshStandardMaterial({ color: 0x3f6b3a, roughness: 0.85 }),
  );
  foliage.position.y = 2.0;
  foliage.castShadow = true;
  tree.add(foliage);

  return tree;
}
