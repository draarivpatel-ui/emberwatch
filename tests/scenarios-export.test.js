/**
 * EmberWatch Test Suite - Scenarios & Export Modules
 * Deterministic unit tests for scenario definitions and report generation.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENARIOS,
  getScenario,
  listScenarioIds,
  listScenarios,
  generateTerrain,
  applyScenario,
  getGuidedDemoSteps,
  getZoneExits,
} from '../engine/scenarios.js';
import {
  gridToLonLat,
  exportFirePerimeterGeoJSON,
  exportPlumeGeoJSON,
  exportZonesGeoJSON,
  exportRoutesGeoJSON,
  exportFireBehaviorCSV,
  exportZoneRiskCSV,
  exportTelemetryCSV,
  exportSituationReport,
  sanitizeCSVField,
} from '../engine/export.js';
import { FireGrid, CELL_STATE, createPRNG, stepFire } from '../engine/cellular.js';
import { computeFireBehavior } from '../engine/rothermel.js';
import { computeEvacuationRisk } from '../engine/evacuate.js';
import { plumeGrid } from '../engine/plume.js';

// ---------------------------------------------------------------------------
// Scenario Definitions
// ---------------------------------------------------------------------------

describe('Scenario Definitions', () => {
  test('has exactly 4 scenarios', () => {
    assert.equal(Object.keys(SCENARIOS).length, 4);
  });

  test('scenario IDs are correct', () => {
    const ids = listScenarioIds();
    assert.ok(ids.includes('CALIFORNIA_CHAPARRAL'));
    assert.ok(ids.includes('MIDWEST_GRASSFIRE'));
    assert.ok(ids.includes('PACIFIC_NW_TIMBER'));
    assert.ok(ids.includes('WUI_SUBURB_SINGLE_EXIT'));
  });

  test('each scenario has required top-level properties', () => {
    for (const scenario of listScenarios()) {
      assert.ok(scenario.id, 'id');
      assert.ok(scenario.name, 'name');
      assert.ok(scenario.shortName, 'shortName');
      assert.ok(scenario.region, 'region');
      assert.ok(scenario.description, 'description');
      assert.ok(scenario.longDescription, 'longDescription');
      assert.ok(scenario.grid, 'grid');
      assert.ok(scenario.fire, 'fire');
      assert.ok(scenario.plume, 'plume');
      assert.ok(scenario.terrain, 'terrain');
      assert.ok(Array.isArray(scenario.ignitions), 'ignitions');
      assert.ok(Array.isArray(scenario.zones), 'zones');
      assert.ok(Array.isArray(scenario.shelters), 'shelters');
      assert.ok(Array.isArray(scenario.demoNarrative), 'demoNarrative');
    }
  });

  test('each scenario grid has valid dimensions', () => {
    for (const scenario of listScenarios()) {
      assert.ok(scenario.grid.width > 0);
      assert.ok(scenario.grid.height > 0);
      assert.ok(scenario.grid.cellSizeM > 0);
    }
  });

  test('each scenario fire params have valid fuel model', () => {
    const validFuels = ['SHORT_GRASS', 'CHAPARRAL_BRUSH', 'TIMBER_LITTER', 'SLASH'];
    for (const scenario of listScenarios()) {
      assert.ok(validFuels.includes(scenario.fire.fuelModelId), `${scenario.id} fuel model`);
    }
  });

  test('each scenario fire params have valid ranges', () => {
    for (const scenario of listScenarios()) {
      assert.ok(scenario.fire.windSpeedMph >= 0 && scenario.fire.windSpeedMph <= 80);
      assert.ok(scenario.fire.windDirectionDeg >= 0 && scenario.fire.windDirectionDeg < 360);
      assert.ok(scenario.fire.slopeDeg >= 0 && scenario.fire.slopeDeg <= 60);
      assert.ok(scenario.fire.deadFuelMoisture > 0 && scenario.fire.deadFuelMoisture < 1);
      assert.ok(scenario.fire.tickMinutes > 0);
    }
  });

  test('each scenario plume params have valid stability class', () => {
    const validClasses = ['A', 'B', 'C', 'D', 'E', 'F'];
    for (const scenario of listScenarios()) {
      assert.ok(validClasses.includes(scenario.plume.stabilityClass));
    }
  });

  test('each scenario has at least one ignition point', () => {
    for (const scenario of listScenarios()) {
      assert.ok(scenario.ignitions.length > 0, `${scenario.id} needs ignitions`);
    }
  });

  test('each scenario has at least one vulnerable zone', () => {
    for (const scenario of listScenarios()) {
      assert.ok(scenario.zones.length > 0, `${scenario.id} needs zones`);
    }
  });

  test('each scenario has at least one shelter', () => {
    for (const scenario of listScenarios()) {
      assert.ok(scenario.shelters.length > 0, `${scenario.id} needs shelters`);
    }
  });

  test('each scenario has exactly 6 demo narrative steps', () => {
    for (const scenario of listScenarios()) {
      assert.equal(scenario.demoNarrative.length, 6, `${scenario.id} narrative`);
    }
  });

  test('each zone has valid type, position, and name', () => {
    const validTypes = ['SCHOOL', 'HOSPITAL', 'SENIOR_CENTER', 'SINGLE_EXIT_ROAD', 'RESIDENTIAL', 'COMMERCIAL'];
    for (const scenario of listScenarios()) {
      for (const zone of scenario.zones) {
        assert.ok(validTypes.includes(zone.type), `${scenario.id} zone type ${zone.type}`);
        assert.ok(typeof zone.x === 'number');
        assert.ok(typeof zone.y === 'number');
        assert.ok(zone.x >= 0 && zone.x < scenario.grid.width);
        assert.ok(zone.y >= 0 && zone.y < scenario.grid.height);
        assert.ok(zone.name);
        assert.ok(typeof zone.populationDensity === 'number');
      }
    }
  });

  test('ignition points are within grid bounds', () => {
    for (const scenario of listScenarios()) {
      for (const ign of scenario.ignitions) {
        assert.ok(ign.x >= 0 && ign.x < scenario.grid.width);
        assert.ok(ign.y >= 0 && ign.y < scenario.grid.height);
      }
    }
  });

  test('shelter positions are within grid bounds', () => {
    for (const scenario of listScenarios()) {
      for (const shelter of scenario.shelters) {
        assert.ok(shelter.x >= 0 && shelter.x < scenario.grid.width);
        assert.ok(shelter.y >= 0 && shelter.y < scenario.grid.height);
        assert.ok(shelter.name);
      }
    }
  });

  test('getScenario returns correct scenario', () => {
    const s = getScenario('CALIFORNIA_CHAPARRAL');
    assert.ok(s);
    assert.equal(s.id, 'CALIFORNIA_CHAPARRAL');
  });

  test('getScenario returns null for unknown id', () => {
    assert.equal(getScenario('UNKNOWN'), null);
  });

  test('listScenarios returns array of 4', () => {
    const scenarios = listScenarios();
    assert.equal(scenarios.length, 4);
    assert.ok(Array.isArray(scenarios));
  });

  test('California scenario uses CHAPARRAL_BRUSH fuel', () => {
    assert.equal(SCENARIOS.CALIFORNIA_CHAPARRAL.fire.fuelModelId, 'CHAPARRAL_BRUSH');
  });

  test('Midwest scenario uses SHORT_GRASS fuel', () => {
    assert.equal(SCENARIOS.MIDWEST_GRASSFIRE.fire.fuelModelId, 'SHORT_GRASS');
  });

  test('Pacific NW scenario uses TIMBER_LITTER fuel', () => {
    assert.equal(SCENARIOS.PACIFIC_NW_TIMBER.fire.fuelModelId, 'TIMBER_LITTER');
  });

  test('WUI scenario has SINGLE_EXIT_ROAD zone', () => {
    const types = SCENARIOS.WUI_SUBURB_SINGLE_EXIT.zones.map(z => z.type);
    assert.ok(types.includes('SINGLE_EXIT_ROAD'));
  });

  test('California scenario has high wind speed (Santa Ana)', () => {
    assert.ok(SCENARIOS.CALIFORNIA_CHAPARRAL.fire.windSpeedMph >= 30);
  });

  test('all scenarios have unique ids', () => {
    const ids = listScenarioIds();
    const unique = new Set(ids);
    assert.equal(ids.length, unique.size);
  });
});

// ---------------------------------------------------------------------------
// Terrain Generation
// ---------------------------------------------------------------------------

describe('Terrain Generation', () => {
  test('generates array of correct length', () => {
    const terrain = { type: 'ridge', baseElevation: 100, ridgeHeight: 500, ridgeDirection: 'NW_SE' };
    const elevations = generateTerrain(terrain, 10, 20);
    assert.equal(elevations.length, 200);
  });

  test('ridge terrain has variation', () => {
    const terrain = { type: 'ridge', baseElevation: 100, ridgeHeight: 500, ridgeDirection: 'NW_SE' };
    const elevations = generateTerrain(terrain, 20, 20);
    const min = Math.min(...elevations);
    const max = Math.max(...elevations);
    assert.ok(max > min, 'Ridge should have elevation variation');
  });

  test('rolling terrain has variation', () => {
    const terrain = { type: 'rolling', baseElevation: 100, ridgeHeight: 200, ridgeDirection: 'E_W' };
    const elevations = generateTerrain(terrain, 20, 20);
    const min = Math.min(...elevations);
    const max = Math.max(...elevations);
    assert.ok(max > min);
  });

  test('gentle terrain has variation', () => {
    const terrain = { type: 'gentle', baseElevation: 100, ridgeHeight: 200, ridgeDirection: 'NW_SE' };
    const elevations = generateTerrain(terrain, 20, 20);
    const min = Math.min(...elevations);
    const max = Math.max(...elevations);
    assert.ok(max > min);
  });

  test('steep_ridge terrain has variation', () => {
    const terrain = { type: 'steep_ridge', baseElevation: 100, ridgeHeight: 800, ridgeDirection: 'N_S' };
    const elevations = generateTerrain(terrain, 20, 20);
    const min = Math.min(...elevations);
    const max = Math.max(...elevations);
    assert.ok(max > min);
  });

  test('unknown terrain type uses base elevation', () => {
    const terrain = { type: 'unknown', baseElevation: 500, ridgeHeight: 500, ridgeDirection: 'N_S' };
    const elevations = generateTerrain(terrain, 5, 5);
    for (const e of elevations) {
      assert.equal(e, 500);
    }
  });

  test('all elevations are finite numbers', () => {
    for (const scenario of listScenarios()) {
      const elevations = generateTerrain(scenario.terrain, scenario.grid.width, scenario.grid.height);
      for (const e of elevations) {
        assert.ok(Number.isFinite(e));
      }
    }
  });

  test('terrain generation is deterministic', () => {
    const terrain = { type: 'ridge', baseElevation: 100, ridgeHeight: 500, ridgeDirection: 'NW_SE' };
    const e1 = generateTerrain(terrain, 10, 10);
    const e2 = generateTerrain(terrain, 10, 10);
    assert.deepEqual(Array.from(e1), Array.from(e2));
  });
});

// ---------------------------------------------------------------------------
// Apply Scenario to Grid
// ---------------------------------------------------------------------------

describe('Apply Scenario', () => {
  test('applies terrain elevations to grid', () => {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);

    // Check that elevations were set (not all zero)
    let nonZero = 0;
    for (let i = 0; i < grid.elevation.length; i++) {
      if (grid.elevation[i] !== 0) nonZero++;
    }
    assert.ok(nonZero > 0);
  });

  test('applies firebreaks to grid', () => {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);

    // Check firebreak cells exist
    const counts = grid.countStates();
    assert.ok(counts.firebreak > 0, 'Should have firebreak cells');
  });

  test('applies ignitions to grid', () => {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);

    const counts = grid.countStates();
    assert.ok(counts.burning > 0, 'Should have burning cells from ignitions');
  });

  test('ignition points are at correct locations', () => {
    const scenario = getScenario('MIDWEST_GRASSFIRE');
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);

    for (const ign of scenario.ignitions) {
      assert.equal(grid.getState(ign.x, ign.y), CELL_STATE.BURNING);
    }
  });

  test('sets fuel load variation', () => {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);

    // Fuel loads should vary (not all 1.0)
    let allSame = true;
    const first = grid.getFuelLoad(0, 0);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (grid.getFuelLoad(x, y) !== first) {
          allSame = false;
          break;
        }
      }
      if (!allSame) break;
    }
    assert.ok(!allSame, 'Fuel loads should vary across the grid');
  });

  test('all fuel loads are in valid range after apply', () => {
    const scenario = getScenario('PACIFIC_NW_TIMBER');
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);

    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const load = grid.getFuelLoad(x, y);
        assert.ok(load >= 0 && load <= 1, `Fuel load ${load} at (${x},${y})`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Guided Demo Steps
// ---------------------------------------------------------------------------

describe('Guided Demo Steps', () => {
  test('returns exactly 6 steps', () => {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const steps = getGuidedDemoSteps(scenario);
    assert.equal(steps.length, 6);
  });

  test('each step has required properties', () => {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const steps = getGuidedDemoSteps(scenario);
    for (const step of steps) {
      assert.ok(typeof step.step === 'number');
      assert.ok(step.title);
      assert.ok(step.description);
      assert.ok(step.action);
      assert.ok(step.narration);
    }
  });

  test('steps are numbered 1 through 6', () => {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const steps = getGuidedDemoSteps(scenario);
    for (let i = 0; i < steps.length; i++) {
      assert.equal(steps[i].step, i + 1);
    }
  });

  test('step actions are valid', () => {
    const validActions = ['load_scenario', 'show_fire_behavior', 'run_simulation', 'show_plume', 'show_routes', 'export_report'];
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const steps = getGuidedDemoSteps(scenario);
    for (const step of steps) {
      assert.ok(validActions.includes(step.action), `Invalid action: ${step.action}`);
    }
  });

  test('narration comes from scenario demoNarrative', () => {
    const scenario = getScenario('MIDWEST_GRASSFIRE');
    const steps = getGuidedDemoSteps(scenario);
    for (let i = 0; i < steps.length; i++) {
      assert.equal(steps[i].narration, scenario.demoNarrative[i]);
    }
  });

  test('works for all scenarios', () => {
    for (const scenario of listScenarios()) {
      const steps = getGuidedDemoSteps(scenario);
      assert.equal(steps.length, 6, `${scenario.id} should have 6 steps`);
    }
  });
});

// ---------------------------------------------------------------------------
// Grid to Lon/Lat Conversion
// ---------------------------------------------------------------------------

describe('gridToLonLat', () => {
  test('origin maps to origin', () => {
    const origin = { lat: 34.0, lon: -118.0 };
    const result = gridToLonLat(0, 0, 30, origin);
    assert.equal(result.lat, origin.lat);
    assert.equal(result.lon, origin.lon);
  });

  test('positive grid X increases longitude (east)', () => {
    const origin = { lat: 34.0, lon: -118.0 };
    const result = gridToLonLat(10, 0, 30, origin);
    assert.ok(result.lon > origin.lon);
    assert.equal(result.lat, origin.lat);
  });

  test('positive grid Y decreases latitude (North-up sign: grid Y increases south)', () => {
    const origin = { lat: 34.0, lon: -118.0 };
    const result = gridToLonLat(0, 10, 30, origin);
    assert.ok(result.lat < origin.lat, 'grid Y increasing southward must decrease latitude');
    assert.equal(result.lon, origin.lon);
  });

  test('uses default origin when not specified', () => {
    const result = gridToLonLat(0, 0, 30);
    assert.equal(result.lat, 34.0);
    assert.equal(result.lon, -118.0);
  });

  test('larger cell size produces larger degree offset', () => {
    const origin = { lat: 34.0, lon: -118.0 };
    const small = gridToLonLat(10, 0, 10, origin);
    const large = gridToLonLat(10, 0, 100, origin);
    assert.ok(large.lon - origin.lon > small.lon - origin.lon);
  });
});

// ---------------------------------------------------------------------------
// GeoJSON Export
// ---------------------------------------------------------------------------

describe('GeoJSON Export', () => {
  test('exportFirePerimeterGeoJSON returns valid FeatureCollection', () => {
    const grid = new FireGrid(10, 10);
    grid.ignite(5, 5);
    grid.setState(2, 2, CELL_STATE.BURNED);
    grid.setState(0, 0, CELL_STATE.FIREBREAK);

    const geojson = exportFirePerimeterGeoJSON(grid);
    assert.equal(geojson.type, 'FeatureCollection');
    assert.ok(Array.isArray(geojson.features));
    assert.ok(geojson.features.length > 0);
    assert.ok(geojson.metadata);
  });

  test('fire perimeter features have correct structure', () => {
    const grid = new FireGrid(10, 10);
    grid.ignite(5, 5);

    const geojson = exportFirePerimeterGeoJSON(grid);
    for (const feature of geojson.features) {
      assert.equal(feature.type, 'Feature');
      assert.ok(feature.geometry);
      assert.ok(feature.properties);
      assert.ok(Array.isArray(feature.geometry.coordinates));
      assert.equal(feature.geometry.coordinates.length, 2);
    }
  });

  test('exportPlumeGeoJSON returns valid FeatureCollection', () => {
    const plume = plumeGrid({
      emissionRateGs: 5000,
      windSpeedMs: 10,
      windDirectionDeg: 270,
      stabilityClass: 'D',
      sourceX: 0,
      sourceY: 0,
      gridWidth: 10,
      gridHeight: 10,
      cellSizeM: 30,
    });

    const geojson = exportPlumeGeoJSON(plume);
    assert.equal(geojson.type, 'FeatureCollection');
    assert.ok(Array.isArray(geojson.features));
    assert.equal(geojson.metadata.pollutant, 'PM2.5');
  });

  test('exportZonesGeoJSON returns valid FeatureCollection', () => {
    const zones = [
      {
        name: 'Test School',
        type: 'SCHOOL',
        x: 5,
        y: 5,
        populationDensity: 0.7,
        risk: computeEvacuationRisk({
          zoneType: 'SCHOOL',
          distanceToFireM: 500,
          aqi: 100,
          safeRouteCount: 1,
          populationDensity: 0.7,
        }),
      },
    ];

    const geojson = exportZonesGeoJSON(zones);
    assert.equal(geojson.type, 'FeatureCollection');
    assert.equal(geojson.features.length, 1);
    assert.equal(geojson.features[0].properties.name, 'Test School');
    assert.ok(geojson.features[0].properties.riskScore > 0);
  });

  test('exportRoutesGeoJSON returns valid FeatureCollection with LineString', () => {
    const routes = [
      {
        path: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }],
        totalCost: 2.83,
        distanceM: 60,
        target: { name: 'Shelter A' },
      },
    ];

    const geojson = exportRoutesGeoJSON(routes);
    assert.equal(geojson.type, 'FeatureCollection');
    assert.equal(geojson.features.length, 1);
    assert.equal(geojson.features[0].geometry.type, 'LineString');
    assert.equal(geojson.features[0].geometry.coordinates.length, 3);
  });

  test('GeoJSON metadata includes generator', () => {
    const grid = new FireGrid(5, 5);
    const geojson = exportFirePerimeterGeoJSON(grid);
    assert.equal(geojson.metadata.generator, 'EmberWatch');
    assert.ok(geojson.metadata.version);
  });

  test('empty grid produces empty features array', () => {
    const grid = new FireGrid(5, 5);
    // All cells unburned - no fire, no burned, no firebreak
    const geojson = exportFirePerimeterGeoJSON(grid);
    assert.equal(geojson.features.length, 0);
  });
});

// ---------------------------------------------------------------------------
// CSV Export
// ---------------------------------------------------------------------------

describe('CSV Export', () => {
  test('exportFireBehaviorCSV returns valid CSV with headers', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 20,
      windDirectionDeg: 270,
      slopeDeg: 15,
      deadFuelMoisture: 0.06,
    });

    const csv = exportFireBehaviorCSV(fb);
    const lines = csv.split('\n');
    assert.ok(lines.length > 5);
    assert.ok(lines[0].includes('Parameter'));
    assert.ok(lines[0].includes('Value'));
    assert.ok(lines[0].includes('Unit'));
  });

  test('exportFireBehaviorCSV includes ROS row', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 20,
      deadFuelMoisture: 0.06,
    });
    const csv = exportFireBehaviorCSV(fb);
    assert.ok(csv.includes('Rate of Spread'));
    assert.ok(csv.includes('m/min'));
  });

  test('exportFireBehaviorCSV includes intensity row', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 20,
      deadFuelMoisture: 0.06,
    });
    const csv = exportFireBehaviorCSV(fb);
    assert.ok(csv.includes('Byram Fireline Intensity'));
    assert.ok(csv.includes('kW/m'));
  });

  test('exportZoneRiskCSV returns valid CSV', () => {
    const zones = [
      {
        name: 'School A',
        type: 'SCHOOL',
        risk: computeEvacuationRisk({
          zoneType: 'SCHOOL',
          distanceToFireM: 500,
          aqi: 100,
          safeRouteCount: 1,
          populationDensity: 0.7,
        }),
      },
      {
        name: 'Hospital B',
        type: 'HOSPITAL',
        risk: computeEvacuationRisk({
          zoneType: 'HOSPITAL',
          distanceToFireM: 200,
          aqi: 150,
          safeRouteCount: 0,
          populationDensity: 0.5,
        }),
      },
    ];

    const csv = exportZoneRiskCSV(zones);
    const lines = csv.split('\n');
    assert.equal(lines.length, 3); // Header + 2 zones
    assert.ok(lines[0].includes('Zone Name'));
    assert.ok(lines[0].includes('Risk Score'));
    assert.ok(lines[0].includes('Priority'));
    assert.ok(csv.includes('School A'));
    assert.ok(csv.includes('Hospital B'));
  });

  test('exportTelemetryCSV returns valid CSV', () => {
    const history = [
      { tick: 1, newIgnitions: 3, burning: 4, burned: 0, unburned: 96, burnedAreaHa: 0.36, containmentPct: 50 },
      { tick: 2, newIgnitions: 5, burning: 6, burned: 3, unburned: 91, burnedAreaHa: 0.81, containmentPct: 45 },
    ];

    const csv = exportTelemetryCSV(history);
    const lines = csv.split('\n');
    assert.equal(lines.length, 3); // Header + 2 rows
    assert.ok(lines[0].includes('Tick'));
    assert.ok(lines[0].includes('Burned Area'));
    assert.ok(lines[0].includes('Containment'));
  });

  test('CSV fields are quoted', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 20,
      deadFuelMoisture: 0.06,
    });
    const csv = exportFireBehaviorCSV(fb);
    const lines = csv.split('\n');
    // Every field should be wrapped in double quotes
    assert.ok(lines[0].startsWith('"'));
    assert.ok(lines[0].includes('","'));
  });

  test('exportZoneRiskCSV handles zones without risk', () => {
    const zones = [
      { name: 'No Risk Zone', type: 'SCHOOL' }, // No risk property
    ];
    const csv = exportZoneRiskCSV(zones);
    const lines = csv.split('\n');
    // Should only have header (zone without risk is skipped)
    assert.equal(lines.length, 1);
  });
});

// ---------------------------------------------------------------------------
// CSV Formula Injection & RFC 4180 Sanitization (regression)
// ---------------------------------------------------------------------------

describe('CSV Sanitization - Formula Injection & RFC 4180', () => {
  test('sanitizeCSVField neutralizes = prefix', () => {
    const result = sanitizeCSVField('=cmd|"/c calc"!A1');
    assert.ok(result.startsWith('"\''), 'should prefix with single quote inside quotes');
    assert.ok(result.includes("'=cmd|"), 'formula trigger should be neutralized');
  });

  test('sanitizeCSVField neutralizes + prefix', () => {
    const result = sanitizeCSVField('+SUM(A1:A10)');
    assert.ok(result.includes("'+SUM"), 'should prefix with single quote');
  });

  test('sanitizeCSVField neutralizes - prefix on strings', () => {
    const result = sanitizeCSVField('-1+1');
    assert.ok(result.includes("'-1+1"), 'should prefix with single quote');
  });

  test('sanitizeCSVField neutralizes @ prefix', () => {
    const result = sanitizeCSVField('@eval("malicious")');
    assert.ok(result.includes("'@eval"), 'should prefix with single quote');
  });

  test('sanitizeCSVField neutralizes formula after leading spaces', () => {
    const result = sanitizeCSVField('  =cmd|"/c calc"!A1');
    assert.ok(result.includes("'  =cmd|"), 'should detect formula after leading spaces');
  });

  test('sanitizeCSVField neutralizes formula after leading tabs', () => {
    const result = sanitizeCSVField('\t=cmd|"/c calc"!A1');
    assert.ok(result.includes("'\t=cmd|"), 'should detect formula after leading tabs');
  });

  test('sanitizeCSVField neutralizes formula after leading CR', () => {
    const result = sanitizeCSVField('\r=cmd|"/c calc"!A1');
    assert.ok(result.includes("'\r=cmd|"), 'should detect formula after leading CR');
  });

  test('sanitizeCSVField preserves genuine negative numbers', () => {
    const result = sanitizeCSVField(-5);
    assert.equal(result, '"-5"', 'JS numbers should pass through without quote prefix');
  });

  test('sanitizeCSVField preserves genuine positive numbers', () => {
    const result = sanitizeCSVField(42.5);
    assert.equal(result, '"42.5"');
  });

  test('sanitizeCSVField escapes embedded double quotes per RFC 4180', () => {
    const result = sanitizeCSVField('Say "Hello" World');
    assert.equal(result, '"Say ""Hello"" World"');
  });

  test('sanitizeCSVField handles embedded newlines', () => {
    const result = sanitizeCSVField('line1\nline2');
    assert.equal(result, '"line1\nline2"', 'newline should be preserved inside quotes');
  });

  test('sanitizeCSVField handles embedded carriage returns', () => {
    const result = sanitizeCSVField('line1\rline2');
    assert.equal(result, '"line1\rline2"');
  });

  test('sanitizeCSVField handles embedded commas', () => {
    const result = sanitizeCSVField('foo,bar,baz');
    assert.equal(result, '"foo,bar,baz"');
  });

  test('sanitizeCSVField handles plain strings without modification', () => {
    const result = sanitizeCSVField('Oak View Elementary');
    assert.equal(result, '"Oak View Elementary"');
  });

  test('exportZoneRiskCSV neutralizes formula injection in zone names', () => {
    const zones = [
      {
        name: '=cmd|"/c calc"!A1',
        type: 'SCHOOL',
        risk: computeEvacuationRisk({
          zoneType: 'SCHOOL',
          distanceToFireM: 500,
          aqi: 100,
          safeRouteCount: 1,
          populationDensity: 0.7,
        }),
      },
    ];
    const csv = exportZoneRiskCSV(zones);
    // The malicious name should be neutralized with a single-quote prefix
    assert.ok(csv.includes("'=cmd|"), 'formula injection should be neutralized in export');
    // The raw un-neutralized formula should NOT appear as a field value
    const lines = csv.split('\n');
    const dataLine = lines[1];
    assert.ok(!dataLine.startsWith('"=cmd|'), 'raw formula should not appear un-neutralized');
  });

  test('exportZoneRiskCSV escapes embedded quotes in zone names', () => {
    const zones = [
      {
        name: 'School "A" Building',
        type: 'SCHOOL',
        risk: computeEvacuationRisk({
          zoneType: 'SCHOOL',
          distanceToFireM: 500,
          aqi: 100,
          safeRouteCount: 1,
          populationDensity: 0.7,
        }),
      },
    ];
    const csv = exportZoneRiskCSV(zones);
    assert.ok(csv.includes('""A""'), 'embedded quotes should be doubled per RFC 4180');
  });

  test('exportFireBehaviorCSV uses sanitized fields', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 20,
      deadFuelMoisture: 0.06,
    });
    const csv = exportFireBehaviorCSV(fb);
    const lines = csv.split('\n');
    // Every field should still be quoted
    assert.ok(lines[0].startsWith('"'));
    assert.ok(lines[0].includes('","'));
  });

  test('exportTelemetryCSV uses sanitized fields', () => {
    const history = [
      { tick: 1, newIgnitions: 3, burning: 4, burned: 0, unburned: 96, burnedAreaHa: 0.36, containmentPct: 50 },
    ];
    const csv = exportTelemetryCSV(history);
    const lines = csv.split('\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith('"'));
  });
});

// ---------------------------------------------------------------------------
// Situation Report Export
// ---------------------------------------------------------------------------

describe('Situation Report Export', () => {
  function buildTestReport() {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);

    const fb = computeFireBehavior(scenario.fire);

    // Run a few ticks
    const rng = createPRNG(42);
    for (let i = 0; i < 5; i++) {
      stepFire(grid, { ...scenario.fire, random: rng });
    }

    const plume = plumeGrid({
      ...scenario.plume,
      sourceX: scenario.ignitions[0].x * grid.cellSizeM,
      sourceY: scenario.ignitions[0].y * grid.cellSizeM,
      gridWidth: grid.width,
      gridHeight: grid.height,
      cellSizeM: grid.cellSizeM,
    });

    const zones = scenario.zones.map(z => ({
      ...z,
      risk: computeEvacuationRisk({
        zoneType: z.type,
        distanceToFireM: 1000,
        aqi: 100,
        safeRouteCount: 1,
        populationDensity: z.populationDensity,
      }),
    }));

    return exportSituationReport({
      scenario,
      fireBehavior: fb,
      grid,
      plume,
      zones,
      routes: [],
      telemetryHistory: [],
      timestamp: '2026-01-15T12:00:00.000Z',
    });
  }

  test('returns object with correct report type', () => {
    const report = buildTestReport();
    assert.equal(report.reportType, 'EmberWatch Situation Report');
    assert.ok(report.version);
  });

  test('includes scenario information', () => {
    const report = buildTestReport();
    assert.ok(report.scenario);
    assert.ok(report.scenario.id);
    assert.ok(report.scenario.name);
    assert.ok(report.scenario.region);
  });

  test('includes fire behavior summary', () => {
    const report = buildTestReport();
    assert.ok(report.fireBehavior);
    assert.ok(typeof report.fireBehavior.rateOfSpread_mMin === 'number');
    assert.ok(typeof report.fireBehavior.byramIntensity_kWM === 'number');
    assert.ok(typeof report.fireBehavior.flameLength_m === 'number');
    assert.ok(report.fireBehavior.severityClass);
  });

  test('includes simulation state', () => {
    const report = buildTestReport();
    assert.ok(report.simulation);
    assert.ok(typeof report.simulation.tick === 'number');
    assert.ok(report.simulation.gridDimensions);
    assert.ok(typeof report.simulation.burnedAreaHa === 'number');
    assert.ok(typeof report.simulation.containmentPct === 'number');
  });

  test('includes vulnerable zones', () => {
    const report = buildTestReport();
    assert.ok(Array.isArray(report.vulnerableZones));
    assert.ok(report.vulnerableZones.length > 0);
    for (const zone of report.vulnerableZones) {
      assert.ok(zone.name);
      assert.ok(zone.type);
      assert.ok(typeof zone.riskScore === 'number');
      assert.ok(zone.priority);
    }
  });

  test('includes disclaimer', () => {
    const report = buildTestReport();
    assert.ok(report.disclaimer);
    assert.ok(report.disclaimer.includes('EmberWatch'));
  });

  test('includes timestamp', () => {
    const report = buildTestReport();
    assert.equal(report.generatedAt, '2026-01-15T12:00:00.000Z');
  });

  test('report is JSON-serializable', () => {
    const report = buildTestReport();
    const json = JSON.stringify(report);
    assert.ok(json.length > 0);
    const parsed = JSON.parse(json);
    assert.equal(parsed.reportType, 'EmberWatch Situation Report');
  });

  test('includes smoke plume summary', () => {
    const report = buildTestReport();
    assert.ok(report.smokePlume);
    assert.ok(typeof report.smokePlume.maxAQI === 'number');
    assert.ok(typeof report.smokePlume.avgPm25 === 'number');
  });
});

// ---------------------------------------------------------------------------
// Integration: Full Pipeline
// ---------------------------------------------------------------------------

describe('Integration - Full Pipeline', () => {
  test('scenario -> fire behavior -> simulation -> plume -> risk -> export', () => {
    const scenario = getScenario('MIDWEST_GRASSFIRE');

    // 1. Fire behavior
    const fb = computeFireBehavior(scenario.fire);
    assert.ok(fb.rateOfSpread_mMin > 0);

    // 2. Grid setup and simulation
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);
    const rng = createPRNG(12345);
    for (let i = 0; i < 10; i++) {
      stepFire(grid, { ...scenario.fire, random: rng });
    }
    assert.ok(grid.tick === 10);

    // 3. Plume
    const plume = plumeGrid({
      ...scenario.plume,
      sourceX: scenario.ignitions[0].x * grid.cellSizeM,
      sourceY: scenario.ignitions[0].y * grid.cellSizeM,
      gridWidth: grid.width,
      gridHeight: grid.height,
      cellSizeM: grid.cellSizeM,
    });
    assert.equal(plume.length, grid.height);

    // 4. Risk assessment
    const zones = scenario.zones.map(z => ({
      ...z,
      risk: computeEvacuationRisk({
        zoneType: z.type,
        distanceToFireM: 500,
        aqi: plume[z.y]?.[z.x]?.aqi || 50,
        safeRouteCount: 1,
        populationDensity: z.populationDensity,
      }),
    }));
    assert.equal(zones.length, scenario.zones.length);

    // 5. Export
    const report = exportSituationReport({
      scenario,
      fireBehavior: fb,
      grid,
      plume,
      zones,
      routes: [],
      telemetryHistory: [],
    });
    assert.ok(report.reportType);

    const geojson = exportFirePerimeterGeoJSON(grid);
    assert.equal(geojson.type, 'FeatureCollection');

    const csv = exportFireBehaviorCSV(fb);
    assert.ok(csv.includes('Rate of Spread'));
  });

  test('all four scenarios produce valid fire behavior', () => {
    for (const scenario of listScenarios()) {
      const fb = computeFireBehavior(scenario.fire);
      assert.ok(fb.rateOfSpread_mMin > 0, `${scenario.id} ROS`);
      assert.ok(fb.byramIntensity_kWM > 0, `${scenario.id} intensity`);
      assert.ok(fb.flameLength_m > 0, `${scenario.id} flame length`);
      assert.ok(fb.severityClass, `${scenario.id} severity`);
    }
  });

  test('all four scenarios can be applied to grids', () => {
    for (const scenario of listScenarios()) {
      const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
      applyScenario(grid, scenario);
      const counts = grid.countStates();
      assert.ok(counts.burning > 0, `${scenario.id} should have burning cells`);
    }
  });

  test('deterministic full pipeline produces identical results', () => {
    function runPipeline() {
      const scenario = getScenario('CALIFORNIA_CHAPARRAL');
      const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
      applyScenario(grid, scenario);
      const rng = createPRNG(99999);
      for (let i = 0; i < 10; i++) {
        stepFire(grid, { ...scenario.fire, random: rng });
      }
      return grid.burnedAreaHectares();
    }

    const area1 = runPipeline();
    const area2 = runPipeline();
    assert.equal(area1, area2);
  });
});

// ---------------------------------------------------------------------------
// Discrete Road Exits (regression: no more counting arbitrary map-edge cells)
// ---------------------------------------------------------------------------

describe('Discrete Road Exits', () => {
  test('every scenario defines 1-3 discrete road exit nodes', () => {
    for (const scenario of listScenarios()) {
      assert.ok(Array.isArray(scenario.roadExits), `${scenario.id} needs roadExits`);
      assert.ok(scenario.roadExits.length >= 1 && scenario.roadExits.length <= 3,
        `${scenario.id} should have 1-3 exits, has ${scenario.roadExits.length}`);
    }
  });

  test('exit nodes are within grid bounds and have unique ids and names', () => {
    for (const scenario of listScenarios()) {
      const ids = new Set();
      for (const exit of scenario.roadExits) {
        assert.ok(exit.x >= 0 && exit.x < scenario.grid.width, `${scenario.id} exit x`);
        assert.ok(exit.y >= 0 && exit.y < scenario.grid.height, `${scenario.id} exit y`);
        assert.ok(exit.name, `${scenario.id} exit name`);
        assert.ok(!ids.has(exit.id), `${scenario.id} duplicate exit id ${exit.id}`);
        ids.add(exit.id);
      }
    }
  });

  test('single-exit zones reference exactly one exit', () => {
    for (const scenario of listScenarios()) {
      for (const zone of scenario.zones) {
        if (zone.type === 'SINGLE_EXIT_ROAD') {
          const exits = getZoneExits(scenario, zone);
          assert.equal(exits.length, 1, `${scenario.id}/${zone.name} should be served by exactly 1 exit`);
        }
      }
    }
  });

  test('zones without exitIds can use all scenario exits', () => {
    const scenario = getScenario('PACIFIC_NW_TIMBER');
    const zone = scenario.zones[0];
    const exits = getZoneExits(scenario, zone);
    assert.equal(exits.length, scenario.roadExits.length);
  });

  test('getZoneExits filters by zone exitIds', () => {
    const scenario = getScenario('WUI_SUBURB_SINGLE_EXIT');
    const summit = scenario.zones.find(z => z.name.includes('Summit Drive'));
    const exits = getZoneExits(scenario, summit);
    assert.equal(exits.length, 1);
    assert.equal(exits[0].id, 'summit-drive');
  });

  test('WUI scenario has exactly 2 road exits (limited egress suburb)', () => {
    const scenario = getScenario('WUI_SUBURB_SINGLE_EXIT');
    assert.equal(scenario.roadExits.length, 2);
  });
});

// ---------------------------------------------------------------------------
// Scenario Geographic Origins (for GeoJSON export)
// ---------------------------------------------------------------------------

describe('Scenario Origins', () => {
  test('every scenario defines a valid geographic origin', () => {
    for (const scenario of listScenarios()) {
      assert.ok(scenario.origin, `${scenario.id} needs origin`);
      assert.ok(typeof scenario.origin.lat === 'number');
      assert.ok(typeof scenario.origin.lon === 'number');
      assert.ok(scenario.origin.lat >= -90 && scenario.origin.lat <= 90);
      assert.ok(scenario.origin.lon >= -180 && scenario.origin.lon <= 180);
    }
  });

  test('scenario origins are distinct', () => {
    const origins = listScenarios().map(s => `${s.origin.lat},${s.origin.lon}`);
    assert.equal(new Set(origins).size, origins.length);
  });

  test('fire perimeter export uses per-scenario origin coordinates', () => {
    const scenario = getScenario('MIDWEST_GRASSFIRE');
    const grid = new FireGrid(scenario.grid.width, scenario.grid.height, scenario.grid.cellSizeM);
    applyScenario(grid, scenario);
    const geojson = exportFirePerimeterGeoJSON(grid, {
      origin: scenario.origin,
      scenarioName: scenario.name,
    });
    assert.ok(geojson.features.length > 0);
    for (const f of geojson.features) {
      const [lon, lat] = f.geometry.coordinates;
      // Within ~0.1 degrees of the scenario origin (grid is 1800m x 1200m)
      assert.ok(Math.abs(lat - scenario.origin.lat) < 0.1, `lat ${lat} near origin`);
      assert.ok(Math.abs(lon - scenario.origin.lon) < 0.1, `lon ${lon} near origin`);
    }
  });
});

// ---------------------------------------------------------------------------
// Narration Accuracy (regression: narration must match computed engine output)
// ---------------------------------------------------------------------------

describe('Narration Accuracy', () => {
  test('Midwest narration spread rate matches the computed Rothermel ROS', () => {
    const scenario = getScenario('MIDWEST_GRASSFIRE');
    const fb = computeFireBehavior(scenario.fire);
    const narration = scenario.demoNarrative[1];
    const match = narration.match(/roughly (\d+(?:\.\d+)?) m\/min/);
    assert.ok(match, 'Midwest narration should cite an approximate m/min value');
    const cited = parseFloat(match[1]);
    const computed = fb.rateOfSpread_mMin;
    assert.ok(Math.abs(cited - computed) <= Math.max(5, computed * 0.1),
      `Narration cites ${cited} m/min but engine computes ${computed.toFixed(1)} m/min`);
  });

  test('California narration spread rate does not overclaim the computed ROS', () => {
    const scenario = getScenario('CALIFORNIA_CHAPARRAL');
    const fb = computeFireBehavior(scenario.fire);
    const narration = scenario.demoNarrative[0];
    const match = narration.match(/over (\d+(?:\.\d+)?) meters per minute/);
    assert.ok(match, 'California narration should cite a meters-per-minute value');
    const cited = parseFloat(match[1]);
    assert.ok(fb.rateOfSpread_mMin >= cited,
      `Narration claims over ${cited} m/min but engine computes ${fb.rateOfSpread_mMin.toFixed(1)} m/min`);
    // And the claim should be in the right ballpark (not wildly understated)
    assert.ok(fb.rateOfSpread_mMin < cited * 2, 'Narration should be in the right ballpark');
  });
});

// ---------------------------------------------------------------------------
// Slope Slider Sensitivity (regression: slope must affect ROS on ALL scenarios)
// ---------------------------------------------------------------------------

describe('Slope Slider Sensitivity - All Scenarios', () => {
  test('every scenario has uphill aligned with wind-driven spread direction', () => {
    for (const scenario of listScenarios()) {
      const uphillDeg = (scenario.fire.slopeAspectDeg + 180) % 360;
      const windTowardDeg = (scenario.fire.windDirectionDeg + 180) % 360;
      assert.equal(uphillDeg, windTowardDeg,
        `${scenario.id}: uphill (${uphillDeg}) must align with wind-driven spread (${windTowardDeg})`);
    }
  });

  test('slope 0 -> 30 -> 60 degrees increases ROS on ALL 4 scenarios', () => {
    for (const scenario of listScenarios()) {
      const ros0 = computeFireBehavior({ ...scenario.fire, slopeDeg: 0 }).rateOfSpread_mMin;
      const ros30 = computeFireBehavior({ ...scenario.fire, slopeDeg: 30 }).rateOfSpread_mMin;
      const ros60 = computeFireBehavior({ ...scenario.fire, slopeDeg: 60 }).rateOfSpread_mMin;
      assert.ok(ros30 > ros0,
        `${scenario.id}: slope 30 (${ros30.toFixed(1)}) should exceed slope 0 (${ros0.toFixed(1)})`);
      assert.ok(ros60 > ros30,
        `${scenario.id}: slope 60 (${ros60.toFixed(1)}) should exceed slope 30 (${ros30.toFixed(1)})`);
    }
  });

  test('slope slider produces a meaningful ROS delta on ALL 4 scenarios', () => {
    // Each scenario must show at least a 5% ROS increase from slope 0 to 60,
    // proving the slider is visibly wired into the engine.
    for (const scenario of listScenarios()) {
      const ros0 = computeFireBehavior({ ...scenario.fire, slopeDeg: 0 }).rateOfSpread_mMin;
      const ros60 = computeFireBehavior({ ...scenario.fire, slopeDeg: 60 }).rateOfSpread_mMin;
      const pctChange = ((ros60 - ros0) / ros0) * 100;
      assert.ok(pctChange >= 5,
        `${scenario.id}: slope 0->60 should change ROS by >=5%, got ${pctChange.toFixed(1)}%`);
    }
  });

  test('vector combination: aligned wind+slope add, opposed partially cancel', () => {
    // When wind and slope are aligned, phiE should equal phiWind + phiSlope.
    // When opposed 180 degrees, phiE should equal |phiWind - phiSlope|.
    const base = {
      fuelModelId: 'TIMBER_LITTER',
      windSpeedMph: 10,
      deadFuelMoisture: 0.10,
      slopeDeg: 30,
    };

    // Aligned: wind from 270 (toward 90), aspect 270 (uphill 90)
    const aligned = computeFireBehavior({ ...base, windDirectionDeg: 270, slopeAspectDeg: 270 });
    // Opposed: wind from 270 (toward 90), aspect 90 (uphill 270)
    const opposed = computeFireBehavior({ ...base, windDirectionDeg: 270, slopeAspectDeg: 90 });

    // Aligned phiE should be larger than opposed phiE
    assert.ok(aligned.combinedPhiE > opposed.combinedPhiE,
      `aligned phiE (${aligned.combinedPhiE.toFixed(3)}) should exceed opposed (${opposed.combinedPhiE.toFixed(3)})`);

    // Opposed phiE should still be positive (slope still has an effect)
    assert.ok(opposed.combinedPhiE > 0,
      'opposed wind+slope should still produce a positive combined phiE');

    // The slope factor itself should be identical in both cases
    assert.ok(Math.abs(aligned.slopeFactor - opposed.slopeFactor) < 1e-10,
      'slope factor magnitude should not depend on direction');
  });

  test('slope factor is always non-negative regardless of wind direction', () => {
    for (let windDir = 0; windDir < 360; windDir += 45) {
      const fb = computeFireBehavior({
        fuelModelId: 'CHAPARRAL_BRUSH',
        windSpeedMph: 15,
        windDirectionDeg: windDir,
        slopeDeg: 30,
        slopeAspectDeg: 180,
        deadFuelMoisture: 0.08,
      });
      assert.ok(fb.slopeFactor >= 0, `slopeFactor should be >= 0 at windDir ${windDir}`);
      assert.ok(fb.combinedPhiE >= 0, `combinedPhiE should be >= 0 at windDir ${windDir}`);
    }
  });
});
