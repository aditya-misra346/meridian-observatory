import { SUBSEA_CABLES } from '../data/cables';
import { STATION_BY_ID } from '../data/stations';
import type { CableStatus } from '../data/types';

// Exact optical propagation constants
export const SPEED_OF_LIGHT_VACUUM_KM_S = 299_792.458;
export const SILICA_REFRACTIVE_INDEX = 1.468; // ITU-T G.654.E single-mode glass core
export const SPEED_OF_LIGHT_FIBER_KM_S =
  SPEED_OF_LIGHT_VACUUM_KM_S / SILICA_REFRACTIVE_INDEX; // ~204,218.296 km/s

export const OPERATIONAL_OVERHEAD_FACTOR = 1.12;
export const OPERATIONAL_FIXED_OVERHEAD_MS = 1.8;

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
}

export interface OpticalPathResult {
  originId: string;
  destinationId: string;
  totalDistanceKm: number;
  subseaDistanceKm: number;
  terrestrialDistanceKm: number;
  vacuumRttMs: number;
  fiberRttMs: number;
  operationalRttMs: number;
  hops: OpticalHop[];
  highlightedCableIds: string[];
  transitStationIds: string[];
  routeWaypoints: [number, number][][];
}

interface GraphEdge {
  to: string;
  cableId: string | null;
  label: string;
  segmentType: 'SUBSEA' | 'TERRESTRIAL';
  distanceKm: number;
  waypoints: [number, number][];
  cableStatus?: CableStatus;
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

function polylineDistanceKm(points: [number, number][]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a && b) {
      total += haversineKm(a, b);
    }
  }
  return total;
}

/**
 * Find the closest waypoint index on a cable for a given station coordinate.
 */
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

/**
 * Realistic terrestrial metro/long-haul fiber interconnects and regional subsea feeders
 * bridging exchange hubs to coastal landing stations.
 */
const TERRESTRIAL_INTERCONNECTS: Array<{
  a: string;
  b: string;
  distanceKm: number;
  label: string;
  segmentType?: 'TERRESTRIAL' | 'SUBSEA';
  via?: [number, number][];
}> = [
  // North America
  { a: 'nyc', b: 'vbh', distanceKm: 565, label: 'US East Coast Terrestrial Fiber' },
  { a: 'nyc', b: 'lyn', distanceKm: 345, label: 'Northeast Corridor Metro Fiber' },
  { a: 'nyc', b: 'lax', distanceKm: 4520, label: 'US Transcontinental Fiber Backbone', via: [[-95.0, 39.2]] },
  { a: 'lax', b: 'bdo', distanceKm: 1295, label: 'Pacific Coast Terrestrial Backbone' },

  // Europe
  { a: 'lon', b: 'bud', distanceKm: 358, label: 'UK South-West Terrestrial Backhaul' },
  { a: 'lon', b: 'fra', distanceKm: 775, label: 'Channel Tunnel — Frankfurt Backbone' },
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

  // South America
  { a: 'sao', b: 'for', distanceKm: 2860, label: 'Brazil East Coast Optical Backbone', via: [[-40.5, -14.2]] },
  { a: 'sao', b: 'vap', distanceKm: 3140, label: 'Trans-Andean Optical Corridor', via: [[-58.4, -34.6]] },

  // East & Southeast Asia interconnects (connecting Singapore hub to Pacific trunks)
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
];

let cachedGraph: Map<string, GraphEdge[]> | null = null;

function addUndirectedEdge(
  graph: Map<string, GraphEdge[]>,
  from: string,
  to: string,
  edge: Omit<GraphEdge, 'to'>
): void {
  const fromList = graph.get(from) ?? [];
  fromList.push({ ...edge, to });
  graph.set(from, fromList);

  const toList = graph.get(to) ?? [];
  toList.push({
    ...edge,
    to: from,
    waypoints: [...edge.waypoints].reverse(),
  });
  graph.set(to, toList);
}

function getOpticalGraph(): Map<string, GraphEdge[]> {
  if (cachedGraph) return cachedGraph;

  const graph = new Map<string, GraphEdge[]>();

  // 1. Add subsea cable edges along ordered landing stations
  for (const cable of SUBSEA_CABLES) {
    const rawTotal = Math.max(polylineDistanceKm(cable.waypoints), 1);
    const scaleFactor = cable.lengthKm / rawTotal;

    // Resolve each landing station's nearest waypoint index on this cable
    const stationIndices = cable.landingStationIds
      .map((stId) => {
        const st = STATION_BY_ID.get(stId);
        if (!st) return null;
        return {
          stationId: stId,
          coords: st.coordinates,
          wpIdx: findNearestWaypointIndex(cable.waypoints, st.coordinates),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.wpIdx - b.wpIdx);

    for (let i = 0; i < stationIndices.length - 1; i++) {
      const curr = stationIndices[i];
      const next = stationIndices[i + 1];
      if (!curr || !next || curr.stationId === next.stationId) continue;

      const slice = cable.waypoints.slice(curr.wpIdx, next.wpIdx + 1);
      const segmentWaypoints: [number, number][] =
        slice.length >= 2 ? slice : [curr.coords, next.coords];

      // Ensure exact endpoint anchoring to landing station coordinates
      const anchored: [number, number][] = [
        curr.coords,
        ...segmentWaypoints.slice(1, -1),
        next.coords,
      ];

      const rawSegDist = polylineDistanceKm(anchored);
      const distanceKm = Math.round(rawSegDist * Math.min(Math.max(scaleFactor, 0.92), 1.25));

      addUndirectedEdge(graph, curr.stationId, next.stationId, {
        cableId: cable.id,
        label: cable.name,
        segmentType: 'SUBSEA',
        distanceKm: Math.max(distanceKm, 25),
        waypoints: anchored,
        cableStatus: cable.status,
      });
    }

    // Add 2Africa eastern Pearl branch (Djibouti -> Salalah -> Mumbai)
    if (cable.id === '2africa') {
      const jib = STATION_BY_ID.get('jib');
      const sll = STATION_BY_ID.get('sll');
      const bom = STATION_BY_ID.get('bom');
      if (jib && sll && bom) {
        addUndirectedEdge(graph, 'jib', 'sll', {
          cableId: cable.id,
          label: '2Africa (PEARLS Branch)',
          segmentType: 'SUBSEA',
          distanceKm: 1480,
          waypoints: [jib.coordinates, [48.2, 13.4], sll.coordinates],
          cableStatus: cable.status,
        });
        addUndirectedEdge(graph, 'sll', 'bom', {
          cableId: cable.id,
          label: '2Africa (PEARLS Branch)',
          segmentType: 'SUBSEA',
          distanceKm: 2150,
          waypoints: [sll.coordinates, [63.5, 17.8], bom.coordinates],
          cableStatus: cable.status,
        });
      }
    }
  }

  // 2. Add terrestrial interconnects & regional subsea feeders
  for (const link of TERRESTRIAL_INTERCONNECTS) {
    const stA = STATION_BY_ID.get(link.a);
    const stB = STATION_BY_ID.get(link.b);
    if (!stA || !stB) continue;

    const waypoints: [number, number][] = [
      stA.coordinates,
      ...(link.via ?? []),
      stB.coordinates,
    ];

    addUndirectedEdge(graph, link.a, link.b, {
      cableId: null,
      label: link.label,
      segmentType: link.segmentType ?? 'TERRESTRIAL',
      distanceKm: link.distanceKm,
      waypoints,
    });
  }

  cachedGraph = graph;
  return graph;
}

export function calculateVacuumRttMs(distanceKm: number): number {
  return ((2 * distanceKm) / SPEED_OF_LIGHT_VACUUM_KM_S) * 1000;
}

export function calculateFiberRttMs(distanceKm: number): number {
  return ((2 * distanceKm) / SPEED_OF_LIGHT_FIBER_KM_S) * 1000;
}

export function calculateOperationalRttMs(fiberRttMs: number): number {
  return fiberRttMs * OPERATIONAL_OVERHEAD_FACTOR + OPERATIONAL_FIXED_OVERHEAD_MS;
}

/**
 * Run Dijkstra's shortest-path algorithm by physical kilometer distance.
 */
export function computeOpticalPath(
  originId: string,
  destinationId: string,
  avoidFaulted = false
): OpticalPathResult | null {
  if (originId === destinationId) return null;

  const graph = getOpticalGraph();
  if (!graph.has(originId) || !graph.has(destinationId)) {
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
      if (avoidFaulted && edge.cableStatus === 'FAULT') continue;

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

  // Reconstruct hop chain
  const hops: OpticalHop[] = [];
  let cursor = destinationId;
  const transitStationIds: string[] = [destinationId];

  while (cursor !== originId) {
    const step = prev.get(cursor);
    if (!step) break;
    const { from, edge } = step;

    hops.push({
      fromStationId: from,
      toStationId: cursor,
      cableId: edge.cableId,
      label: edge.label,
      segmentType: edge.segmentType,
      distanceKm: edge.distanceKm,
      fiberRttMs: calculateFiberRttMs(edge.distanceKm),
      waypoints: edge.waypoints,
      cableStatus: edge.cableStatus,
    });

    transitStationIds.push(from);
    cursor = from;
  }

  hops.reverse();
  transitStationIds.reverse();

  let totalDistanceKm = 0;
  let subseaDistanceKm = 0;
  let terrestrialDistanceKm = 0;
  const cableIdSet = new Set<string>();
  const routeWaypoints: [number, number][][] = [];

  for (const hop of hops) {
    totalDistanceKm += hop.distanceKm;
    if (hop.segmentType === 'SUBSEA') {
      subseaDistanceKm += hop.distanceKm;
    } else {
      terrestrialDistanceKm += hop.distanceKm;
    }
    if (hop.cableId) {
      cableIdSet.add(hop.cableId);
    }
    routeWaypoints.push(hop.waypoints);
  }

  const vacuumRttMs = calculateVacuumRttMs(totalDistanceKm);
  const fiberRttMs = calculateFiberRttMs(totalDistanceKm);
  const operationalRttMs = calculateOperationalRttMs(fiberRttMs);

  return {
    originId,
    destinationId,
    totalDistanceKm,
    subseaDistanceKm,
    terrestrialDistanceKm,
    vacuumRttMs,
    fiberRttMs,
    operationalRttMs,
    hops,
    highlightedCableIds: Array.from(cableIdSet),
    transitStationIds,
    routeWaypoints,
  };
}
