import {
  geoDistance,
  geoInterpolate,
  geoNaturalEarth1,
  geoOrthographic,
  type GeoProjection,
} from 'd3-geo';
import {
  calculateFiberRttMs,
  calculateVacuumRttMs,
  haversineKm,
} from './opticalPhysics';

export interface CameraTransform {
  k: number;  // Zoom scale [1.0, 8.0] in 2D
  tx: number; // Screen-space X translation
  ty: number; // Screen-space Y translation
}

export interface GlobeState {
  lon: number;  // Center longitude [-180, 180]
  lat: number;  // Center latitude [-75, 75]
  zoom: number; // Zoom scale [1.0, 4.5]
}

export interface ScaleBarSpec {
  widthPx: number;
  labelKm: string;
}

export interface GeodesicMeasurement {
  pointA: [number, number];
  pointB: [number, number];
  distanceKm: number;
  bearingDeg: number;
  vacuumRttMs: number;
  silicaRttMs: number;
  hollowCoreRttMs: number;
  arcPoints: [number, number][];
  tickPoints: [number, number][];
}

export const MIN_ZOOM = 1.0;
export const MAX_ZOOM = 8.0;
export const GLOBE_MIN_ZOOM = 1.0;
export const GLOBE_MAX_ZOOM = 4.5;

export const INITIAL_TRANSFORM: CameraTransform = {
  k: 1.0,
  tx: 0,
  ty: 0,
};

export const INITIAL_GLOBE: GlobeState = {
  lon: 12,
  lat: 18,
  zoom: 1.0,
};

export function normalizeLon(lon: number): number {
  let out = lon;
  while (out > 180) out -= 360;
  while (out < -180) out += 360;
  return out;
}

export function clampGlobeLat(lat: number): number {
  return Math.max(-75, Math.min(75, lat));
}

export function clampGlobeZoom(zoom: number): number {
  return Math.max(GLOBE_MIN_ZOOM, Math.min(GLOBE_MAX_ZOOM, zoom));
}

/**
 * Create a Natural Earth 1 2D projection rotated to continuous centerLon [-180, 180].
 */
export function createBaseProjection(
  width: number,
  height: number,
  centerLon = 0
): GeoProjection {
  const safeW = Math.max(width, 320);
  const safeH = Math.max(height, 240);
  const padX = Math.round(safeW * 0.025);
  const padY = Math.round(safeH * 0.045);

  return geoNaturalEarth1()
    .rotate([-centerLon, 0])
    .fitExtent(
      [
        [padX, padY],
        [safeW - padX, safeH - padY],
      ],
      { type: 'Sphere' }
    );
}

/**
 * Create a true 3D Orthographic spherical projection clipped cleanly at Earth's horizon.
 */
export function createOrthographicProjection(
  width: number,
  height: number,
  globe: GlobeState,
  rightInsetPx = 0
): GeoProjection {
  const visibleW = Math.max(width - rightInsetPx, 240);
  const safeH = Math.max(height, 240);
  const baseRadius = Math.min(visibleW, safeH) * 0.43;

  return geoOrthographic()
    .clipAngle(90)
    .precision(0.35)
    .rotate([-globe.lon, -globe.lat, 0])
    .scale(baseRadius * clampGlobeZoom(globe.zoom))
    .translate([visibleW * 0.5, safeH * 0.5]);
}

/**
 * Exact O(1) hemisphere visibility check for 3D Orthographic globe mode.
 */
export function isPointVisibleOnGlobe(
  lonLat: [number, number],
  globeCenter: [number, number]
): boolean {
  return geoDistance(lonLat, globeCenter) <= Math.PI * 0.5 - 0.008;
}

/**
 * Compute geographic centroid (circular mean lon + mean lat) for smooth 3D globe framing.
 */
export function computeGeoCentroid(waypoints: [number, number][]): [number, number] {
  if (waypoints.length === 0) return [0, 15];
  let sinLon = 0;
  let cosLon = 0;
  let latSum = 0;
  for (const pt of waypoints) {
    const rad = (pt[0] * Math.PI) / 180;
    sinLon += Math.sin(rad);
    cosLon += Math.cos(rad);
    latSum += pt[1];
  }
  const lon =
    Math.hypot(sinLon, cosLon) < 1e-4
      ? 0
      : (Math.atan2(sinLon, cosLon) * 180) / Math.PI;
  const lat = clampGlobeLat(latSum / waypoints.length);
  return [normalizeLon(lon), lat];
}

/**
 * Compute continuous circular-mean longitude for 2D framing without seam splits.
 */
export function computeOptimalCenterLon(waypoints: [number, number][]): number {
  if (waypoints.length === 0) return 0;

  let sinSum = 0;
  let cosSum = 0;
  for (const pt of waypoints) {
    const rad = (pt[0] * Math.PI) / 180;
    sinSum += Math.sin(rad);
    cosSum += Math.cos(rad);
  }

  if (Math.hypot(sinSum, cosSum) < 1e-4) return 0;

  const meanDeg = (Math.atan2(sinSum, cosSum) * 180) / Math.PI;
  if (Math.abs(meanDeg) <= 45) return 0;
  if (Math.abs(meanDeg) >= 135) return 180;
  return Math.round(meanDeg);
}

/**
 * Compute forward spherical bearing azimuth in degrees [0.0, 360.0) from A to B.
 */
export function computeInitialBearingDeg(
  a: [number, number],
  b: [number, number]
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const dLon = toRad(b[0] - a[0]);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/**
 * Compute complete geodesic measurement between two arbitrary coordinates on Earth.
 */
export function buildGeodesicMeasurement(
  pointA: [number, number],
  pointB: [number, number]
): GeodesicMeasurement {
  const distanceKm = Math.max(1, Math.round(haversineKm(pointA, pointB)));
  const bearingDeg = computeInitialBearingDeg(pointA, pointB);
  const interp = geoInterpolate(pointA, pointB);

  const samples = Math.max(24, Math.min(96, Math.ceil(distanceKm / 180)));
  const arcPoints: [number, number][] = [];
  for (let i = 0; i <= samples; i++) {
    arcPoints.push(interp(i / samples));
  }

  // Intermediate 1,000 km ruler ticks
  const tickPoints: [number, number][] = [];
  for (let d = 1000; d < distanceKm - 250; d += 1000) {
    tickPoints.push(interp(d / distanceKm));
  }

  return {
    pointA,
    pointB,
    distanceKm,
    bearingDeg,
    vacuumRttMs: calculateVacuumRttMs(distanceKm),
    silicaRttMs: calculateFiberRttMs(distanceKm, 'G654E'),
    hollowCoreRttMs: calculateFiberRttMs(distanceKm, 'HOLLOW_CORE'),
    arcPoints,
    tickPoints,
  };
}

export function clampTransform(
  transform: CameraTransform,
  width: number,
  height: number
): CameraTransform {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, transform.k));
  if (k <= 1.0001) return { k: 1, tx: 0, ty: 0 };

  const marginX = width * 0.25;
  const marginY = height * 0.2;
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

export function computeFlyToTransform(
  projection: GeoProjection,
  lonLat: [number, number],
  targetZoom: number,
  width: number,
  height: number,
  rightInsetPx = 0
): CameraTransform {
  const base = projection(lonLat);
  if (!base) return INITIAL_TRANSFORM;
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, targetZoom));
  const visibleCenterX = (width - rightInsetPx) * 0.5;
  const tx = visibleCenterX - base[0] * k;
  const ty = height * 0.5 - base[1] * k;
  return clampTransform({ k, tx, ty }, width, height);
}

export function computeBoundsTransform(
  projection: GeoProjection,
  waypoints: [number, number][],
  width: number,
  height: number,
  rightInsetPx = 0,
  paddingFraction = 0.14
): CameraTransform {
  if (waypoints.length === 0) return INITIAL_TRANSFORM;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  let wrapsCurrentSeam = false;
  let prevScreenX: number | null = null;
  for (const pt of waypoints) {
    const projected = projection(pt);
    if (!projected) continue;
    if (prevScreenX !== null && Math.abs(projected[0] - prevScreenX) > width * 0.55) {
      wrapsCurrentSeam = true;
    }
    prevScreenX = projected[0];
    if (projected[0] < minX) minX = projected[0];
    if (projected[0] > maxX) maxX = projected[0];
    if (projected[1] < minY) minY = projected[1];
    if (projected[1] > maxY) maxY = projected[1];
  }

  if (wrapsCurrentSeam || !Number.isFinite(minX) || !Number.isFinite(maxX)) {
    return INITIAL_TRANSFORM;
  }

  const visibleW = Math.max(width - rightInsetPx, 240);
  const spanX = Math.max(maxX - minX, 40);
  const spanY = Math.max(maxY - minY, 40);
  const availW = visibleW * (1 - paddingFraction * 2);
  const availH = height * (1 - paddingFraction * 2);

  const k = Math.min(4.2, Math.max(1.15, Math.min(availW / spanX, availH / spanY)));
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;

  return clampTransform(
    {
      k,
      tx: visibleW * 0.5 - centerX * k,
      ty: height * 0.5 - centerY * k,
    },
    width,
    height
  );
}

export function buildGeodesicChains(
  waypoints: [number, number][],
  subdivisionsPerSegment = 4
): [number, number][][] {
  if (waypoints.length < 2) return [];
  const points: [number, number][] = [];

  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    if (!a || !b) continue;

    const interpolator = geoInterpolate(a, b);
    const steps = Math.max(1, subdivisionsPerSegment);
    for (let s = 0; s <= steps; s++) {
      if (s === 0 && points.length > 0) continue;
      points.push(interpolator(s / steps));
    }
  }

  return points.length >= 2 ? [points] : [];
}

/**
 * Project precomputed geodesic chains into screen-space coordinates.
 * Works cleanly for BOTH 2D flat projections (seam breaking) AND 3D Orthographic globe (horizon culling).
 */
export function projectChainsToScreen(
  projection: GeoProjection,
  transform: CameraTransform,
  chains: [number, number][][],
  viewportWidth: number,
  stride = 1,
  globeCenter?: [number, number] | null
): [number, number][][] {
  const jumpLimit = viewportWidth * 0.34 * transform.k;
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

      if (globeCenter && !isPointVisibleOnGlobe(geo, globeCenter)) {
        if (segment.length >= 2) projectedChains.push(segment);
        segment = [];
        continue;
      }

      const screen = projectToScreen(projection, transform, geo);
      if (!screen) {
        if (segment.length >= 2) projectedChains.push(segment);
        segment = [];
        continue;
      }

      const prev = segment[segment.length - 1];
      if (!globeCenter && prev && Math.abs(screen[0] - prev[0]) > jumpLimit) {
        if (segment.length >= 2) projectedChains.push(segment);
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

export function interpolateCoordAtDistanceKm(
  waypoints: [number, number][],
  distanceKm: number,
  declaredLengthKm: number
): [number, number] | null {
  if (waypoints.length === 0) return null;
  if (waypoints.length === 1) return waypoints[0] ?? null;

  const segLengths: number[] = [];
  let rawTotal = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const len = a && b ? haversineKm(a, b) : 0;
    segLengths.push(len);
    rawTotal += len;
  }

  if (rawTotal <= 0) return waypoints[0] ?? null;

  const ratio = Math.min(1, Math.max(0, distanceKm / Math.max(declaredLengthKm, 1)));
  const targetRaw = ratio * rawTotal;

  let accum = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i] ?? 0;
    if (accum + segLen >= targetRaw || i === segLengths.length - 1) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      if (!a || !b) return a ?? b ?? null;
      const localT = segLen > 0 ? Math.min(1, Math.max(0, (targetRaw - accum) / segLen)) : 0;
      return geoInterpolate(a, b)(localT);
    }
    accum += segLen;
  }

  return waypoints[waypoints.length - 1] ?? null;
}

export function interpolateAlongRoute(
  segments: [number, number][][],
  fraction: number
): [number, number] | null {
  const flat: [number, number][] = [];
  for (const seg of segments) {
    for (let i = 0; i < seg.length; i++) {
      const pt = seg[i];
      if (!pt) continue;
      if (flat.length > 0 && i === 0) {
        const last = flat[flat.length - 1];
        if (last && haversineKm(last, pt) < 5) continue;
      }
      flat.push(pt);
    }
  }
  if (flat.length === 0) return null;
  if (flat.length === 1) return flat[0] ?? null;

  const clamped = Math.min(1, Math.max(0, fraction));
  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < flat.length - 1; i++) {
    const a = flat[i];
    const b = flat[i + 1];
    const d = a && b ? haversineKm(a, b) : 0;
    segLens.push(d);
    total += d;
  }
  if (total <= 0) return flat[0] ?? null;

  const target = clamped * total;
  let accum = 0;
  for (let i = 0; i < segLens.length; i++) {
    const d = segLens[i] ?? 0;
    if (accum + d >= target || i === segLens.length - 1) {
      const a = flat[i];
      const b = flat[i + 1];
      if (!a || !b) return a ?? b ?? null;
      const t = d > 0 ? Math.min(1, Math.max(0, (target - accum) / d)) : 0;
      return geoInterpolate(a, b)(t);
    }
    accum += d;
  }

  return flat[flat.length - 1] ?? null;
}

export function computeScaleBar(
  projection: GeoProjection,
  transform: CameraTransform,
  width: number,
  height: number,
  rightInsetPx = 0
): ScaleBarSpec {
  const cx = Math.max(width - rightInsetPx, 200) * 0.5;
  const cy = height * 0.5;
  const p1 = screenToGeo(projection, transform, cx - 36, cy);
  const p2 = screenToGeo(projection, transform, cx + 36, cy);

  if (!p1 || !p2) {
    return { widthPx: 64, labelKm: '2,000 km' };
  }

  const kmPerPx = Math.max(haversineKm(p1, p2) / 72, 0.5);
  const niceSteps = [100, 200, 250, 500, 1000, 2000, 4000];
  let bestKm = 1000;
  let bestPx = 64;

  for (const stepKm of niceSteps) {
    const px = stepKm / kmPerPx;
    if (px >= 42 && px <= 108) {
      bestKm = stepKm;
      bestPx = px;
      break;
    }
  }

  if (bestPx < 42 || bestPx > 108) {
    bestKm = niceSteps[niceSteps.length - 1] ?? 4000;
    bestPx = Math.min(108, Math.max(42, bestKm / kmPerPx));
  }

  return {
    widthPx: Math.round(bestPx),
    labelKm: `${bestKm.toLocaleString()} km`,
  };
}

export function formatCoordinates(lonLat: [number, number] | null): string {
  if (!lonLat) return '---.----° -, ---.----° -';
  const [lon, lat] = lonLat;
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lon).toFixed(4)}° ${lonDir}`;
}

/**
 * Parse user-entered WGS84 coordinates in decimal ("35.68, 139.69")
 * or cardinal ("35.68N 139.69E", "12.6° N, 43.3° E") formats into [lon, lat].
 */
export function parseCoordinateQuery(raw: string): [number, number] | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 48) return null;

  // Cardinal format: e.g. "12.6° N, 43.3° E" or "35.68N 139.69E"
  const cardinalRe =
    /^(-?\d+(?:\.\d+)?)\s*°?\s*([NSns])\s*[,;\s]+\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EWew])$/;
  const cardMatch = cardinalRe.exec(trimmed);
  if (cardMatch) {
    const rawLat = Number(cardMatch[1]);
    const ns = cardMatch[2]?.toUpperCase();
    const rawLon = Number(cardMatch[3]);
    const ew = cardMatch[4]?.toUpperCase();
    if (!Number.isFinite(rawLat) || !Number.isFinite(rawLon)) return null;
    const lat = ns === 'S' ? -Math.abs(rawLat) : Math.abs(rawLat);
    const lon = ew === 'W' ? -Math.abs(rawLon) : Math.abs(rawLon);
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return [lon, lat];
  }

  // Decimal format: e.g. "35.68, 139.69" or "-33.86 151.21"
  const decimalRe = /^(-?\d+(?:\.\d+)?)\s*[,;\s]+\s*(-?\d+(?:\.\d+)?)$/;
  const decMatch = decimalRe.exec(trimmed);
  if (decMatch) {
    const lat = Number(decMatch[1]);
    const lon = Number(decMatch[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return [lon, lat];
  }

  return null;
}
