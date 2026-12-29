/**
 * Firebreak and barrier tests: a line that looks closed must hold, at any
 * angle, in either drawing direction, short or long, at the map edge, and
 * where lines cross.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FireGrid, CELL_STATE, stepFire, runFire, createPRNG } from '../engine/cellular.js';

const { UNBURNABLE, UNBURNED, BURNING, BURNED, FIREBREAK, RETARDANT } = CELL_STATE;

/** Fast brush fire with the wind blowing toward the given compass azimuth. */
function pushToward(azimuthDeg, seed = 7) {
  return {
    fuelModelId: 'CHAPARRAL_BRUSH',
    windSpeedMph: 12,
    windDirectionDeg: (azimuthDeg + 180) % 360,
    slopeDeg: 0,
    deadFuelMoisture: 0.04,
    tickMinutes: 5,
    random: createPRNG(seed),
    burnDurationTicks: 5,
  };
}

const hasBurned = (g, x, y) => {
  const s = g.getState(x, y);
  return s === BURNING || s === BURNED;
};

function burnedCells(g) {
  const out = [];
  for (let y = 0; y < g.height; y++) {
    for (let x = 0; x < g.width; x++) if (hasBurned(g, x, y)) out.push([x, y]);
  }
  return out;
}

/** Draw a line right across the grid through its centre at an angle. */
function lineAcross(size, angleDeg, reversed) {
  const c = (size - 1) / 2;
  const a = angleDeg * Math.PI / 180;
  const reach = size * 2; // both ends lie well outside the map
  const p = [Math.round(c - reach * Math.cos(a)), Math.round(c - reach * Math.sin(a))];
  const q = [Math.round(c + reach * Math.cos(a)), Math.round(c + reach * Math.sin(a))];
  return reversed ? [...q, ...p] : [...p, ...q];
}

/** Light one side of a line, blow the wind at the line, return what leaked. */
function leaksAcross(size, [x0, y0, x1, y1], state, side) {
  const g = new FireGrid(size, size);
  g.drawLine(x0, y0, x1, y1, state);
  const sideOf = (x, y) => Math.sign((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0));
  // Light the cell farthest from the line on the chosen side
  let start = null;
  let best = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = side * ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0));
      if (d > best && g.getState(x, y) === UNBURNED) { best = d; start = [x, y]; }
    }
  }
  g.ignite(start[0], start[1], 8);
  // Normal of the line pointing to the far side, as a compass azimuth
  const nx = side * (y1 - y0);
  const ny = -side * (x1 - x0);
  const az = (Math.atan2(nx, -ny) * 180 / Math.PI + 360) % 360;
  runFire(g, pushToward(az), size * 6);
  const burned = burnedCells(g);
  return {
    burnedNear: burned.filter(([x, y]) => sideOf(x, y) === side).length,
    leaked: burned.filter(([x, y]) => sideOf(x, y) === -side),
  };
}

describe('Slanted barrier lines hold', () => {
  for (const [name, state] of [['firebreak', FIREBREAK], ['retardant', RETARDANT], ['water', UNBURNABLE]]) {
    test(`${name} line across the map holds at every angle, both directions, both sides`, () => {
      const failures = [];
      for (let angle = 0; angle < 180; angle += 7.5) {
        for (const reversed of [false, true]) {
          for (const side of [1, -1]) {
            const r = leaksAcross(24, lineAcross(24, angle, reversed), state, side);
            assert.ok(r.burnedNear > 50, `fire must actually spread on its own side at ${angle} degrees`);
            if (r.leaked.length > 0) failures.push(`${angle}${reversed ? 'r' : ''}/${side}: ${r.leaked.length}`);
          }
        }
      }
      assert.deepEqual(failures, [], `${failures.length} of 96 lines leaked: ${failures.join(', ')}`);
    });
  }

  test('a long line holds on the full 60 by 40 map', () => {
    for (const [x0, y0, x1, y1] of [[0, 39, 39, 0], [39, 0, 0, 39], [5, 0, 59, 39], [59, 3, 0, 31]]) {
      const g = new FireGrid(60, 40);
      g.drawLine(x0, y0, x1, y1, FIREBREAK);
      const side = (x, y) => Math.sign((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0));
      g.ignite(0, 0, 8);
      runFire(g, pushToward(135), 200);
      const leaked = burnedCells(g).filter(([x, y]) => side(x, y) === -side(0, 0));
      assert.equal(leaked.length, 0, `line ${x0},${y0} to ${x1},${y1} leaked ${leaked.length} cells`);
    }
  });

  test('short lines that cut off a map corner hold, down to one cell of fuel', () => {
    const n = 12;
    for (let k = 1; k <= 6; k++) {
      const corners = [
        { fire: [0, 0], line: [0, k, k, 0] },
        { fire: [n - 1, 0], line: [n - 1 - k, 0, n - 1, k] },
        { fire: [0, n - 1], line: [0, n - 1 - k, k, n - 1] },
        { fire: [n - 1, n - 1], line: [n - 1, n - 1 - k, n - 1 - k, n - 1] },
      ];
      for (const { fire, line } of corners) {
        const g = new FireGrid(n, n);
        g.drawLine(...line, FIREBREAK);
        g.ignite(...fire, 8);
        runFire(g, pushToward(135), 60);
        assert.ok(burnedCells(g).length <= (k * (k + 1)) / 2,
          `corner line of length ${k} at ${fire} let ${burnedCells(g).length} cells burn`);
      }
    }
  });

  test('closed shapes made of slanted lines keep the fire inside', () => {
    const shapes = {
      diamond2: [[15, 13], [17, 15], [15, 17], [13, 15]],
      diamond6: [[15, 9], [21, 15], [15, 21], [9, 15]],
      triangle: [[15, 6], [24, 21], [6, 19]],
      kite: [[14, 3], [22, 14], [16, 27], [8, 15]],
      hexagon: [[15, 5], [24, 10], [23, 20], [15, 25], [6, 20], [7, 10]],
    };
    for (const [name, pts] of Object.entries(shapes)) {
      for (const order of [pts, [...pts].reverse()]) {
        const g = new FireGrid(30, 30);
        order.forEach((p, i) => g.drawLine(...p, ...order[(i + 1) % order.length], FIREBREAK));
        g.ignite(15, 15, 8);
        runFire(g, pushToward(45), 120);
        for (let i = 0; i < 30; i++) {
          for (const [x, y] of [[i, 0], [i, 29], [0, i], [29, i]]) {
            assert.ok(!hasBurned(g, x, y), `${name}: fire escaped to the map edge at ${x},${y}`);
          }
        }
      }
    }
  });

  test('two crossing slanted lines keep the fire in its own quarter', () => {
    const g = new FireGrid(31, 31);
    g.drawLine(0, 0, 30, 30, FIREBREAK);
    g.drawLine(30, 0, 0, 30, FIREBREAK);
    g.ignite(15, 2, 8);
    runFire(g, pushToward(180), 150);
    const leaked = burnedCells(g).filter(([x, y]) => !(y < x && y < 30 - x));
    assert.ok(burnedCells(g).length > 100);
    assert.equal(leaked.length, 0, `${leaked.length} cells burned outside the top quarter`);
  });

  test('a freehand line made of many small drags holds', () => {
    const g = new FireGrid(40, 30);
    let prev = [0, 15];
    for (let x = 1; x < 40; x += 2) {
      const next = [x, 15 + Math.round(8 * Math.sin(x / 5))];
      g.drawLine(...prev, ...next, FIREBREAK);
      prev = next;
    }
    g.drawLine(...prev, 39, prev[1], FIREBREAK);
    g.ignite(20, 0, 8);
    runFire(g, pushToward(180), 200);
    for (let x = 0; x < 40; x++) assert.ok(!hasBurned(g, x, 29), `fire reached the bottom row at x=${x}`);
  });
});

describe('Corner rule for fire spread', () => {
  /** Light (1,1) with the two cells beside the diagonal to (2,2) preset. */
  function diagonalSpread(setA, setB) {
    for (let seed = 1; seed <= 20; seed++) {
      const g = new FireGrid(4, 4);
      g.cells.fill(UNBURNABLE);
      g.setState(1, 1, UNBURNED);
      g.setState(2, 2, UNBURNED);
      setA(g, 2, 1);
      setB(g, 1, 2);
      g.ignite(1, 1, 5);
      runFire(g, pushToward(135, seed), 6);
      if (hasBurned(g, 2, 2)) return true;
    }
    return false;
  }
  const barriers = {
    firebreak: (g, x, y) => g.setState(x, y, FIREBREAK),
    retardant: (g, x, y) => g.setState(x, y, RETARDANT),
    unburnable: (g, x, y) => g.setState(x, y, UNBURNABLE),
    'fuel free': (g, x, y) => { g.setState(x, y, UNBURNED); g.setFuelLoad(x, y, 0); },
  };

  test('fire never jumps between two barrier cells that touch at a corner, any mix', () => {
    for (const [a, setA] of Object.entries(barriers)) {
      for (const [b, setB] of Object.entries(barriers)) {
        assert.equal(diagonalSpread(setA, setB), false, `fire jumped between ${a} and ${b}`);
      }
    }
  });

  test('fire still spreads diagonally when one side of the corner is open', () => {
    const open = (g, x, y) => g.setState(x, y, UNBURNED);
    const spent = (g, x, y) => g.setState(x, y, BURNED);
    for (const setA of Object.values(barriers)) {
      assert.equal(diagonalSpread(setA, open), true);
      assert.equal(diagonalSpread(spent, setA), true);
    }
  });

  test('a line that stops short of the edge can still be outflanked', () => {
    const g = new FireGrid(20, 20);
    g.drawLine(0, 15, 12, 3, FIREBREAK);
    g.ignite(2, 2, 8);
    runFire(g, pushToward(135), 120);
    assert.ok(hasBurned(g, 19, 19), 'fire should go around the open end of the line');
  });

  test('containment counts a corner sealed by a slanted line as held', () => {
    const g = new FireGrid(3, 3);
    g.drawLine(0, 2, 2, 0, FIREBREAK);
    g.setState(1, 0, FIREBREAK);
    g.setState(0, 1, FIREBREAK);
    g.setState(0, 0, BURNING);
    assert.equal(g.containmentPercent(), 100);
    const h = new FireGrid(4, 4);
    h.setState(1, 0, FIREBREAK);
    h.setState(0, 1, FIREBREAK);
    h.setState(0, 0, BURNING);
    assert.equal(h.containmentPercent(), 100, 'the cell at 1,1 cannot be reached, so the fire is held');
  });
});
