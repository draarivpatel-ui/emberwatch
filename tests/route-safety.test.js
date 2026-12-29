/**
 * Route safety tests: a route the page calls safe must never touch fire or
 * heavy smoke, whatever kind of ground is under the smoke.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FireGrid, CELL_STATE, createPRNG } from '../engine/cellular.js';
import { cellCost, dijkstraSafeRoute, findEvacuationRoutes } from '../engine/evacuate.js';

const { UNBURNABLE, UNBURNED, BURNING, BURNED, FIREBREAK, RETARDANT } = CELL_STATE;
const GROUND = { UNBURNED, BURNED, FIREBREAK, RETARDANT };

const smoke = (w, h, fn) =>
  Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => ({ aqi: fn(x, y) })));

describe('Smoke counts on every kind of ground', () => {
  for (const [name, ground] of Object.entries(GROUND)) {
    test(`heavy smoke closes a ${name} cell`, () => {
      const g = new FireGrid(5, 5);
      g.setState(2, 2, ground);
      for (const aqi of [151, 200, 300, 500]) {
        assert.equal(cellCost(g, smoke(5, 5, () => aqi), 2, 2), Infinity, `AQI ${aqi}`);
      }
      assert.ok(cellCost(g, smoke(5, 5, () => 150), 2, 2) < Infinity, 'AQI 150 is the limit, not over it');
    });

    test(`light smoke costs the same extra on a ${name} cell as on open ground`, () => {
      const g = new FireGrid(5, 5);
      g.setState(2, 2, ground);
      const clear = cellCost(g, smoke(5, 5, () => 20), 2, 2);
      assert.equal(cellCost(g, smoke(5, 5, () => 80), 2, 2) - clear, 5);
      assert.equal(cellCost(g, smoke(5, 5, () => 140), 2, 2) - clear, 10);
    });

    test(`no route crosses a smoky band of ${name} cells`, () => {
      const g = new FireGrid(20, 9);
      g.fillRect(8, 0, 11, 8, ground);
      const plume = smoke(20, 9, (x) => (x >= 8 && x <= 11 ? 400 : 20));
      assert.equal(dijkstraSafeRoute(g, plume, { x: 1, y: 4 }, { x: 18, y: 4 }).found, false);
      const info = findEvacuationRoutes(g, plume, { x: 1, y: 4 }, { exits: [{ x: 18, y: 4, name: 'East' }] });
      assert.equal(info.viableRouteCount, 0);
    });

    test(`the route takes the clean way around smoky ${name} cells`, () => {
      const g = new FireGrid(20, 9);
      g.fillRect(8, 0, 11, 7, ground);
      const plume = smoke(20, 9, (x, y) => (x >= 8 && x <= 11 && y <= 7 ? 400 : 20));
      const r = dijkstraSafeRoute(g, plume, { x: 1, y: 1 }, { x: 18, y: 1 });
      assert.ok(r.found);
      for (const p of r.path) assert.ok(plume[p.y][p.x].aqi <= 150, `heavy smoke at ${p.x},${p.y}`);
    });
  }
});

describe('Routes never touch fire', () => {
  const clear = smoke(7, 7, () => 20);

  test('no route ends in a burning cell', () => {
    const g = new FireGrid(7, 7);
    g.setState(6, 6, BURNING);
    assert.equal(dijkstraSafeRoute(g, clear, { x: 0, y: 0 }, { x: 6, y: 6 }).found, false);
  });

  test('no safe route is claimed from a start that is burning or in heavy smoke', () => {
    const g = new FireGrid(7, 7);
    const smoky = smoke(7, 7, (x, y) => (x === 0 && y === 0 ? 400 : 20));
    assert.equal(dijkstraSafeRoute(g, smoky, { x: 0, y: 0 }, { x: 6, y: 6 }).found, false);
    assert.equal(dijkstraSafeRoute(g, smoky, { x: 0, y: 0 }, { x: 0, y: 0 }).found, false);
    g.setState(0, 0, BURNING);
    assert.equal(dijkstraSafeRoute(g, clear, { x: 0, y: 0 }, { x: 6, y: 6 }).found, false);
  });

  test('a route does not slip between two closed cells that touch at a corner', () => {
    for (const state of [BURNING, UNBURNABLE]) {
      const g = new FireGrid(7, 7);
      for (let i = 0; i < 7; i++) g.setState(i, 6 - i, state);
      assert.equal(dijkstraSafeRoute(g, clear, { x: 0, y: 0 }, { x: 6, y: 6 }).found, false);
    }
    const g = new FireGrid(7, 7);
    const wall = smoke(7, 7, (x, y) => (x + y === 6 ? 400 : 20));
    assert.equal(dijkstraSafeRoute(g, wall, { x: 0, y: 0 }, { x: 6, y: 6 }).found, false);
  });

  test('a route does not cut the corner of a burning cell', () => {
    const g = new FireGrid(7, 7);
    g.setState(3, 2, BURNING);
    const { path } = dijkstraSafeRoute(g, clear, { x: 0, y: 0 }, { x: 6, y: 6 });
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      assert.notEqual(g.getState(a.x, b.y), BURNING);
      assert.notEqual(g.getState(b.x, a.y), BURNING);
    }
  });

  test('300 random maps: every route found stays clear of fire and heavy smoke', () => {
    const rand = createPRNG(99);
    const states = [UNBURNED, UNBURNED, UNBURNED, UNBURNED, UNBURNED, BURNED, BURNED, FIREBREAK, RETARDANT, UNBURNABLE, BURNING];
    let found = 0;
    for (let n = 0; n < 300; n++) {
      const g = new FireGrid(12, 12);
      for (let i = 0; i < g.cells.length; i++) g.cells[i] = states[Math.floor(rand() * states.length)];
      const plume = smoke(12, 12, () => (rand() < 0.08 ? 250 : rand() * 150));
      const r = dijkstraSafeRoute(g, plume, { x: 0, y: 0 }, { x: 11, y: 11 });
      if (!r.found) continue;
      found++;
      r.path.forEach((p, i) => {
        assert.ok(plume[p.y][p.x].aqi <= 150, `map ${n}: heavy smoke at ${p.x},${p.y}`);
        assert.notEqual(g.getState(p.x, p.y), BURNING, `map ${n}: fire at ${p.x},${p.y}`);
        if (i === 0) return;
        const q = r.path[i - 1];
        assert.notEqual(g.getState(q.x, p.y), BURNING, `map ${n}: cut a burning corner`);
        assert.notEqual(g.getState(p.x, q.y), BURNING, `map ${n}: cut a burning corner`);
      });
    }
    assert.ok(found > 20, `only ${found} maps had a route, the check needs more`);
  });
});
