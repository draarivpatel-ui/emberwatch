/**
 * Route safety tests: a route the page calls safe must never touch fire or
 * heavy smoke, whatever kind of ground is under the smoke.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FireGrid, CELL_STATE, createPRNG, stepFire } from '../engine/cellular.js';
import {
  assessRoute,
  cellCost,
  dijkstraSafeRoute,
  findEvacuationRoutes,
  fireArrivalMinutes,
  WALKING_PACE_M_MIN,
} from '../engine/evacuate.js';
import { applyScenario, getScenario, getZoneExits, listScenarios } from '../engine/scenarios.js';
import { computeFireBehavior } from '../engine/rothermel.js';
import { estimateEmissionRate, plumeGrid } from '../engine/plume.js';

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

describe('Routes that turn unsafe as the fire arrives', () => {
  const calm = { fuelModelId: 'CHAPARRAL_BRUSH', windSpeedMph: 0, slopeDeg: 0, deadFuelMoisture: 0.08 };
  const straight = (g, plume = null) =>
    dijkstraSafeRoute(g, plume, { x: 0, y: 10 }, { x: 20, y: 10 });

  test('arrival time is zero at the fire, grows with distance, and is infinite behind a break', () => {
    const g = new FireGrid(21, 21);
    g.drawLine(0, 14, 14, 0, FIREBREAK);
    g.ignite(0, 0, 8);
    const t = fireArrivalMinutes(g, calm);
    assert.equal(t[g.index(0, 0)], 0);
    assert.ok(t[g.index(2, 0)] > t[g.index(1, 0)] && t[g.index(1, 0)] > 0);
    assert.equal(t[g.index(20, 20)], Infinity);
  });

  test('arrival on flat even ground equals distance over the head rate of spread', () => {
    const g = new FireGrid(21, 21);
    g.ignite(10, 10, 8);
    const wind = { ...calm, windSpeedMph: 20, windDirectionDeg: 270, tickMinutes: 2 };
    const t = fireArrivalMinutes(g, wind);
    const east = t[g.index(20, 10)];
    const west = t[g.index(0, 10)];
    assert.ok(Math.abs(east - 300 / computeFireBehavior(wind).headRosMMin) < 1e-6);
    assert.ok(west > east, 'fire backs into the wind more slowly');
    assert.equal(west, 20, 'one tick per cell at most, so the estimate is never too late');
  });

  test('the simulated fire never beats the arrival estimate, in 40 runs of all scenarios', () => {
    for (const sc of listScenarios()) {
      for (let seed = 1; seed <= 10; seed++) {
        const g = new FireGrid(sc.grid.width, sc.grid.height, sc.grid.cellSizeM);
        applyScenario(g, sc);
        const lines = createPRNG(seed + 500);
        const pick = (n) => Math.floor(lines() * n);
        for (let i = 0; i < 3; i++) {
          g.drawLine(pick(60), pick(40), pick(60), pick(40), FIREBREAK);
        }
        const arrival = fireArrivalMinutes(g, sc.fire);
        const random = createPRNG(seed);
        for (let tick = 1; tick <= 80; tick++) {
          const before = g.cells.slice();
          stepFire(g, { ...sc.fire, random, burnDurationTicks: 5 });
          g.cells.forEach((s, i) => {
            if (s !== BURNING || before[i] === BURNING) return;
            assert.ok(tick * sc.fire.tickMinutes >= arrival[i] - 1e-9,
              `${sc.id} seed ${seed}: cell ${i} burned at ${tick * sc.fire.tickMinutes} min, estimate ${arrival[i]}`);
          });
        }
      }
    }
  });

  test('a clear route far from any fire is safe', () => {
    const g = new FireGrid(21, 21);
    const a = assessRoute(g, null, straight(g), fireArrivalMinutes(g, calm));
    assert.equal(a.status, 'safe');
    assert.equal(a.fireArrivalMin, Infinity);
  });

  test('a route the fire will cross first is not called safe, although no cell burns yet', () => {
    const g = new FireGrid(21, 21);
    g.ignite(18, 5, 8);
    const route = straight(g);
    assert.equal(assessRoute(g, null, route, null).status, 'safe', 'looks clear without the forecast');
    const wind = { ...calm, windSpeedMph: 40, windDirectionDeg: 0 };
    const a = assessRoute(g, null, route, fireArrivalMinutes(g, wind));
    assert.equal(a.cutOff, true);
    assert.equal(a.status, 'blocked');
  });

  test('a route the fire could reach within half an hour is caution, even if walkers get past', () => {
    const g = new FireGrid(21, 21);
    g.ignite(10, 20, 8);
    const near = assessRoute(g, null, straight(g), fireArrivalMinutes(g, { ...calm, tickMinutes: 2.5 }));
    assert.equal(near.cutOff, false);
    assert.ok(near.fireArrivalMin <= 30);
    assert.equal(near.status, 'caution');
  });

  test('a slanted firebreak between fire and route makes the route safe again', () => {
    const g = new FireGrid(21, 21);
    g.ignite(18, 2, 8);
    g.drawLine(0, 1, 20, 8, FIREBREAK);
    const wind = { ...calm, windSpeedMph: 40, windDirectionDeg: 0 };
    const a = assessRoute(g, null, straight(g), fireArrivalMinutes(g, wind));
    assert.equal(a.fireArrivalMin, Infinity);
    assert.equal(a.status, 'safe');
  });

  test('a route found earlier loses its label once fire, flames beside it, or smoke reach it', () => {
    const g = new FireGrid(21, 21);
    const route = straight(g);
    assert.equal(assessRoute(g, null, route).status, 'safe');
    const smoky = smoke(21, 21, (x) => (x === 12 ? 180 : 20));
    assert.equal(assessRoute(g, smoky, route).status, 'blocked');
    assert.equal(assessRoute(g, smoke(21, 21, () => 120), route).status, 'caution');
    g.setState(12, 11, BURNING);
    assert.equal(assessRoute(g, null, route).status, 'blocked');
    g.setState(12, 11, UNBURNED);
    g.setState(12, 10, BURNING);
    assert.equal(assessRoute(g, null, route).status, 'blocked');
  });

  test('nobody walking a safe route meets the simulated fire, in all four scenarios', () => {
    let walked = 0;
    for (const sc of listScenarios()) {
      const g = new FireGrid(sc.grid.width, sc.grid.height, sc.grid.cellSizeM);
      applyScenario(g, sc);
      const params = (seed) => ({ ...sc.fire, random: createPRNG(seed), burnDurationTicks: 5 });
      const main = params(5);
      for (let tick = 0; tick <= 30; tick++) {
        if (tick % 10 === 0) {
          const arrival = fireArrivalMinutes(g, sc.fire);
          for (const zone of sc.zones) {
            const { routes } = findEvacuationRoutes(g, null, zone, { exits: getZoneExits(sc, zone) });
            for (const route of routes) {
              if (assessRoute(g, null, route, arrival).status !== 'safe') continue;
              walked++;
              const later = g.clone();
              const p = params(100 + tick);
              let minutes = 0;
              let meters = 0;
              route.path.forEach((c, i) => {
                const prev = route.path[i - 1] || c;
                meters += Math.hypot(c.x - prev.x, c.y - prev.y) * g.cellSizeM;
                while (minutes < meters / WALKING_PACE_M_MIN) {
                  stepFire(later, p);
                  minutes += sc.fire.tickMinutes;
                }
                assert.notEqual(later.getState(c.x, c.y), BURNING, `${sc.id} tick ${tick}: ${zone.name}`);
              });
            }
          }
        }
        stepFire(g, main);
      }
    }
    assert.ok(walked > 20, `only ${walked} safe routes were walked`);
  });
});

describe('Route length', () => {
  test('diagonal steps count at their true length', () => {
    const g = new FireGrid(11, 11);
    const r = dijkstraSafeRoute(g, null, { x: 0, y: 0 }, { x: 10, y: 10 });
    assert.ok(Math.abs(r.distanceM - 10 * Math.SQRT2 * 30) < 1e-6);
    assert.equal(dijkstraSafeRoute(g, null, { x: 0, y: 0 }, { x: 10, y: 0 }).distanceM, 300);
  });
});

describe('Tour narration about routes matches the router', () => {
  /** Best exit per zone at the route step of the tour: 10 ticks in, page seed. */
  function tourRoutes(id) {
    const sc = getScenario(id);
    const { width, height, cellSizeM } = sc.grid;
    const g = new FireGrid(width, height, cellSizeM);
    applyScenario(g, sc);
    let seed = 0;
    for (const ch of id) seed = ((seed << 5) - seed + ch.charCodeAt(0)) | 0;
    const random = createPRNG(Math.abs(seed));
    for (let i = 0; i < 10; i++) stepFire(g, { ...sc.fire, random, burnDurationTicks: 5 });
    const burning = [];
    g.cells.forEach((s, i) => { if (s === BURNING) burning.push([i % width, Math.floor(i / width)]); });
    const mean = (k) => burning.reduce((sum, c) => sum + c[k], 0) / burning.length;
    const plume = plumeGrid({
      ...sc.plume,
      emissionRateGs: Math.max(
        estimateEmissionRate(computeFireBehavior(sc.fire), burning.length * cellSizeM),
        sc.plume.emissionRateGs * 0.1
      ),
      windDirectionDeg: sc.fire.windDirectionDeg,
      sourceX: mean(0) * cellSizeM,
      sourceY: mean(1) * cellSizeM,
      gridWidth: width,
      gridHeight: height,
      cellSizeM,
    });
    return Object.fromEntries(sc.zones.map((z) => [
      z.name,
      findEvacuationRoutes(g, plume, z, { exits: getZoneExits(sc, z) }).bestRoute?.target.name || null,
    ]));
  }

  test('California: only Valley Medical Center has a route, to North Ridge Shelter', () => {
    const { 'Valley Medical Center': open, ...rest } = tourRoutes('CALIFORNIA_CHAPARRAL');
    assert.equal(open, 'North Ridge Shelter');
    assert.ok(Object.values(rest).every((r) => r === null));
    assert.match(getScenario('CALIFORNIA_CHAPARRAL').demoNarrative[4], /Valley Medical Center.*North Ridge Shelter/);
  });

  test('Midwest: Pecan Grove and Highway 71 have none, Prairie View goes to the Community Center', () => {
    const r = tourRoutes('MIDWEST_GRASSFIRE');
    assert.equal(r['Pecan Grove Ranch Homes'], null);
    assert.equal(r['Highway 71 Business District'], null);
    assert.equal(r['Prairie View Charter School'], 'Community Center Shelter');
  });

  test('WUI suburb: only Mountain View Assisted Living has a route', () => {
    const { 'Mountain View Assisted Living': open, ...rest } = tourRoutes('WUI_SUBURB_SINGLE_EXIT');
    assert.ok(open);
    assert.ok(Object.values(rest).every((r) => r === null));
  });
});
