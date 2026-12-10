export type CableStatus = 'ACTIVE' | 'DEGRADED' | 'FAULT' | 'PLANNED';

export interface BathymetryPoint {
  distanceKm: number;
  depthMeters: number; // Negative values below sea level, e.g., -5200
  feature?: string;    // e.g., "Mid-Atlantic Ridge", "Continental Shelf"
}

export interface CableBranch {
  id: string;
  name: string;
  branchingUnitCoords: [number, number]; // Offshore BU junction [lon, lat]
  landingStationIds: string[];
  waypoints: [number, number][]; // Starts at branchingUnitCoords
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
  supplier: string; // e.g., "SubCom", "Alcatel Submarine Networks", "NEC"
  landingStationIds: string[]; // Main trunk landing stations
  waypoints: [number, number][]; // [longitude, latitude] realistic maritime path
  branches?: CableBranch[]; // True offshore branching unit spurs
  bathymetry: BathymetryPoint[];
  notes: string;
}

export interface LandingStation {
  id: string;
  name: string;
  city: string;
  country: string;
  countryCode: string;
  coordinates: [number, number]; // [longitude, latitude]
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

export interface CanvasLayerVisibility {
  graticule: boolean;
  tectonics: boolean;
  terminator: boolean;
  labels: boolean;
  faultPins: boolean;
  crosshair: boolean;
}

export type AppView = 'atlas' | 'simulator' | 'ledger';

export type AtlasFilter = 'ALL' | 'ACTIVE' | 'FAULT_DEGRADED';

export type DossierSelection =
  | { type: 'cable'; id: string }
  | { type: 'station'; id: string }
  | null;
