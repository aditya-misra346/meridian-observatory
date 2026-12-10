import { geoInterpolate } from 'd3-geo';
import { CABLE_BY_ID, SUBSEA_CABLES } from '../data/cables';
import { CHOKEPOINT_BY_ID } from '../data/chokepoints';
import { FAULT_EVENTS } from '../data/faults';
import { EXCHANGE_HUBS, STATION_BY_ID } from '../data/stations';
import type {
  CableStatus,
  ChokepointId,
  FiberProfileId,
  OwnerFilter,
  SubseaCable,
} from '../data/types';

export const SPEED_OF_LIGHT_VACUUM_KM_S = 299_792.458;
export const SILICA_REFRACTIVE_INDEX = 1.468;
export const SPEED_OF_LIGHT_FIBER_KM_S =
  SPEED_OF_LIGHT_VACUUM_KM_S / SILICA_REFRACTIVE_INDEX;

export const OPERATIONAL_OVERHEAD_FACTOR = 1.12;
export const OPERATIONAL_FIXED_OVERHEAD_MS = 1.8;

export interface FiberProfileSpec {
  id: FiberProfileId;
  shortLabel: string;
  name: string;
  refractiveIndex: number;
  speedKmS: number;
}

export const FIBER_PROFILES: Record<FiberProfileId, FiberProfileSpec> = {
  G654E: {
    id: 'G654E',
    shortLabel: 'G.654.E',
    name: 'ITU-T G.654.E Ultra-Low-Loss Silica',
    refractiveIndex: 1.468,
    speedKmS: SPEED_OF_LIGHT_VACUUM_KM_S / 1.468,
  },
  G652D: {
    id: 'G652D',
    shortLabel: 'G.652.D',
    name: 'Standard SMF-28 G.652.D Silica',
    refractiveIndex: 1.4677,
    speedKmS: SPEED_OF_LIGHT_VACUUM_KM_S / 1.4677,
  },
  HOLLOW_CORE: {
    id: 'HOLLOW_CORE',
    shortLabel: 'HCF',
    name: 'Hollow-Core Fiber (Experimental)',
    refractiveIndex: 1.0003,
    speedKmS: SPEED_OF_LIGHT_VACUUM_KM_S / 1.0003,
  },
};

export interface OpticalPathOptions {
  avoidFaulted?: boolean;
  includePlanned?: boolean;
  fiberProfile?: FiberProfileId;
  chokepointId?: ChokepointId | null;
  excludeCableIds?: string[];
  excludeEdgeIds?: string[];
}

export type DiversityGrade =
  | 'TIER-1 DISJOINT'
  | 'PARTIAL DIVERSITY'
  | 'SINGLE-CORRIDOR RISK';

export interface DiversePathsResult {
  paths: OpticalPathResult[];
  diversityGrade: DiversityGrade;
  sharedTransitStations: string[];
  backupPenaltyMs: number | null;
}

export interface CableRiskProfile {
  shallowShelfPct: number;
  slopePct: number;
  abyssalPct: number;
  historicalFaultCount: number;
  activeFaultCount: number;
  riskLevel: 'LOW' | 'MODERATE' | 'ELEVATED';
}

export interface OpticalHop {
  fromStationId: string;
  toStationId: string;
  cableId: string | null;
  label: string;
  segmentType: 'SUBSEA' | 'TERRESTRIAL';
  distanceKm: number;
  fiberRttMs: number;
  waypoints: [number, number][];
  cableStatus?: CableStatus;
  isFaultedSegment: boolean;
}

export interface OpticalPathResult {
  originId: string;
  destinationId: string;
  fiberProfile: FiberProfileSpec;
  totalDistanceKm: number;
  subseaDistanceKm: number;
  terrestrialDistanceKm: number;
  greatCircleKm: number;
  tortuosityRatio: number;
  greatCircleWaypoints: [number, number][];
  vacuumRttMs: number;
  fiberRttMs: number;
  operationalRttMs: number;
  hops: OpticalHop[];
  highlightedCableIds: string[];
  transitStationIds: string[];
  routeWaypoints: [number, number][][];
  containsFaultedSegment: boolean;
}

export interface CableLinkBudget {
  oneWayFiberMs: number;
  dataInFlightTb: number;
  estimatedRepeaters: number;
  passiveGlassLossDb: number;
  estimatedPfeKv: number;
  perPairTbps: number;
}

export interface ChokepointCorridorImpact {
  label: string;
  originId: string;
  destinationId: string;
  baselineMs: number;
  outageMs: number | null; // null if isolated
  deltaMs: number | null;
}

export interface ChokepointImpactReport {
  chokepointId: ChokepointId;
  affectedCableIds: string[];
  affectedCableNames: string[];
  severedCapacityTbps: number;
  totalReroutedPairs: number;
  totalIsolatedPairs: number;
  corridorImpacts: ChokepointCorridorImpact[];
}

export interface TimelineYearStats {
  year: number;
  commissionedCount: number;
  totalCount: number;
  cumulativeCapacityTbps: number;
  cumulativeLengthKm: number;
}

interface GraphEdge {
  id: string;
  from: string;
  to: string;
  cableId: string | null;
  label: string;
  segmentType: 'SUBSEA' | 'TERRESTRIAL';
  distanceKm: number;
  waypoints: [number, number][];
  cableStatus?: CableStatus;
  isFaultedSegment: boolean;
}

const EARTH_RADIUS_KM = 6371.0088;

export function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);

  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function polylineDistanceKm(points: [number, number][]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a && b) total += haversineKm(a, b);
  }
  return total;
}

function findNearestWaypointIndex(
  waypoints: [number, number][],
  target: [number, number]
): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    if (!wp) continue;
    const d = haversineKm(wp, target);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function minDistancePointToPolylineKm(
  pt: [number, number],
  waypoints: [number, number][]
): number {
  let best = Infinity;
  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    if (wp) {
      const d = haversineKm(pt, wp);
      if (d < best) best = d;
    }
    const next = waypoints[i + 1];
    if (wp && next) {
      const interp = geoInterpolate(wp, next);
      for (const t of [0.25, 0.5, 0.75]) {
        const dm = haversineKm(pt, interp(t));
        if (dm < best) best = dm;
      }
    }
  }
  return best;
}

const TERRESTRIAL_INTERCONNECTS: Array<{
  a: string;
  b: string;
  distanceKm: number;
  label: string;
  segmentType?: 'TERRESTRIAL' | 'SUBSEA';
  via?: [number, number][];
}> = [
  { a: 'nyc', b: 'vbh', distanceKm: 565, label: 'US East Coast Terrestrial Fiber' },
  { a: 'nyc', b: 'lyn', distanceKm: 345, label: 'Northeast Corridor Metro Fiber' },
  { a: 'nyc', b: 'lax', distanceKm: 4520, label: 'US Transcontinental Fiber Backbone', via: [[-95.0, 39.2]] },
  { a: 'lax', b: 'bdo', distanceKm: 1295, label: 'Pacific Coast Terrestrial Backbone' },
  { a: 'vbh', b: 'mia', distanceKm: 1480, label: 'US Southeast Coastal Fiber' },
  { a: 'nyc', b: 'mia', distanceKm: 2040, label: 'I-95 Optical Express Backbone' },
  {
    a: 'mia',
    b: 'for',
    distanceKm: 6350,
    label: 'Monet / Americas-II Atlantic Express',
    segmentType: 'SUBSEA',
    via: [
      [-72.0, 22.0],
      [-58.0, 15.0],
      [-46.5, 4.5],
    ],
  },

  { a: 'lon', b: 'bud', distanceKm: 358, label: 'UK South-West Terrestrial Backhaul' },
  { a: 'lon', b: 'fra', distanceKm: 775, label: 'Channel Tunnel — Frankfurt Backbone' },
  { a: 'lon', b: 'cph', distanceKm: 980, label: 'North Sea — Jutland Express', segmentType: 'SUBSEA', via: [[3.8, 53.8]] },
  { a: 'fra', b: 'cph', distanceKm: 745, label: 'Hamburg–Jutland Optical Corridor' },
  { a: 'lon', b: 'mrs', distanceKm: 1185, label: 'Paris–Lyon–Marseille Express Fiber' },
  { a: 'fra', b: 'mrs', distanceKm: 940, label: 'Rhine–Rhône Optical Corridor' },
  { a: 'fra', b: 'goa', distanceKm: 815, label: 'Gotthard Trans-Alpine Fiber' },
  { a: 'fra', b: 'shr', distanceKm: 1120, label: 'Frankfurt–Paris–Vendée Backhaul' },
  { a: 'fra', b: 'lpo', distanceKm: 1210, label: 'Frankfurt–Bordeaux Optical Trunk' },
  { a: 'fra', b: 'bio', distanceKm: 1460, label: 'Western Europe Terrestrial Ring' },
  { a: 'mrs', b: 'lpo', distanceKm: 645, label: 'Southern France Optical Corridor' },
  { a: 'mrs', b: 'bio', distanceKm: 740, label: 'Pyrenees–Marseille Express Fiber' },
  { a: 'bio', b: 'lpo', distanceKm: 235, label: 'Bay of Biscay Coastal Fiber' },
  { a: 'bio', b: 'shr', distanceKm: 410, label: 'Atlantic France Coastal Fiber' },
  { a: 'bio', b: 'lis', distanceKm: 885, label: 'Iberian Terrestrial Backbone' },
  { a: 'lis', b: 'sie', distanceKm: 155, label: 'Alentejo Coastal Interconnect' },
  { a: 'mrs', b: 'goa', distanceKm: 390, label: 'Ligurian Coastal Optical Link' },

  { a: 'sao', b: 'for', distanceKm: 2860, label: 'Brazil East Coast Optical Backbone', via: [[-40.5, -14.2]] },
  { a: 'sao', b: 'vap', distanceKm: 3140, label: 'Trans-Andean Optical Corridor', via: [[-58.4, -34.6]] },

  { a: 'tyo', b: 'shm', distanceKm: 365, label: 'Tokaido Terrestrial Ring' },
  {
    a: 'sin',
    b: 'mnl',
    distanceKm: 2680,
    label: 'SJC / APG South China Sea Express',
    segmentType: 'SUBSEA',
    via: [
      [106.2, 4.5],
      [112.5, 9.8],
      [117.8, 13.6],
    ],
  },
  {
    a: 'sin',
    b: 'tpe',
    distanceKm: 3480,
    label: 'APG / SJC Regional Subsea Trunk',
    segmentType: 'SUBSEA',
    via: [
      [106.5, 5.2],
      [113.2, 13.5],
      [118.4, 20.5],
    ],
  },
  {
    a: 'tpe',
    b: 'tyo',
    distanceKm: 2290,
    label: 'FASTER Taiwan Extension',
    segmentType: 'SUBSEA',
    via: [
      [126.8, 27.6],
      [133.5, 31.8],
    ],
  },
  {
    a: 'sin',
    b: 'syd',
    distanceKm: 7520,
    label: 'INDIGO West / Central Express',
    segmentType: 'SUBSEA',
    via: [
      [105.6, -4.5],
      [111.5, -18.2],
      [115.6, -32.0],
      [133.0, -35.8],
    ],
  },
  {
    a: 'per',
    b: 'syd',
    distanceKm: 3940,
    label: 'Trans-Australian Optical Backbone',
    via: [[134.5, -31.8]],
  },
  {
    a: 'sin',
    b: 'per',
    distanceKm: 4650,
    label: 'INDIGO West Indian Ocean Trunk',
    segmentType: 'SUBSEA',
    via: [
      [105.4, -5.8],
      [110.2, -19.5],
    ],
  },
  {
    a: 'lad',
    b: 'cpt',
    distanceKm: 3180,
    label: 'WACS Southern Atlantic Express',
    segmentType: 'SUBSEA',
    via: [
      [11.5, -18.2],
      [14.2, -26.5],
    ],
  },
  {
    a: 'lad',
    b: 'los',
    distanceKm: 2350,
    label: 'WACS Gulf of Guinea Coastal Link',
    segmentType: 'SUBSEA',
    via: [[7.8, -1.5]],
  },
  {
    a: 'icn',
    b: 'tyo',
    distanceKm: 1240,
    label: 'KJCN Korea Strait Express',
    segmentType: 'SUBSEA',
    via: [[133.4, 34.4]],
  },
];

let cachedGraph: Map<string, GraphEdge[]> | null = null;
const BU_NODE_LABELS = new Map<string, string>();

export function getNodeDisplayName(nodeId: string): string {
  const st = STATION_BY_ID.get(nodeId);
  if (st) return st.city;
  return BU_NODE_LABELS.get(nodeId) ?? nodeId;
}

export function isBranchingUnitNode(nodeId: string): boolean {
  return nodeId.startsWith('bu:');
}

function getOpticalGraph(): Map<string, GraphEdge[]> {
  if (cachedGraph) return cachedGraph;

  const graph = new Map<string, GraphEdge[]>();
  const allUndirectedEdges: Array<{ forward: GraphEdge; reverse: GraphEdge }> = [];
  let edgeSeq = 0;

  const addEdge = (
    from: string,
    to: string,
    spec: Omit<GraphEdge, 'id' | 'from' | 'to' | 'isFaultedSegment'>
  ) => {
    edgeSeq += 1;
    const baseId = `e-${edgeSeq}`;
    const forward: GraphEdge = {
      ...spec,
      id: `${baseId}-f`,
      from,
      to,
      isFaultedSegment: false,
    };
    const reverse: GraphEdge = {
      ...spec,
      id: `${baseId}-r`,
      from: to,
      to: from,
      waypoints: [...spec.waypoints].reverse(),
      isFaultedSegment: false,
    };

    const fromList = graph.get(from) ?? [];
    fromList.push(forward);
    graph.set(from, fromList);

    const toList = graph.get(to) ?? [];
    toList.push(reverse);
    graph.set(to, toList);

    allUndirectedEdges.push({ forward, reverse });
  };

  for (const cable of SUBSEA_CABLES) {
    const branchTotalRaw = (cable.branches ?? []).reduce(
      (sum, br) => sum + polylineDistanceKm(br.waypoints),
      0
    );
    const rawTotal = Math.max(polylineDistanceKm(cable.waypoints) + branchTotalRaw, 1);
    const scaleFactor = Math.min(Math.max(cable.lengthKm / rawTotal, 0.94), 1.28);

    const trunkAnchors: Array<{
      nodeId: string;
      coords: [number, number];
      wpIdx: number;
    }> = [];

    for (const stId of cable.landingStationIds) {
      const st = STATION_BY_ID.get(stId);
      if (!st) continue;
      trunkAnchors.push({
        nodeId: stId,
        coords: st.coordinates,
        wpIdx: findNearestWaypointIndex(cable.waypoints, st.coordinates),
      });
    }

    for (const br of cable.branches ?? []) {
      const buId = `bu:${br.id}`;
      BU_NODE_LABELS.set(buId, `${cable.name} Offshore BU`);
      trunkAnchors.push({
        nodeId: buId,
        coords: br.branchingUnitCoords,
        wpIdx: findNearestWaypointIndex(cable.waypoints, br.branchingUnitCoords),
      });
    }

    trunkAnchors.sort((a, b) => a.wpIdx - b.wpIdx);

    for (let i = 0; i < trunkAnchors.length - 1; i++) {
      const curr = trunkAnchors[i];
      const next = trunkAnchors[i + 1];
      if (!curr || !next || curr.nodeId === next.nodeId) continue;

      const slice = cable.waypoints.slice(curr.wpIdx, next.wpIdx + 1);
      const anchored: [number, number][] =
        slice.length >= 2
          ? [curr.coords, ...slice.slice(1, -1), next.coords]
          : [curr.coords, next.coords];

      const distanceKm = Math.max(
        25,
        Math.round(polylineDistanceKm(anchored) * scaleFactor)
      );

      addEdge(curr.nodeId, next.nodeId, {
        cableId: cable.id,
        label: cable.name,
        segmentType: 'SUBSEA',
        distanceKm,
        waypoints: anchored,
        cableStatus: cable.status,
      });
    }

    for (const br of cable.branches ?? []) {
      const buId = `bu:${br.id}`;
      const branchAnchors: Array<{
        nodeId: string;
        coords: [number, number];
        wpIdx: number;
      }> = [{ nodeId: buId, coords: br.branchingUnitCoords, wpIdx: 0 }];

      for (const stId of br.landingStationIds) {
        const st = STATION_BY_ID.get(stId);
        if (!st) continue;
        branchAnchors.push({
          nodeId: stId,
          coords: st.coordinates,
          wpIdx: findNearestWaypointIndex(br.waypoints, st.coordinates),
        });
      }

      branchAnchors.sort((a, b) => a.wpIdx - b.wpIdx);

      for (let i = 0; i < branchAnchors.length - 1; i++) {
        const curr = branchAnchors[i];
        const next = branchAnchors[i + 1];
        if (!curr || !next || curr.nodeId === next.nodeId) continue;

        const slice = br.waypoints.slice(curr.wpIdx, next.wpIdx + 1);
        const anchored: [number, number][] =
          slice.length >= 2
            ? [curr.coords, ...slice.slice(1, -1), next.coords]
            : [curr.coords, next.coords];

        const distanceKm = Math.max(
          25,
          Math.round(polylineDistanceKm(anchored) * scaleFactor)
        );

        addEdge(curr.nodeId, next.nodeId, {
          cableId: cable.id,
          label: br.name,
          segmentType: 'SUBSEA',
          distanceKm,
          waypoints: anchored,
          cableStatus: cable.status,
        });
      }
    }
  }

  for (const link of TERRESTRIAL_INTERCONNECTS) {
    const stA = STATION_BY_ID.get(link.a);
    const stB = STATION_BY_ID.get(link.b);
    if (!stA || !stB) continue;

    addEdge(link.a, link.b, {
      cableId: null,
      label: link.label,
      segmentType: link.segmentType ?? 'TERRESTRIAL',
      distanceKm: link.distanceKm,
      waypoints: [stA.coordinates, ...(link.via ?? []), stB.coordinates],
    });
  }

  const activeFaults = FAULT_EVENTS.filter((f) => f.status !== 'REPAIRED');
  for (const fault of activeFaults) {
    let bestPair: (typeof allUndirectedEdges)[number] | null = null;
    let bestDist = Infinity;

    for (const pair of allUndirectedEdges) {
      if (pair.forward.cableId !== fault.cableId) continue;
      const d = minDistancePointToPolylineKm(fault.coordinates, pair.forward.waypoints);
      if (d < bestDist) {
        bestDist = d;
        bestPair = pair;
      }
    }

    if (bestPair) {
      bestPair.forward.isFaultedSegment = true;
      bestPair.reverse.isFaultedSegment = true;
    }

    if (fault.cause === 'ANCHOR_DRAG') {
      for (const pair of allUndirectedEdges) {
        if (!pair.forward.cableId || pair.forward.cableStatus === 'PLANNED') continue;
        const d = minDistancePointToPolylineKm(fault.coordinates, pair.forward.waypoints);
        if (d <= 140) {
          pair.forward.isFaultedSegment = true;
          pair.reverse.isFaultedSegment = true;
        }
      }
    }
  }

  cachedGraph = graph;
  return graph;
}

export function calculateVacuumRttMs(distanceKm: number): number {
  return ((2 * distanceKm) / SPEED_OF_LIGHT_VACUUM_KM_S) * 1000;
}

export function calculateFiberRttMs(
  distanceKm: number,
  fiberProfile: FiberProfileId = 'G654E'
): number {
  const speed = FIBER_PROFILES[fiberProfile].speedKmS;
  return ((2 * distanceKm) / speed) * 1000;
}

export function calculateOperationalRttMs(fiberRttMs: number): number {
  return fiberRttMs * OPERATIONAL_OVERHEAD_FACTOR + OPERATIONAL_FIXED_OVERHEAD_MS;
}

/**
 * Compute authentic submarine optical link budget and "Data Physically in Flight" telemetry.
 */
export function computeCableLinkBudget(cable: SubseaCable): CableLinkBudget {
  const oneWayFiberMs = calculateFiberRttMs(cable.lengthKm, 'G654E') * 0.5;
  // Capacity (Tbps) * one-way flight time (s) / 8 bits per byte = Terabytes physically in glass
  const dataInFlightTb = (cable.designCapacityTbps * (oneWayFiberMs / 1000)) / 8;
  const estimatedRepeaters = Math.max(1, Math.floor(cable.lengthKm / 75));
  const passiveGlassLossDb = Math.round(cable.lengthKm * 0.148);
  const estimatedPfeKv = Number(
    Math.min(15.0, Math.max(3.5, 2.2 + (cable.lengthKm / 1000) * 0.85 + cable.fiberPairs * 0.12)).toFixed(1)
  );
  const perPairTbps = Number((cable.designCapacityTbps / Math.max(cable.fiberPairs, 1)).toFixed(1));

  return {
    oneWayFiberMs,
    dataInFlightTb,
    estimatedRepeaters,
    passiveGlassLossDb,
    estimatedPfeKv,
    perPairTbps,
  };
}

function buildGreatCircleArc(
  origin: [number, number],
  destination: [number, number],
  samples = 36
): [number, number][] {
  const interp = geoInterpolate(origin, destination);
  const pts: [number, number][] = [];
  for (let i = 0; i <= samples; i++) {
    pts.push(interp(i / samples));
  }
  return pts;
}

export function computeOpticalPath(
  originId: string,
  destinationId: string,
  options: OpticalPathOptions | boolean = {}
): OpticalPathResult | null {
  if (originId === destinationId) return null;

  const opts: OpticalPathOptions =
    typeof options === 'boolean' ? { avoidFaulted: options } : options;

  const avoidFaulted = opts.avoidFaulted ?? false;
  const includePlanned = opts.includePlanned ?? false;
  const fiberProfileId: FiberProfileId = opts.fiberProfile ?? 'G654E';
  const fiberSpec = FIBER_PROFILES[fiberProfileId];
  const chokepoint = opts.chokepointId ? CHOKEPOINT_BY_ID.get(opts.chokepointId) ?? null : null;
  const excludedCables =
    opts.excludeCableIds && opts.excludeCableIds.length > 0
      ? new Set(opts.excludeCableIds)
      : null;
  const excludedEdges =
    opts.excludeEdgeIds && opts.excludeEdgeIds.length > 0
      ? new Set(opts.excludeEdgeIds)
      : null;

  const graph = getOpticalGraph();
  const originSt = STATION_BY_ID.get(originId);
  const destSt = STATION_BY_ID.get(destinationId);
  if (!originSt || !destSt || !graph.has(originId) || !graph.has(destinationId)) {
    return null;
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, { from: string; edge: GraphEdge }>();
  const visited = new Set<string>();

  dist.set(originId, 0);

  while (true) {
    let current: string | null = null;
    let currentDist = Infinity;

    for (const [nodeId, d] of dist.entries()) {
      if (!visited.has(nodeId) && d < currentDist) {
        currentDist = d;
        current = nodeId;
      }
    }

    if (current === null || current === destinationId) break;
    visited.add(current);

    const neighbors = graph.get(current) ?? [];
    for (const edge of neighbors) {
      if (visited.has(edge.to)) continue;
      if (!includePlanned && edge.cableStatus === 'PLANNED') continue;
      if (avoidFaulted && edge.isFaultedSegment) continue;
      if (excludedCables && edge.cableId && excludedCables.has(edge.cableId)) continue;
      if (excludedEdges && excludedEdges.has(edge.id)) continue;
      if (
        chokepoint &&
        edge.segmentType === 'SUBSEA' &&
        minDistancePointToPolylineKm(chokepoint.coordinates, edge.waypoints) <= chokepoint.radiusKm
      ) {
        continue;
      }

      const alt = currentDist + edge.distanceKm;
      const existing = dist.get(edge.to) ?? Infinity;
      if (alt < existing) {
        dist.set(edge.to, alt);
        prev.set(edge.to, { from: current, edge });
      }
    }
  }

  if (!prev.has(destinationId)) {
    return null;
  }

  const rawSteps: Array<{ from: string; to: string; edge: GraphEdge }> = [];
  let cursor = destinationId;
  const transitStationIds: string[] = [destinationId];

  while (cursor !== originId) {
    const step = prev.get(cursor);
    if (!step) break;
    rawSteps.push({ from: step.from, to: cursor, edge: step.edge });
    if (!isBranchingUnitNode(step.from)) {
      transitStationIds.push(step.from);
    }
    cursor = step.from;
  }

  rawSteps.reverse();
  transitStationIds.reverse();

  const hops: OpticalHop[] = [];
  let i = 0;
  while (i < rawSteps.length) {
    const step = rawSteps[i];
    if (!step) break;

    const fromId = step.from;
    let toId = step.to;
    let totalKm = step.edge.distanceKm;
    let waypoints = [...step.edge.waypoints];
    let label = step.edge.label;
    let isFaulted = step.edge.isFaultedSegment;
    const cableId = step.edge.cableId;
    const segmentType = step.edge.segmentType;
    const cableStatus = step.edge.cableStatus;

    while (
      isBranchingUnitNode(toId) &&
      i + 1 < rawSteps.length &&
      rawSteps[i + 1]?.edge.cableId === cableId
    ) {
      i += 1;
      const nextStep = rawSteps[i];
      if (!nextStep) break;
      toId = nextStep.to;
      totalKm += nextStep.edge.distanceKm;
      waypoints = [...waypoints, ...nextStep.edge.waypoints.slice(1)];
      if (nextStep.edge.isFaultedSegment) isFaulted = true;
      if (nextStep.edge.label.includes('Branch') || nextStep.edge.label.includes('Spur')) {
        label = nextStep.edge.label;
      }
    }

    hops.push({
      fromStationId: fromId,
      toStationId: toId,
      cableId,
      label,
      segmentType,
      distanceKm: totalKm,
      fiberRttMs: calculateFiberRttMs(totalKm, fiberProfileId),
      waypoints,
      cableStatus,
      isFaultedSegment: isFaulted,
    });
    i += 1;
  }

  let totalDistanceKm = 0;
  let subseaDistanceKm = 0;
  let terrestrialDistanceKm = 0;
  let containsFaultedSegment = false;
  const cableIdSet = new Set<string>();
  const routeWaypoints: [number, number][][] = [];

  for (const hop of hops) {
    totalDistanceKm += hop.distanceKm;
    if (hop.segmentType === 'SUBSEA') {
      subseaDistanceKm += hop.distanceKm;
    } else {
      terrestrialDistanceKm += hop.distanceKm;
    }
    if (hop.cableId) cableIdSet.add(hop.cableId);
    if (hop.isFaultedSegment) containsFaultedSegment = true;
    routeWaypoints.push(hop.waypoints);
  }

  const greatCircleKm = Math.max(
    1,
    Math.round(haversineKm(originSt.coordinates, destSt.coordinates))
  );
  const tortuosityRatio = totalDistanceKm / greatCircleKm;
  const vacuumRttMs = calculateVacuumRttMs(totalDistanceKm);
  const fiberRttMs = calculateFiberRttMs(totalDistanceKm, fiberProfileId);
  const operationalRttMs = calculateOperationalRttMs(fiberRttMs);

  return {
    originId,
    destinationId,
    fiberProfile: fiberSpec,
    totalDistanceKm,
    subseaDistanceKm,
    terrestrialDistanceKm,
    greatCircleKm,
    tortuosityRatio,
    greatCircleWaypoints: buildGreatCircleArc(originSt.coordinates, destSt.coordinates),
    vacuumRttMs,
    fiberRttMs,
    operationalRttMs,
    hops,
    highlightedCableIds: Array.from(cableIdSet),
    transitStationIds,
    routeWaypoints,
    containsFaultedSegment,
  };
}

const BENCHMARK_CORRIDORS: Array<{ label: string; originId: string; destinationId: string }> = [
  { label: 'BOM ↔ FRA', originId: 'bom', destinationId: 'fra' },
  { label: 'MRS ↔ SIN', originId: 'mrs', destinationId: 'sin' },
  { label: 'LON ↔ NYC', originId: 'lon', destinationId: 'nyc' },
  { label: 'TYO ↔ LAX', originId: 'tyo', destinationId: 'lax' },
];

/**
 * Compute cumulative commissioned systems, capacity, and subsea fiber length up to a given RFS year.
 */
export function computeTimelineStats(year: number): TimelineYearStats {
  let commissionedCount = 0;
  let cumulativeCapacityTbps = 0;
  let cumulativeLengthKm = 0;

  for (const cable of SUBSEA_CABLES) {
    if (cable.rfsYear <= year) {
      commissionedCount += 1;
      cumulativeCapacityTbps += cable.designCapacityTbps;
      cumulativeLengthKm += cable.lengthKm;
    }
  }

  return {
    year,
    commissionedCount,
    totalCount: SUBSEA_CABLES.length,
    cumulativeCapacityTbps,
    cumulativeLengthKm,
  };
}

/**
 * Evaluate the global resilience impact of severing a strategic maritime chokepoint
 * across all 66 global exchange-hub pairs, surfacing the top 4 most-impacted corridors.
 */
export function computeChokepointImpact(
  chokepointId: ChokepointId,
  includePlanned = false,
  fiberProfile: FiberProfileId = 'G654E'
): ChokepointImpactReport | null {
  const cp = CHOKEPOINT_BY_ID.get(chokepointId);
  if (!cp) return null;

  const affectedSet = new Set<string>();
  for (const cable of SUBSEA_CABLES) {
    if (!includePlanned && cable.status === 'PLANNED') continue;
    const allPolylines = [cable.waypoints, ...(cable.branches ?? []).map((b) => b.waypoints)];
    for (const wp of allPolylines) {
      if (minDistancePointToPolylineKm(cp.coordinates, wp) <= cp.radiusKm) {
        affectedSet.add(cable.id);
        break;
      }
    }
  }

  const affectedCableIds = Array.from(affectedSet);
  const affectedCableNames: string[] = [];
  let severedCapacityTbps = 0;
  for (const id of affectedCableIds) {
    const c = CABLE_BY_ID.get(id);
    if (!c) continue;
    affectedCableNames.push(c.name);
    severedCapacityTbps += c.designCapacityTbps;
  }

  // Scan all 66 exchange-hub pairs to find the highest real-world latency impact corridors
  const impactedPairs: ChokepointCorridorImpact[] = [];
  let totalReroutedPairs = 0;
  let totalIsolatedPairs = 0;

  for (let i = 0; i < EXCHANGE_HUBS.length; i++) {
    for (let j = i + 1; j < EXCHANGE_HUBS.length; j++) {
      const hubA = EXCHANGE_HUBS[i];
      const hubB = EXCHANGE_HUBS[j];
      if (!hubA || !hubB) continue;

      const base = computeOpticalPath(hubA.id, hubB.id, {
        includePlanned,
        fiberProfile,
        avoidFaulted: false,
        chokepointId: null,
      });
      if (!base) continue;

      const out = computeOpticalPath(hubA.id, hubB.id, {
        includePlanned,
        fiberProfile,
        avoidFaulted: false,
        chokepointId,
      });

      if (!out) {
        totalIsolatedPairs += 1;
        impactedPairs.push({
          label: `${hubA.id.toUpperCase()} ↔ ${hubB.id.toUpperCase()}`,
          originId: hubA.id,
          destinationId: hubB.id,
          baselineMs: base.operationalRttMs,
          outageMs: null,
          deltaMs: null,
        });
      } else if (out.totalDistanceKm !== base.totalDistanceKm) {
        totalReroutedPairs += 1;
        impactedPairs.push({
          label: `${hubA.id.toUpperCase()} ↔ ${hubB.id.toUpperCase()}`,
          originId: hubA.id,
          destinationId: hubB.id,
          baselineMs: base.operationalRttMs,
          outageMs: out.operationalRttMs,
          deltaMs: out.operationalRttMs - base.operationalRttMs,
        });
      }
    }
  }

  // Rank isolated corridors first, then largest latency delta descending
  impactedPairs.sort((a, b) => {
    if (a.deltaMs === null && b.deltaMs === null) return 0;
    if (a.deltaMs === null) return -1;
    if (b.deltaMs === null) return 1;
    return b.deltaMs - a.deltaMs;
  });

  const corridorImpacts = impactedPairs.slice(0, 4);

  // Fill with canonical fallback corridors only if fewer than 4 pairs were impacted
  if (corridorImpacts.length < 4) {
    for (const cor of BENCHMARK_CORRIDORS) {
      if (corridorImpacts.length >= 4) break;
      const exists = corridorImpacts.some(
        (x) =>
          (x.originId === cor.originId && x.destinationId === cor.destinationId) ||
          (x.originId === cor.destinationId && x.destinationId === cor.originId)
      );
      if (exists) continue;
      const base = computeOpticalPath(cor.originId, cor.destinationId, {
        includePlanned,
        fiberProfile,
      });
      const out = computeOpticalPath(cor.originId, cor.destinationId, {
        includePlanned,
        fiberProfile,
        chokepointId,
      });
      const baselineMs = base?.operationalRttMs ?? 0;
      const outageMs = out ? out.operationalRttMs : null;
      corridorImpacts.push({
        label: cor.label,
        originId: cor.originId,
        destinationId: cor.destinationId,
        baselineMs,
        outageMs,
        deltaMs: outageMs !== null ? outageMs - baselineMs : null,
      });
    }
  }

  return {
    chokepointId,
    affectedCableIds,
    affectedCableNames,
    severedCapacityTbps,
    totalReroutedPairs,
    totalIsolatedPairs,
    corridorImpacts,
  };
}

/**
 * Compute up to 3 progressively cable-disjoint diversity paths (Primary, Backup, Tertiary)
 * plus a corridor resilience scorecard (Diversity Grade, Shared SPOF Stations, Failover Penalty).
 */
export function computeDiversePaths(
  originId: string,
  destinationId: string,
  options: Omit<OpticalPathOptions, 'excludeCableIds' | 'excludeEdgeIds'> = {}
): DiversePathsResult | null {
  const primary = computeOpticalPath(originId, destinationId, options);
  if (!primary) return null;

  const paths: OpticalPathResult[] = [primary];
  const usedCableIds = new Set<string>(primary.highlightedCableIds);

  const collectSubseaEdgeKeys = (res: OpticalPathResult, out: Set<string>) => {
    const graph = getOpticalGraph();
    for (const hop of res.hops) {
      if (hop.segmentType !== 'SUBSEA') continue;
      const edges = graph.get(hop.fromStationId) ?? [];
      for (const e of edges) {
        if (e.to === hop.toStationId && e.cableId === hop.cableId) {
          out.add(e.id);
        }
      }
      const revEdges = graph.get(hop.toStationId) ?? [];
      for (const e of revEdges) {
        if (e.to === hop.fromStationId && e.cableId === hop.cableId) {
          out.add(e.id);
        }
      }
    }
  };

  const usedEdgeIds = new Set<string>();
  collectSubseaEdgeKeys(primary, usedEdgeIds);

  let strictCableDisjointBackup = false;

  if (usedCableIds.size > 0) {
    // 1. Try strictly cable-disjoint Backup path first
    let backup = computeOpticalPath(originId, destinationId, {
      ...options,
      excludeCableIds: Array.from(usedCableIds),
    });
    if (backup && backup.highlightedCableIds.some((id) => !usedCableIds.has(id))) {
      strictCableDisjointBackup = true;
    } else {
      // 2. Fall back to strictly subsea-segment-disjoint Backup path (zero shared subsea spans)
      backup = computeOpticalPath(originId, destinationId, {
        ...options,
        excludeEdgeIds: Array.from(usedEdgeIds),
      });
    }

    if (backup) {
      paths.push(backup);
      for (const id of backup.highlightedCableIds) usedCableIds.add(id);
      collectSubseaEdgeKeys(backup, usedEdgeIds);

      // 3. Try Tertiary path (cable-disjoint first, then segment-disjoint)
      let tertiary = computeOpticalPath(originId, destinationId, {
        ...options,
        excludeCableIds: Array.from(usedCableIds),
      });
      if (!tertiary || !tertiary.highlightedCableIds.some((id) => !usedCableIds.has(id))) {
        tertiary = computeOpticalPath(originId, destinationId, {
          ...options,
          excludeEdgeIds: Array.from(usedEdgeIds),
        });
      }
      if (tertiary && tertiary.totalDistanceKm !== backup.totalDistanceKm) {
        paths.push(tertiary);
      }
    }
  }

  const backup = paths[1] ?? null;
  const backupPenaltyMs = backup
    ? Number((backup.operationalRttMs - primary.operationalRttMs).toFixed(1))
    : null;

  let sharedTransitStations: string[] = [];
  if (backup) {
    const pMid = new Set(
      primary.transitStationIds.filter((s) => s !== originId && s !== destinationId)
    );
    sharedTransitStations = backup.transitStationIds.filter(
      (s) => s !== originId && s !== destinationId && pMid.has(s)
    );
  }

  let diversityGrade: DiversityGrade = 'SINGLE-CORRIDOR RISK';
  if (backup) {
    diversityGrade =
      strictCableDisjointBackup && sharedTransitStations.length === 0
        ? 'TIER-1 DISJOINT'
        : 'PARTIAL DIVERSITY';
  }

  return {
    paths,
    diversityGrade,
    sharedTransitStations,
    backupPenaltyMs,
  };
}

/**
 * Compute submarine depth-zone vulnerability and fault risk profile for any subsea cable.
 */
export function computeCableRiskProfile(cable: SubseaCable): CableRiskProfile {
  const pts = cable.bathymetry;
  let shallowKm = 0;
  let slopeKm = 0;
  let abyssalKm = 0;
  let totalSpan = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    const span = Math.max(0, b.distanceKm - a.distanceKm);
    if (span <= 0) continue;

    // Subdivide each segment into 10 slices for accurate zone integration
    const slices = 10;
    const sliceKm = span / slices;
    for (let s = 0; s < slices; s++) {
      const t = (s + 0.5) / slices;
      const absDepth = Math.abs(a.depthMeters + (b.depthMeters - a.depthMeters) * t);
      if (absDepth <= 200) shallowKm += sliceKm;
      else if (absDepth <= 3000) slopeKm += sliceKm;
      else abyssalKm += sliceKm;
    }
    totalSpan += span;
  }

  const denom = Math.max(totalSpan, 1);
  const shallowShelfPct = Math.round((shallowKm / denom) * 100);
  const abyssalPct = Math.round((abyssalKm / denom) * 100);
  const slopePct = Math.max(0, 100 - shallowShelfPct - abyssalPct);

  const cableFaults = FAULT_EVENTS.filter((f) => f.cableId === cable.id);
  const historicalFaultCount = cableFaults.length;
  const activeFaultCount = cableFaults.filter((f) => f.status !== 'REPAIRED').length;

  let riskLevel: 'LOW' | 'MODERATE' | 'ELEVATED' = 'LOW';
  if (activeFaultCount > 0 || shallowShelfPct >= 22) {
    riskLevel = 'ELEVATED';
  } else if (historicalFaultCount > 0 || shallowShelfPct >= 10 || cable.maxDepthMeters >= 6000) {
    riskLevel = 'MODERATE';
  }

  return {
    shallowShelfPct,
    slopePct,
    abyssalPct,
    historicalFaultCount,
    activeFaultCount,
    riskLevel,
  };
}

/**
 * Match a subsea cable against hyperscaler or consortium ownership filters.
 */
export function matchesOwnerFilter(cable: SubseaCable, filter: OwnerFilter): boolean {
  if (filter === 'ALL') return true;
  const joined = cable.owners.map((o) => o.toLowerCase());
  const hasHyper = (name: string) => joined.some((o) => o.includes(name));
  if (filter === 'GOOGLE') return hasHyper('google');
  if (filter === 'META') return hasHyper('meta');
  if (filter === 'MICROSOFT') return hasHyper('microsoft');
  if (filter === 'AMAZON') return hasHyper('amazon');
  // CONSORTIA: traditional telecom/neutral consortia without hyperscaler lead
  return (
    !hasHyper('google') &&
    !hasHyper('meta') &&
    !hasHyper('microsoft') &&
    !hasHyper('amazon')
  );
}
