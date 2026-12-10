export interface TectonicFeature {
  id: string;
  name: string;
  kind: 'RIDGE' | 'TRENCH' | 'RIFT';
  waypoints: [number, number][];
}

/**
 * Major oceanic ridges, trenches, and rifts governing subsea cable corridor selection
 * and seismic slump hazard zones.
 */
export const TECTONIC_FEATURES: TectonicFeature[] = [
  {
    id: 'mid-atlantic-ridge',
    name: 'MID-ATLANTIC RIDGE',
    kind: 'RIDGE',
    waypoints: [
      [-28.0, 62.0],
      [-31.5, 53.0],
      [-30.0, 44.0],
      [-33.5, 36.0],
      [-43.0, 26.0],
      [-45.0, 15.0],
      [-34.0, 4.0],
      [-14.0, -4.0],
      [-13.0, -18.0],
      [-14.5, -34.0],
      [-12.0, -48.0],
    ],
  },
  {
    id: 'japan-trench',
    name: 'JAPAN TRENCH',
    kind: 'TRENCH',
    waypoints: [
      [145.5, 42.0],
      [144.3, 39.2],
      [143.6, 36.8],
      [142.8, 34.4],
      [142.4, 31.2],
    ],
  },
  {
    id: 'mariana-trench',
    name: 'MARIANA TRENCH',
    kind: 'TRENCH',
    waypoints: [
      [145.0, 24.5],
      [147.2, 20.5],
      [147.6, 16.5],
      [145.8, 12.8],
      [142.2, 11.2],
    ],
  },
  {
    id: 'peru-chile-trench',
    name: 'PERU-CHILE TRENCH',
    kind: 'TRENCH',
    waypoints: [
      [-81.8, -5.5],
      [-79.8, -12.0],
      [-75.2, -17.5],
      [-71.6, -23.0],
      [-72.8, -31.0],
      [-74.6, -39.5],
    ],
  },
  {
    id: 'red-sea-rift',
    name: 'RED SEA RIFT',
    kind: 'RIFT',
    waypoints: [
      [34.6, 27.6],
      [36.5, 24.0],
      [38.2, 20.2],
      [40.4, 16.4],
      [43.2, 12.6],
      [48.5, 13.4],
    ],
  },
  {
    id: 'sunda-trench',
    name: 'SUNDA TRENCH',
    kind: 'TRENCH',
    waypoints: [
      [92.5, 9.5],
      [95.4, 3.0],
      [99.2, -3.5],
      [105.0, -8.8],
      [113.0, -10.8],
      [121.0, -10.6],
    ],
  },
];
