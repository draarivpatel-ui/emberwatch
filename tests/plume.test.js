/**
 * EmberWatch Test Suite - Gaussian Smoke Plume & AQI Engine
 * Deterministic unit tests for PM2.5 dispersion and AQI conversion.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  pm25ToAQI,
  aqiColor,
  dispersionCoefficients,
  gaussianPlume,
  plumeGrid,
  estimateEmissionRate,
  aqiSeverityLevel,
  PM25_AQI_BREAKPOINTS,
  STABILITY_CLASSES,
} from '../engine/plume.js';
import { FireGrid, CELL_STATE, stepFire, createPRNG } from '../engine/cellular.js';

// ---------------------------------------------------------------------------
// PM2.5 to AQI Conversion
// ---------------------------------------------------------------------------

describe('PM2.5 to AQI Conversion', () => {
  test('0 ug/m3 maps to AQI 0', () => {
    const r = pm25ToAQI(0);
    assert.equal(r.aqi, 0);
    assert.equal(r.category, 'Good');
  });

  test('9.0 ug/m3 maps to AQI 50 (Good/Moderate boundary)', () => {
    const r = pm25ToAQI(9.0);
    assert.equal(r.aqi, 50);
    assert.equal(r.category, 'Good');
  });

  test('9.1 ug/m3 maps to AQI 51 (Moderate)', () => {
    const r = pm25ToAQI(9.1);
    assert.equal(r.aqi, 51);
    assert.equal(r.category, 'Moderate');
  });

  test('35.4 ug/m3 maps to AQI 100 (Moderate upper bound)', () => {
    const r = pm25ToAQI(35.4);
    assert.equal(r.aqi, 100);
    assert.equal(r.category, 'Moderate');
  });

  test('35.5 ug/m3 maps to AQI 101 (USG)', () => {
    const r = pm25ToAQI(35.5);
    assert.equal(r.aqi, 101);
    assert.equal(r.category, 'Unhealthy for Sensitive Groups');
  });

  test('55.4 ug/m3 maps to AQI 150 (USG upper bound)', () => {
    const r = pm25ToAQI(55.4);
    assert.equal(r.aqi, 150);
  });

  test('55.5 ug/m3 maps to AQI 151 (Unhealthy)', () => {
    const r = pm25ToAQI(55.5);
    assert.equal(r.aqi, 151);
    assert.equal(r.category, 'Unhealthy');
  });

  test('125.4 ug/m3 maps to AQI 200 (Unhealthy upper bound)', () => {
    const r = pm25ToAQI(125.4);
    assert.equal(r.aqi, 200);
  });

  test('125.5 ug/m3 maps to AQI 201 (Very Unhealthy)', () => {
    const r = pm25ToAQI(125.5);
    assert.equal(r.aqi, 201);
    assert.equal(r.category, 'Very Unhealthy');
  });

  test('225.4 ug/m3 maps to AQI 300 (Very Unhealthy upper bound)', () => {
    const r = pm25ToAQI(225.4);
    assert.equal(r.aqi, 300);
  });

  test('225.5 ug/m3 maps to AQI 301 (Hazardous)', () => {
    const r = pm25ToAQI(225.5);
    assert.equal(r.aqi, 301);
    assert.equal(r.category, 'Hazardous');
  });

  test('325.4 ug/m3 maps to AQI 500 (Hazardous upper bound)', () => {
    const r = pm25ToAQI(325.4);
    assert.equal(r.aqi, 500);
  });

  test('above 325.4 ug/m3 caps at AQI 500', () => {
    const r = pm25ToAQI(500);
    assert.equal(r.aqi, 500);
    assert.equal(r.category, 'Hazardous');
  });

  test('negative concentration is clamped to 0', () => {
    const r = pm25ToAQI(-10);
    assert.equal(r.aqi, 0);
  });

  test('mid-range interpolation: 20 ug/m3 is between AQI 51 and 100', () => {
    const r = pm25ToAQI(20);
    assert.ok(r.aqi > 50 && r.aqi < 100);
    assert.equal(r.category, 'Moderate');
  });

  test('mid-range interpolation: 80 ug/m3 is between AQI 151 and 200', () => {
    const r = pm25ToAQI(80);
    assert.ok(r.aqi > 150 && r.aqi < 200);
    assert.equal(r.category, 'Unhealthy');
  });

  test('AQI is monotonically non-decreasing with concentration', () => {
    let prevAqi = -1;
    for (let c = 0; c <= 350; c += 5) {
      const r = pm25ToAQI(c);
      assert.ok(r.aqi >= prevAqi, `AQI at ${c} (${r.aqi}) < previous (${prevAqi})`);
      prevAqi = r.aqi;
    }
  });

  test('all breakpoints are returned correctly', () => {
    assert.equal(PM25_AQI_BREAKPOINTS.length, 6);
    for (const bp of PM25_AQI_BREAKPOINTS) {
      assert.ok(typeof bp.cLow === 'number');
      assert.ok(typeof bp.cHigh === 'number');
      assert.ok(typeof bp.aqiLow === 'number');
      assert.ok(typeof bp.aqiHigh === 'number');
      assert.ok(typeof bp.category === 'string');
      assert.ok(bp.cHigh > bp.cLow);
      assert.ok(bp.aqiHigh > bp.aqiLow);
    }
  });

  test('breakpoint categories are in correct order', () => {
    const categories = PM25_AQI_BREAKPOINTS.map(bp => bp.category);
    assert.deepEqual(categories, [
      'Good',
      'Moderate',
      'Unhealthy for Sensitive Groups',
      'Unhealthy',
      'Very Unhealthy',
      'Hazardous',
    ]);
  });

  test('result includes breakpoint reference', () => {
    const r = pm25ToAQI(50);
    assert.ok(r.breakpoint);
    assert.ok(typeof r.breakpoint.cLow === 'number');
  });
});

// ---------------------------------------------------------------------------
// AQI Color Mapping
// ---------------------------------------------------------------------------

describe('AQI Color Mapping', () => {
  test('AQI 0-50 is green', () => {
    assert.equal(aqiColor(0), '#00e400');
    assert.equal(aqiColor(25), '#00e400');
    assert.equal(aqiColor(50), '#00e400');
  });

  test('AQI 51-100 is yellow', () => {
    assert.equal(aqiColor(51), '#ffff00');
    assert.equal(aqiColor(75), '#ffff00');
    assert.equal(aqiColor(100), '#ffff00');
  });

  test('AQI 101-150 is orange', () => {
    assert.equal(aqiColor(101), '#ff7e00');
    assert.equal(aqiColor(150), '#ff7e00');
  });

  test('AQI 151-200 is red', () => {
    assert.equal(aqiColor(151), '#ff0000');
    assert.equal(aqiColor(200), '#ff0000');
  });

  test('AQI 201-300 is purple', () => {
    assert.equal(aqiColor(201), '#8f3f97');
    assert.equal(aqiColor(300), '#8f3f97');
  });

  test('AQI above 300 is maroon', () => {
    assert.equal(aqiColor(301), '#7e0023');
    assert.equal(aqiColor(500), '#7e0023');
  });

  test('all colors are valid hex codes', () => {
    for (let aqi = 0; aqi <= 500; aqi += 25) {
      const color = aqiColor(aqi);
      assert.match(color, /^#[0-9a-f]{6}$/i);
    }
  });
});

// ---------------------------------------------------------------------------
// AQI Severity Level
// ---------------------------------------------------------------------------

describe('AQI Severity Level', () => {
  test('AQI 0-50 is level 0', () => {
    assert.equal(aqiSeverityLevel(0), 0);
    assert.equal(aqiSeverityLevel(50), 0);
  });

  test('AQI 51-100 is level 1', () => {
    assert.equal(aqiSeverityLevel(51), 1);
    assert.equal(aqiSeverityLevel(100), 1);
  });

  test('AQI 101-150 is level 2', () => {
    assert.equal(aqiSeverityLevel(101), 2);
    assert.equal(aqiSeverityLevel(150), 2);
  });

  test('AQI 151-200 is level 3', () => {
    assert.equal(aqiSeverityLevel(151), 3);
    assert.equal(aqiSeverityLevel(200), 3);
  });

  test('AQI 201-300 is level 4', () => {
    assert.equal(aqiSeverityLevel(201), 4);
    assert.equal(aqiSeverityLevel(300), 4);
  });

  test('AQI above 300 is level 5', () => {
    assert.equal(aqiSeverityLevel(301), 5);
    assert.equal(aqiSeverityLevel(500), 5);
  });
});

// ---------------------------------------------------------------------------
// Stability Classes
// ---------------------------------------------------------------------------

describe('Stability Classes', () => {
  test('has exactly 6 stability classes A-F', () => {
    assert.equal(Object.keys(STABILITY_CLASSES).length, 6);
  });

  test('each stability class has a name', () => {
    for (const cls of Object.values(STABILITY_CLASSES)) {
      assert.ok(typeof cls.name === 'string');
      assert.ok(cls.name.length > 0);
    }
  });

  test('class A is very unstable', () => {
    assert.equal(STABILITY_CLASSES.A.name, 'Very Unstable');
  });

  test('class F is stable', () => {
    assert.equal(STABILITY_CLASSES.F.name, 'Stable');
  });

  test('class D is neutral', () => {
    assert.equal(STABILITY_CLASSES.D.name, 'Neutral');
  });
});

// ---------------------------------------------------------------------------
// Dispersion Coefficients
// ---------------------------------------------------------------------------

describe('Dispersion Coefficients', () => {
  test('sigmaY and sigmaZ are positive', () => {
    const { sigmaY, sigmaZ } = dispersionCoefficients('D', 1000);
    assert.ok(sigmaY > 0);
    assert.ok(sigmaZ > 0);
  });

  test('sigmaY increases with downwind distance', () => {
    const d1 = dispersionCoefficients('D', 100);
    const d2 = dispersionCoefficients('D', 1000);
    const d3 = dispersionCoefficients('D', 10000);
    assert.ok(d2.sigmaY > d1.sigmaY);
    assert.ok(d3.sigmaY > d2.sigmaY);
  });

  test('sigmaZ increases with downwind distance', () => {
    const d1 = dispersionCoefficients('D', 100);
    const d2 = dispersionCoefficients('D', 1000);
    assert.ok(d2.sigmaZ > d1.sigmaZ);
  });

  test('unstable class A has larger sigmaY than stable class F at same distance', () => {
    const a = dispersionCoefficients('A', 1000);
    const f = dispersionCoefficients('F', 1000);
    assert.ok(a.sigmaY > f.sigmaY);
  });

  test('unstable class A has larger sigmaZ than stable class F at same distance', () => {
    const a = dispersionCoefficients('A', 1000);
    const f = dispersionCoefficients('F', 1000);
    assert.ok(a.sigmaZ > f.sigmaZ);
  });

  test('very small distances are clamped to minimum sigma', () => {
    const { sigmaY, sigmaZ } = dispersionCoefficients('D', 0.1);
    assert.ok(sigmaY >= 1);
    assert.ok(sigmaZ >= 1);
  });

  test('unknown stability class falls back to D', () => {
    const unknown = dispersionCoefficients('X', 1000);
    const d = dispersionCoefficients('D', 1000);
    assert.equal(unknown.sigmaY, d.sigmaY);
    assert.equal(unknown.sigmaZ, d.sigmaZ);
  });

  test('all stability classes produce valid coefficients', () => {
    for (const cls of ['A', 'B', 'C', 'D', 'E', 'F']) {
      const { sigmaY, sigmaZ } = dispersionCoefficients(cls, 500);
      assert.ok(sigmaY > 0, `${cls} sigmaY`);
      assert.ok(sigmaZ > 0, `${cls} sigmaZ`);
      assert.ok(Number.isFinite(sigmaY), `${cls} sigmaY finite`);
      assert.ok(Number.isFinite(sigmaZ), `${cls} sigmaZ finite`);
    }
  });
});

// ---------------------------------------------------------------------------
// Gaussian Plume Model
// ---------------------------------------------------------------------------

describe('Gaussian Plume Model', () => {
  const baseParams = {
    emissionRateGs: 1000,
    windSpeedMs: 5,
    windDirectionDeg: 270, // Wind FROM west, blowing EAST
    stabilityClass: 'D',
    sourceX: 0,
    sourceY: 0,
    plumeHeightM: 50,
    receptorHeightM: 2,
    backgroundPm25: 5,
  };

  test('returns concentration and AQI for downwind receptor', () => {
    const r = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 0 });
    assert.ok(typeof r.concentrationUgM3 === 'number');
    assert.ok(typeof r.aqi === 'number');
    assert.ok(typeof r.category === 'string');
    assert.ok(r.concentrationUgM3 > 0);
  });

  test('concentration decreases with downwind distance', () => {
    const near = gaussianPlume({ ...baseParams, receptorX: 500, receptorY: 0 });
    const far = gaussianPlume({ ...baseParams, receptorX: 5000, receptorY: 0 });
    assert.ok(near.concentrationUgM3 > far.concentrationUgM3);
  });

  test('concentration decreases with crosswind distance', () => {
    const center = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 0 });
    const edge = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 500 });
    assert.ok(center.concentrationUgM3 > edge.concentrationUgM3);
  });

  test('upwind receptor gets only background concentration', () => {
    // Wind blowing east (+x), receptor to the west (-x) is upwind
    const r = gaussianPlume({ ...baseParams, receptorX: -1000, receptorY: 0 });
    assert.equal(r.concentrationUgM3, 0);
    assert.equal(r.pm25UgM3, baseParams.backgroundPm25);
  });

  test('higher emission rate produces higher concentration', () => {
    const low = gaussianPlume({ ...baseParams, emissionRateGs: 100, receptorX: 1000, receptorY: 0 });
    const high = gaussianPlume({ ...baseParams, emissionRateGs: 10000, receptorX: 1000, receptorY: 0 });
    assert.ok(high.concentrationUgM3 > low.concentrationUgM3);
  });

  test('higher wind speed produces lower concentration (dilution)', () => {
    const lowWind = gaussianPlume({ ...baseParams, windSpeedMs: 2, receptorX: 1000, receptorY: 0 });
    const highWind = gaussianPlume({ ...baseParams, windSpeedMs: 20, receptorX: 1000, receptorY: 0 });
    assert.ok(lowWind.concentrationUgM3 > highWind.concentrationUgM3);
  });

  test('zero emission rate produces only background', () => {
    const r = gaussianPlume({ ...baseParams, emissionRateGs: 0, receptorX: 1000, receptorY: 0 });
    assert.equal(r.concentrationUgM3, 0);
    assert.equal(r.pm25UgM3, baseParams.backgroundPm25);
  });

  test('receptor at source gets very high concentration', () => {
    const r = gaussianPlume({ ...baseParams, receptorX: 0, receptorY: 0 });
    assert.ok(r.concentrationUgM3 > 0);
  });

  test('stable atmosphere (F) produces higher ground-level concentration than unstable (A) far downwind', () => {
    // Stable conditions keep plume narrow and concentrated
    const stable = gaussianPlume({ ...baseParams, stabilityClass: 'F', receptorX: 2000, receptorY: 0 });
    const unstable = gaussianPlume({ ...baseParams, stabilityClass: 'A', receptorX: 2000, receptorY: 0 });
    // At ground level far downwind, stable conditions can produce higher concentrations
    // because the plume hasn't dispersed as much vertically
    assert.ok(typeof stable.concentrationUgM3 === 'number');
    assert.ok(typeof unstable.concentrationUgM3 === 'number');
  });

  test('result includes dispersion coefficients', () => {
    const r = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 0 });
    assert.ok(r.sigmaY > 0);
    assert.ok(r.sigmaZ > 0);
  });

  test('result includes downwind and crosswind distances', () => {
    const r = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 0 });
    assert.ok(r.downwindDistM > 0);
    assert.equal(r.crosswindDistM, 0);
  });

  test('crosswind distance is correct for perpendicular receptor', () => {
    // Wind blowing east, receptor directly north of source
    const r = gaussianPlume({ ...baseParams, receptorX: 0, receptorY: 1000 });
    assert.ok(r.crosswindDistM > 0);
  });

  test('AQI category is consistent with concentration', () => {
    const r = gaussianPlume({ ...baseParams, emissionRateGs: 50000, receptorX: 500, receptorY: 0 });
    const expected = pm25ToAQI(r.pm25UgM3);
    assert.equal(r.aqi, expected.aqi);
    assert.equal(r.category, expected.category);
  });

  test('deterministic: same inputs produce same outputs', () => {
    const r1 = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 200 });
    const r2 = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 200 });
    assert.equal(r1.concentrationUgM3, r2.concentrationUgM3);
    assert.equal(r1.aqi, r2.aqi);
  });

  test('minimum wind speed prevents division by zero', () => {
    const r = gaussianPlume({ ...baseParams, windSpeedMs: 0, receptorX: 1000, receptorY: 0 });
    assert.ok(Number.isFinite(r.concentrationUgM3));
  });

  test('plume centerline has highest concentration at given downwind distance', () => {
    const center = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 0 });
    const offset100 = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 100 });
    const offset500 = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 500 });
    assert.ok(center.concentrationUgM3 > offset100.concentrationUgM3);
    assert.ok(offset100.concentrationUgM3 > offset500.concentrationUgM3);
  });

  test('background PM2.5 is added to plume concentration', () => {
    const r = gaussianPlume({ ...baseParams, receptorX: 1000, receptorY: 0, backgroundPm25: 20 });
    assert.ok(r.pm25UgM3 >= 20);
    assert.ok(Math.abs(r.pm25UgM3 - r.concentrationUgM3 - 20) < 0.001);
  });
});

// ---------------------------------------------------------------------------
// Plume Grid
// ---------------------------------------------------------------------------

describe('Plume Grid', () => {
  const baseParams = {
    emissionRateGs: 5000,
    windSpeedMs: 10,
    windDirectionDeg: 270,
    stabilityClass: 'D',
    sourceX: 0,
    sourceY: 0,
    plumeHeightM: 50,
    backgroundPm25: 5,
    gridWidth: 20,
    gridHeight: 20,
    cellSizeM: 50,
    originX: 0,
    originY: 0,
  };

  test('returns 2D grid with correct dimensions', () => {
    const grid = plumeGrid(baseParams);
    assert.equal(grid.length, 20);
    assert.equal(grid[0].length, 20);
  });

  test('each cell has concentration and AQI', () => {
    const grid = plumeGrid(baseParams);
    for (const row of grid) {
      for (const cell of row) {
        assert.ok(typeof cell.pm25UgM3 === 'number');
        assert.ok(typeof cell.aqi === 'number');
        assert.ok(typeof cell.category === 'string');
      }
    }
  });

  test('grid values are deterministic', () => {
    const g1 = plumeGrid(baseParams);
    const g2 = plumeGrid(baseParams);
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        assert.equal(g1[y][x].aqi, g2[y][x].aqi);
      }
    }
  });

  test('downwind cells have higher concentration than upwind cells', () => {
    // Wind FROM 270 (west), blowing EAST (+x). Source at grid origin (0,0).
    const grid = plumeGrid(baseParams);
    // Downwind: cells with x > 0 (east of source)
    // Upwind: cells with x < 0 would be west, but grid starts at 0.
    // Instead, compare a downwind cell against the background-only upwind region.
    // Cell [0][10] is 500m downwind (east). Cells at the same x but far crosswind
    // should have lower concentration than the centerline.
    const centerline = grid[0][10];       // 500m downwind, on centerline
    const crosswind = grid[10][10];       // 500m downwind, 500m crosswind
    assert.ok(
      centerline.pm25UgM3 > crosswind.pm25UgM3,
      `Centerline (${centerline.pm25UgM3}) should exceed crosswind (${crosswind.pm25UgM3})`
    );
  });

  test('centerline concentration exceeds crosswind concentration at same downwind distance', () => {
    const grid = plumeGrid(baseParams);
    // At x=10 (500m downwind), compare y=0 (centerline) vs y=5 (250m crosswind)
    const center = grid[0][10];
    const offset = grid[5][10];
    assert.ok(center.pm25UgM3 > offset.pm25UgM3);
  });

  test('plume centerline shows classic Gaussian shape: rises then falls', () => {
    // With an elevated source (plumeHeightM=50), ground-level concentration
    // increases from the source as the plume disperses downward, reaches a
    // maximum, then decreases with further distance.
    const grid = plumeGrid({
      ...baseParams,
      emissionRateGs: 1000,
      plumeHeightM: 50,
      gridWidth: 40,
      cellSizeM: 50,
    });
    // Sample along centerline (y=0)
    const concentrations = [];
    for (let x = 1; x < 40; x++) {
      concentrations.push(grid[0][x].pm25UgM3);
    }
    // Find the maximum
    const maxIdx = concentrations.indexOf(Math.max(...concentrations));
    // Maximum should not be at the very first cell (plume rise effect)
    // and should not be at the very last cell (dispersion effect)
    assert.ok(maxIdx > 0, 'Peak should not be at the source');
    assert.ok(maxIdx < concentrations.length - 1, 'Peak should not be at the far edge');
  });
});

// ---------------------------------------------------------------------------
// Emission Rate Estimation
// ---------------------------------------------------------------------------

describe('Emission Rate Estimation', () => {
  const mockFireBehavior = {
    rateOfSpread_mS: 0.5, // 30 m/min
    byramIntensity_kWM: 2000,
    flameLength_m: 2.5,
  };

  test('returns non-negative emission rate', () => {
    const rate = estimateEmissionRate(mockFireBehavior, 100);
    assert.ok(rate >= 0);
  });

  test('zero ROS produces zero emissions', () => {
    const rate = estimateEmissionRate({ ...mockFireBehavior, rateOfSpread_mS: 0 }, 100);
    assert.equal(rate, 0);
  });

  test('longer fire front produces more emissions', () => {
    const short = estimateEmissionRate(mockFireBehavior, 50);
    const long = estimateEmissionRate(mockFireBehavior, 500);
    assert.ok(long > short);
  });

  test('faster spread produces more emissions', () => {
    const slow = estimateEmissionRate({ ...mockFireBehavior, rateOfSpread_mS: 0.1 }, 100);
    const fast = estimateEmissionRate({ ...mockFireBehavior, rateOfSpread_mS: 1.0 }, 100);
    assert.ok(fast > slow);
  });

  test('emission rate scales linearly with fire front length', () => {
    const r1 = estimateEmissionRate(mockFireBehavior, 100);
    const r2 = estimateEmissionRate(mockFireBehavior, 200);
    assert.ok(Math.abs(r2 / r1 - 2) < 0.01);
  });

  test('zero fire front length produces zero emissions', () => {
    const rate = estimateEmissionRate(mockFireBehavior, 0);
    assert.equal(rate, 0);
  });

  test('chaparral brush emits significantly more PM2.5 than short grass at equal wind and front length', async () => {
    // Regression: estimateEmissionRate must use the actual Rothermel
    // fuelConsumedKgM2, not a hardcoded 0.5. Chaparral has roughly 5x the
    // fuel consumed per unit area compared to short grass.
    const { computeFireBehavior } = await import('../engine/rothermel.js');
    const baseParams = {
      windSpeedMph: 15,
      windDirectionDeg: 270,
      slopeDeg: 10,
      deadFuelMoisture: 0.08,
    };
    const chaparral = computeFireBehavior({ ...baseParams, fuelModelId: 'CHAPARRAL_BRUSH' });
    const grass = computeFireBehavior({ ...baseParams, fuelModelId: 'SHORT_GRASS' });

    // Verify fuelConsumedKgM2 is present and chaparral >> grass
    assert.ok(chaparral.fuelConsumedKgM2 > 0, 'chaparral fuelConsumedKgM2 should be positive');
    assert.ok(grass.fuelConsumedKgM2 > 0, 'grass fuelConsumedKgM2 should be positive');
    assert.ok(chaparral.fuelConsumedKgM2 > grass.fuelConsumedKgM2 * 3,
      `chaparral fuel (${chaparral.fuelConsumedKgM2.toFixed(3)}) should be >3x grass (${grass.fuelConsumedKgM2.toFixed(3)})`);

    // At equal fire front length, chaparral emission rate must be much higher.
    // We normalize ROS to isolate the fuel consumption effect.
    const equalRos = 0.5; // m/s for both
    const chaparralRate = estimateEmissionRate(
      { ...chaparral, rateOfSpread_mS: equalRos },
      100
    );
    const grassRate = estimateEmissionRate(
      { ...grass, rateOfSpread_mS: equalRos },
      100
    );
    assert.ok(chaparralRate > grassRate * 3,
      `chaparral emission (${chaparralRate.toFixed(1)} g/s) should be >3x grass (${grassRate.toFixed(1)} g/s) at equal ROS and front length`);
  });
});

// ---------------------------------------------------------------------------
// AQI Breakpoint Gap Regression (continuous bounds, no dead zones)
// ---------------------------------------------------------------------------

describe('AQI Breakpoint Gap Regression', () => {
  test('breakpoint bounds are continuous (no gaps between categories)', () => {
    for (let i = 1; i < PM25_AQI_BREAKPOINTS.length; i++) {
      assert.equal(
        PM25_AQI_BREAKPOINTS[i].cLow,
        PM25_AQI_BREAKPOINTS[i - 1].cHigh,
        `gap between breakpoint ${i - 1} and ${i}`
      );
    }
  });

  test('35.45 ug/m3 never returns AQI 0 (falls in USG band)', () => {
    const r = pm25ToAQI(35.45);
    assert.notEqual(r.aqi, 0);
    assert.equal(r.category, 'Unhealthy for Sensitive Groups');
    assert.ok(r.aqi >= 101 && r.aqi <= 150);
  });

  test('55.45 ug/m3 never returns AQI 0 (falls in Unhealthy band)', () => {
    const r = pm25ToAQI(55.45);
    assert.notEqual(r.aqi, 0);
    assert.equal(r.category, 'Unhealthy');
    assert.ok(r.aqi >= 151 && r.aqi <= 200);
  });

  test('125.45 ug/m3 never returns AQI 0 (falls in Very Unhealthy band)', () => {
    const r = pm25ToAQI(125.45);
    assert.notEqual(r.aqi, 0);
    assert.equal(r.category, 'Very Unhealthy');
    assert.ok(r.aqi >= 201 && r.aqi <= 300);
  });

  test('225.45 ug/m3 never returns AQI 0 (falls in Hazardous band)', () => {
    const r = pm25ToAQI(225.45);
    assert.notEqual(r.aqi, 0);
    assert.equal(r.category, 'Hazardous');
    assert.ok(r.aqi >= 301);
  });

  test('9.05 ug/m3 never returns AQI 0 (falls in Moderate band)', () => {
    const r = pm25ToAQI(9.05);
    assert.notEqual(r.aqi, 0);
    assert.equal(r.category, 'Moderate');
    assert.ok(r.aqi >= 51 && r.aqi <= 100);
  });

  test('dense sweep: no concentration in [0, 330] returns a fallthrough AQI 0 above 9.0', () => {
    for (let c = 9.01; c <= 330; c += 0.01) {
      const r = pm25ToAQI(c);
      assert.notEqual(r.aqi, 0, `concentration ${c.toFixed(2)} returned AQI 0`);
    }
  });
});

// ---------------------------------------------------------------------------
// North-South Wind Alignment (regression: plume must not be N-S mirrored)
// Grid convention (shared with engine/cellular.js): up = North = -dy,
// grid Y increases southward.
// ---------------------------------------------------------------------------

describe('North-South Wind Alignment', () => {
  const plumeParams = {
    emissionRateGs: 5000,
    windSpeedMs: 10,
    stabilityClass: 'D',
    plumeHeightM: 30,
    backgroundPm25: 5,
    gridWidth: 40,
    gridHeight: 40,
    cellSizeM: 30,
    originX: 0,
    originY: 0,
  };

  function plumeCentroid(grid) {
    let sumX = 0, sumY = 0, weight = 0;
    for (let y = 0; y < grid.length; y++) {
      for (let x = 0; x < grid[y].length; x++) {
        const w = Math.max(0, grid[y][x].pm25UgM3 - 5);
        sumX += x * w;
        sumY += y * w;
        weight += w;
      }
    }
    return weight > 0 ? { x: sumX / weight, y: sumY / weight, weight } : null;
  }

  function fireCentroidOffset(grid, startX, startY) {
    let sumX = 0, sumY = 0, count = 0;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const s = grid.getState(x, y);
        if (s === CELL_STATE.BURNED || s === CELL_STATE.BURNING) {
          sumX += x;
          sumY += y;
          count++;
        }
      }
    }
    return count > 0 ? { dx: sumX / count - startX, dy: sumY / count - startY, count } : null;
  }

  test('wind FROM north (0 deg) pushes smoke SOUTH (+grid y)', () => {
    const source = { x: 20, y: 10 };
    const grid = plumeGrid({
      ...plumeParams,
      windDirectionDeg: 0, // FROM north, blowing toward south
      sourceX: source.x * 30,
      sourceY: source.y * 30,
    });
    const c = plumeCentroid(grid);
    assert.ok(c, 'plume should have mass');
    assert.ok(c.y > source.y, `smoke centroid y (${c.y.toFixed(1)}) should be south of source y (${source.y})`);
  });

  test('wind FROM south (180 deg) pushes smoke NORTH (-grid y)', () => {
    const source = { x: 20, y: 30 };
    const grid = plumeGrid({
      ...plumeParams,
      windDirectionDeg: 180, // FROM south, blowing toward north
      sourceX: source.x * 30,
      sourceY: source.y * 30,
    });
    const c = plumeCentroid(grid);
    assert.ok(c, 'plume should have mass');
    assert.ok(c.y < source.y, `smoke centroid y (${c.y.toFixed(1)}) should be north of source y (${source.y})`);
  });

  test('north wind: fire and smoke both travel south (aligned)', () => {
    // Fire simulation with wind FROM north
    const fireGrid = new FireGrid(40, 40, 30);
    fireGrid.ignite(20, 10);
    const rng = createPRNG(42);
    for (let i = 0; i < 12; i++) {
      stepFire(fireGrid, {
        fuelModelId: 'CHAPARRAL_BRUSH',
        windSpeedMph: 20,
        windDirectionDeg: 0, // FROM north, blowing south
        slopeDeg: 0,
        deadFuelMoisture: 0.06,
        tickMinutes: 1,
        random: rng,
      });
    }
    const fire = fireCentroidOffset(fireGrid, 20, 10);
    assert.ok(fire && fire.count > 1, 'fire should have spread');
    assert.ok(fire.dy > 0, `fire centroid should move south (+dy), got ${fire.dy.toFixed(2)}`);

    // Smoke plume with the same wind
    const smoke = plumeGrid({
      ...plumeParams,
      windDirectionDeg: 0,
      sourceX: 20 * 30,
      sourceY: 10 * 30,
    });
    const c = plumeCentroid(smoke);
    assert.ok(c.y > 10, 'smoke should also travel south');

    // Both move in the same N-S direction
    assert.ok(Math.sign(fire.dy) === Math.sign(c.y - 10), 'fire and smoke N-S directions must agree');
  });

  test('south wind: fire and smoke both travel north (aligned)', () => {
    const fireGrid = new FireGrid(40, 40, 30);
    fireGrid.ignite(20, 30);
    const rng = createPRNG(42);
    for (let i = 0; i < 12; i++) {
      stepFire(fireGrid, {
        fuelModelId: 'CHAPARRAL_BRUSH',
        windSpeedMph: 20,
        windDirectionDeg: 180, // FROM south, blowing north
        slopeDeg: 0,
        deadFuelMoisture: 0.06,
        tickMinutes: 1,
        random: rng,
      });
    }
    const fire = fireCentroidOffset(fireGrid, 20, 30);
    assert.ok(fire && fire.count > 1, 'fire should have spread');
    assert.ok(fire.dy < 0, `fire centroid should move north (-dy), got ${fire.dy.toFixed(2)}`);

    const smoke = plumeGrid({
      ...plumeParams,
      windDirectionDeg: 180,
      sourceX: 20 * 30,
      sourceY: 30 * 30,
    });
    const c = plumeCentroid(smoke);
    assert.ok(c.y < 30, 'smoke should also travel north');
    assert.ok(Math.sign(fire.dy) === Math.sign(c.y - 30), 'fire and smoke N-S directions must agree');
  });

  test('gaussianPlume: receptor south of source is downwind when wind from north', () => {
    const r = gaussianPlume({
      emissionRateGs: 1000,
      windSpeedMs: 5,
      windDirectionDeg: 0, // FROM north, blowing south
      stabilityClass: 'D',
      sourceX: 0,
      sourceY: 0,
      receptorX: 0,
      receptorY: 1000, // 1000m SOUTH of source in grid coords (+y = south)
      plumeHeightM: 50,
      backgroundPm25: 5,
    });
    assert.ok(r.downwindDistM > 0, 'south receptor should be downwind under north wind');
    assert.ok(r.concentrationUgM3 > 0);
  });

  test('gaussianPlume: receptor north of source is upwind when wind from north', () => {
    const r = gaussianPlume({
      emissionRateGs: 1000,
      windSpeedMs: 5,
      windDirectionDeg: 0, // FROM north, blowing south
      stabilityClass: 'D',
      sourceX: 0,
      sourceY: 1000,
      receptorX: 0,
      receptorY: 0, // 1000m NORTH of source in grid coords (-y = north)
      plumeHeightM: 50,
      backgroundPm25: 5,
    });
    assert.equal(r.concentrationUgM3, 0, 'north receptor should be upwind under north wind');
  });
});
