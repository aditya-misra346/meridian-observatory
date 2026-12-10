import { geoNaturalEarth1, geoInterpolate, type GeoProjection } from 'd3-geo';

export interface CameraTransform {
  k: number;  // Zoom scale [1.0, 8.0]
  tx: number; // Screen-space X translation
  ty: number; // Screen-space Y translation
}

export const MIN_ZOOM = 1.0;
export const MAX_ZOOM = 8.0;

export const INITIAL_TRANSFORM: CameraTransform = {
  k: 1.0,
  tx: 0,
  ty: 0,
};

/**
 * Create a Natural Earth 1 projection fitted tightly to the viewport dimensions.
 * Natural Earth balances ocean area and continental proportions with low polar distortion.
 */
export function createBaseProjection(width: number, height: number): GeoProjection {
  const safeW = Math.max(width, 320);
  const safeH = Math.max(height, 240);
  const padX = Math.round(safeW * 0.025);
  const padY = Math.round(safeH * 0.045);

  return geoNaturalEarth1().fitExtent(
    [
      [padX, padY],
      [safeW - padX, safeH - padY],
    ],
    { type: 'Sphere' }
  );
}

/**
 * Clamp camera scale and translation so the globe remains reachable in the viewport.
 */
export function clampTransform(
  transform: CameraTransform,
  width: number,
  height: number
): CameraTransform {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, transform.k));
  if (k <= 1.0001) {
    return { k: 1, tx: 0, ty: 0 };
  }

  const marginX = width * 0.15;
  const marginY = height * 0.15;
  const minTx = width * (1 - k) - marginX;
  const maxTx = marginX;
  const minTy = height * (1 - k) - marginY;
  const maxTy = marginY;

  return {
    k,
    tx: Math.min(maxTx, Math.max(minTx, transform.tx)),
    ty: Math.min(maxTy, Math.max(minTy, transform.ty)),
  };
}

/**
 * Zoom around a specific screen-space focal point (mouse cursor or pinch midpoint).
 */
export function zoomAtPoint(
  current: CameraTransform,
  nextK: number,
  focalX: number,
  focalY: number,
  width: number,
  height: number
): CameraTransform {
  const clampedK = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextK));
  const worldX = (focalX - current.tx) / current.k;
  const worldY = (focalY - current.ty) / current.k;

  const tx = focalX - worldX * clampedK;
  const ty = focalY - worldY * clampedK;

  return clampTransform({ k: clampedK, tx, ty }, width, height);
}

/**
 * Project geographic [lon, lat] into transformed screen [x, y].
 */
export function projectToScreen(
  projection: GeoProjection,
  transform: CameraTransform,
  lonLat: [number, number]
): [number, number] | null {
  const base = projection(lonLat);
  if (!base || !Number.isFinite(base[0]) || !Number.isFinite(base[1])) {
    return null;
  }
  return [base[0] * transform.k + transform.tx, base[1] * transform.k + transform.ty];
}

/**
 * Unproject screen [x, y] back into geographic [lon, lat].
 */
export function screenToGeo(
  projection: GeoProjection,
  transform: CameraTransform,
  screenX: number,
  screenY: number
): [number, number] | null {
  if (!projection.invert) return null;
  const baseX = (screenX - transform.tx) / transform.k;
  const baseY = (screenY - transform.ty) / transform.k;
  const lonLat = projection.invert([baseX, baseY]);
  if (!lonLat) return null;
  const [lon, lat] = lonLat;
  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    lon < -180 ||
    lon > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return null;
  }
  return [lon, lat];
}

/**
 * Compute camera transform centering a specific [lon, lat] coordinate at targetZoom.
 */
export function computeFlyToTransform(
  projection: GeoProjection,
  lonLat: [number, number],
  targetZoom: number,
  width: number,
  height: number
): CameraTransform {
  const base = projection(lonLat);
  if (!base) return INITIAL_TRANSFORM;
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, targetZoom));
  const tx = width * 0.5 - base[0] * k;
  const ty = height * 0.5 - base[1] * k;
  return clampTransform({ k, tx, ty }, width, height);
}

/**
 * Compute a camera transform that frames a set of geographic waypoints comfortably.
 */
export function computeBoundsTransform(
  projection: GeoProjection,
  waypoints: [number, number][],
  width: number,
  height: number,
  paddingFraction = 0.16
): CameraTransform {
  if (waypoints.length === 0) return INITIAL_TRANSFORM;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  // Detect antimeridian-crossing routes (trans-Pacific)
  let crossesAntimeridian = false;
  for (let i = 1; i < waypoints.length; i++) {
    const prev = waypoints[i - 1];
    const curr = waypoints[i];
    if (prev && curr && Math.abs(curr[0] - prev[0]) > 180) {
      crossesAntimeridian = true;
      break;
    }
  }

  if (crossesAntimeridian) {
    // Keep global overview slightly zoomed for clean trans-Pacific visibility
    return INITIAL_TRANSFORM;
  }

  for (const pt of waypoints) {
    const projected = projection(pt);
    if (!projected) continue;
    if (projected[0] < minX) minX = projected[0];
    if (projected[0] > maxX) maxX = projected[0];
    if (projected[1] < minY) minY = projected[1];
    if (projected[1] > maxY) maxY = projected[1];
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    return INITIAL_TRANSFORM;
  }

  const spanX = Math.max(maxX - minX, 40);
  const spanY = Math.max(maxY - minY, 40);
  const availW = width * (1 - paddingFraction * 2);
  const availH = height * (1 - paddingFraction * 2);

  const k = Math.min(4.2, Math.max(1.25, Math.min(availW / spanX, availH / spanY)));
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;

  return clampTransform(
    {
      k,
      tx: width * 0.5 - centerX * k,
      ty: height * 0.5 - centerY * k,
    },
    width,
    height
  );
}

/**
 * Geodesically densify and project geographic waypoints into screen-space polyline chains.
 * Cleanly breaks chains across the ±180° antimeridian so Pacific cables never streak across the map.
 */
export function buildGeodesicChains(
  waypoints: [number, number][],
  subdivisionsPerSegment = 4
): [number, number][][] {
  if (waypoints.length < 2) return [];
  const chains: [number, number][][] = [];
  let currentChain: [number, number][] = [];

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    if (!a || !b) continue;

    const interpolator = geoInterpolate(a, b);
    const steps = Math.max(1, subdivisionsPerSegment);

    for (let s = 0; s <= steps; s++) {
      if (s === 0 && currentChain.length > 0) continue;
      const pt = interpolator(s / steps);
      const prev = currentChain[currentChain.length - 1];
      if (prev && Math.abs(pt[0] - prev[0]) > 90) {
        if (currentChain.length >= 2) {
          chains.push(currentChain);
        }
        currentChain = [pt];
      } else {
        currentChain.push(pt);
      }
    }
  }

  if (currentChain.length >= 2) {
    chains.push(currentChain);
  }

  return chains;
}

/**
 * Project precomputed geodesic chains into screen-space coordinates.
 * Supports vertex stride simplification during mobile touch drag for locked 60fps.
 */
export function projectChainsToScreen(
  projection: GeoProjection,
  transform: CameraTransform,
  chains: [number, number][][],
  viewportWidth: number,
  stride = 1
): [number, number][][] {
  const jumpLimit = viewportWidth * 0.35 * transform.k;
  const projectedChains: [number, number][][] = [];

  for (const chain of chains) {
    let segment: [number, number][] = [];
    const lastIdx = chain.length - 1;

    for (let i = 0; i < chain.length; i++) {
      if (stride > 1 && i !== 0 && i !== lastIdx && i % stride !== 0) {
        continue;
      }
      const geo = chain[i];
      if (!geo) continue;
      const screen = projectToScreen(projection, transform, geo);
      if (!screen) continue;

      const prev = segment[segment.length - 1];
      if (prev && Math.abs(screen[0] - prev[0]) > jumpLimit) {
        if (segment.length >= 2) {
          projectedChains.push(segment);
        }
        segment = [screen];
      } else {
        segment.push(screen);
      }
    }

    if (segment.length >= 2) {
      projectedChains.push(segment);
    }
  }

  return projectedChains;
}

export function formatCoordinates(lonLat: [number, number] | null): string {
  if (!lonLat) return '---.----° -, ---.----° -';
  const [lon, lat] = lonLat;
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lon).toFixed(4)}° ${lonDir}`;
}
