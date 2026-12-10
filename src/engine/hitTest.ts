export interface ProjectedCableGeometry {
  cableId: string;
  chains: [number, number][][];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ProjectedStationNode {
  stationId: string;
  x: number;
  y: number;
  isExchangeHub: boolean;
}

export interface ProjectedFaultNode {
  faultId: string;
  x: number;
  y: number;
}

/**
 * Compute bounding box for a projected cable geometry to accelerate hit-testing.
 */
export function buildProjectedCableGeometry(
  cableId: string,
  chains: [number, number][][]
): ProjectedCableGeometry {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const chain of chains) {
    for (const pt of chain) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }
  }

  return { cableId, chains, minX, maxX, minY, maxY };
}

/**
 * Squared Euclidean distance from point (px, py) to line segment (ax, ay)-(bx, by).
 */
export function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  if (lenSq < 1e-6) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }

  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;

  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const rx = px - projX;
  const ry = py - projY;
  return rx * rx + ry * ry;
}

/**
 * Hit-test projected active fault pin markers.
 */
export function hitTestFaults(
  px: number,
  py: number,
  faults: ProjectedFaultNode[],
  thresholdPx: number
): string | null {
  const maxDistSq = thresholdPx * thresholdPx;
  let bestId: string | null = null;
  let bestDistSq = maxDistSq;

  for (const flt of faults) {
    const dx = px - flt.x;
    const dy = py - flt.y;
    const distSq = dx * dx + dy * dy;
    if (distSq <= maxDistSq && distSq < bestDistSq) {
      bestDistSq = distSq;
      bestId = flt.faultId;
    }
  }

  return bestId;
}

/**
 * Hit-test projected landing station nodes; prioritizes exchange hubs on ties.
 */
export function hitTestStations(
  px: number,
  py: number,
  stations: ProjectedStationNode[],
  thresholdPx: number
): string | null {
  const maxDistSq = thresholdPx * thresholdPx;
  let bestId: string | null = null;
  let bestDistSq = maxDistSq;

  for (const st of stations) {
    const dx = px - st.x;
    const dy = py - st.y;
    const distSq = dx * dx + dy * dy;
    const bias = st.isExchangeHub ? 0.85 : 1.0;
    if (distSq <= maxDistSq && distSq * bias < bestDistSq) {
      bestDistSq = distSq * bias;
      bestId = st.stationId;
    }
  }

  return bestId;
}

/**
 * Hit-test projected subsea cable polylines using AABB culling + segment distance.
 */
export function hitTestCables(
  px: number,
  py: number,
  cables: ProjectedCableGeometry[],
  thresholdPx: number
): string | null {
  const maxDistSq = thresholdPx * thresholdPx;
  let bestId: string | null = null;
  let bestDistSq = maxDistSq;

  for (const cable of cables) {
    if (
      px < cable.minX - thresholdPx ||
      px > cable.maxX + thresholdPx ||
      py < cable.minY - thresholdPx ||
      py > cable.maxY + thresholdPx
    ) {
      continue;
    }

    for (const chain of cable.chains) {
      for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i];
        const b = chain[i + 1];
        if (!a || !b) continue;
        const distSq = pointToSegmentDistanceSq(px, py, a[0], a[1], b[0], b[1]);
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestId = cable.cableId;
        }
      }
    }
  }

  return bestId;
}
