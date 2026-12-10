export type CableStatus = 'ACTIVE' | 'DEGRADED' | 'FAULT' | 'PLANNED';

export interface BathymetryPoint {
  distanceKm: number;
  depthMeters: number; // Negative values below sea level, e.g., -5200
  feature?: string;    // e.g., "Mid-Atlantic Ridge", "Continental Shelf"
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
  landingStationIds: string[];
  waypoints: [number, number][]; // [longitude, latitude] realistic maritime path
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

export type AppView = 'atlas' | 'simulator' | 'ledger';

export type AtlasFilter = 'ALL' | 'ACTIVE' | 'FAULT_DEGRADED';

export type DossierSelection =
  | { type: 'cable'; id: string }
  | { type: 'station'; id: string }
  | null;
