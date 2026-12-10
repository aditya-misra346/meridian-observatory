import assert from 'node:assert/strict';
import {
  SUBSEA_CABLES,
  CABLE_BY_ID,
  getCableAllStationIds,
  getCableAllWaypointChains,
} from '../src/data/cables';
import { FAULT_EVENTS } from '../src/data/faults';
import { EXCHANGE_HUBS, LANDING_STATIONS, STATION_BY_ID } from '../src/data/stations';
import {
  computeChokepointImpact,
  computeOpticalPath,
  computeTimelineStats,
  haversineKm,
} from '../src/engine/opticalPhysics';
import {
  buildGeodesicChains,
  buildGeodesicMeasurement,
  computeBoundsTransform,
  computeOptimalCenterLon,
  createBaseProjection,
  createOrthographicProjection,
  isPointVisibleOnGlobe,
} from '../src/engine/projection';

function runSuite() {
  console.log('MERIDIAN Observatory Automated Engineering Verification Suite');
  console.log('==============================================================');

  // 1. Bidirectional cable <-> landing station referential integrity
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
  console.log(`PASS [1/7] Bidirectional referential integrity: 0 errors across ${SUBSEA_CABLES.length} cables & ${LANDING_STATIONS.length} stations.`);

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
  console.log(`PASS [2/7] Fault-to-cable alignment: max offset ${maxFaultDistKm.toFixed(2)} km (<= 15 km threshold).`);

  // 3. All 66 global exchange-hub pairs route cleanly (normal & fault-avoiding)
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
  assert.equal(totalPairs, 66, 'Expected 66 exchange-hub pairs');

  // Verify segment-level fault isolation on Mumbai <-> Frankfurt & Mumbai <-> Singapore
  const bomFraNormal = computeOpticalPath('bom', 'fra', { avoidFaulted: false, includePlanned: false })!;
  const bomFraSafe = computeOpticalPath('bom', 'fra', { avoidFaulted: true, includePlanned: false })!;
  assert.ok(
    bomFraSafe.totalDistanceKm > bomFraNormal.totalDistanceKm + 1000,
    'Mumbai <-> Frankfurt should reroute around Red Sea fault when avoidFaulted=true'
  );
  const bomSinNormal = computeOpticalPath('bom', 'sin', { avoidFaulted: false, includePlanned: false })!;
  const bomSinSafe = computeOpticalPath('bom', 'sin', { avoidFaulted: true, includePlanned: false })!;
  assert.equal(
    bomSinNormal.totalDistanceKm,
    bomSinSafe.totalDistanceKm,
    'Mumbai <-> Singapore Indian Ocean leg must remain intact when Red Sea segment is faulted'
  );
  console.log(`PASS [3/7] Optical Dijkstra routing: 66/66 hub pairs routed; Red Sea segment isolation verified.`);

  // 4. Dynamic Chokepoint Top-4 Impact Matrix (Luzon Strait regression check)
  const luzonImpact = computeChokepointImpact('luzon-strait', false, 'G654E');
  assert.ok(luzonImpact, 'Luzon Strait impact returned null');
  assert.ok(
    luzonImpact.totalReroutedPairs >= 8,
    `Expected >= 8 rerouted pairs under Luzon Strait outage, got ${luzonImpact.totalReroutedPairs}`
  );
  assert.equal(luzonImpact.corridorImpacts.length, 4, 'Expected 4 dynamic chokepoint impact corridors');
  const topLuzon = luzonImpact.corridorImpacts[0]!;
  assert.equal(topLuzon.label, 'SIN ↔ TYO', `Expected top Luzon corridor SIN ↔ TYO, got ${topLuzon.label}`);
  assert.ok(
    topLuzon.deltaMs !== null && topLuzon.deltaMs > 200,
    `Expected SIN ↔ TYO delta > 200ms, got ${topLuzon.deltaMs}`
  );
  for (const c of luzonImpact.corridorImpacts) {
    assert.ok(
      c.outageMs === null || (c.deltaMs !== null && c.deltaMs > 0),
      `Chokepoint card ${c.label} falsely showed +0ms`
    );
  }
  console.log(
    `PASS [4/7] Dynamic Luzon Strait chokepoint: ${luzonImpact.totalReroutedPairs} rerouted pairs; top 4 = ${luzonImpact.corridorImpacts
      .map((c) => `${c.label} (+${c.deltaMs?.toFixed(0)}ms)`)
      .join(', ')}.`
  );

  // 5. Continuous circular-mean projection & unbroken bounds framing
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
    `PASS [5/7] Continuous projection framing: FASTER (${fasterLon}°, ${fasterBounds.k.toFixed(2)}x), MRS↔SIN failover (${failoverLon}°, ${failoverBounds.k.toFixed(2)}x).`
  );

  // 6. 3D Orthographic Globe projection & Geodesic Measure ruler physics
  const globeState = { lon: -30, lat: 20, zoom: 1.2 };
  const globeCenter: [number, number] = [globeState.lon, globeState.lat];
  const ortho = createOrthographicProjection(1200, 720, globeState, 0);
  assert.equal(isPointVisibleOnGlobe([-74, 40.7], globeCenter), true, 'New York should be visible from -30°, 20°');
  assert.equal(isPointVisibleOnGlobe([151.2, -33.8], globeCenter), false, 'Sydney should be occluded from -30°, 20°');
  const nyScreen = ortho([-74, 40.7]);
  assert.ok(nyScreen && Number.isFinite(nyScreen[0]) && Number.isFinite(nyScreen[1]), 'Orthographic NY projection failed');

  const nyLonMeasure = buildGeodesicMeasurement([-74.006, 40.7128], [-0.1276, 51.5072]);
  assert.ok(
    nyLonMeasure.distanceKm > 5540 && nyLonMeasure.distanceKm < 5600,
    `Expected NYC -> London ~5570 km, got ${nyLonMeasure.distanceKm}`
  );
  assert.ok(
    nyLonMeasure.bearingDeg > 50 && nyLonMeasure.bearingDeg < 53,
    `Expected NYC -> London initial bearing ~51.2°, got ${nyLonMeasure.bearingDeg}`
  );
  assert.ok(
    nyLonMeasure.vacuumRttMs < nyLonMeasure.hollowCoreRttMs &&
      nyLonMeasure.hollowCoreRttMs < nyLonMeasure.silicaRttMs,
    'RTT ordering must satisfy Vacuum < Hollow-Core < Silica'
  );
  console.log(
    `PASS [6/7] 3D Orthographic & Geodesic Ruler: NYC→LON ${nyLonMeasure.distanceKm} km @ ${nyLonMeasure.bearingDeg.toFixed(1)}° (Vac ${nyLonMeasure.vacuumRttMs.toFixed(1)}ms < HCF ${nyLonMeasure.hollowCoreRttMs.toFixed(1)}ms < Silica ${nyLonMeasure.silicaRttMs.toFixed(1)}ms).`
  );

  // 7. Backbone Chronology Timeline cumulative totals (2016 -> 2025)
  const y2016 = computeTimelineStats(2016);
  const y2025 = computeTimelineStats(2025);
  assert.equal(y2016.commissionedCount, 1, 'Expected 1 cable in 2016 (FASTER)');
  assert.equal(y2016.cumulativeCapacityTbps, 60, 'Expected 60 Tbps in 2016');
  assert.equal(y2025.commissionedCount, SUBSEA_CABLES.length, 'Expected all 14 cables by 2025');
  const expectedTotalTbps = SUBSEA_CABLES.reduce((s, c) => s + c.designCapacityTbps, 0);
  assert.equal(y2025.cumulativeCapacityTbps, expectedTotalTbps, '2025 cumulative Tbps mismatch');
  console.log(
    `PASS [7/7] RFS Timeline totals: 2016 (${y2016.commissionedCount} sys, ${y2016.cumulativeCapacityTbps} Tbps) -> 2025 (${y2025.commissionedCount} sys, ${y2025.cumulativeCapacityTbps.toLocaleString()} Tbps).`
  );

  console.log('==============================================================');
  console.log('ALL 7 MERIDIAN ENGINEERING ASSERTIONS PASSED.');
}

runSuite();
