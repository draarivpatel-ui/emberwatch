/**
 * EmberWatch Test Suite - Rothermel Fire Behavior Engine
 * Deterministic unit tests for fire spread physics.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFireBehavior,
  directionalRos,
  timeToTravel,
  characteristicSigma,
  FUEL_MODELS,
} from '../engine/rothermel.js';

// ---------------------------------------------------------------------------
// Fuel Model Definitions
// ---------------------------------------------------------------------------

describe('Fuel Models', () => {
  test('FUEL_MODELS has exactly 4 models', () => {
    assert.equal(Object.keys(FUEL_MODELS).length, 4);
  });

  test('SHORT_GRASS exists with correct id', () => {
    assert.equal(FUEL_MODELS.SHORT_GRASS.id, 'SHORT_GRASS');
  });

  test('CHAPARRAL_BRUSH exists with correct id', () => {
    assert.equal(FUEL_MODELS.CHAPARRAL_BRUSH.id, 'CHAPARRAL_BRUSH');
  });

  test('TIMBER_LITTER exists with correct id', () => {
    assert.equal(FUEL_MODELS.TIMBER_LITTER.id, 'TIMBER_LITTER');
  });

  test('SLASH exists with correct id', () => {
    assert.equal(FUEL_MODELS.SLASH.id, 'SLASH');
  });

  test('all fuel models have required properties', () => {
    for (const fm of Object.values(FUEL_MODELS)) {
      assert.ok(fm.name, 'name');
      assert.ok(fm.fuelLoad, 'fuelLoad');
      assert.ok(fm.sigma, 'sigma');
      assert.ok(typeof fm.depth === 'number', 'depth');
      assert.ok(typeof fm.moistureOfExtinction === 'number', 'moistureOfExtinction');
      assert.ok(typeof fm.heatContent === 'number', 'heatContent');
      assert.ok(typeof fm.particleDensity === 'number', 'particleDensity');
    }
  });

  test('all fuel models have positive depth', () => {
    for (const fm of Object.values(FUEL_MODELS)) {
      assert.ok(fm.depth > 0);
    }
  });

  test('all fuel models have moisture of extinction in valid range', () => {
    for (const fm of Object.values(FUEL_MODELS)) {
      assert.ok(fm.moistureOfExtinction > 0 && fm.moistureOfExtinction < 1);
    }
  });

  test('CHAPARRAL_BRUSH has higher fuel load than SHORT_GRASS', () => {
    const grass = FUEL_MODELS.SHORT_GRASS.fuelLoad;
    const chaparral = FUEL_MODELS.CHAPARRAL_BRUSH.fuelLoad;
    const grassTotal = grass.w0_1h + grass.w0_10h + grass.w0_100h;
    const chapTotal = chaparral.w0_1h + chaparral.w0_10h + chaparral.w0_100h;
    assert.ok(chapTotal > grassTotal);
  });

  test('SLASH has the highest 100h fuel load', () => {
    const slash = FUEL_MODELS.SLASH.fuelLoad.w0_100h;
    for (const [key, fm] of Object.entries(FUEL_MODELS)) {
      if (key !== 'SLASH') {
        assert.ok(slash >= fm.fuelLoad.w0_100h, `SLASH should have >= 100h load vs ${key}`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Basic Fire Behavior Computation
// ---------------------------------------------------------------------------

describe('computeFireBehavior - Basic Outputs', () => {
  const baseParams = {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windSpeedMph: 10,
    windDirectionDeg: 270,
    slopeDeg: 10,
    slopeAspectDeg: 180,
    deadFuelMoisture: 0.08,
  };

  test('returns an object with all required fields', () => {
    const fb = computeFireBehavior(baseParams);
    assert.ok(typeof fb.rateOfSpread_mMin === 'number');
    assert.ok(typeof fb.byramIntensity_kWM === 'number');
    assert.ok(typeof fb.flameLength_m === 'number');
    assert.ok(typeof fb.severityClass === 'string');
    assert.ok(typeof fb.headRosMMin === 'number');
    assert.ok(typeof fb.backingRosMMin === 'number');
    assert.ok(typeof fb.flankRosMMin === 'number');
    assert.ok(typeof fb.lengthToBreadthRatio === 'number');
  });

  test('rate of spread is non-negative', () => {
    const fb = computeFireBehavior(baseParams);
    assert.ok(fb.rateOfSpread_mMin >= 0);
  });

  test('Byram intensity is non-negative', () => {
    const fb = computeFireBehavior(baseParams);
    assert.ok(fb.byramIntensity_kWM >= 0);
  });

  test('flame length is non-negative', () => {
    const fb = computeFireBehavior(baseParams);
    assert.ok(fb.flameLength_m >= 0);
  });

  test('severity class is one of the valid values', () => {
    const fb = computeFireBehavior(baseParams);
    const valid = ['LOW', 'MODERATE', 'HIGH', 'VERY_HIGH', 'EXTREME'];
    assert.ok(valid.includes(fb.severityClass));
  });

  test('length-to-breadth ratio is >= 1', () => {
    const fb = computeFireBehavior(baseParams);
    assert.ok(fb.lengthToBreadthRatio >= 1);
  });

  test('head ROS >= flank ROS >= backing ROS', () => {
    const fb = computeFireBehavior(baseParams);
    assert.ok(fb.headRosMMin >= fb.flankRosMMin);
    assert.ok(fb.flankRosMMin >= fb.backingRosMMin);
  });

  test('echoes input parameters', () => {
    const fb = computeFireBehavior(baseParams);
    assert.equal(fb.fuelModelId, baseParams.fuelModelId);
    assert.equal(fb.windSpeedMph, baseParams.windSpeedMph);
    assert.equal(fb.windDirectionDeg, baseParams.windDirectionDeg);
    assert.equal(fb.slopeDeg, baseParams.slopeDeg);
    assert.equal(fb.deadFuelMoisture, baseParams.deadFuelMoisture);
  });

  test('throws on unknown fuel model', () => {
    assert.throws(() => computeFireBehavior({ ...baseParams, fuelModelId: 'INVALID' }));
  });

  test('deterministic: same inputs produce same outputs', () => {
    const fb1 = computeFireBehavior(baseParams);
    const fb2 = computeFireBehavior(baseParams);
    assert.equal(fb1.rateOfSpread_mMin, fb2.rateOfSpread_mMin);
    assert.equal(fb1.byramIntensity_kWM, fb2.byramIntensity_kWM);
    assert.equal(fb1.flameLength_m, fb2.flameLength_m);
  });
});

// ---------------------------------------------------------------------------
// Wind Speed Monotonicity
// ---------------------------------------------------------------------------

describe('ROS Monotonicity - Wind Speed', () => {
  const base = {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windDirectionDeg: 270,
    slopeDeg: 0,
    deadFuelMoisture: 0.08,
  };

  test('ROS increases with wind speed (0 to 10 mph)', () => {
    const ros0 = computeFireBehavior({ ...base, windSpeedMph: 0 }).rateOfSpread_mMin;
    const ros10 = computeFireBehavior({ ...base, windSpeedMph: 10 }).rateOfSpread_mMin;
    assert.ok(ros10 > ros0, `ROS at 10mph (${ros10}) should be > ROS at 0mph (${ros0})`);
  });

  test('ROS increases with wind speed (10 to 20 mph)', () => {
    const ros10 = computeFireBehavior({ ...base, windSpeedMph: 10 }).rateOfSpread_mMin;
    const ros20 = computeFireBehavior({ ...base, windSpeedMph: 20 }).rateOfSpread_mMin;
    assert.ok(ros20 > ros10);
  });

  test('ROS increases with wind speed (20 to 40 mph)', () => {
    const ros20 = computeFireBehavior({ ...base, windSpeedMph: 20 }).rateOfSpread_mMin;
    const ros40 = computeFireBehavior({ ...base, windSpeedMph: 40 }).rateOfSpread_mMin;
    assert.ok(ros40 > ros20);
  });

  test('ROS is monotonic across full wind range', () => {
    const speeds = [0, 5, 10, 15, 20, 30, 40, 50, 60, 80];
    let prevRos = -1;
    for (const ws of speeds) {
      const ros = computeFireBehavior({ ...base, windSpeedMph: ws }).rateOfSpread_mMin;
      assert.ok(ros >= prevRos, `ROS at ${ws}mph (${ros}) should be >= previous (${prevRos})`);
      prevRos = ros;
    }
  });

  test('Byram intensity increases with wind speed', () => {
    const i10 = computeFireBehavior({ ...base, windSpeedMph: 10 }).byramIntensity_kWM;
    const i30 = computeFireBehavior({ ...base, windSpeedMph: 30 }).byramIntensity_kWM;
    assert.ok(i30 > i10);
  });

  test('flame length increases with wind speed', () => {
    const f10 = computeFireBehavior({ ...base, windSpeedMph: 10 }).flameLength_m;
    const f30 = computeFireBehavior({ ...base, windSpeedMph: 30 }).flameLength_m;
    assert.ok(f30 > f10);
  });

  test('zero wind produces lowest ROS', () => {
    const ros0 = computeFireBehavior({ ...base, windSpeedMph: 0 }).rateOfSpread_mMin;
    const ros5 = computeFireBehavior({ ...base, windSpeedMph: 5 }).rateOfSpread_mMin;
    assert.ok(ros0 <= ros5);
  });

  test('length-to-breadth ratio increases with wind', () => {
    const lb5 = computeFireBehavior({ ...base, windSpeedMph: 5 }).lengthToBreadthRatio;
    const lb40 = computeFireBehavior({ ...base, windSpeedMph: 40 }).lengthToBreadthRatio;
    assert.ok(lb40 > lb5);
  });
});

// ---------------------------------------------------------------------------
// Slope Monotonicity
// ---------------------------------------------------------------------------

describe('ROS Monotonicity - Slope', () => {
  const base = {
    fuelModelId: 'TIMBER_LITTER',
    windSpeedMph: 5,
    windDirectionDeg: 90,
    slopeAspectDeg: 90, // Aligned with wind
    deadFuelMoisture: 0.10,
  };

  test('ROS increases with slope (0 to 10 deg)', () => {
    const ros0 = computeFireBehavior({ ...base, slopeDeg: 0 }).rateOfSpread_mMin;
    const ros10 = computeFireBehavior({ ...base, slopeDeg: 10 }).rateOfSpread_mMin;
    assert.ok(ros10 > ros0);
  });

  test('ROS increases with slope (10 to 30 deg)', () => {
    const ros10 = computeFireBehavior({ ...base, slopeDeg: 10 }).rateOfSpread_mMin;
    const ros30 = computeFireBehavior({ ...base, slopeDeg: 30 }).rateOfSpread_mMin;
    assert.ok(ros30 > ros10);
  });

  test('ROS increases with slope (30 to 50 deg)', () => {
    const ros30 = computeFireBehavior({ ...base, slopeDeg: 30 }).rateOfSpread_mMin;
    const ros50 = computeFireBehavior({ ...base, slopeDeg: 50 }).rateOfSpread_mMin;
    assert.ok(ros50 > ros30);
  });

  test('ROS is monotonic across full slope range', () => {
    const slopes = [0, 5, 10, 20, 30, 40, 50, 60];
    let prevRos = -1;
    for (const s of slopes) {
      const ros = computeFireBehavior({ ...base, slopeDeg: s }).rateOfSpread_mMin;
      assert.ok(ros >= prevRos, `ROS at ${s}deg (${ros}) should be >= previous (${prevRos})`);
      prevRos = ros;
    }
  });

  test('slope factor is zero at zero slope', () => {
    const fb = computeFireBehavior({ ...base, slopeDeg: 0 });
    assert.equal(fb.slopeFactor, 0);
  });

  test('slope factor is positive at positive slope', () => {
    const fb = computeFireBehavior({ ...base, slopeDeg: 20 });
    assert.ok(fb.slopeFactor > 0);
  });
});

// ---------------------------------------------------------------------------
// Fuel Moisture Monotonicity (inverse relationship)
// ---------------------------------------------------------------------------

describe('ROS Monotonicity - Fuel Moisture', () => {
  const base = {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windSpeedMph: 15,
    windDirectionDeg: 270,
    slopeDeg: 10,
  };

  test('ROS decreases as moisture increases (4% to 8%)', () => {
    const ros4 = computeFireBehavior({ ...base, deadFuelMoisture: 0.04 }).rateOfSpread_mMin;
    const ros8 = computeFireBehavior({ ...base, deadFuelMoisture: 0.08 }).rateOfSpread_mMin;
    assert.ok(ros4 > ros8, `ROS at 4% (${ros4}) should be > ROS at 8% (${ros8})`);
  });

  test('ROS decreases as moisture increases (8% to 12%)', () => {
    const ros8 = computeFireBehavior({ ...base, deadFuelMoisture: 0.08 }).rateOfSpread_mMin;
    const ros12 = computeFireBehavior({ ...base, deadFuelMoisture: 0.12 }).rateOfSpread_mMin;
    assert.ok(ros8 > ros12);
  });

  test('ROS decreases as moisture increases (12% to 20%)', () => {
    const ros12 = computeFireBehavior({ ...base, deadFuelMoisture: 0.12 }).rateOfSpread_mMin;
    const ros20 = computeFireBehavior({ ...base, deadFuelMoisture: 0.20 }).rateOfSpread_mMin;
    assert.ok(ros12 > ros20);
  });

  test('ROS is monotonically decreasing across moisture range', () => {
    const moistures = [0.02, 0.04, 0.06, 0.08, 0.10, 0.12, 0.15, 0.20, 0.25, 0.30];
    let prevRos = Infinity;
    for (const m of moistures) {
      const ros = computeFireBehavior({ ...base, deadFuelMoisture: m }).rateOfSpread_mMin;
      assert.ok(ros <= prevRos, `ROS at ${m * 100}% (${ros}) should be <= previous (${prevRos})`);
      prevRos = ros;
    }
  });

  test('moisture damping decreases with increasing moisture', () => {
    const fb4 = computeFireBehavior({ ...base, deadFuelMoisture: 0.04 });
    const fb20 = computeFireBehavior({ ...base, deadFuelMoisture: 0.20 });
    assert.ok(fb4.moistureDamping > fb20.moistureDamping);
  });

  test('very high moisture strongly suppresses ROS', () => {
    const rosDry = computeFireBehavior({ ...base, deadFuelMoisture: 0.03 }).rateOfSpread_mMin;
    const rosWet = computeFireBehavior({ ...base, deadFuelMoisture: 0.35 }).rateOfSpread_mMin;
    assert.ok(rosWet < rosDry * 0.5, 'Very wet fuel should have less than half the ROS of dry fuel');
  });
});

// ---------------------------------------------------------------------------
// Fuel Model Comparison
// ---------------------------------------------------------------------------

describe('Fuel Model Comparison', () => {
  const base = {
    windSpeedMph: 15,
    windDirectionDeg: 270,
    slopeDeg: 10,
    deadFuelMoisture: 0.08,
  };

  test('all fuel models produce positive ROS', () => {
    for (const id of Object.keys(FUEL_MODELS)) {
      const fb = computeFireBehavior({ ...base, fuelModelId: id });
      assert.ok(fb.rateOfSpread_mMin > 0, `${id} should have positive ROS`);
    }
  });

  test('all fuel models produce positive intensity', () => {
    for (const id of Object.keys(FUEL_MODELS)) {
      const fb = computeFireBehavior({ ...base, fuelModelId: id });
      assert.ok(fb.byramIntensity_kWM > 0, `${id} should have positive intensity`);
    }
  });

  test('all fuel models produce positive flame length', () => {
    for (const id of Object.keys(FUEL_MODELS)) {
      const fb = computeFireBehavior({ ...base, fuelModelId: id });
      assert.ok(fb.flameLength_m > 0, `${id} should have positive flame length`);
    }
  });

  test('SLASH produces higher intensity than SHORT_GRASS', () => {
    const slash = computeFireBehavior({ ...base, fuelModelId: 'SLASH' });
    const grass = computeFireBehavior({ ...base, fuelModelId: 'SHORT_GRASS' });
    assert.ok(slash.byramIntensity_kWM > grass.byramIntensity_kWM);
  });

  test('CHAPARRAL produces higher flame length than SHORT_GRASS', () => {
    const chap = computeFireBehavior({ ...base, fuelModelId: 'CHAPARRAL_BRUSH' });
    const grass = computeFireBehavior({ ...base, fuelModelId: 'SHORT_GRASS' });
    assert.ok(chap.flameLength_m > grass.flameLength_m);
  });

  test('each fuel model returns its correct name', () => {
    for (const [id, fm] of Object.entries(FUEL_MODELS)) {
      const fb = computeFireBehavior({ ...base, fuelModelId: id });
      assert.equal(fb.fuelModelName, fm.name);
    }
  });
});

// ---------------------------------------------------------------------------
// Byram Intensity & Flame Length Relationships
// ---------------------------------------------------------------------------

describe('Byram Intensity and Flame Length', () => {
  const base = {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windDirectionDeg: 270,
    slopeDeg: 10,
    deadFuelMoisture: 0.08,
  };

  test('flame length is monotonically increasing with intensity', () => {
    // Byram: L = 0.0775 * I^0.46, so L must increase with I
    const winds = [5, 10, 20, 30, 40];
    let prevFlame = -1;
    let prevIntensity = -1;
    for (const w of winds) {
      const fb = computeFireBehavior({ ...base, windSpeedMph: w });
      assert.ok(fb.byramIntensity_kWM > prevIntensity);
      assert.ok(fb.flameLength_m > prevFlame);
      prevIntensity = fb.byramIntensity_kWM;
      prevFlame = fb.flameLength_m;
    }
  });

  test('flame length follows Byram power law approximation', () => {
    const fb = computeFireBehavior({ ...base, windSpeedMph: 20 });
    const expectedFlame = 0.0775 * Math.pow(fb.byramIntensity_kWM, 0.46);
    assert.ok(Math.abs(fb.flameLength_m - expectedFlame) < 0.001);
  });

  test('intensity scales linearly with ROS for same fuel', () => {
    const fb1 = computeFireBehavior({ ...base, windSpeedMph: 10 });
    const fb2 = computeFireBehavior({ ...base, windSpeedMph: 20 });
    const ratioRos = fb2.rateOfSpread_mMin / fb1.rateOfSpread_mMin;
    const ratioIntensity = fb2.byramIntensity_kWM / fb1.byramIntensity_kWM;
    // Intensity = H * w * r, so intensity ratio should equal ROS ratio
    assert.ok(Math.abs(ratioRos - ratioIntensity) < 0.01);
  });

  test('extreme fire conditions produce EXTREME or VERY_HIGH severity', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 60,
      windDirectionDeg: 270,
      slopeDeg: 40,
      deadFuelMoisture: 0.03,
    });
    assert.ok(['VERY_HIGH', 'EXTREME'].includes(fb.severityClass));
  });

  test('mild conditions produce LOW or MODERATE severity', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'SHORT_GRASS',
      windSpeedMph: 3,
      windDirectionDeg: 270,
      slopeDeg: 0,
      deadFuelMoisture: 0.20,
    });
    assert.ok(['LOW', 'MODERATE'].includes(fb.severityClass));
  });
});

// ---------------------------------------------------------------------------
// Input Clamping
// ---------------------------------------------------------------------------

describe('Input Clamping', () => {
  test('negative wind speed is clamped to 0', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: -10,
      deadFuelMoisture: 0.08,
    });
    assert.equal(fb.windSpeedMph, 0);
  });

  test('extreme wind speed is clamped to 80', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 200,
      deadFuelMoisture: 0.08,
    });
    assert.equal(fb.windSpeedMph, 80);
  });

  test('negative slope is clamped to 0', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 10,
      slopeDeg: -5,
      deadFuelMoisture: 0.08,
    });
    assert.equal(fb.slopeDeg, 0);
  });

  test('extreme slope is clamped to 60', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 10,
      slopeDeg: 90,
      deadFuelMoisture: 0.08,
    });
    assert.equal(fb.slopeDeg, 60);
  });

  test('very low moisture is clamped', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 10,
      deadFuelMoisture: 0.001,
    });
    assert.ok(fb.deadFuelMoisture >= 0.01);
  });

  test('very high moisture is clamped', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 10,
      deadFuelMoisture: 0.99,
    });
    assert.ok(fb.deadFuelMoisture <= 0.50);
  });
});

// ---------------------------------------------------------------------------
// Directional ROS (Ellipse Model)
// ---------------------------------------------------------------------------

describe('Directional ROS - Ellipse Model', () => {
  test('head ROS is maximum at 0 degree offset', () => {
    const headRos = 10;
    const lb = 3;
    const ros = directionalRos(headRos, lb, 0, 0);
    assert.ok(Math.abs(ros - headRos) < 0.01);
  });

  test('backing ROS is minimum at 180 degree offset', () => {
    const headRos = 10;
    const lb = 3;
    const head = directionalRos(headRos, lb, 0, 0);
    const back = directionalRos(headRos, lb, 180, 0);
    assert.ok(back < head);
  });

  test('flank ROS is between head and backing', () => {
    const headRos = 10;
    const lb = 3;
    const head = directionalRos(headRos, lb, 0, 0);
    const flank = directionalRos(headRos, lb, 90, 0);
    const back = directionalRos(headRos, lb, 180, 0);
    assert.ok(flank < head);
    assert.ok(flank > back);
  });

  test('directional ROS is symmetric about the head direction', () => {
    const headRos = 10;
    const lb = 3;
    const ros45 = directionalRos(headRos, lb, 45, 0);
    const ros315 = directionalRos(headRos, lb, 315, 0);
    assert.ok(Math.abs(ros45 - ros315) < 0.001);
  });

  test('higher L/B ratio produces more elongated fire shape', () => {
    const headRos = 10;
    const flankLowLb = directionalRos(headRos, 1.5, 90, 0);
    const flankHighLb = directionalRos(headRos, 5, 90, 0);
    // Higher L/B means narrower fire, so flank ROS is lower relative to head
    const ratioLow = flankLowLb / headRos;
    const ratioHigh = flankHighLb / headRos;
    assert.ok(ratioHigh < ratioLow);
  });

  test('directional ROS is always non-negative', () => {
    for (let az = 0; az < 360; az += 15) {
      const ros = directionalRos(10, 3, az, 0);
      assert.ok(ros >= 0, `ROS at azimuth ${az} should be non-negative`);
    }
  });

  test('directional ROS respects max direction offset', () => {
    const headRos = 10;
    const lb = 3;
    // When max direction is 90, azimuth 90 should give head ROS
    const ros = directionalRos(headRos, lb, 90, 90);
    assert.ok(Math.abs(ros - headRos) < 0.01);
  });
});

// ---------------------------------------------------------------------------
// Time to Travel
// ---------------------------------------------------------------------------

describe('Time to Travel', () => {
  test('computes correct time for given distance and ROS', () => {
    const time = timeToTravel(100, 10); // 100m at 10 m/min = 10 min
    assert.equal(time, 10);
  });

  test('returns Infinity for zero ROS', () => {
    const time = timeToTravel(100, 0);
    assert.equal(time, Infinity);
  });

  test('returns Infinity for negative ROS', () => {
    const time = timeToTravel(100, -5);
    assert.equal(time, Infinity);
  });

  test('double distance doubles time', () => {
    const t1 = timeToTravel(100, 10);
    const t2 = timeToTravel(200, 10);
    assert.equal(t2, t1 * 2);
  });

  test('double ROS halves time', () => {
    const t1 = timeToTravel(100, 10);
    const t2 = timeToTravel(100, 20);
    assert.equal(t2, t1 / 2);
  });
});

// ---------------------------------------------------------------------------
// Effective Spread Direction
// ---------------------------------------------------------------------------

describe('Effective Spread Direction', () => {
  test('pure wind (no slope): effective direction is where wind blows TOWARD', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 20,
      windDirectionDeg: 270, // Wind FROM west (270), blows TOWARD east (90)
      slopeDeg: 0,
      deadFuelMoisture: 0.08,
    });
    // Effective direction should be close to 90 (east = where wind blows toward)
    const diff = Math.abs(fb.effectiveSpreadDirectionDeg - 90);
    const minDiff = Math.min(diff, 360 - diff);
    assert.ok(minDiff < 30, `Expected ~90, got ${fb.effectiveSpreadDirectionDeg}`);
  });

  test('wind from east (90) produces effective direction toward west (270)', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 20,
      windDirectionDeg: 90, // FROM east, blows TOWARD west (270)
      slopeDeg: 0,
      deadFuelMoisture: 0.08,
    });
    const diff = Math.abs(fb.effectiveSpreadDirectionDeg - 270);
    const minDiff = Math.min(diff, 360 - diff);
    assert.ok(minDiff < 30, `Expected ~270, got ${fb.effectiveSpreadDirectionDeg}`);
  });

  test('effective direction is in valid range 0-360', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 20,
      windDirectionDeg: 270,
      slopeDeg: 30,
      slopeAspectDeg: 90,
      deadFuelMoisture: 0.08,
    });
    assert.ok(fb.effectiveSpreadDirectionDeg >= 0);
    assert.ok(fb.effectiveSpreadDirectionDeg < 360);
  });
});

// ---------------------------------------------------------------------------
// Intermediate Coefficients Sanity
// ---------------------------------------------------------------------------

describe('Intermediate Coefficients', () => {
  const base = {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windSpeedMph: 15,
    windDirectionDeg: 270,
    slopeDeg: 15,
    deadFuelMoisture: 0.08,
  };

  test('packing ratio is positive and less than 1', () => {
    const fb = computeFireBehavior(base);
    assert.ok(fb.packingRatio > 0);
    assert.ok(fb.packingRatio < 1);
  });

  test('mineral damping is between 0 and 1', () => {
    const fb = computeFireBehavior(base);
    assert.ok(fb.mineralDamping > 0 && fb.mineralDamping <= 1);
  });

  test('moisture damping is between 0 and 1', () => {
    const fb = computeFireBehavior(base);
    assert.ok(fb.moistureDamping >= 0 && fb.moistureDamping <= 1);
  });

  test('wind factor is non-negative', () => {
    const fb = computeFireBehavior(base);
    assert.ok(fb.windFactor >= 0);
  });

  test('wind factor is zero at zero wind', () => {
    const fb = computeFireBehavior({ ...base, windSpeedMph: 0 });
    assert.equal(fb.windFactor, 0);
  });

  test('reaction velocity is positive', () => {
    const fb = computeFireBehavior(base);
    assert.ok(fb.reactionVelocity_minInv > 0);
  });

  test('propagating flux ratio is positive', () => {
    const fb = computeFireBehavior(base);
    assert.ok(fb.propagatingFluxRatio > 0);
  });

  test('reaction intensity is positive', () => {
    const fb = computeFireBehavior(base);
    assert.ok(fb.reactionIntensity_BTUft2min > 0);
  });

  test('heat sink is positive', () => {
    const fb = computeFireBehavior(base);
    assert.ok(fb.heatSink_BTUft3 > 0);
  });

  test('sigma is positive for all fuel models', () => {
    for (const id of Object.keys(FUEL_MODELS)) {
      const fb = computeFireBehavior({ ...base, fuelModelId: id });
      assert.ok(fb.sigma_ftInv > 0, `${id} sigma should be positive`);
    }
  });
});

// ---------------------------------------------------------------------------
// Mineral Damping (regression: standard Rothermel 1972 eta_s)
// ---------------------------------------------------------------------------

describe('Mineral Damping Coefficient', () => {
  test('uses standard Rothermel eta_s = min(1, 0.174 * S_e^-0.19) with S_e = 0.01', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 10,
      deadFuelMoisture: 0.08,
    });
    const expected = Math.min(1.0, 0.174 * Math.pow(0.01, -0.19));
    assert.ok(Math.abs(fb.mineralDamping - expected) < 1e-9,
      `mineral damping ${fb.mineralDamping} should equal ${expected}`);
    assert.ok(Math.abs(fb.mineralDamping - 0.4174) < 0.001,
      `mineral damping should be ~0.4174 for S_e = 0.01, got ${fb.mineralDamping}`);
  });

  test('mineral damping is identical across fuel models (depends on mineral content, not sigma)', () => {
    const base = { windSpeedMph: 10, deadFuelMoisture: 0.08 };
    const values = Object.keys(FUEL_MODELS).map(id =>
      computeFireBehavior({ ...base, fuelModelId: id }).mineralDamping
    );
    for (const v of values) {
      assert.equal(v, values[0], 'mineral damping must not vary with fuel sigma');
    }
  });

  test('mineral damping is clamped to at most 1.0', () => {
    const fb = computeFireBehavior({
      fuelModelId: 'SHORT_GRASS',
      windSpeedMph: 10,
      deadFuelMoisture: 0.08,
    });
    assert.ok(fb.mineralDamping <= 1.0);
    assert.ok(fb.mineralDamping > 0);
  });
});

// ---------------------------------------------------------------------------
// Golden Validation: characteristicSigma (Rothermel 1972 standard)
// ---------------------------------------------------------------------------

describe('characteristicSigma - Golden Validation', () => {
  test('SHORT_GRASS sigma equals the 1h fuel SVR (only one fuel class)', () => {
    // FM1 has only 1h fuel load, so the load-weighted arithmetic mean
    // must equal s_1h = 3500 ft^-1 exactly.
    const fm = FUEL_MODELS.SHORT_GRASS;
    const sigma = characteristicSigma(fm);
    assert.ok(Math.abs(sigma - 3500) < 1, `SHORT_GRASS sigma ${sigma} should be ~3500`);
  });

  test('characteristicSigma is the surface-area-weighted arithmetic mean', () => {
    // Verify the formula: sigma = sum(w_i * sigma_i) / sum(w_i)
    for (const [id, fm] of Object.entries(FUEL_MODELS)) {
      const f = fm.fuelLoad;
      const s = fm.sigma;
      const classes = [
        { load: f.w0_1h, sigma: s.s_1h },
        { load: f.w0_10h, sigma: s.s_10h },
        { load: f.w0_100h, sigma: s.s_100h },
        { load: f.w0_liveHerb, sigma: s.s_liveHerb },
        { load: f.w0_liveWoody, sigma: s.s_liveWoody },
      ];
      let weightedSum = 0;
      let totalLoad = 0;
      for (const c of classes) {
        if (c.load > 0) {
          weightedSum += c.load * c.sigma;
          totalLoad += c.load;
        }
      }
      const expected = totalLoad > 0 ? weightedSum / totalLoad : s.s_1h;
      const actual = characteristicSigma(fm);
      assert.ok(Math.abs(actual - expected) < 0.01,
        `${id}: sigma ${actual} should equal weighted mean ${expected}`);
    }
  });

  test('fuel model sigma values are within published Anderson (1982) ranges', () => {
    // Golden validation against Anderson 13 fuel model benchmarks.
    // SHORT_GRASS (FM1): sigma ~3500 ft^-1 (fine grass)
    // CHAPARRAL_BRUSH (FM4): sigma ~2000 ft^-1 range for brush
    // TIMBER_LITTER (FM10): sigma ~2000 ft^-1 range for timber litter
    // SLASH (FM12): sigma ~1500-2000 ft^-1 range for slash
    const grassSigma = characteristicSigma(FUEL_MODELS.SHORT_GRASS);
    assert.ok(grassSigma >= 3000 && grassSigma <= 4000,
      `SHORT_GRASS sigma ${grassSigma} should be in [3000, 4000]`);

    const chaparralSigma = characteristicSigma(FUEL_MODELS.CHAPARRAL_BRUSH);
    assert.ok(chaparralSigma >= 500 && chaparralSigma <= 2500,
      `CHAPARRAL sigma ${chaparralSigma} should be in [500, 2500]`);

    const timberSigma = characteristicSigma(FUEL_MODELS.TIMBER_LITTER);
    assert.ok(timberSigma >= 300 && timberSigma <= 2500,
      `TIMBER sigma ${timberSigma} should be in [300, 2500]`);

    const slashSigma = characteristicSigma(FUEL_MODELS.SLASH);
    assert.ok(slashSigma >= 200 && slashSigma <= 2000,
      `SLASH sigma ${slashSigma} should be in [200, 2000]`);
  });

  test('fine fuels dominate: SHORT_GRASS sigma > SLASH sigma', () => {
    // Fine fuels (grass) have higher SVR than coarse fuels (slash).
    // This is a fundamental physical ordering.
    const grassSigma = characteristicSigma(FUEL_MODELS.SHORT_GRASS);
    const slashSigma = characteristicSigma(FUEL_MODELS.SLASH);
    assert.ok(grassSigma > slashSigma,
      `grass sigma (${grassSigma}) should exceed slash sigma (${slashSigma})`);
  });

  test('ROS values are within published BehavePlus ranges for standard conditions', () => {
    // Golden validation: at moderate conditions (10 mph wind, 8% moisture,
    // 10 deg slope), ROS should be within plausible ranges for each fuel model.
    // These ranges are consistent with BehavePlus predictions for Anderson
    // fuel models under moderate conditions.
    const base = {
      windSpeedMph: 10,
      windDirectionDeg: 270,
      slopeDeg: 10,
      slopeAspectDeg: 180,
      deadFuelMoisture: 0.08,
    };

    const grass = computeFireBehavior({ ...base, fuelModelId: 'SHORT_GRASS' });
    // Short grass at 10 mph: typically 5-50 m/min
    assert.ok(grass.rateOfSpread_mMin >= 1 && grass.rateOfSpread_mMin <= 100,
      `SHORT_GRASS ROS ${grass.rateOfSpread_mMin.toFixed(1)} m/min out of plausible range`);

    const chaparral = computeFireBehavior({ ...base, fuelModelId: 'CHAPARRAL_BRUSH' });
    // Chaparral at 10 mph: typically 2-30 m/min
    assert.ok(chaparral.rateOfSpread_mMin >= 0.5 && chaparral.rateOfSpread_mMin <= 60,
      `CHAPARRAL ROS ${chaparral.rateOfSpread_mMin.toFixed(1)} m/min out of plausible range`);

    const timber = computeFireBehavior({ ...base, fuelModelId: 'TIMBER_LITTER' });
    // Timber litter at 10 mph: typically 1-20 m/min
    assert.ok(timber.rateOfSpread_mMin >= 0.2 && timber.rateOfSpread_mMin <= 40,
      `TIMBER ROS ${timber.rateOfSpread_mMin.toFixed(1)} m/min out of plausible range`);
  });

  test('fuelConsumedKgM2 is exposed and physically reasonable', () => {
    const base = { windSpeedMph: 10, deadFuelMoisture: 0.08 };
    const grass = computeFireBehavior({ ...base, fuelModelId: 'SHORT_GRASS' });
    const chaparral = computeFireBehavior({ ...base, fuelModelId: 'CHAPARRAL_BRUSH' });

    // Short grass: ~0.17 kg/m^2 consumed (0.74 ton/acre fine fuel)
    assert.ok(grass.fuelConsumedKgM2 > 0.05 && grass.fuelConsumedKgM2 < 0.5,
      `grass fuelConsumed ${grass.fuelConsumedKgM2.toFixed(3)} kg/m^2 out of range`);

    // Chaparral: ~1-3 kg/m^2 consumed (heavy brush fuel load)
    assert.ok(chaparral.fuelConsumedKgM2 > 0.5 && chaparral.fuelConsumedKgM2 < 5.0,
      `chaparral fuelConsumed ${chaparral.fuelConsumedKgM2.toFixed(3)} kg/m^2 out of range`);

    // Chaparral must consume significantly more fuel than grass
    assert.ok(chaparral.fuelConsumedKgM2 > grass.fuelConsumedKgM2 * 3,
      'chaparral should consume >3x the fuel of grass per unit area');
  });
});

