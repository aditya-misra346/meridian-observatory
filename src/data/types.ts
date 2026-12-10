export type CableStatus = 'ACTIVE' | 'DEGRADED' | 'FAULT' | 'PLANNED';

export interface BathymetryPoint {
  distanceKm: number;
  depthMeters: number;
  feature?: string;
}

export interface CableBranch {
  id: string;
  name: string;
  branchingUnitCoords: [number, number];
  landingStationIds: string[];
  waypoints: [number, number][];
}

export interface SubseaCable {
  id: string;
  name: string;
  rfsYear: number;
  status: CableStatus;
  lengthKm: number;
  designCapacityTbps: number;
  fiberPairs: number;
  maxDepthMeters: number;
  owners: string[];
  supplier: string;
  landingStationIds: string[];
  waypoints: [number, number][];
  branches?: CableBranch[];
  bathymetry: BathymetryPoint[];
  notes: string;
}

export interface LandingStation {
  id: string;
  name: string;
  city: string;
  country: string;
  countryCode: string;
  coordinates: [number, number];
  isExchangeHub: boolean;
  connectedCableIds: string[];
}

export type FaultCause =
  | 'ANCHOR_DRAG'
  | 'SEISMIC_SLUMP'
  | 'SHUNT_FAULT'
  | 'FISHING_TRAWL'
  | 'SCHEDULED_MAINTENANCE';

export type FaultStatus = 'REPAIRED' | 'CABLE_SHIP_ON_SITE' | 'INVESTIGATING';

export interface FaultEvent {
  id: string;
  dateUtc: string;
  cableId: string;
  cableName: string;
  cause: FaultCause;
  depthMeters: number;
  coordinates: [number, number];
  status: FaultStatus;
  vesselName?: string;
  impactSummary: string;
}

export type ChokepointId =
  | 'bab-el-mandeb'
  | 'suez-corridor'
  | 'malacca-strait'
  | 'luzon-strait'
  | 'celtic-approaches';

export interface ChokepointSpec {
  id: ChokepointId;
  name: string;
  shortName: string;
  region: string;
  coordinates: [number, number];
  radiusKm: number;
  description: string;
}

export type FiberProfileId = 'G654E' | 'G652D' | 'HOLLOW_CORE';

export type MapMode = '2d' | '3d';

export interface PingRunSpec {
  id: number;
  startTimeMs: number;
  totalRttMs: number;
  animDurationMs: number;
}

export interface CanvasLayerVisibility {
  graticule: boolean;
  tectonics: boolean;
  terminator: boolean;
  labels: boolean;
  faultPins: boolean;
  crosshair: boolean;
}

export type VisualLens = 'status' | 'capacity' | 'vintage';

export type OwnerFilter =
  | 'ALL'
  | 'GOOGLE'
  | 'META'
  | 'MICROSOFT'
  | 'AMAZON'
  | 'CONSORTIA';

export type AppView = 'atlas' | 'simulator' | 'matrix' | 'ledger';

export type AtlasFilter = 'ALL' | 'ACTIVE' | 'FAULT_DEGRADED';

export type DossierSelection =
  | { type: 'cable'; id: string }
  | { type: 'station'; id: string }
  | null;
