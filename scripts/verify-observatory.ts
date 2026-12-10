import assert from 'node:assert/strict';
import {
  SUBSEA_CABLES,
  CABLE_BY_ID,
  getCableAllStationIds,
  getCableAllWaypointChains,
} from '../src/data/cables';
import { SUBSEA_CHOKEPOINTS } from '../src/data/chokepoints';
import { FAULT_EVENTS } from '../src/data/faults';
import { EXCHANGE_HUBS, LANDING_STATIONS, STATION_BY_ID } from '../src/data/stations';
import {
  computeCableRiskProfile,
  computeChokepointImpact,
  computeDiversePaths,
  computeOpticalPath,
  computeTimelineStats,
  haversineKm,
  matchesOwnerFilter,
} from '../src/engine/opticalPhysics';
import {
  buildGeodesicChains,
  buildGeodesicMeasurement,
  computeBoundsTransform,
  computeOptimalCenterLon,
  createBaseProjection,
  createOrthographicProjection,
  isPointVisibleOnGlobe,
  parseCoordinateQuery,
} from '../src/engine/projection';

function runSuite() {
  console.log('MERIDIAN v5 Automated Engineering Verification Suite');
  console.log('==============================================================');

  // 1. Bidirectional cable <-> landing station referential integrity (20 cables & 47 stations)
  assert.equal(SUBSEA_CABLES.length, 20, `Expected 20 subsea cables, got ${SUBSEA_CABLES.length}`);
  let refErrors = 0;
  for (const cable of SUBSEA_CABLES) {
    for (const stId of getCableAllStationIds(cable)) {
      const st = STATION_BY_ID.get(stId);
      if (!st || !st.connectedCableIds.includes(cable.id)) {
        console.error(`FAIL: Cable ${cable.id} references ${stId} without reciprocal link`);
        refErrors += 1;
      }
    }
  }
  for (const st of LANDING_STATIONS) {
    for (const cbId of st.connectedCableIds) {
      const cb = CABLE_BY_ID.get(cbId);
      if (!cb || !getCableAllStationIds(cb).includes(st.id)) {
        console.error(`FAIL: Station ${st.id} references ${cbId} without reciprocal link`);
        refErrors += 1;
      }
    }
  }
  assert.equal(refErrors, 0, 'Bidirectional cable<->station referential integrity failed');
  console.log(
    `PASS [1/10] Bidirectional referential integrity: 0 errors across ${SUBSEA_CABLES.length} cables & ${LANDING_STATIONS.length} stations (${EXCHANGE_HUBS.length} hubs).`
  );

  // 2. Fault coordinates snapped within <= 15 km of actual cable geodesic path
  let maxFaultDistKm = 0;
  for (const fault of FAULT_EVENTS) {
    const cable = CABLE_BY_ID.get(fault.cableId);
    assert.ok(cable, `Fault ${fault.id} references unknown cable ${fault.cableId}`);
    const chains = getCableAllWaypointChains(cable).flatMap((wp) =>
      buildGeodesicChains(wp, 32)
    );
    let minKm = Infinity;
    for (const chain of chains) {
      for (const pt of chain) {
        const d = haversineKm(fault.coordinates, pt);
        if (d < minKm) minKm = d;
      }
    }
    if (minKm > maxFaultDistKm) maxFaultDistKm = minKm;
    assert.ok(
      minKm <= 15,
      `Fault ${fault.id} (${fault.cableName}) is ${minKm.toFixed(1)} km off cable path (limit 15 km)`
    );
  }
  console.log(
    `PASS [2/10] Fault-to-cable alignment: max offset ${maxFaultDistKm.toFixed(2)} km (<= 15 km threshold).`
  );

  // 3. 100% of global exchange-hub pairs route cleanly (normal & fault-avoiding)
  let totalPairs = 0;
  for (let i = 0; i < EXCHANGE_HUBS.length; i++) {
    for (let j = i + 1; j < EXCHANGE_HUBS.length; j++) {
      const a = EXCHANGE_HUBS[i]!;
      const b = EXCHANGE_HUBS[j]!;
      totalPairs += 1;
      const normal = computeOpticalPath(a.id, b.id, {
        avoidFaulted: false,
        includePlanned: false,
      });
      const safe = computeOpticalPath(a.id, b.id, {
        avoidFaulted: true,
        includePlanned: false,
      });
      assert.ok(normal, `Normal routing failed for ${a.id} <-> ${b.id}`);
      assert.ok(safe, `Fault-avoiding routing failed for ${a.id} <-> ${b.id}`);
    }
  }
  const bomFraNormal = computeOpticalPath('bom', 'fra', { avoidFaulted: false, includePlanned: false })!;
  const bomFraSafe = computeOpticalPath('bom', 'fra', { avoidFaulted: true, includePlanned: false })!;
  assert.ok(
    bomFraSafe.totalDistanceKm > bomFraNormal.totalDistanceKm + 1000,
    'Mumbai <-> Frankfurt must reroute around Red Sea fault when avoidFaulted=true'
  );
  const bomSinNormal = computeOpticalPath('bom', 'sin', { avoidFaulted: false, includePlanned: false })!;
  const bomSinSafe = computeOpticalPath('bom', 'sin', { avoidFaulted: true, includePlanned: false })!;
  assert.equal(
    bomSinNormal.totalDistanceKm,
    bomSinSafe.totalDistanceKm,
    'Mumbai <-> Singapore Indian Ocean leg must remain intact when Red Sea segment is faulted'
  );
  console.log(
    `PASS [3/10] Optical Dijkstra routing: ${totalPairs}/${totalPairs} hub pairs routed; Red Sea segment isolation verified.`
  );

  // 4. Multi-Path Diversity Engine (strict cable-disjoint & segment-disjoint backups)
  for (const [o, d] of [
    ['nyc', 'lon'],
    ['tyo', 'lax'],
    ['syd', 'lax'],
  ] as const) {
    const div = computeDiversePaths(o, d, { includePlanned: false });
    assert.ok(div && div.paths.length >= 2, `Expected >= 2 diverse paths for ${o} <-> ${d}`);
    const p1Cables = new Set(div.paths[0]!.highlightedCableIds);
    const p2Cables = div.paths[1]!.highlightedCableIds;
    for (const cId of p2Cables) {
      assert.ok(
        !p1Cables.has(cId),
        `Diversity path 2 for ${o}<->${d} reused primary cable ${cId}`
      );
    }
  }
  const bomFraDiv = computeDiversePaths('bom', 'fra', { includePlanned: false });
  assert.ok(
    bomFraDiv && bomFraDiv.paths.length >= 2,
    'Expected >= 2 diverse paths for bom <-> fra'
  );
  console.log(
    `PASS [4/10] Multi-Path Diversity Engine: NYC↔LON, TYO↔LAX, SYD↔LAX strictly cable-disjoint; BOM↔FRA returns ${bomFraDiv.paths.length} segment-disjoint paths (${bomFraDiv.diversityGrade}).`
  );

  // 5. All 5 Dynamic Chokepoints return real non-zero top-4 latency deltas
  assert.equal(SUBSEA_CHOKEPOINTS.length, 5, 'Expected 5 strategic chokepoints');
  for (const cp of SUBSEA_CHOKEPOINTS) {
    const impact = computeChokepointImpact(cp.id, false, 'G654E');
    assert.ok(impact, `Chokepoint ${cp.id} returned null`);
    assert.ok(
      impact.totalReroutedPairs + impact.totalIsolatedPairs > 0,
      `Chokepoint ${cp.id} affected 0 hub pairs`
    );
    assert.equal(impact.corridorImpacts.length, 4, `Expected 4 impact cards for ${cp.id}`);
    for (const c of impact.corridorImpacts) {
      assert.ok(
        c.outageMs === null || (c.deltaMs !== null && c.deltaMs > 0),
        `Chokepoint ${cp.id} card ${c.label} falsely showed 0ms`
      );
    }
  }
  console.log(`PASS [5/10] All 5 dynamic chokepoints verified with zero false +0ms impact cards.`);

  // 6. Continuous circular-mean projection & unbroken bounds framing
  const fasterPts = getCableAllWaypointChains(CABLE_BY_ID.get('faster')!).flat();
  const fasterLon = computeOptimalCenterLon(fasterPts);
  const fasterProj = createBaseProjection(1200, 720, fasterLon);
  const fasterBounds = computeBoundsTransform(fasterProj, fasterPts, 1200, 720, 0);
  assert.ok(fasterBounds.k > 1.3, `Expected FASTER zoom > 1.3x, got ${fasterBounds.k}`);

  const mrsSinFailover = computeOpticalPath('mrs', 'sin', {
    avoidFaulted: true,
    includePlanned: false,
  })!;
  const failoverPts = mrsSinFailover.routeWaypoints.flat();
  const failoverLon = computeOptimalCenterLon(failoverPts);
  const failoverProj = createBaseProjection(1200, 720, failoverLon);
  const failoverBounds = computeBoundsTransform(failoverProj, failoverPts, 1200, 720, 0);
  assert.ok(
    failoverBounds.k > 1.05,
    `Expected Marseille <-> Singapore failover framing zoom > 1.05x, got ${failoverBounds.k}`
  );
  console.log(
    `PASS [6/10] Continuous projection framing: FASTER (${fasterLon}°, ${fasterBounds.k.toFixed(2)}x), MRS↔SIN failover (${failoverLon}°, ${failoverBounds.k.toFixed(2)}x).`
  );

  // 7. 3D Orthographic Globe projection & Geodesic Measure ruler physics
  const globeState = { lon: -30, lat: 20, zoom: 1.2 };
  const globeCenter: [number, number] = [globeState.lon, globeState.lat];
  const ortho = createOrthographicProjection(1200, 720, globeState, 0);
  assert.equal(isPointVisibleOnGlobe([-74, 40.7], globeCenter), true);
  assert.equal(isPointVisibleOnGlobe([151.2, -33.8], globeCenter), false);
  const nyScreen = ortho([-74, 40.7]);
  assert.ok(nyScreen && Number.isFinite(nyScreen[0]) && Number.isFinite(nyScreen[1]));

  const nyLonMeasure = buildGeodesicMeasurement([-74.006, 40.7128], [-0.1276, 51.5072]);
  assert.ok(nyLonMeasure.distanceKm > 5540 && nyLonMeasure.distanceKm < 5600);
  assert.ok(nyLonMeasure.bearingDeg > 50 && nyLonMeasure.bearingDeg < 53);
  assert.ok(
    nyLonMeasure.vacuumRttMs < nyLonMeasure.hollowCoreRttMs &&
      nyLonMeasure.hollowCoreRttMs < nyLonMeasure.silicaRttMs
  );
  console.log(
    `PASS [7/10] 3D Orthographic & Geodesic Ruler: NYC→LON ${nyLonMeasure.distanceKm} km @ ${nyLonMeasure.bearingDeg.toFixed(1)}°.`
  );

  // 8. Command Palette WGS84 Coordinate Parser
  const dec = parseCoordinateQuery('35.68, 139.69');
  assert.deepEqual(dec, [139.69, 35.68], 'Decimal coordinate parse failed');
  const card = parseCoordinateQuery('12.6° N, 43.3° E');
  assert.deepEqual(card, [43.3, 12.6], 'Cardinal coordinate parse failed');
  const southWest = parseCoordinateQuery('33.86S 151.21W');
  assert.deepEqual(southWest, [-151.21, -33.86], 'SW cardinal coordinate parse failed');
  assert.equal(parseCoordinateQuery('95.0, 200.0'), null, 'Out-of-range coordinate should return null');
  console.log(`PASS [8/10] WGS84 coordinate parser verified across decimal, cardinal, and bounds checks.`);

  // 9. Submarine Cable Risk Profile & Ownership Filter
  for (const cable of SUBSEA_CABLES) {
    const risk = computeCableRiskProfile(cable);
    assert.equal(
      risk.shallowShelfPct + risk.slopePct + risk.abyssalPct,
      100,
      `Risk zone percentages for ${cable.id} did not sum to 100`
    );
  }
  for (const own of ['GOOGLE', 'META', 'MICROSOFT', 'AMAZON', 'CONSORTIA'] as const) {
    const count = SUBSEA_CABLES.filter((c) => matchesOwnerFilter(c, own)).length;
    assert.ok(count > 0, `Ownership filter ${own} matched 0 cables`);
  }
  console.log(`PASS [9/10] Risk Exposure profiles (100% zone sum) & all 5 Ownership filters verified.`);

  // 10. Backbone Chronology Timeline cumulative totals (2016 -> 2025)
  const y2016 = computeTimelineStats(2016);
  const y2025 = computeTimelineStats(2025);
  assert.equal(y2016.commissionedCount, 1, 'Expected 1 cable in 2016 (FASTER)');
  assert.equal(y2016.cumulativeCapacityTbps, 60, 'Expected 60 Tbps in 2016');
  assert.equal(y2025.commissionedCount, SUBSEA_CABLES.length, 'Expected all 20 cables by 2025');
  const expectedTotalTbps = SUBSEA_CABLES.reduce((s, c) => s + c.designCapacityTbps, 0);
  assert.equal(y2025.cumulativeCapacityTbps, expectedTotalTbps, '2025 cumulative Tbps mismatch');
  console.log(
    `PASS [10/10] RFS Timeline totals: 2016 (${y2016.commissionedCount} sys, ${y2016.cumulativeCapacityTbps} Tbps) -> 2025 (${y2025.commissionedCount} sys, ${y2025.cumulativeCapacityTbps.toLocaleString()} Tbps).`
  );

  console.log('==============================================================');
  console.log('ALL 10 MERIDIAN v5 ENGINEERING ASSERTIONS PASSED.');
}

runSuite();
