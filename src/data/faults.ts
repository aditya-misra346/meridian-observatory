import type { FaultCause, FaultEvent, FaultStatus } from './types';

export type { FaultCause, FaultEvent, FaultStatus };

/**
 * Indexed historical and active subsea cable faults.
 * All coordinates are snapped directly onto the affected cable's physical maritime path (<15 km).
 */
export const FAULT_EVENTS: FaultEvent[] = [
  {
    id: 'flt-2026-014',
    dateUtc: '2026-12-08T04:18:00Z',
    cableId: 'seamewe-6',
    cableName: 'SEA-ME-WE 6',
    cause: 'ANCHOR_DRAG',
    depthMeters: 185,
    coordinates: [42.68, 12.72],
    status: 'CABLE_SHIP_ON_SITE',
    vesselName: 'CS René Descartes',
    impactSummary:
      'Full dual-segment fiber sever in Bab el-Mandeb narrow shipping lane; Euro-Asia express traffic rerouted via 2Africa Cape path or westbound Atlantic–Pacific.',
  },
  {
    id: 'flt-2026-013',
    dateUtc: '2026-12-03T19:42:00Z',
    cableId: '2africa',
    cableName: '2Africa',
    cause: 'SHUNT_FAULT',
    depthMeters: 1420,
    coordinates: [1.96, 5.52],
    status: 'INVESTIGATING',
    vesselName: 'CS Léon Thévenin',
    impactSummary:
      'Power-feed insulation resistance drop detected 164 km SW of Lagos BU; segment operating at 72% optical budget on single-end PFE.',
  },
  {
    id: 'flt-2026-012',
    dateUtc: '2026-11-26T11:05:00Z',
    cableId: 'plcn',
    cableName: 'PLCN (Pacific Light Cable Network)',
    cause: 'SEISMIC_SLUMP',
    depthMeters: 3180,
    coordinates: [124.2, 19.2],
    status: 'CABLE_SHIP_ON_SITE',
    vesselName: 'CS Responder',
    impactSummary:
      'Submarine turbidity current triggered by M6.1 Luzon Strait tremor caused micro-bending loss on 2 of 6 fiber pairs on Baler spur; ROV grapnel sweep active.',
  },
  {
    id: 'flt-2026-011',
    dateUtc: '2026-11-12T07:30:00Z',
    cableId: 'equiano',
    cableName: 'Equiano',
    cause: 'SEISMIC_SLUMP',
    depthMeters: 1890,
    coordinates: [4.11, 3.61],
    status: 'REPAIRED',
    vesselName: 'CS Léon Thévenin',
    impactSummary:
      'Canyon sediment slide off Gulf of Guinea shelf sheared armored repeater tail; 4.2 km replacement section spliced and buried.',
  },
  {
    id: 'flt-2026-010',
    dateUtc: '2026-10-29T14:55:00Z',
    cableId: 'grace-hopper',
    cableName: 'Grace Hopper',
    cause: 'FISHING_TRAWL',
    depthMeters: 132,
    coordinates: [-5.97, 50.11],
    status: 'REPAIRED',
    vesselName: 'CS Sovereign',
    impactSummary:
      'Bottom-trawler otter board displaced double-armored shallow cable off Cornwall; Celtic Sea optical BU automatically shifted traffic to Bilbao spur.',
  },
  {
    id: 'flt-2026-009',
    dateUtc: '2026-10-14T22:10:00Z',
    cableId: 'marea',
    cableName: 'MAREA',
    cause: 'SCHEDULED_MAINTENANCE',
    depthMeters: 96,
    coordinates: [-74.59, 36.88],
    status: 'REPAIRED',
    vesselName: 'CS Dependable',
    impactSummary:
      'Planned shallow-water re-burial and C+L band SLTE transponder equalization at Virginia Beach shelf approach; zero customer packet loss.',
  },
  {
    id: 'flt-2026-008',
    dateUtc: '2026-09-21T03:40:00Z',
    cableId: 'faster',
    cableName: 'FASTER',
    cause: 'SEISMIC_SLUMP',
    depthMeters: 4820,
    coordinates: [142.5, 36.1],
    status: 'REPAIRED',
    vesselName: 'CS Cable Innovator',
    impactSummary:
      'Deep-water splice restoration off Honshu slope following M6.4 Japan Trench quake; optical attenuation restored within 0.04 dB of baseline.',
  },
  {
    id: 'flt-2026-007',
    dateUtc: '2026-08-30T16:15:00Z',
    cableId: 'amitie',
    cableName: 'Amitié',
    cause: 'ANCHOR_DRAG',
    depthMeters: 74,
    coordinates: [-3.2, 45.8],
    status: 'REPAIRED',
    vesselName: 'CS Ile de Sein',
    impactSummary:
      'Bulk carrier emergency anchorage dragged Le Porge shore-end segment 180 meters; restored in 96 hours with rock-dumping armor.',
  },
  {
    id: 'flt-2026-006',
    dateUtc: '2026-08-05T09:02:00Z',
    cableId: 'curie',
    cableName: 'Curie',
    cause: 'SHUNT_FAULT',
    depthMeters: 4120,
    coordinates: [-78.4, -20.5],
    status: 'REPAIRED',
    vesselName: 'CS Dependable',
    impactSummary:
      'High-voltage conductor-to-seawater shunt isolated at repeater R-64 off Peru-Chile margin; universal joint rebuilt aboard vessel.',
  },
  {
    id: 'flt-2026-005',
    dateUtc: '2026-07-17T12:48:00Z',
    cableId: 'ellalink',
    cableName: 'EllaLink',
    cause: 'FISHING_TRAWL',
    depthMeters: 210,
    coordinates: [-11.18, 35.68],
    status: 'REPAIRED',
    vesselName: 'CS Peter Faber',
    impactSummary:
      'Demersal trawl snag on Portuguese continental slope near Sines; protection switched via North Atlantic backup within 42 ms.',
  },
  {
    id: 'flt-2026-004',
    dateUtc: '2026-06-24T06:20:00Z',
    cableId: 'jupiter',
    cableName: 'JUPITER',
    cause: 'SCHEDULED_MAINTENANCE',
    depthMeters: 155,
    coordinates: [138.6, 33.8],
    status: 'REPAIRED',
    vesselName: 'CS Responder',
    impactSummary:
      'Planned WSS branching unit firmware upgrade and optical power rebalancing on Shima–Luzon spur.',
  },
  {
    id: 'flt-2026-003',
    dateUtc: '2026-05-19T20:05:00Z',
    cableId: 'southern-cross-next',
    cableName: 'Southern Cross NEXT',
    cause: 'ANCHOR_DRAG',
    depthMeters: 88,
    coordinates: [175.8, -32.4],
    status: 'REPAIRED',
    vesselName: 'CS Reliance',
    impactSummary:
      'Coastal freighter anchor abrasion north of Takapuna CLS; service maintained via existing Southern Cross diversity ring.',
  },
];
