import type { ChokepointId, ChokepointSpec } from './types';

export type { ChokepointId, ChokepointSpec };

export const SUBSEA_CHOKEPOINTS: ChokepointSpec[] = [
  {
    id: 'bab-el-mandeb',
    name: 'Bab el-Mandeb Strait',
    shortName: 'BAB EL-MANDEB',
    region: 'Red Sea / Gulf of Aden',
    coordinates: [43.05, 12.6],
    radiusKm: 220,
    description:
      '26 km-wide shallow maritime chokepoint funneling >90% of direct Europe–India–Asia subsea traffic.',
  },
  {
    id: 'suez-corridor',
    name: 'Suez Canal Corridor',
    shortName: 'SUEZ CORRIDOR',
    region: 'Egypt Terrestrial Crossing',
    coordinates: [31.8, 30.6],
    radiusKm: 240,
    description:
      'High-density terrestrial bridge linking Mediterranean and Red Sea landing stations across Egypt.',
  },
  {
    id: 'malacca-strait',
    name: 'Strait of Malacca',
    shortName: 'MALACCA STRAIT',
    region: 'Indian Ocean / South China Sea',
    coordinates: [100.6, 3.2],
    radiusKm: 240,
    description:
      'Ultra-shallow (<65m) shipping bottleneck funneling primary Euro-India to Singapore subsea trunks.',
  },
  {
    id: 'luzon-strait',
    name: 'Luzon Strait',
    shortName: 'LUZON STRAIT',
    region: 'Taiwan / Philippines Seismic Zone',
    coordinates: [122.4, 20.5],
    radiusKm: 420,
    description:
      'Tectonically active subduction corridor carrying primary Southeast Asia–Pacific transoceanic trunks.',
  },
  {
    id: 'celtic-approaches',
    name: 'Celtic Sea / Western Approaches',
    shortName: 'CELTIC APPROACHES',
    region: 'UK / Northern Europe Shelf',
    coordinates: [-7.0, 49.4],
    radiusKm: 280,
    description:
      'Dense transatlantic landing funnel serving offshore branching units into UK, France, and Spain.',
  },
];

export const CHOKEPOINT_BY_ID = new Map<ChokepointId, ChokepointSpec>(
  SUBSEA_CHOKEPOINTS.map((c) => [c.id, c])
);
