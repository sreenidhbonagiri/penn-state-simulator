export interface Vec2 {
  x: number;
  z: number;
}

/** Closed polygon in the XZ plane. Vertices are ordered; optional holes are courtyards. */
export interface PolygonFootprint {
  id: string;
  vertices: readonly Vec2[];
  holes?: readonly (readonly Vec2[])[];
  /**
   * Building min_height (metres above its own ground). Informational only:
   * raised parts are left out of collision when they are built, and this is
   * relative, so it is never compared against a body's absolute height.
   */
  minHeight?: number;
  /** If set, this solid only collides when the body's feet are below this absolute Y. */
  maxY?: number;
  /** If set, this solid only collides when the body's height is at or above this Y. */
  minY?: number;
  /**
   * An overhang whose underside is `minY` (a cantilever, a bridge soffit): it
   * does not block the follow camera sideways, it caps the camera's height.
   */
  overhead?: boolean;
}

/** False when a height-limited footprint does not apply to a body at `y`. */
export function footprintAppliesAt(fp: PolygonFootprint, y: number | undefined): boolean {
  if (y === undefined) return fp.minY === undefined;
  if (fp.maxY !== undefined && y >= fp.maxY) return false;
  if (fp.minY !== undefined && y < fp.minY) return false;
  return true;
}

export interface CollisionBody {
  position: Vec2;
  radius: number;
  /** Feet height; height-limited footprints are filtered against it. */
  y?: number;
}

export interface CollisionResolveResult {
  position: Vec2;
  collided: boolean;
}

const EPSILON = 1e-8;

export function pointInPolygon(point: Vec2, vertices: readonly Vec2[]): boolean {
  if (vertices.length < 3) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const vi = vertices[i]!;
    const vj = vertices[j]!;
    const intersects =
      vi.z > point.z !== vj.z > point.z &&
      point.x <
        ((vj.x - vi.x) * (point.z - vi.z)) / (vj.z - vi.z + Number.EPSILON) + vi.x;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

/** True when the point is in the solid region (outer minus holes). */
export function pointInSolid(point: Vec2, footprint: PolygonFootprint): boolean {
  if (!pointInPolygon(point, footprint.vertices)) {
    return false;
  }
  for (const hole of footprint.holes ?? []) {
    if (pointInPolygon(point, hole)) {
      return false;
    }
  }
  return true;
}

export function closestPointOnSegment(
  point: Vec2,
  a: Vec2,
  b: Vec2,
): { point: Vec2; distanceSquared: number } {
  const abX = b.x - a.x;
  const abZ = b.z - a.z;
  const lengthSquared = abX * abX + abZ * abZ;
  if (lengthSquared <= EPSILON) {
    const dx = point.x - a.x;
    const dz = point.z - a.z;
    return {
      point: { x: a.x, z: a.z },
      distanceSquared: dx * dx + dz * dz,
    };
  }

  let t = ((point.x - a.x) * abX + (point.z - a.z) * abZ) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  const closest = { x: a.x + abX * t, z: a.z + abZ * t };
  const dx = point.x - closest.x;
  const dz = point.z - closest.z;
  return {
    point: closest,
    distanceSquared: dx * dx + dz * dz,
  };
}

function closestOnRing(
  point: Vec2,
  vertices: readonly Vec2[],
): { point: Vec2; distanceSquared: number } {
  if (vertices.length === 0) {
    return { point: { ...point }, distanceSquared: 0 };
  }
  if (vertices.length === 1) {
    const only = vertices[0]!;
    const dx = point.x - only.x;
    const dz = point.z - only.z;
    return {
      point: { x: only.x, z: only.z },
      distanceSquared: dx * dx + dz * dz,
    };
  }

  let bestPoint = { x: vertices[0]!.x, z: vertices[0]!.z };
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % vertices.length]!;
    const candidate = closestPointOnSegment(point, a, b);
    if (candidate.distanceSquared < bestDistance) {
      bestDistance = candidate.distanceSquared;
      bestPoint = candidate.point;
    }
  }

  return { point: bestPoint, distanceSquared: bestDistance };
}

export function closestPointOnPolygon(
  point: Vec2,
  vertices: readonly Vec2[],
): { point: Vec2; distanceSquared: number } {
  return closestOnRing(point, vertices);
}

export function closestPointOnFootprint(
  point: Vec2,
  footprint: PolygonFootprint,
): { point: Vec2; distanceSquared: number } {
  let best = closestOnRing(point, footprint.vertices);
  for (const hole of footprint.holes ?? []) {
    const candidate = closestOnRing(point, hole);
    if (candidate.distanceSquared < best.distanceSquared) {
      best = candidate;
    }
  }
  return best;
}

/**
 * Push a circle outside a solid footprint (outer minus holes).
 */
export function separateCircleFromPolygon(
  body: CollisionBody,
  footprint: PolygonFootprint,
): CollisionResolveResult {
  const { position, radius } = body;
  const vertices = footprint.vertices;
  if (vertices.length < 3 || radius <= 0) {
    return { position: { ...position }, collided: false };
  }

  const insideSolid = pointInSolid(position, footprint);
  const nearest = closestPointOnFootprint(position, footprint);
  const distance = Math.sqrt(nearest.distanceSquared);

  // Inside a courtyard hole: keep the circle inside the hole (away from solid walls).
  let insideHole: readonly Vec2[] | null = null;
  for (const hole of footprint.holes ?? []) {
    if (pointInPolygon(position, hole)) {
      insideHole = hole;
      break;
    }
  }

  if (insideHole) {
    const holeNearest = closestOnRing(position, insideHole);
    const holeDistance = Math.sqrt(holeNearest.distanceSquared);
    if (holeDistance >= radius - EPSILON) {
      return { position: { ...position }, collided: false };
    }
    let normalX: number;
    let normalZ: number;
    if (holeDistance <= EPSILON) {
      normalX = 1;
      normalZ = 0;
    } else {
      // Push toward hole interior (away from the edge into the courtyard).
      normalX = (position.x - holeNearest.point.x) / holeDistance;
      normalZ = (position.z - holeNearest.point.z) / holeDistance;
    }
    const overlap = radius - holeDistance;
    return {
      position: {
        x: position.x + normalX * overlap,
        z: position.z + normalZ * overlap,
      },
      collided: true,
    };
  }

  if (!insideSolid && distance >= radius - EPSILON) {
    return { position: { ...position }, collided: false };
  }

  let normalX: number;
  let normalZ: number;

  if (insideSolid) {
    // Move through the nearest boundary into free space (outside or courtyard).
    if (distance <= EPSILON) {
      normalX = 1;
      normalZ = 0;
    } else {
      normalX = (nearest.point.x - position.x) / distance;
      normalZ = (nearest.point.z - position.z) / distance;
    }
    return {
      position: {
        x: nearest.point.x + normalX * radius,
        z: nearest.point.z + normalZ * radius,
      },
      collided: true,
    };
  }

  if (distance <= EPSILON) {
    normalX = 1;
    normalZ = 0;
  } else {
    normalX = (position.x - nearest.point.x) / distance;
    normalZ = (position.z - nearest.point.z) / distance;
  }

  const overlap = radius - distance;
  return {
    position: {
      x: position.x + normalX * overlap,
      z: position.z + normalZ * overlap,
    },
    collided: true,
  };
}

export function resolveCircleAgainstFootprints(
  body: CollisionBody,
  footprints: readonly PolygonFootprint[],
  iterations = 4,
): CollisionResolveResult {
  let position = { ...body.position };
  let collided = false;

  for (let iteration = 0; iteration < iterations; iteration++) {
    let moved = false;
    for (const footprint of footprints) {
      if (!footprintAppliesAt(footprint, body.y)) continue;
      const result = separateCircleFromPolygon(
        { position, radius: body.radius },
        footprint,
      );
      if (result.collided) {
        position = result.position;
        collided = true;
        moved = true;
      }
    }
    if (!moved) {
      break;
    }
  }

  return { position, collided };
}

export function moveCircleWithCollisions(
  body: CollisionBody,
  desiredDelta: Vec2,
  footprints: readonly PolygonFootprint[],
  options?: {
    maxStepDistance?: number;
    separationIterations?: number;
  },
): CollisionResolveResult {
  const maxStep = options?.maxStepDistance ?? Math.max(body.radius * 0.5, 0.05);
  const iterations = options?.separationIterations ?? 4;
  const travel = Math.hypot(desiredDelta.x, desiredDelta.z);

  if (travel <= EPSILON) {
    return resolveCircleAgainstFootprints(body, footprints, iterations);
  }

  const steps = Math.max(1, Math.ceil(travel / maxStep));
  let position = { ...body.position };
  let collided = false;

  for (let step = 0; step < steps; step++) {
    position = {
      x: position.x + desiredDelta.x / steps,
      z: position.z + desiredDelta.z / steps,
    };
    const resolved = resolveCircleAgainstFootprints(
      body.y === undefined ? { position, radius: body.radius } : { position, radius: body.radius, y: body.y },
      footprints,
      iterations,
    );
    position = resolved.position;
    collided = collided || resolved.collided;
  }

  return { position, collided };
}

export function rectangleFootprint(
  id: string,
  centerX: number,
  centerZ: number,
  width: number,
  depth: number,
): PolygonFootprint {
  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  return {
    id,
    vertices: [
      { x: centerX - halfW, z: centerZ - halfD },
      { x: centerX + halfW, z: centerZ - halfD },
      { x: centerX + halfW, z: centerZ + halfD },
      { x: centerX - halfW, z: centerZ + halfD },
    ],
  };
}

/** Clamp a circle center into an inclusive axis-aligned playable rectangle. */
export function clampToBounds(
  position: Vec2,
  radius: number,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
): Vec2 {
  return {
    x: Math.min(bounds.maxX - radius, Math.max(bounds.minX + radius, position.x)),
    z: Math.min(bounds.maxZ - radius, Math.max(bounds.minZ + radius, position.z)),
  };
}

export function ringToVec2(ring: number[][]): Vec2[] {
  return ring.map(([x, z]) => ({ x: x!, z: z! }));
}
