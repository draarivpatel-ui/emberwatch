/**
 * EmberWatch Test Suite - Cellular Automata Fire Simulator
 * Deterministic unit tests for grid-based fire spread.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  FireGrid,
  CELL_STATE,
  stepFire,
  runFire,
  createPRNG,
  DEFAULT_CELL_SIZE_M,
} from '../engine/cellular.js';
import { computeFireBehavior } from '../engine/rothermel.js';

// ---------------------------------------------------------------------------
// FireGrid Construction
// ---------------------------------------------------------------------------

describe('FireGrid - Construction', () => {
  test('creates grid with correct dimensions', () => {
    const g = new FireGrid(10, 20);
    assert.equal(g.width, 10);
    assert.equal(g.height, 20);
  });

  test('uses default cell size when not specified', () => {
    const g = new FireGrid(10, 10);
    assert.equal(g.cellSizeM, DEFAULT_CELL_SIZE_M);
  });

  test('accepts custom cell size', () => {
    const g = new FireGrid(10, 10, 50);
    assert.equal(g.cellSizeM, 50);
  });

  test('initializes all cells as UNBURNED', () => {
    const g = new FireGrid(5, 5);
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        assert.equal(g.getState(x, y), CELL_STATE.UNBURNED);
      }
    }
  });

  test('initializes all fuel loads to 1.0', () => {
    const g = new FireGrid(5, 5);
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        assert.equal(g.getFuelLoad(x, y), 1.0);
      }
    }
  });

  test('initializes tick to 0', () => {
    const g = new FireGrid(5, 5);
    assert.equal(g.tick, 0);
  });
});

// ---------------------------------------------------------------------------
// FireGrid Bounds and Indexing
// ---------------------------------------------------------------------------

describe('FireGrid - Bounds and Indexing', () => {
  test('inBounds returns true for valid coordinates', () => {
    const g = new FireGrid(10, 10);
    assert.ok(g.inBounds(0, 0));
    assert.ok(g.inBounds(9, 9));
    assert.ok(g.inBounds(5, 5));
  });

  test('inBounds returns false for out-of-bounds coordinates', () => {
    const g = new FireGrid(10, 10);
    assert.ok(!g.inBounds(-1, 0));
    assert.ok(!g.inBounds(0, -1));
    assert.ok(!g.inBounds(10, 0));
    assert.ok(!g.inBounds(0, 10));
    assert.ok(!g.inBounds(100, 100));
  });

  test('getState returns UNBURNABLE for out-of-bounds', () => {
    const g = new FireGrid(10, 10);
    assert.equal(g.getState(-1, -1), CELL_STATE.UNBURNABLE);
    assert.equal(g.getState(100, 100), CELL_STATE.UNBURNABLE);
  });

  test('index computation is correct', () => {
    const g = new FireGrid(10, 20);
    assert.equal(g.index(0, 0), 0);
    assert.equal(g.index(9, 0), 9);
    assert.equal(g.index(0, 1), 10);
    assert.equal(g.index(5, 5), 55);
  });
});

// ---------------------------------------------------------------------------
// FireGrid State Manipulation
// ---------------------------------------------------------------------------

describe('FireGrid - State Manipulation', () => {
  test('setState and getState round-trip', () => {
    const g = new FireGrid(10, 10);
    g.setState(5, 5, CELL_STATE.BURNING);
    assert.equal(g.getState(5, 5), CELL_STATE.BURNING);
  });

  test('setState on out-of-bounds is a no-op', () => {
    const g = new FireGrid(10, 10);
    g.setState(-1, -1, CELL_STATE.BURNING);
    // Should not throw
    assert.equal(g.getState(0, 0), CELL_STATE.UNBURNED);
  });

  test('setFuelLoad clamps to [0, 1]', () => {
    const g = new FireGrid(10, 10);
    g.setFuelLoad(5, 5, 1.5);
    assert.equal(g.getFuelLoad(5, 5), 1.0);
    g.setFuelLoad(5, 5, -0.5);
    assert.equal(g.getFuelLoad(5, 5), 0.0);
  });

  test('setElevation and getElevation round-trip', () => {
    const g = new FireGrid(10, 10);
    g.setElevation(3, 3, 1500);
    assert.equal(g.getElevation(3, 3), 1500);
  });

  test('fillRect sets all cells in range', () => {
    const g = new FireGrid(10, 10);
    g.fillRect(2, 2, 4, 4, CELL_STATE.FIREBREAK);
    for (let y = 2; y <= 4; y++) {
      for (let x = 2; x <= 4; x++) {
        assert.equal(g.getState(x, y), CELL_STATE.FIREBREAK);
      }
    }
    // Outside range unchanged
    assert.equal(g.getState(0, 0), CELL_STATE.UNBURNED);
    assert.equal(g.getState(5, 5), CELL_STATE.UNBURNED);
  });

  test('fillRect works with reversed coordinates', () => {
    const g = new FireGrid(10, 10);
    g.fillRect(4, 4, 2, 2, CELL_STATE.FIREBREAK);
    assert.equal(g.getState(3, 3), CELL_STATE.FIREBREAK);
  });
});

// ---------------------------------------------------------------------------
// FireGrid Line Drawing (Bresenham)
// ---------------------------------------------------------------------------

describe('FireGrid - Line Drawing', () => {
  test('drawLine creates horizontal line', () => {
    const g = new FireGrid(10, 10);
    g.drawLine(0, 5, 9, 5, CELL_STATE.FIREBREAK);
    for (let x = 0; x < 10; x++) {
      assert.equal(g.getState(x, 5), CELL_STATE.FIREBREAK, `cell (${x},5)`);
    }
  });

  test('drawLine creates vertical line', () => {
    const g = new FireGrid(10, 10);
    g.drawLine(5, 0, 5, 9, CELL_STATE.FIREBREAK);
    for (let y = 0; y < 10; y++) {
      assert.equal(g.getState(5, y), CELL_STATE.FIREBREAK, `cell (5,${y})`);
    }
  });

  test('drawLine creates diagonal line', () => {
    const g = new FireGrid(10, 10);
    g.drawLine(0, 0, 9, 9, CELL_STATE.FIREBREAK);
    assert.equal(g.getState(0, 0), CELL_STATE.FIREBREAK);
    assert.equal(g.getState(5, 5), CELL_STATE.FIREBREAK);
    assert.equal(g.getState(9, 9), CELL_STATE.FIREBREAK);
  });

  test('drawLine single point', () => {
    const g = new FireGrid(10, 10);
    g.drawLine(5, 5, 5, 5, CELL_STATE.RETARDANT);
    assert.equal(g.getState(5, 5), CELL_STATE.RETARDANT);
  });

  test('drawLine reversed direction produces same result', () => {
    const g1 = new FireGrid(10, 10);
    const g2 = new FireGrid(10, 10);
    g1.drawLine(0, 0, 9, 5, CELL_STATE.FIREBREAK);
    g2.drawLine(9, 5, 0, 0, CELL_STATE.FIREBREAK);
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        assert.equal(g1.getState(x, y), g2.getState(x, y), `mismatch at (${x},${y})`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// FireGrid Ignition
// ---------------------------------------------------------------------------

describe('FireGrid - Ignition', () => {
  test('ignite sets cell to BURNING', () => {
    const g = new FireGrid(10, 10);
    const result = g.ignite(5, 5);
    assert.ok(result);
    assert.equal(g.getState(5, 5), CELL_STATE.BURNING);
  });

  test('ignite returns false for already burning cell', () => {
    const g = new FireGrid(10, 10);
    g.ignite(5, 5);
    const result = g.ignite(5, 5);
    assert.ok(!result);
  });

  test('ignite returns false for burned cell', () => {
    const g = new FireGrid(10, 10);
    g.setState(5, 5, CELL_STATE.BURNED);
    const result = g.ignite(5, 5);
    assert.ok(!result);
  });

  test('ignite returns false for firebreak cell', () => {
    const g = new FireGrid(10, 10);
    g.setState(5, 5, CELL_STATE.FIREBREAK);
    const result = g.ignite(5, 5);
    assert.ok(!result);
  });

  test('ignite returns false for zero-fuel cell', () => {
    const g = new FireGrid(10, 10);
    g.setFuelLoad(5, 5, 0);
    const result = g.ignite(5, 5);
    assert.ok(!result);
  });

  test('ignite returns false for out-of-bounds', () => {
    const g = new FireGrid(10, 10);
    assert.ok(!g.ignite(-1, -1));
    assert.ok(!g.ignite(100, 100));
  });

  test('ignite records ignition tick', () => {
    const g = new FireGrid(10, 10);
    g.tick = 42;
    g.ignite(5, 5);
    assert.equal(g.ignitionTick[g.index(5, 5)], 42);
  });
});

// ---------------------------------------------------------------------------
// FireGrid Counting and Telemetry
// ---------------------------------------------------------------------------

describe('FireGrid - Counting and Telemetry', () => {
  test('countStates returns correct counts', () => {
    const g = new FireGrid(10, 10);
    g.setState(0, 0, CELL_STATE.BURNING);
    g.setState(1, 1, CELL_STATE.BURNED);
    g.setState(2, 2, CELL_STATE.FIREBREAK);
    g.setState(3, 3, CELL_STATE.UNBURNABLE);
    g.setState(4, 4, CELL_STATE.RETARDANT);

    const counts = g.countStates();
    assert.equal(counts.burning, 1);
    assert.equal(counts.burned, 1);
    assert.equal(counts.firebreak, 1);
    assert.equal(counts.unburnable, 1);
    assert.equal(counts.retardant, 1);
    assert.equal(counts.unburned, 95);
  });

  test('burnedAreaHectares is zero for fresh grid', () => {
    const g = new FireGrid(10, 10, 30);
    assert.equal(g.burnedAreaHectares(), 0);
  });

  test('burnedAreaHectares computes correctly', () => {
    const g = new FireGrid(10, 10, 30); // 30m cells = 900 m^2 each
    g.setState(0, 0, CELL_STATE.BURNED);
    // 1 cell * 900 m^2 = 900 m^2 = 0.09 ha
    assert.ok(Math.abs(g.burnedAreaHectares() - 0.09) < 0.001);
  });

  test('burnedAreaHectares counts burning cells too', () => {
    const g = new FireGrid(10, 10, 30);
    g.setState(0, 0, CELL_STATE.BURNING);
    assert.ok(g.burnedAreaHectares() > 0);
  });

  test('totalBurnableHectares excludes firebreaks and unburnable', () => {
    const g = new FireGrid(10, 10, 30);
    g.setState(0, 0, CELL_STATE.FIREBREAK);
    g.setState(1, 1, CELL_STATE.UNBURNABLE);
    const total = g.totalBurnableHectares();
    // 98 burnable cells * 900 m^2 = 88200 m^2 = 8.82 ha
    assert.ok(Math.abs(total - 8.82) < 0.01);
  });

  test('containmentPercent is 100 for grid with no fire', () => {
    const g = new FireGrid(10, 10);
    assert.equal(g.containmentPercent(), 100);
  });

  test('containmentPercent decreases when fire has unburned neighbors', () => {
    const g = new FireGrid(10, 10);
    g.ignite(5, 5);
    const containment = g.containmentPercent();
    assert.ok(containment < 100);
  });

  test('containmentPercent is high when fire is surrounded by firebreak', () => {
    const g = new FireGrid(10, 10);
    g.ignite(5, 5);
    // Surround with firebreak
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        g.setState(5 + dx, 5 + dy, CELL_STATE.FIREBREAK);
      }
    }
    const containment = g.containmentPercent();
    assert.equal(containment, 100);
  });

  test('containmentPercent does NOT count BURNED cells as containment (regression)', () => {
    // BURNED cells are spent fuel, not a held fireline. They must not
    // count toward containment. Only UNBURNABLE, FIREBREAK, RETARDANT,
    // and out-of-bounds count.
    const g = new FireGrid(10, 10);
    g.ignite(5, 5);
    // Surround with BURNED cells (not a real containment line)
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        g.setState(5 + dx, 5 + dy, CELL_STATE.BURNED);
      }
    }
    const containment = g.containmentPercent();
    assert.equal(containment, 0,
      'BURNED cells must NOT count as containment; expected 0%, got ' + containment + '%');
  });

  test('containmentPercent counts UNBURNABLE, FIREBREAK, RETARDANT, and out-of-bounds', () => {
    const g = new FireGrid(10, 10);
    // Place a burning cell in the middle so all 8 neighbors are in-bounds
    g.setState(5, 5, CELL_STATE.BURNING);
    // Set 3 neighbors to containment states, leave 5 as UNBURNED
    g.setState(4, 4, CELL_STATE.UNBURNABLE);
    g.setState(5, 4, CELL_STATE.FIREBREAK);
    g.setState(6, 4, CELL_STATE.RETARDANT);
    // Remaining 5 neighbors are UNBURNED (not containment)
    const containment = g.containmentPercent();
    // 3 of 8 neighbors are containment states = 37.5%
    assert.ok(Math.abs(containment - 37.5) < 0.01,
      `Expected 37.5% containment, got ${containment}%`);
  });

  test('containmentPercent counts out-of-bounds neighbors as containment', () => {
    const g = new FireGrid(10, 10);
    // Burning cell at corner (0,0): 5 of 8 neighbors are out-of-bounds
    g.setState(0, 0, CELL_STATE.BURNING);
    // The 3 in-bounds neighbors are UNBURNED (not containment)
    // The 5 out-of-bounds neighbors count as containment
    const containment = g.containmentPercent();
    // 5 of 8 = 62.5%
    assert.ok(Math.abs(containment - 62.5) < 0.01,
      `Expected 62.5% containment, got ${containment}%`);
  });
});

// ---------------------------------------------------------------------------
// FireGrid Clone
// ---------------------------------------------------------------------------

describe('FireGrid - Clone', () => {
  test('clone produces identical copy', () => {
    const g = new FireGrid(10, 10);
    g.ignite(5, 5);
    g.setState(0, 0, CELL_STATE.FIREBREAK);
    g.setElevation(3, 3, 500);
    g.tick = 7;

    const clone = g.clone();
    assert.equal(clone.width, g.width);
    assert.equal(clone.height, g.height);
    assert.equal(clone.tick, g.tick);
    assert.equal(clone.getState(5, 5), g.getState(5, 5));
    assert.equal(clone.getState(0, 0), g.getState(0, 0));
    assert.equal(clone.getElevation(3, 3), g.getElevation(3, 3));
  });

  test('modifying clone does not affect original', () => {
    const g = new FireGrid(10, 10);
    const clone = g.clone();
    clone.setState(5, 5, CELL_STATE.BURNING);
    assert.equal(g.getState(5, 5), CELL_STATE.UNBURNED);
  });
});

// ---------------------------------------------------------------------------
// PRNG Determinism
// ---------------------------------------------------------------------------

describe('PRNG - Determinism', () => {
  test('same seed produces same sequence', () => {
    const rng1 = createPRNG(12345);
    const rng2 = createPRNG(12345);
    for (let i = 0; i < 100; i++) {
      assert.equal(rng1(), rng2());
    }
  });

  test('different seeds produce different sequences', () => {
    const rng1 = createPRNG(12345);
    const rng2 = createPRNG(54321);
    const seq1 = Array.from({ length: 10 }, () => rng1());
    const seq2 = Array.from({ length: 10 }, () => rng2());
    assert.notDeepEqual(seq1, seq2);
  });

  test('PRNG output is in [0, 1)', () => {
    const rng = createPRNG(42);
    for (let i = 0; i < 1000; i++) {
      const val = rng();
      assert.ok(val >= 0 && val < 1, `value ${val} out of range`);
    }
  });

  test('PRNG sequence is reproducible across runs', () => {
    const seq1 = Array.from({ length: 50 }, createPRNG(999));
    const seq2 = Array.from({ length: 50 }, createPRNG(999));
    assert.deepEqual(seq1, seq2);
  });
});

// ---------------------------------------------------------------------------
// Fire Spread Step
// ---------------------------------------------------------------------------

describe('Fire Spread - stepFire', () => {
  const baseParams = {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windSpeedMph: 20,
    windDirectionDeg: 90, // Wind blowing EAST (toward +x)
    deadFuelMoisture: 0.06,
    tickMinutes: 1,
    burnDurationTicks: 5,
  };

  test('stepFire increments tick counter', () => {
    const g = new FireGrid(20, 20);
    g.ignite(10, 10);
    const rng = createPRNG(42);
    stepFire(g, { ...baseParams, random: rng });
    assert.equal(g.tick, 1);
  });

  test('stepFire returns statistics object', () => {
    const g = new FireGrid(20, 20);
    g.ignite(10, 10);
    const rng = createPRNG(42);
    const stats = stepFire(g, { ...baseParams, random: rng });
    assert.ok(typeof stats.tick === 'number');
    assert.ok(typeof stats.newIgnitions === 'number');
    assert.ok(typeof stats.burning === 'number');
    assert.ok(typeof stats.burned === 'number');
    assert.ok(typeof stats.burnedAreaHa === 'number');
    assert.ok(typeof stats.containmentPct === 'number');
  });

  test('fire spreads from ignition point over multiple ticks', () => {
    const g = new FireGrid(30, 30);
    g.ignite(15, 15);
    const rng = createPRNG(42);

    let totalBurned = 0;
    for (let i = 0; i < 20; i++) {
      const stats = stepFire(g, { ...baseParams, random: rng });
      totalBurned = stats.burned + stats.burning;
    }
    assert.ok(totalBurned > 1, 'Fire should have spread beyond ignition point');
  });

  test('fire spreads faster with higher wind speed (head fire distance)', () => {
    // Wind FROM east (90), blowing toward WEST (-x direction)
    // Head fire should spread in the -x direction
    const g1 = new FireGrid(30, 30);
    const g2 = new FireGrid(30, 30);
    g1.ignite(15, 15);
    g2.ignite(15, 15);

    const rng1 = createPRNG(42);
    const rng2 = createPRNG(42);

    const params = {
      fuelModelId: 'CHAPARRAL_BRUSH',
      windDirectionDeg: 90, // FROM east, blowing toward west (-x)
      deadFuelMoisture: 0.06,
      tickMinutes: 1,
      burnDurationTicks: 5,
    };

    for (let i = 0; i < 10; i++) {
      stepFire(g1, { ...params, windSpeedMph: 5, random: rng1 });
      stepFire(g2, { ...params, windSpeedMph: 40, random: rng2 });
    }

    // Measure how far the fire spread in the head direction (-x, toward lower x)
    function headSpreadDistance(grid) {
      let minX = 30;
      for (let y = 0; y < 30; y++) {
        for (let x = 0; x < 30; x++) {
          const s = grid.getState(x, y);
          if (s === CELL_STATE.BURNED || s === CELL_STATE.BURNING) {
            minX = Math.min(minX, x);
          }
        }
      }
      return 15 - minX; // Distance from ignition point (x=15) in head direction
    }

    const dist1 = headSpreadDistance(g1);
    const dist2 = headSpreadDistance(g2);
    assert.ok(dist2 > dist1, `High wind head spread (${dist2} cells) should exceed low wind (${dist1} cells)`);
  });

  test('fire does not spread into firebreak cells', () => {
    const g = new FireGrid(20, 20);
    g.ignite(5, 10);
    // Vertical firebreak at x=10
    g.drawLine(10, 0, 10, 19, CELL_STATE.FIREBREAK);

    const rng = createPRNG(42);
    for (let i = 0; i < 30; i++) {
      stepFire(g, { ...baseParams, random: rng });
    }

    // No cells to the right of the firebreak should be burned
    for (let y = 0; y < 20; y++) {
      for (let x = 11; x < 20; x++) {
        const s = g.getState(x, y);
        assert.ok(
          s !== CELL_STATE.BURNED && s !== CELL_STATE.BURNING,
          `Cell (${x},${y}) should not be burned, state=${s}`
        );
      }
    }
  });

  test('fire does not spread into unburnable cells', () => {
    const g = new FireGrid(20, 20);
    g.ignite(5, 10);
    g.drawLine(10, 0, 10, 19, CELL_STATE.UNBURNABLE);

    const rng = createPRNG(42);
    for (let i = 0; i < 30; i++) {
      stepFire(g, { ...baseParams, random: rng });
    }

    for (let y = 0; y < 20; y++) {
      for (let x = 11; x < 20; x++) {
        const s = g.getState(x, y);
        assert.ok(
          s !== CELL_STATE.BURNED && s !== CELL_STATE.BURNING,
          `Cell (${x},${y}) should not be burned`
        );
      }
    }
  });

  test('fire does not spread into zero-fuel cells', () => {
    const g = new FireGrid(20, 20);
    g.ignite(5, 10);
    // Zero fuel barrier at x=10
    for (let y = 0; y < 20; y++) {
      g.setFuelLoad(10, y, 0);
    }

    const rng = createPRNG(42);
    for (let i = 0; i < 30; i++) {
      stepFire(g, { ...baseParams, random: rng });
    }

    for (let y = 0; y < 20; y++) {
      for (let x = 11; x < 20; x++) {
        const s = g.getState(x, y);
        assert.ok(
          s !== CELL_STATE.BURNED && s !== CELL_STATE.BURNING,
          `Cell (${x},${y}) should not be burned`
        );
      }
    }
  });

  test('burning cells eventually become burned', () => {
    const g = new FireGrid(10, 10);
    g.ignite(5, 5, 3); // 3 tick burn duration
    const rng = createPRNG(42);

    stepFire(g, { ...baseParams, random: rng });
    assert.equal(g.getState(5, 5), CELL_STATE.BURNING);

    stepFire(g, { ...baseParams, random: rng });
    stepFire(g, { ...baseParams, random: rng });
    stepFire(g, { ...baseParams, random: rng });

    assert.equal(g.getState(5, 5), CELL_STATE.BURNED);
  });

  test('fire eventually burns out with no new ignitions', () => {
    const g = new FireGrid(5, 5);
    g.ignite(2, 2, 2);
    // Surround with firebreak to prevent spread
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        g.setState(2 + dx, 2 + dy, CELL_STATE.FIREBREAK);
      }
    }

    const rng = createPRNG(42);
    let stats;
    for (let i = 0; i < 10; i++) {
      stats = stepFire(g, { ...baseParams, random: rng });
    }
    assert.equal(stats.burning, 0);
  });

  test('deterministic: same seed produces same fire evolution', () => {
    const g1 = new FireGrid(20, 20);
    const g2 = new FireGrid(20, 20);
    g1.ignite(10, 10);
    g2.ignite(10, 10);

    const rng1 = createPRNG(12345);
    const rng2 = createPRNG(12345);

    for (let i = 0; i < 15; i++) {
      stepFire(g1, { ...baseParams, random: rng1 });
      stepFire(g2, { ...baseParams, random: rng2 });
    }

    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        assert.equal(
          g1.getState(x, y),
          g2.getState(x, y),
          `Mismatch at (${x},${y})`
        );
      }
    }
  });

  test('wind direction biases spread direction', () => {
    // Wind blowing EAST (toward +x)
    const gEast = new FireGrid(30, 30);
    gEast.ignite(15, 15);
    const rngEast = createPRNG(42);
    for (let i = 0; i < 15; i++) {
      stepFire(gEast, { ...baseParams, windDirectionDeg: 270, random: rngEast });
    }

    // Wind blowing WEST (toward -x)
    const gWest = new FireGrid(30, 30);
    gWest.ignite(15, 15);
    const rngWest = createPRNG(42);
    for (let i = 0; i < 15; i++) {
      stepFire(gWest, { ...baseParams, windDirectionDeg: 90, random: rngWest });
    }

    // Count burned cells on each side
    let eastRight = 0, eastLeft = 0;
    let westRight = 0, westLeft = 0;
    for (let y = 0; y < 30; y++) {
      for (let x = 16; x < 30; x++) {
        if (gEast.getState(x, y) === CELL_STATE.BURNED || gEast.getState(x, y) === CELL_STATE.BURNING) eastRight++;
        if (gWest.getState(x, y) === CELL_STATE.BURNED || gWest.getState(x, y) === CELL_STATE.BURNING) westRight++;
      }
      for (let x = 0; x < 14; x++) {
        if (gEast.getState(x, y) === CELL_STATE.BURNED || gEast.getState(x, y) === CELL_STATE.BURNING) eastLeft++;
        if (gWest.getState(x, y) === CELL_STATE.BURNED || gWest.getState(x, y) === CELL_STATE.BURNING) westLeft++;
      }
    }

    // East wind should push fire to the right (+x)
    assert.ok(eastRight > eastLeft, `East wind: right=${eastRight}, left=${eastLeft}`);
    // West wind should push fire to the left (-x)
    assert.ok(westLeft > westRight, `West wind: left=${westLeft}, right=${westRight}`);
  });
});

// ---------------------------------------------------------------------------
// Run Fire (Multiple Ticks)
// ---------------------------------------------------------------------------

describe('Fire Spread - runFire', () => {
  const baseParams = {
    fuelModelId: 'SHORT_GRASS',
    windSpeedMph: 15,
    windDirectionDeg: 90,
    deadFuelMoisture: 0.06,
    tickMinutes: 1,
    burnDurationTicks: 3,
  };

  test('runFire returns history array', () => {
    const g = new FireGrid(20, 20);
    g.ignite(10, 10);
    const rng = createPRNG(42);
    const history = runFire(g, { ...baseParams, random: rng }, 10);
    assert.ok(Array.isArray(history));
    assert.ok(history.length > 0);
    assert.ok(history.length <= 10);
  });

  test('runFire history entries have correct structure', () => {
    const g = new FireGrid(20, 20);
    g.ignite(10, 10);
    const rng = createPRNG(42);
    const history = runFire(g, { ...baseParams, random: rng }, 5);
    for (const h of history) {
      assert.ok(typeof h.tick === 'number');
      assert.ok(typeof h.burnedAreaHa === 'number');
      assert.ok(typeof h.containmentPct === 'number');
    }
  });

  test('runFire stops early when fire burns out', () => {
    const g = new FireGrid(5, 5);
    g.ignite(2, 2, 1);
    // Surround with firebreak
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        g.setState(2 + dx, 2 + dy, CELL_STATE.FIREBREAK);
      }
    }
    const rng = createPRNG(42);
    const history = runFire(g, { ...baseParams, random: rng }, 100);
    assert.ok(history.length < 100, 'Should stop early when fire is out');
  });

  test('runFire onTick callback is called', () => {
    const g = new FireGrid(20, 20);
    g.ignite(10, 10);
    const rng = createPRNG(42);
    let callbackCount = 0;
    runFire(g, { ...baseParams, random: rng }, 5, () => { callbackCount++; });
    assert.ok(callbackCount > 0);
  });

  test('burned area increases monotonically over time', () => {
    const g = new FireGrid(30, 30);
    g.ignite(15, 15);
    const rng = createPRNG(42);
    const history = runFire(g, { ...baseParams, random: rng }, 20);

    for (let i = 1; i < history.length; i++) {
      assert.ok(
        history[i].burnedAreaHa >= history[i - 1].burnedAreaHa,
        `Burned area should be monotonic: tick ${i} (${history[i].burnedAreaHa}) < tick ${i - 1} (${history[i - 1].burnedAreaHa})`
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Firebreak Containment
// ---------------------------------------------------------------------------

describe('Firebreak Containment', () => {
  const baseParams = {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windSpeedMph: 25,
    windDirectionDeg: 90,
    deadFuelMoisture: 0.05,
    tickMinutes: 1,
    burnDurationTicks: 5,
  };

  test('complete firebreak ring contains fire to enclosure', () => {
    const g = new FireGrid(20, 20);
    // Draw a box firebreak around (5,5)
    g.drawLine(3, 3, 7, 3, CELL_STATE.FIREBREAK);
    g.drawLine(3, 7, 7, 7, CELL_STATE.FIREBREAK);
    g.drawLine(3, 3, 3, 7, CELL_STATE.FIREBREAK);
    g.drawLine(7, 3, 7, 7, CELL_STATE.FIREBREAK);
    g.ignite(5, 5);

    const rng = createPRNG(42);
    for (let i = 0; i < 50; i++) {
      stepFire(g, { ...baseParams, random: rng });
    }

    // Nothing outside the box should be burned
    for (let y = 0; y < 20; y++) {
      for (let x = 0; x < 20; x++) {
        if (x >= 3 && x <= 7 && y >= 3 && y <= 7) continue;
        const s = g.getState(x, y);
        assert.ok(
          s !== CELL_STATE.BURNED && s !== CELL_STATE.BURNING,
          `Cell (${x},${y}) outside firebreak should not burn`
        );
      }
    }
  });

  test('partial firebreak slows but may not stop fire', () => {
    const g1 = new FireGrid(30, 30);
    const g2 = new FireGrid(30, 30);
    g1.ignite(5, 15);
    g2.ignite(5, 15);

    // g2 has a partial firebreak
    g2.drawLine(15, 5, 15, 15, CELL_STATE.FIREBREAK);

    const rng1 = createPRNG(42);
    const rng2 = createPRNG(42);

    for (let i = 0; i < 30; i++) {
      stepFire(g1, { ...baseParams, random: rng1 });
      stepFire(g2, { ...baseParams, random: rng2 });
    }

    // Fire with partial break should have burned less area
    const area1 = g1.burnedAreaHectares();
    const area2 = g2.burnedAreaHectares();
    assert.ok(area2 <= area1, `Firebreak should reduce burned area: ${area2} vs ${area1}`);
  });

  test('retardant lines block fire spread like firebreaks', () => {
    const g = new FireGrid(20, 20);
    g.ignite(5, 10);
    g.drawLine(10, 0, 10, 19, CELL_STATE.RETARDANT);

    const rng = createPRNG(42);
    for (let i = 0; i < 30; i++) {
      stepFire(g, { ...baseParams, random: rng });
    }

    for (let y = 0; y < 20; y++) {
      for (let x = 11; x < 20; x++) {
        const s = g.getState(x, y);
        assert.ok(
          s !== CELL_STATE.BURNED && s !== CELL_STATE.BURNING,
          `Cell (${x},${y}) should not burn past retardant`
        );
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Slope Effect on Spread
// ---------------------------------------------------------------------------

describe('Slope Effect on Cellular Spread', () => {
  const baseParams = {
    fuelModelId: 'TIMBER_LITTER',
    windSpeedMph: 5,
    windDirectionDeg: 90,
    deadFuelMoisture: 0.10,
    tickMinutes: 1,
    burnDurationTicks: 5,
  };

  test('uphill spread is faster than flat spread', () => {
    const gFlat = new FireGrid(30, 30);
    const gSlope = new FireGrid(30, 30);

    // Flat terrain
    for (let i = 0; i < gFlat.elevation.length; i++) gFlat.elevation[i] = 100;

    // Sloped terrain: elevation increases with x
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 30; x++) {
        gSlope.setElevation(x, y, 100 + x * 20);
      }
    }

    gFlat.ignite(5, 15);
    gSlope.ignite(5, 15);

    const rng1 = createPRNG(42);
    const rng2 = createPRNG(42);

    for (let i = 0; i < 20; i++) {
      stepFire(gFlat, { ...baseParams, random: rng1 });
      stepFire(gSlope, { ...baseParams, random: rng2 });
    }

    // Count how far fire spread in +x direction
    let flatMaxX = 0, slopeMaxX = 0;
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 30; x++) {
        const sf = gFlat.getState(x, y);
        const ss = gSlope.getState(x, y);
        if (sf === CELL_STATE.BURNED || sf === CELL_STATE.BURNING) flatMaxX = Math.max(flatMaxX, x);
        if (ss === CELL_STATE.BURNED || ss === CELL_STATE.BURNING) slopeMaxX = Math.max(slopeMaxX, x);
      }
    }

    assert.ok(slopeMaxX >= flatMaxX, `Uphill spread (${slopeMaxX}) should reach at least as far as flat (${flatMaxX})`);
  });
});

// ---------------------------------------------------------------------------
// Cell State Constants
// ---------------------------------------------------------------------------

describe('Cell State Constants', () => {
  test('all cell states are distinct', () => {
    const states = Object.values(CELL_STATE);
    const unique = new Set(states);
    assert.equal(states.length, unique.size);
  });

  test('CELL_STATE has exactly 6 states', () => {
    assert.equal(Object.keys(CELL_STATE).length, 6);
  });

  test('UNBURNABLE is 0', () => {
    assert.equal(CELL_STATE.UNBURNABLE, 0);
  });

  test('UNBURNED is 1', () => {
    assert.equal(CELL_STATE.UNBURNED, 1);
  });

  test('BURNING is 2', () => {
    assert.equal(CELL_STATE.BURNING, 2);
  });

  test('BURNED is 3', () => {
    assert.equal(CELL_STATE.BURNED, 3);
  });

  test('FIREBREAK is 4', () => {
    assert.equal(CELL_STATE.FIREBREAK, 4);
  });

  test('RETARDANT is 5', () => {
    assert.equal(CELL_STATE.RETARDANT, 5);
  });
});

// ---------------------------------------------------------------------------
// Slope Slider Wiring (regression: UI slope must reach the fire engine)
// ---------------------------------------------------------------------------

describe('Slope Wiring in stepFire', () => {
  const baseParams = {
    fuelModelId: 'TIMBER_LITTER',
    windSpeedMph: 20,
    windDirectionDeg: 270, // FROM west, blowing east
    slopeAspectDeg: 270,   // uphill EAST, aligned with wind-driven spread
    deadFuelMoisture: 0.10,
    tickMinutes: 1,
    burnDurationTicks: 5,
  };

  function runWithSlope(slopeDeg, ticks = 20) {
    const g = new FireGrid(40, 40, 30);
    // Flat terrain so only the wired slope parameter drives the difference
    for (let i = 0; i < g.elevation.length; i++) g.elevation[i] = 100;
    g.ignite(10, 20);
    const rng = createPRNG(42);
    for (let i = 0; i < ticks; i++) {
      stepFire(g, { ...baseParams, slopeDeg, random: rng });
    }
    // Head spread distance eastward (+x, the wind/slope-aligned direction)
    let maxX = 0;
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 40; x++) {
        const s = g.getState(x, y);
        if (s === CELL_STATE.BURNED || s === CELL_STATE.BURNING) {
          maxX = Math.max(maxX, x);
        }
      }
    }
    return maxX - 10; // cells traveled east from the ignition column
  }

  test('slope 0 -> 30 -> 60 degrees increases head spread distance (same seed)', () => {
    const dist0 = runWithSlope(0);
    const dist30 = runWithSlope(30);
    const dist60 = runWithSlope(60);
    assert.ok(dist30 > dist0, `slope 30 (${dist30} cells) should exceed slope 0 (${dist0} cells)`);
    assert.ok(dist60 > dist30, `slope 60 (${dist60} cells) should exceed slope 30 (${dist30} cells)`);
  });

  test('wired slope increases the Rothermel head ROS used by stepFire', () => {
    // The slope parameter must reach computeFireBehavior inside stepFire.
    const ros0 = computeFireBehavior({ ...baseParams, slopeDeg: 0 }).headRosMMin;
    const ros30 = computeFireBehavior({ ...baseParams, slopeDeg: 30 }).headRosMMin;
    const ros60 = computeFireBehavior({ ...baseParams, slopeDeg: 60 }).headRosMMin;
    assert.ok(ros30 > ros0 && ros60 > ros30, 'head ROS must increase with wired slope');
  });

  test('stepFire accepts slopeDeg and slopeAspectDeg params without error', () => {
    const g = new FireGrid(10, 10);
    g.ignite(5, 5);
    const rng = createPRNG(1);
    const stats = stepFire(g, { ...baseParams, slopeDeg: 45, slopeAspectDeg: 270, random: rng });
    assert.equal(g.tick, 1);
    assert.ok(typeof stats.burnedAreaHa === 'number');
  });

  test('stepFire without a PRNG uses a seeded fallback (no unseeded randomness)', () => {
    const g = new FireGrid(20, 20);
    g.ignite(10, 10);
    // No random param: a fixed-seed module-level fallback PRNG is used.
    const stats = stepFire(g, { ...baseParams, slopeDeg: 10 });
    assert.equal(g.tick, 1);
    assert.ok(Number.isFinite(stats.burnedAreaHa));
    assert.ok(stats.newIgnitions >= 0);
  });
});

// ---------------------------------------------------------------------------
// North-South Fire Direction (regression: up = North = -dy)
// ---------------------------------------------------------------------------

describe('North-South Fire Direction', () => {
  const baseParams = {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windSpeedMph: 20,
    slopeDeg: 0,
    deadFuelMoisture: 0.06,
    tickMinutes: 1,
    burnDurationTicks: 5,
  };

  function fireCentroidDy(grid, startX, startY) {
    let sumY = 0, count = 0;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const s = grid.getState(x, y);
        if (s === CELL_STATE.BURNED || s === CELL_STATE.BURNING) {
          sumY += y;
          count++;
        }
      }
    }
    return count > 0 ? { dy: sumY / count - startY, count } : null;
  }

  test('wind FROM north (0 deg) drives fire SOUTH (+dy, screen down)', () => {
    const g = new FireGrid(40, 40, 30);
    g.ignite(20, 10);
    const rng = createPRNG(42);
    for (let i = 0; i < 12; i++) {
      stepFire(g, { ...baseParams, windDirectionDeg: 0, random: rng });
    }
    const c = fireCentroidDy(g, 20, 10);
    assert.ok(c && c.count > 1, 'fire should spread');
    assert.ok(c.dy > 0, `fire should move south (+dy) under north wind, got dy=${c.dy.toFixed(2)}`);
  });

  test('wind FROM south (180 deg) drives fire NORTH (-dy, screen up)', () => {
    const g = new FireGrid(40, 40, 30);
    g.ignite(20, 30);
    const rng = createPRNG(42);
    for (let i = 0; i < 12; i++) {
      stepFire(g, { ...baseParams, windDirectionDeg: 180, random: rng });
    }
    const c = fireCentroidDy(g, 20, 30);
    assert.ok(c && c.count > 1, 'fire should spread');
    assert.ok(c.dy < 0, `fire should move north (-dy) under south wind, got dy=${c.dy.toFixed(2)}`);
  });
});
