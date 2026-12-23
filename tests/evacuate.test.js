/**
 * EmberWatch Test Suite - Evacuation Risk Classifier & Dijkstra Routing
 * Deterministic unit tests for risk scoring and safe path routing.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEvacuationRisk,
  rankZonesByRisk,
  cellCost,
  dijkstraSafeRoute,
  findEvacuationRoutes,
  distanceToNearestFire,
  RISK_FEATURE_WEIGHTS,
  ZONE_TYPES,
} from '../engine/evacuate.js';
import { FireGrid, CELL_STATE } from '../engine/cellular.js';

// ---------------------------------------------------------------------------
// Zone Type Definitions
// ---------------------------------------------------------------------------

describe('Zone Types', () => {
  test('has exactly 6 zone types', () => {
    assert.equal(Object.keys(ZONE_TYPES).length, 6);
  });

  test('each zone type has required properties', () => {
    for (const zone of Object.values(ZONE_TYPES)) {
      assert.ok(zone.id);
      assert.ok(zone.name);
      assert.ok(zone.icon);
      assert.ok(typeof zone.baseVulnerability === 'number');
      assert.ok(zone.description);
    }
  });

  test('HOSPITAL has highest base vulnerability', () => {
    const hospital = ZONE_TYPES.HOSPITAL.baseVulnerability;
    for (const [key, zone] of Object.entries(ZONE_TYPES)) {
      if (key !== 'HOSPITAL') {
        assert.ok(hospital >= zone.baseVulnerability, `Hospital should be >= ${key}`);
      }
    }
  });

  test('COMMERCIAL has lowest base vulnerability', () => {
    const commercial = ZONE_TYPES.COMMERCIAL.baseVulnerability;
    for (const [key, zone] of Object.entries(ZONE_TYPES)) {
      if (key !== 'COMMERCIAL') {
        assert.ok(commercial <= zone.baseVulnerability, `Commercial should be <= ${key}`);
      }
    }
  });

  test('all vulnerability values are in [0, 1]', () => {
    for (const zone of Object.values(ZONE_TYPES)) {
      assert.ok(zone.baseVulnerability >= 0 && zone.baseVulnerability <= 1);
    }
  });

  test('SCHOOL zone type exists', () => {
    assert.ok(ZONE_TYPES.SCHOOL);
    assert.equal(ZONE_TYPES.SCHOOL.id, 'SCHOOL');
  });

  test('SINGLE_EXIT_ROAD zone type exists', () => {
    assert.ok(ZONE_TYPES.SINGLE_EXIT_ROAD);
    assert.equal(ZONE_TYPES.SINGLE_EXIT_ROAD.id, 'SINGLE_EXIT_ROAD');
  });
});

// ---------------------------------------------------------------------------
// Risk Feature Weights
// ---------------------------------------------------------------------------

describe('Risk Feature Weights', () => {
  test('has exactly 5 features', () => {
    assert.equal(Object.keys(RISK_FEATURE_WEIGHTS).length, 5);
  });

  test('weights sum to 1.0', () => {
    const sum = Object.values(RISK_FEATURE_WEIGHTS).reduce((s, f) => s + f.weight, 0);
    assert.ok(Math.abs(sum - 1.0) < 0.001, `Weights sum to ${sum}`);
  });

  test('each feature has label, description, and weight', () => {
    for (const feature of Object.values(RISK_FEATURE_WEIGHTS)) {
      assert.ok(feature.label);
      assert.ok(feature.description);
      assert.ok(typeof feature.weight === 'number');
      assert.ok(feature.weight > 0);
    }
  });

  test('fireProximity has the highest weight', () => {
    const fireWeight = RISK_FEATURE_WEIGHTS.fireProximity.weight;
    for (const [key, feature] of Object.entries(RISK_FEATURE_WEIGHTS)) {
      if (key !== 'fireProximity') {
        assert.ok(fireWeight >= feature.weight, `fireProximity should be >= ${key}`);
      }
    }
  });

  test('all weights are positive', () => {
    for (const feature of Object.values(RISK_FEATURE_WEIGHTS)) {
      assert.ok(feature.weight > 0);
    }
  });
});

// ---------------------------------------------------------------------------
// Evacuation Risk Computation
// ---------------------------------------------------------------------------

describe('computeEvacuationRisk', () => {
  const baseParams = {
    zoneType: 'SCHOOL',
    distanceToFireM: 1000,
    aqi: 100,
    safeRouteCount: 1,
    populationDensity: 0.7,
  };

  test('returns score between 0 and 100', () => {
    const r = computeEvacuationRisk(baseParams);
    assert.ok(r.score >= 0 && r.score <= 100);
  });

  test('returns valid priority classification', () => {
    const r = computeEvacuationRisk(baseParams);
    const valid = ['LOW', 'MODERATE', 'ELEVATED', 'HIGH', 'IMMEDIATE'];
    assert.ok(valid.includes(r.priority));
  });

  test('returns feature breakdown with all 5 features', () => {
    const r = computeEvacuationRisk(baseParams);
    assert.ok(r.features.fireProximity);
    assert.ok(r.features.smokeSeverity);
    assert.ok(r.features.zoneVulnerability);
    assert.ok(r.features.routeAvailability);
    assert.ok(r.features.populationDensity);
  });

  test('each feature has value, weight, contribution, and label', () => {
    const r = computeEvacuationRisk(baseParams);
    for (const f of Object.values(r.features)) {
      assert.ok(typeof f.value === 'number');
      assert.ok(typeof f.weight === 'number');
      assert.ok(typeof f.contribution === 'number');
      assert.ok(typeof f.label === 'string');
    }
  });

  test('feature contributions sum to approximately the raw score', () => {
    const r = computeEvacuationRisk(baseParams);
    const sum = Object.values(r.features).reduce((s, f) => s + f.contribution, 0);
    assert.ok(Math.abs(sum * 100 - r.score) < 1, `Sum ${sum * 100} vs score ${r.score}`);
  });

  test('closer fire increases risk score', () => {
    const far = computeEvacuationRisk({ ...baseParams, distanceToFireM: 5000 });
    const near = computeEvacuationRisk({ ...baseParams, distanceToFireM: 100 });
    assert.ok(near.score > far.score);
  });

  test('higher AQI increases risk score', () => {
    const low = computeEvacuationRisk({ ...baseParams, aqi: 25 });
    const high = computeEvacuationRisk({ ...baseParams, aqi: 250 });
    assert.ok(high.score > low.score);
  });

  test('fewer safe routes increases risk score', () => {
    const many = computeEvacuationRisk({ ...baseParams, safeRouteCount: 3 });
    const few = computeEvacuationRisk({ ...baseParams, safeRouteCount: 0 });
    assert.ok(few.score > many.score);
  });

  test('higher population density increases risk score', () => {
    const low = computeEvacuationRisk({ ...baseParams, populationDensity: 0.1 });
    const high = computeEvacuationRisk({ ...baseParams, populationDensity: 0.9 });
    assert.ok(high.score > low.score);
  });

  test('hospital scores higher than commercial for same conditions', () => {
    const hospital = computeEvacuationRisk({ ...baseParams, zoneType: 'HOSPITAL' });
    const commercial = computeEvacuationRisk({ ...baseParams, zoneType: 'COMMERCIAL' });
    assert.ok(hospital.score > commercial.score);
  });

  test('single-exit road scores higher than residential for same conditions', () => {
    const singleExit = computeEvacuationRisk({ ...baseParams, zoneType: 'SINGLE_EXIT_ROAD' });
    const residential = computeEvacuationRisk({ ...baseParams, zoneType: 'RESIDENTIAL' });
    assert.ok(singleExit.score > residential.score);
  });

  test('zero distance to fire gives maximum fire proximity feature', () => {
    const r = computeEvacuationRisk({ ...baseParams, distanceToFireM: 0 });
    assert.equal(r.features.fireProximity.value, 1);
  });

  test('very large distance to fire gives zero fire proximity feature', () => {
    const r = computeEvacuationRisk({ ...baseParams, distanceToFireM: 99999 });
    assert.equal(r.features.fireProximity.value, 0);
  });

  test('zero safe routes gives maximum route risk', () => {
    const r = computeEvacuationRisk({ ...baseParams, safeRouteCount: 0 });
    assert.equal(r.features.routeAvailability.value, 1.0);
  });

  test('three or more safe routes gives minimum route risk', () => {
    const r = computeEvacuationRisk({ ...baseParams, safeRouteCount: 5 });
    assert.equal(r.features.routeAvailability.value, 0.1);
  });

  test('extreme conditions produce IMMEDIATE priority', () => {
    const r = computeEvacuationRisk({
      zoneType: 'HOSPITAL',
      distanceToFireM: 50,
      aqi: 300,
      safeRouteCount: 0,
      populationDensity: 1.0,
    });
    assert.equal(r.priority, 'IMMEDIATE');
    assert.ok(r.score >= 70);
  });

  test('mild conditions produce LOW priority', () => {
    const r = computeEvacuationRisk({
      zoneType: 'COMMERCIAL',
      distanceToFireM: 10000,
      aqi: 20,
      safeRouteCount: 5,
      populationDensity: 0.1,
    });
    assert.equal(r.priority, 'LOW');
    assert.ok(r.score < 15);
  });

  test('unknown zone type falls back to RESIDENTIAL', () => {
    const r = computeEvacuationRisk({ ...baseParams, zoneType: 'UNKNOWN_TYPE' });
    assert.equal(r.zoneName, ZONE_TYPES.RESIDENTIAL.name);
  });

  test('echoes input parameters', () => {
    const r = computeEvacuationRisk(baseParams);
    assert.equal(r.inputs.distanceToFireM, baseParams.distanceToFireM);
    assert.equal(r.inputs.aqi, baseParams.aqi);
    assert.equal(r.inputs.safeRouteCount, baseParams.safeRouteCount);
    assert.equal(r.inputs.populationDensity, baseParams.populationDensity);
  });

  test('deterministic: same inputs produce same score', () => {
    const r1 = computeEvacuationRisk(baseParams);
    const r2 = computeEvacuationRisk(baseParams);
    assert.equal(r1.score, r2.score);
    assert.equal(r1.priority, r2.priority);
  });

  test('score is monotonically increasing with fire proximity', () => {
    let prevScore = -1;
    for (let d = 5000; d >= 0; d -= 500) {
      const r = computeEvacuationRisk({ ...baseParams, distanceToFireM: d });
      assert.ok(r.score >= prevScore, `Score at ${d}m (${r.score}) < prev (${prevScore})`);
      prevScore = r.score;
    }
  });

  test('score is monotonically increasing with AQI', () => {
    let prevScore = -1;
    for (let aqi = 0; aqi <= 300; aqi += 50) {
      const r = computeEvacuationRisk({ ...baseParams, aqi });
      assert.ok(r.score >= prevScore, `Score at AQI ${aqi} (${r.score}) < prev (${prevScore})`);
      prevScore = r.score;
    }
  });
});

// ---------------------------------------------------------------------------
// Zone Ranking
// ---------------------------------------------------------------------------

describe('rankZonesByRisk', () => {
  test('returns zones sorted by descending risk score', () => {
    const zones = [
      { name: 'A', zoneType: 'COMMERCIAL', distanceToFireM: 5000, aqi: 25, safeRouteCount: 3, populationDensity: 0.2 },
      { name: 'B', zoneType: 'HOSPITAL', distanceToFireM: 100, aqi: 200, safeRouteCount: 0, populationDensity: 0.9 },
      { name: 'C', zoneType: 'SCHOOL', distanceToFireM: 2000, aqi: 100, safeRouteCount: 1, populationDensity: 0.5 },
    ];
    const ranked = rankZonesByRisk(zones);
    assert.equal(ranked.length, 3);
    assert.ok(ranked[0].risk.score >= ranked[1].risk.score);
    assert.ok(ranked[1].risk.score >= ranked[2].risk.score);
    assert.equal(ranked[0].name, 'B'); // Hospital with fire nearby should be highest
  });

  test('preserves original zone properties', () => {
    const zones = [
      { name: 'Test', zoneType: 'SCHOOL', distanceToFireM: 1000, aqi: 50, safeRouteCount: 2, populationDensity: 0.5, customField: 'preserved' },
    ];
    const ranked = rankZonesByRisk(zones);
    assert.equal(ranked[0].customField, 'preserved');
    assert.equal(ranked[0].name, 'Test');
  });

  test('adds risk property to each zone', () => {
    const zones = [
      { name: 'A', zoneType: 'SCHOOL', distanceToFireM: 1000, aqi: 50, safeRouteCount: 2, populationDensity: 0.5 },
    ];
    const ranked = rankZonesByRisk(zones);
    assert.ok(ranked[0].risk);
    assert.ok(typeof ranked[0].risk.score === 'number');
  });

  test('handles empty array', () => {
    const ranked = rankZonesByRisk([]);
    assert.equal(ranked.length, 0);
  });
});

// ---------------------------------------------------------------------------
// Cell Cost for Routing
// ---------------------------------------------------------------------------

describe('cellCost', () => {
  let grid;

  test('returns Infinity for out-of-bounds', () => {
    grid = new FireGrid(10, 10);
    assert.equal(cellCost(grid, null, -1, -1), Infinity);
    assert.equal(cellCost(grid, null, 100, 100), Infinity);
  });

  test('returns Infinity for burning cells', () => {
    grid = new FireGrid(10, 10);
    grid.setState(5, 5, CELL_STATE.BURNING);
    assert.equal(cellCost(grid, null, 5, 5), Infinity);
  });

  test('returns Infinity for unburnable cells', () => {
    grid = new FireGrid(10, 10);
    grid.setState(5, 5, CELL_STATE.UNBURNABLE);
    assert.equal(cellCost(grid, null, 5, 5), Infinity);
  });

  test('returns base cost for unburned cells', () => {
    grid = new FireGrid(10, 10);
    const cost = cellCost(grid, null, 5, 5);
    assert.equal(cost, 1);
  });

  test('returns elevated cost for burned cells', () => {
    grid = new FireGrid(10, 10);
    grid.setState(5, 5, CELL_STATE.BURNED);
    const cost = cellCost(grid, null, 5, 5);
    assert.ok(cost > 1);
  });

  test('returns elevated cost for firebreak cells', () => {
    grid = new FireGrid(10, 10);
    grid.setState(5, 5, CELL_STATE.FIREBREAK);
    const cost = cellCost(grid, null, 5, 5);
    assert.ok(cost > 1);
    assert.ok(cost < Infinity);
  });

  test('returns Infinity for cells with AQI above maxSafeAQI', () => {
    grid = new FireGrid(10, 10);
    const plume = Array.from({ length: 10 }, () =>
      Array.from({ length: 10 }, () => ({ aqi: 200, pm25UgM3: 100 }))
    );
    const cost = cellCost(grid, plume, 5, 5, { maxSafeAQI: 150 });
    assert.equal(cost, Infinity);
  });

  test('adds smoke penalty for moderate AQI cells', () => {
    grid = new FireGrid(10, 10);
    const clearPlume = Array.from({ length: 10 }, () =>
      Array.from({ length: 10 }, () => ({ aqi: 25, pm25UgM3: 5 }))
    );
    const smokyPlume = Array.from({ length: 10 }, () =>
      Array.from({ length: 10 }, () => ({ aqi: 120, pm25UgM3: 40 }))
    );
    const clearCost = cellCost(grid, clearPlume, 5, 5);
    const smokyCost = cellCost(grid, smokyPlume, 5, 5);
    assert.ok(smokyCost > clearCost);
  });

  test('null plume produces base cost', () => {
    grid = new FireGrid(10, 10);
    const cost = cellCost(grid, null, 5, 5);
    assert.equal(cost, 1);
  });
});

// ---------------------------------------------------------------------------
// Dijkstra Safe Route
// ---------------------------------------------------------------------------

describe('dijkstraSafeRoute', () => {
  test('finds a path on an empty grid', () => {
    const grid = new FireGrid(10, 10);
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 9, y: 9 });
    assert.ok(result.found);
    assert.ok(result.path.length > 0);
    assert.ok(result.totalCost > 0);
  });

  test('path starts at start and ends at end', () => {
    const grid = new FireGrid(10, 10);
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 9, y: 9 });
    assert.deepEqual(result.path[0], { x: 0, y: 0 });
    assert.deepEqual(result.path[result.path.length - 1], { x: 9, y: 9 });
  });

  test('returns found=false for out-of-bounds start', () => {
    const grid = new FireGrid(10, 10);
    const result = dijkstraSafeRoute(grid, null, { x: -1, y: 0 }, { x: 9, y: 9 });
    assert.ok(!result.found);
  });

  test('returns found=false for out-of-bounds end', () => {
    const grid = new FireGrid(10, 10);
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 100, y: 100 });
    assert.ok(!result.found);
  });

  test('path avoids burning cells', () => {
    const grid = new FireGrid(10, 10);
    // Wall of fire across the middle (with a gap at y=0)
    for (let y = 1; y < 10; y++) {
      grid.setState(5, y, CELL_STATE.BURNING);
    }
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 5 }, { x: 9, y: 5 });
    assert.ok(result.found);
    // Path should not pass through any burning cell
    for (const p of result.path) {
      assert.notEqual(grid.getState(p.x, p.y), CELL_STATE.BURNING);
    }
  });

  test('path avoids unburnable cells', () => {
    const grid = new FireGrid(10, 10);
    for (let y = 0; y < 10; y++) {
      if (y !== 0) grid.setState(5, y, CELL_STATE.UNBURNABLE);
    }
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 5 }, { x: 9, y: 5 });
    assert.ok(result.found);
    for (const p of result.path) {
      assert.notEqual(grid.getState(p.x, p.y), CELL_STATE.UNBURNABLE);
    }
  });

  test('returns found=false when completely walled off', () => {
    const grid = new FireGrid(10, 10);
    // Complete wall of fire
    for (let y = 0; y < 10; y++) {
      grid.setState(5, y, CELL_STATE.BURNING);
    }
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 5 }, { x: 9, y: 5 });
    assert.ok(!result.found);
    assert.equal(result.totalCost, Infinity);
  });

  test('path avoids high-AQI cells when maxSafeAQI is set', () => {
    const grid = new FireGrid(10, 10);
    // High AQI wall with a gap
    const plume = Array.from({ length: 10 }, () =>
      Array.from({ length: 10 }, () => ({ aqi: 25, pm25UgM3: 5 }))
    );
    for (let y = 1; y < 10; y++) {
      plume[y][5] = { aqi: 300, pm25UgM3: 250 };
    }
    const result = dijkstraSafeRoute(grid, plume, { x: 0, y: 5 }, { x: 9, y: 5 }, { maxSafeAQI: 150 });
    assert.ok(result.found);
    for (const p of result.path) {
      assert.ok(plume[p.y][p.x].aqi <= 150, `Path goes through AQI ${plume[p.y][p.x].aqi}`);
    }
  });

  test('straight line path has expected cost on empty grid', () => {
    const grid = new FireGrid(10, 10);
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 3, y: 0 });
    assert.ok(result.found);
    // 3 steps right, each cost 1 = total cost 3
    assert.ok(Math.abs(result.totalCost - 3) < 0.01);
  });

  test('diagonal movement costs more than straight (sqrt(2))', () => {
    const grid = new FireGrid(10, 10);
    const straight = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 2, y: 0 });
    const diagonal = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 2, y: 2 });
    // Diagonal: 2 * sqrt(2) ≈ 2.83, Straight: 2
    // But diagonal is shorter in steps, so total cost should be less than 4 (straight x then y)
    assert.ok(diagonal.totalCost < 4);
    assert.ok(diagonal.totalCost > 2);
  });

  test('distanceM is computed correctly', () => {
    const grid = new FireGrid(10, 10, 30); // 30m cells
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 5, y: 0 });
    assert.ok(result.found);
    // 5 steps * 30m = 150m
    assert.equal(result.distanceM, 150);
  });

  test('deterministic: same inputs produce same path', () => {
    const grid = new FireGrid(10, 10);
    grid.setState(3, 3, CELL_STATE.BURNING);
    const r1 = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 9, y: 9 });
    const r2 = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 9, y: 9 });
    assert.deepEqual(r1.path, r2.path);
    assert.equal(r1.totalCost, r2.totalCost);
  });

  test('start equals end produces single-cell path', () => {
    const grid = new FireGrid(10, 10);
    const result = dijkstraSafeRoute(grid, null, { x: 5, y: 5 }, { x: 5, y: 5 });
    assert.ok(result.found);
    assert.equal(result.path.length, 1);
    assert.equal(result.totalCost, 0);
  });

  test('path prefers lower-cost route around burned areas', () => {
    const grid = new FireGrid(10, 10);
    // Burned area in the middle (passable but costly)
    for (let y = 3; y < 7; y++) {
      for (let x = 3; x < 7; x++) {
        grid.setState(x, y, CELL_STATE.BURNED);
      }
    }
    const result = dijkstraSafeRoute(grid, null, { x: 0, y: 0 }, { x: 9, y: 9 });
    assert.ok(result.found);
    // Path should go around the burned area if possible (lower total cost)
    // Count burned cells in path
    let burnedInPath = 0;
    for (const p of result.path) {
      if (grid.getState(p.x, p.y) === CELL_STATE.BURNED) burnedInPath++;
    }
    // Should minimize (ideally zero) burned cells traversed
    assert.ok(burnedInPath <= 4, `Path goes through ${burnedInPath} burned cells`);
  });
});

// ---------------------------------------------------------------------------
// Find Evacuation Routes
// ---------------------------------------------------------------------------

describe('findEvacuationRoutes', () => {
  test('finds routes to grid edges', () => {
    const grid = new FireGrid(10, 10);
    const result = findEvacuationRoutes(grid, null, { x: 5, y: 5 });
    assert.ok(result.viableRouteCount > 0);
    assert.ok(result.bestRoute);
    assert.ok(result.bestRoute.found);
  });

  test('best route is the lowest-cost route', () => {
    const grid = new FireGrid(10, 10);
    const result = findEvacuationRoutes(grid, null, { x: 5, y: 5 });
    if (result.routes.length > 1) {
      for (let i = 1; i < result.routes.length; i++) {
        assert.ok(result.routes[i - 1].totalCost <= result.routes[i].totalCost);
      }
    }
  });

  test('returns zero routes when surrounded by fire', () => {
    const grid = new FireGrid(10, 10);
    // Surround (5,5) completely with fire
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        grid.setState(5 + dx, 5 + dy, CELL_STATE.BURNING);
      }
    }
    const result = findEvacuationRoutes(grid, null, { x: 5, y: 5 });
    assert.equal(result.viableRouteCount, 0);
    assert.equal(result.bestRoute, null);
  });

  test('limits returned routes to top 5', () => {
    const grid = new FireGrid(20, 20);
    const result = findEvacuationRoutes(grid, null, { x: 10, y: 10 });
    assert.ok(result.routes.length <= 5);
  });

  test('route count matches viable route count', () => {
    const grid = new FireGrid(10, 10);
    const result = findEvacuationRoutes(grid, null, { x: 5, y: 5 });
    assert.ok(result.viableRouteCount >= result.routes.length);
  });
});

// ---------------------------------------------------------------------------
// Distance to Nearest Fire
// ---------------------------------------------------------------------------

describe('distanceToNearestFire', () => {
  test('returns Infinity when no fire exists', () => {
    const grid = new FireGrid(10, 10);
    const dist = distanceToNearestFire(grid, 5, 5);
    assert.equal(dist, Infinity);
  });

  test('returns 0 when cell itself is burning', () => {
    const grid = new FireGrid(10, 10);
    grid.setState(5, 5, CELL_STATE.BURNING);
    const dist = distanceToNearestFire(grid, 5, 5);
    assert.equal(dist, 0);
  });

  test('returns correct distance for adjacent fire', () => {
    const grid = new FireGrid(10, 10, 30); // 30m cells
    grid.setState(6, 5, CELL_STATE.BURNING);
    const dist = distanceToNearestFire(grid, 5, 5);
    assert.equal(dist, 30); // 1 cell away * 30m
  });

  test('returns correct diagonal distance', () => {
    const grid = new FireGrid(10, 10, 30);
    grid.setState(6, 6, CELL_STATE.BURNING);
    const dist = distanceToNearestFire(grid, 5, 5);
    assert.ok(Math.abs(dist - 30 * Math.SQRT2) < 0.01);
  });

  test('finds nearest among multiple fires', () => {
    const grid = new FireGrid(10, 10, 30);
    grid.setState(0, 0, CELL_STATE.BURNING);
    grid.setState(7, 5, CELL_STATE.BURNING);
    grid.setState(9, 9, CELL_STATE.BURNING);
    const dist = distanceToNearestFire(grid, 5, 5);
    // Nearest is at (7,5): 2 cells * 30m = 60m
    assert.equal(dist, 60);
  });

  test(' ignores burned cells (only counts actively burning)', () => {
    const grid = new FireGrid(10, 10, 30);
    grid.setState(6, 5, CELL_STATE.BURNED);
    const dist = distanceToNearestFire(grid, 5, 5);
    assert.equal(dist, Infinity);
  });
});

// ---------------------------------------------------------------------------
// Discrete Road Exits (regression: route counts reflect real egress nodes)
// ---------------------------------------------------------------------------

describe('Discrete Road Exit Routing', () => {
  test('findEvacuationRoutes with exits counts only reachable named exits', () => {
    const grid = new FireGrid(20, 20);
    const exits = [
      { x: 0, y: 0, name: 'North Exit' },
      { x: 19, y: 19, name: 'South Exit' },
      { x: 19, y: 0, name: 'East Exit' },
    ];
    const result = findEvacuationRoutes(grid, null, { x: 10, y: 10 }, { exits });
    assert.equal(result.viableRouteCount, 3);
    assert.ok(result.bestRoute);
    assert.ok(result.bestRoute.target.name, 'route target should carry the exit name');
  });

  test('a threatened exit reduces the viable route count', () => {
    const grid = new FireGrid(20, 20);
    const exits = [
      { x: 0, y: 0, name: 'North Exit' },
      { x: 19, y: 19, name: 'South Exit' },
    ];
    // Set the south exit cell on fire: route to it becomes impossible
    grid.setState(19, 19, CELL_STATE.BURNING);
    const result = findEvacuationRoutes(grid, null, { x: 10, y: 10 }, { exits });
    assert.equal(result.viableRouteCount, 1);
    assert.equal(result.bestRoute.target.name, 'North Exit');
  });

  test('single exit fully blocked gives zero viable routes', () => {
    const grid = new FireGrid(20, 20);
    const exits = [{ x: 19, y: 19, name: 'Only Exit' }];
    grid.setState(19, 19, CELL_STATE.BURNING);
    const result = findEvacuationRoutes(grid, null, { x: 10, y: 10 }, { exits });
    assert.equal(result.viableRouteCount, 0);
    assert.equal(result.bestRoute, null);
  });

  test('smoke above AQI 150 blocks the route to an exit (unified threshold)', () => {
    const grid = new FireGrid(20, 20);
    const plume = Array.from({ length: 20 }, () =>
      Array.from({ length: 20 }, () => ({ aqi: 25, pm25UgM3: 5 }))
    );
    // Smoke wall across the middle with AQI above 150
    for (let y = 0; y < 20; y++) {
      plume[y][10] = { aqi: 200, pm25UgM3: 150 };
    }
    const exits = [{ x: 19, y: 10, name: 'East Exit' }];
    const result = findEvacuationRoutes(grid, plume, { x: 5, y: 10 }, { exits, maxSafeAQI: 150 });
    assert.equal(result.viableRouteCount, 0, 'AQI > 150 wall should block the only exit');
  });

  test('route-loss risk discriminates: 0 exits scores higher than 3 exits', () => {
    const base = {
      zoneType: 'SINGLE_EXIT_ROAD',
      distanceToFireM: 1000,
      aqi: 100,
      populationDensity: 0.8,
    };
    const noExits = computeEvacuationRisk({ ...base, safeRouteCount: 0 });
    const threeExits = computeEvacuationRisk({ ...base, safeRouteCount: 3 });
    assert.ok(noExits.score > threeExits.score,
      `0 exits (${noExits.score}) should score higher than 3 exits (${threeExits.score})`);
    assert.equal(noExits.features.routeAvailability.value, 1.0);
    assert.equal(threeExits.features.routeAvailability.value, 0.1);
  });

  test('single-exit canyon zone reaches IMMEDIATE when its sole exit is threatened', () => {
    // Mirrors the WUI scenario narration: Summit Drive served by one exit.
    const grid = new FireGrid(60, 40, 30);
    const zone = { x: 40, y: 30 };
    const exits = [{ x: 58, y: 2, name: 'Summit Drive Exit' }];

    // Fire close to the zone
    grid.setState(42, 32, CELL_STATE.BURNING);
    const distFire = distanceToNearestFire(grid, zone.x, zone.y);

    // Sole exit threatened: exit cell and its approaches are burning
    grid.setState(58, 2, CELL_STATE.BURNING);
    grid.setState(57, 2, CELL_STATE.BURNING);
    grid.setState(58, 3, CELL_STATE.BURNING);

    const routeInfo = findEvacuationRoutes(grid, null, zone, { exits, maxSafeAQI: 150 });
    assert.equal(routeInfo.viableRouteCount, 0, 'sole exit threatened -> zero viable routes');

    const risk = computeEvacuationRisk({
      zoneType: 'SINGLE_EXIT_ROAD',
      distanceToFireM: distFire,
      aqi: 250,
      safeRouteCount: routeInfo.viableRouteCount,
      populationDensity: 0.95,
    });
    assert.equal(risk.priority, 'IMMEDIATE',
      `single-exit zone with threatened exit should be IMMEDIATE, got ${risk.priority} (score ${risk.score})`);
    assert.ok(risk.score >= 70);
  });

  test('same zone with a clear exit does not reach IMMEDIATE from route loss alone', () => {
    const grid = new FireGrid(60, 40, 30);
    const zone = { x: 40, y: 30 };
    const exits = [{ x: 58, y: 2, name: 'Summit Drive Exit' }];
    grid.setState(42, 32, CELL_STATE.BURNING);
    const distFire = distanceToNearestFire(grid, zone.x, zone.y);

    const routeInfo = findEvacuationRoutes(grid, null, zone, { exits, maxSafeAQI: 150 });
    assert.equal(routeInfo.viableRouteCount, 1, 'clear exit should be reachable');

    const risk = computeEvacuationRisk({
      zoneType: 'SINGLE_EXIT_ROAD',
      distanceToFireM: distFire,
      aqi: 250,
      safeRouteCount: routeInfo.viableRouteCount,
      populationDensity: 0.95,
    });
    const blockedRisk = computeEvacuationRisk({
      zoneType: 'SINGLE_EXIT_ROAD',
      distanceToFireM: distFire,
      aqi: 250,
      safeRouteCount: 0,
      populationDensity: 0.95,
    });
    assert.ok(blockedRisk.score > risk.score,
      `threatened exit (${blockedRisk.score}) should score higher than clear exit (${risk.score})`);
  });
});

// ---------------------------------------------------------------------------
// Trained ML Model Integration (regression: no hand-set weights)
// ---------------------------------------------------------------------------

describe('Trained ML Model Integration', () => {
  test('risk result includes live model probabilities over 5 classes', () => {
    const r = computeEvacuationRisk({
      zoneType: 'SCHOOL',
      distanceToFireM: 1000,
      aqi: 100,
      safeRouteCount: 1,
      populationDensity: 0.7,
    });
    assert.ok(r.probabilities, 'should include probabilities');
    const classes = ['LOW', 'MODERATE', 'ELEVATED', 'HIGH', 'IMMEDIATE'];
    let sum = 0;
    for (const cls of classes) {
      assert.ok(typeof r.probabilities[cls] === 'number', `missing ${cls} probability`);
      sum += r.probabilities[cls];
    }
    assert.ok(Math.abs(sum - 1) < 1e-6, `probabilities should sum to 1, got ${sum}`);
    assert.ok(classes.includes(r.predictedClass));
  });

  test('risk result includes held-out model metrics', () => {
    const r = computeEvacuationRisk({
      zoneType: 'SCHOOL',
      distanceToFireM: 1000,
      aqi: 100,
      safeRouteCount: 1,
      populationDensity: 0.7,
    });
    assert.ok(r.modelMetrics);
    assert.ok(r.modelMetrics.accuracy > 0 && r.modelMetrics.accuracy <= 1);
    assert.ok(r.modelMetrics.macroF1 > 0 && r.modelMetrics.macroF1 <= 1);
    assert.ok(r.modelMetrics.trainSize > r.modelMetrics.testSize, '70/30 split: train > test');
  });

  test('RISK_FEATURE_WEIGHTS are learned importances summing to 1', () => {
    const sum = Object.values(RISK_FEATURE_WEIGHTS).reduce((s, f) => s + f.weight, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `learned importances should sum to 1, got ${sum}`);
    for (const f of Object.values(RISK_FEATURE_WEIGHTS)) {
      assert.ok(f.weight > 0, 'every learned importance should be positive');
    }
  });

  test('feature contributions are normalized attribution summing to the score', () => {
    const r = computeEvacuationRisk({
      zoneType: 'HOSPITAL',
      distanceToFireM: 500,
      aqi: 200,
      safeRouteCount: 0,
      populationDensity: 0.9,
    });
    const sum = Object.values(r.features).reduce((s, f) => s + f.contribution, 0);
    assert.ok(Math.abs(sum * 100 - r.score) < 0.01,
      `attribution sum ${sum * 100} should equal score ${r.score}`);
  });
});
