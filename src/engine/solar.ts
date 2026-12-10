import { geoCircle, type GeoPermissibleObjects } from 'd3-geo';

/**
 * Compute approximate subsolar geographic coordinates [lon, lat] for a given UTC Date.
 * Uses standard astronomical solar declination + equation of time (~0.1° accuracy).
 */
export function computeSubsolarPoint(date: Date = new Date()): [number, number] {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = (date.getTime() - startOfYear) / 86_400_000 + 1;
  const fractionalYear = ((2 * Math.PI) / 365.2422) * (dayOfYear - 1);

  // Solar declination in radians
  const declinationRad =
    0.006918 -
    0.399912 * Math.cos(fractionalYear) +
    0.070257 * Math.sin(fractionalYear) -
    0.006758 * Math.cos(2 * fractionalYear) +
    0.000907 * Math.sin(2 * fractionalYear) -
    0.002697 * Math.cos(3 * fractionalYear) +
    0.00148 * Math.sin(3 * fractionalYear);

  // Equation of time in minutes
  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(fractionalYear) -
      0.032077 * Math.sin(fractionalYear) -
      0.014615 * Math.cos(2 * fractionalYear) -
      0.040849 * Math.sin(2 * fractionalYear));

  const utcMinutes =
    date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;

  let lon = (720 - utcMinutes - eqTimeMin) / 4;
  while (lon > 180) lon -= 360;
  while (lon < -180) lon += 360;

  const lat = (declinationRad * 180) / Math.PI;
  return [lon, lat];
}

/**
 * Build a GeoJSON night-hemisphere polygon centered on the antipode of the subsolar point.
 */
export function buildNightHemisphereGeo(date: Date = new Date()): GeoPermissibleObjects {
  const [sunLon, sunLat] = computeSubsolarPoint(date);
  let antiLon = sunLon + 180;
  if (antiLon > 180) antiLon -= 360;
  const antiLat = -sunLat;

  return geoCircle().center([antiLon, antiLat]).radius(90).precision(2)() as unknown as GeoPermissibleObjects;
}
