/**
 * Route safety tests: a route the page calls safe must never touch fire or
 * heavy smoke, whatever kind of ground is under the smoke.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FireGrid, CELL_STATE, createPRNG, stepFire } from '../engine/cellular.js';
import {
  assessRoute,
  assessZones,
  cellCost,
  computeEvacuationRisk,
  describeArrival,
  describeRoutes,
  dijkstraSafeRoute,
  findEvacuationRoutes,
  fireArrivalMinutes,
  formatMinutes,
  listRoutes,
  MAX_SMOKE_WALK_M,
  SMOKE_CAUTION_M,
  SPARE_TIME_MIN,
  WALKING_PACE_M_MIN,
} from '../engine/evacuate.js';
import { applyScenario, getScenario, getZoneExits, listScenarios } from '../engine/scenarios.js';
import { exportSituationReport } from '../engine/export.js';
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

  test('no route is claimed from a burning start', () => {
    const g = new FireGrid(7, 7);
    g.setState(0, 0, BURNING);
    const r = dijkstraSafeRoute(g, clear, { x: 0, y: 0 }, { x: 6, y: 6 });
    assert.equal(r.found, false);
    assert.equal(r.reason, 'start-fire');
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

  test('300 random maps: no route touches fire or goes back into heavy smoke', () => {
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
      let outOfSmoke = false;
      r.path.forEach((p, i) => {
        if (plume[p.y][p.x].aqi <= 150) outOfSmoke = true;
        else assert.ok(!outOfSmoke, `map ${n}: back into heavy smoke at ${p.x},${p.y}`);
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

describe('Walking out of heavy smoke at the start', () => {
  const W = 30;
  const end = { x: W - 1, y: 1 };
  /** A corridor with heavy smoke over the first n cells. */
  const corridor = (n, aqi = 400) => smoke(W, 3, (x) => (x < n ? aqi : 20));
  const go = (plume, g = new FireGrid(W, 3), extra = {}) =>
    findEvacuationRoutes(g, plume, { x: 0, y: 1 }, { exits: [end], arrival: new Float64Array(W * 3).fill(Infinity), ...extra });

  test('a short walk out is allowed, measured to clean air, and never called safe', () => {
    for (const [cells, status] of [[1, 'caution'], [2, 'caution'], [3, 'blocked'], [10, 'blocked']]) {
      const { bestRoute } = go(corridor(cells));
      assert.equal(bestRoute.safety.smokeM, cells * 30);
      assert.equal(bestRoute.safety.status, status, `${cells} smoky cells`);
    }
    assert.equal(go(corridor(0)).bestRoute.safety.smokeM, 0);
    assert.equal(go(corridor(0)).bestRoute.safety.status, 'safe');
  });

  test('the walk out may be 400 m and no longer', () => {
    assert.equal(MAX_SMOKE_WALK_M, 400);
    assert.ok(go(corridor(13)).bestRoute, '390 m is within the limit');
    const far = go(corridor(14));
    assert.equal(far.bestRoute, null);
    assert.equal(far.viableRouteCount, 0);
    assert.equal(far.reason, 'smoke-too-long');
  });

  test('once in clean air the route never goes back into heavy smoke', () => {
    const second = smoke(W, 3, (x) => (x < 2 || x === 15 ? 400 : 20));
    const r = go(second);
    assert.equal(r.bestRoute, null);
    assert.equal(r.reason, 'cut-off');
    const gap = smoke(W, 3, (x, y) => (x < 2 || (x === 15 && y !== 0) ? 400 : 20));
    const around = go(gap).bestRoute;
    assert.ok(around.path.some((p) => p.x === 15 && p.y === 0), 'takes the clean gap');
  });

  test('smoke at the exit itself leaves no route, even one step away', () => {
    const g = new FireGrid(5, 5);
    const r = findEvacuationRoutes(g, smoke(5, 5, () => 400), { x: 1, y: 1 }, { exits: [{ x: 1, y: 2 }] });
    assert.equal(r.bestRoute, null);
    assert.equal(r.reason, 'exits-in-smoke');
  });

  test('the walk out of smoke never touches fire or water', () => {
    const g = new FireGrid(W, 3);
    g.setState(1, 1, BURNING);
    g.setState(1, 0, UNBURNABLE);
    g.setState(1, 2, UNBURNABLE);
    assert.equal(go(corridor(4), g).bestRoute, null);
  });

  test('it leaves the smoke by the short way when the long way saves little', () => {
    const g = new FireGrid(12, 12);
    const plume = smoke(12, 12, (x, y) => (y >= 5 && x >= 3 && x <= 8 ? 400 : 20));
    const r = findEvacuationRoutes(g, plume, { x: 4, y: 8 }, { exits: [{ x: 6, y: 0 }], arrival: fireArrivalMinutes(g, {}) });
    assert.ok(r.bestRoute.safety.smokeM <= 30 * Math.SQRT2 * 2);
  });

  test('a stale route is judged by the same rule', () => {
    const g = new FireGrid(W, 3);
    const route = go(corridor(0)).bestRoute;
    assert.equal(assessRoute(g, corridor(2), route).status, 'caution');
    assert.equal(assessRoute(g, corridor(3), route).status, 'blocked');
    assert.equal(assessRoute(g, smoke(W, 3, () => 400), route).status, 'blocked');
    assert.equal(assessRoute(g, smoke(W, 3, (x) => (x === 9 ? 400 : 20)), route).status, 'blocked');
  });
});

describe('Lowest cost', () => {
  test('200 random maps: cost equals an exhaustive search', () => {
    const rand = createPRNG(41);
    const states = [UNBURNED, UNBURNED, UNBURNED, UNBURNED, BURNED, FIREBREAK, UNBURNABLE, BURNING];
    const n = 12;
    let found = 0;
    for (let m = 0; m < 200; m++) {
      const g = new FireGrid(n, n);
      for (let i = 0; i < g.cells.length; i++) g.cells[i] = states[Math.floor(rand() * states.length)];
      g.setState(0, 0, UNBURNED);
      const plume = smoke(n, n, () => rand() * 160);
      plume[0][0].aqi = 20;
      const cost = (x, y) => cellCost(g, plume, x, y);
      // Relax every step again and again until nothing gets cheaper
      const best = new Float64Array(n * n).fill(Infinity);
      best[0] = 0;
      for (let changed = true; changed;) {
        changed = false;
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if ((!dx && !dy) || best[y * n + x] === Infinity || cost(nx, ny) === Infinity) continue;
          if (dx && dy && (g.getState(nx, y) === BURNING || g.getState(x, ny) === BURNING ||
              (cost(nx, y) === Infinity && cost(x, ny) === Infinity))) continue;
          const c = best[y * n + x] + cost(nx, ny) * Math.hypot(dx, dy);
          if (c < best[ny * n + nx] - 1e-9) { best[ny * n + nx] = c; changed = true; }
        }
      }
      const exits = [{ x: 11, y: 11 }, { x: 11, y: 0 }, { x: 4, y: 9 }];
      const { routes } = findEvacuationRoutes(g, plume, { x: 0, y: 0 }, { exits });
      for (const e of exits) {
        const r = routes.find((q) => q.target.x === e.x && q.target.y === e.y);
        const want = best[e.y * n + e.x];
        if (want === Infinity) { assert.equal(r, undefined); continue; }
        found++;
        assert.ok(Math.abs(r.totalCost - want) < 1e-6, `map ${m}: ${r.totalCost} against ${want}`);
      }
    }
    assert.ok(found > 100);
  });
});

describe('The best label is offered first', () => {
  test('a longer route in the clear comes before a cheaper one beside fire', () => {
    const g = new FireGrid(30, 30);
    g.setState(12, 16, BURNING);
    g.cells.forEach((s, i) => { if (s === UNBURNED) g.fuelLoad[i] = 0; });
    const { routes, viableRouteCount } = findEvacuationRoutes(g, null, { x: 15, y: 15 }, {
      exits: [{ x: 12, y: 15, name: 'Near' }, { x: 29, y: 15, name: 'Far' }],
      arrival: fireArrivalMinutes(g, {}),
    });
    assert.equal(viableRouteCount, 2);
    assert.equal(routes[0].target.name, 'Far');
    assert.equal(routes[0].safety.status, 'safe');
    assert.equal(routes[1].safety.status, 'blocked');
    assert.ok(routes[1].totalCost < routes[0].totalCost);
  });

  test('with one exit, a way around the flames beats the shortest way beside them', () => {
    const g = new FireGrid(30, 30);
    g.setState(15, 16, BURNING);
    g.cells.forEach((s, i) => { if (s === UNBURNED) g.fuelLoad[i] = 0; });
    const arrival = fireArrivalMinutes(g, {});
    const exits = [{ x: 28, y: 15 }];
    assert.equal(assessRoute(g, null, dijkstraSafeRoute(g, null, { x: 2, y: 15 }, exits[0]), arrival).status, 'blocked');
    const { bestRoute } = findEvacuationRoutes(g, null, { x: 2, y: 15 }, { exits, arrival });
    assert.equal(bestRoute.safety.status, 'safe');
  });

  test('all scenarios, 70 ticks: no exit has a better label than the route offered', () => {
    const rank = { safe: 0, caution: 1, blocked: 2 };
    for (const sc of listScenarios()) {
      const g = new FireGrid(sc.grid.width, sc.grid.height, sc.grid.cellSizeM);
      applyScenario(g, sc);
      const random = createPRNG(3);
      for (let tick = 0; tick <= 70; tick++) {
        if (tick % 7 === 0) {
          const arrival = fireArrivalMinutes(g, sc.fire);
          for (const zone of sc.zones) {
            const exits = getZoneExits(sc, zone);
            const best = findEvacuationRoutes(g, null, zone, { exits, arrival }).bestRoute;
            for (const exit of exits) {
              const r = dijkstraSafeRoute(g, null, zone, exit);
              if (!r.found) continue;
              assert.ok(rank[best.safety.status] <= rank[assessRoute(g, null, r, arrival).status]);
            }
          }
        }
        stepFire(g, { ...sc.fire, random, burnDurationTicks: 5 });
      }
    }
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

  test('a route that leaves a walker too little time ahead of the fire is a HAZARD', () => {
    const g = new FireGrid(60, 3);
    // The walk to the last cell takes 40 * 30 / 80 = 15 minutes
    const spare = (min) => findEvacuationRoutes(g, null, { x: 0, y: 1 }, {
      exits: [{ x: 40, y: 1, name: 'Exit' }],
      arrival: new Float64Array(180).fill(15 + min),
    }).bestRoute.safety;
    assert.equal(spare(SPARE_TIME_MIN).status, 'caution');
    assert.equal(spare(SPARE_TIME_MIN - 0.1).status, 'blocked');
    assert.equal(spare(SPARE_TIME_MIN - 0.1).cutOff, false, 'tight, but the fire does not get there first');
    assert.ok(Math.abs(spare(3).spareMin - 3) < 1e-9);
  });

  test('a longer way with time to spare is offered instead of a tight one', () => {
    const g = new FireGrid(21, 9);
    for (let x = 1; x < 20; x++) if (x !== 10) g.setState(x, 4, FIREBREAK);
    const arrival = new Float64Array(21 * 9).fill(Infinity);
    for (let x = 3; x < 18; x++) for (let y = 0; y < 4; y++) arrival[y * 21 + x] = x * 30 / WALKING_PACE_M_MIN + 1;
    const { bestRoute } = findEvacuationRoutes(g, null, { x: 0, y: 2 }, { exits: [{ x: 20, y: 2, name: 'Exit' }], arrival });
    assert.notEqual(bestRoute.safety.status, 'blocked');
    assert.ok(bestRoute.safety.spareMin >= SPARE_TIME_MIN);
  });

  test('a long or costly walk alone is CAUTION, never HAZARD', () => {
    const g = new FireGrid(150, 3);
    const long = findEvacuationRoutes(g, smoke(150, 3, () => 60), { x: 0, y: 1 }, {
      exits: [{ x: 149, y: 1, name: 'Far' }], arrival: new Float64Array(450).fill(Infinity),
    });
    assert.ok(long.bestRoute.totalCost > 250, `cost ${long.bestRoute.totalCost}`);
    assert.equal(long.bestRoute.safety.status, 'caution');
    assert.equal(long.usableRouteCount, 1);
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
      findEvacuationRoutes(g, plume, z, {
        exits: getZoneExits(sc, z),
        arrival: fireArrivalMinutes(g, sc.fire),
      }).bestRoute,
    ]));
  }

  const exitOf = (route) => route?.target.name;

  test('California: only Canyon Ridge Drive has no route, the others reach North Ridge Shelter', () => {
    const { 'Canyon Ridge Drive': canyon, ...rest } = tourRoutes('CALIFORNIA_CHAPARRAL');
    assert.equal(canyon, null);
    for (const [name, r] of Object.entries(rest)) assert.equal(exitOf(r), 'North Ridge Shelter', name);
    assert.match(getScenario('CALIFORNIA_CHAPARRAL').demoNarrative[4], /^Canyon Ridge Drive has no route, .*Valley Medical Center can still reach North Ridge Shelter/);
  });

  test('the route step names every community that has only hazardous routes', () => {
    for (const sc of listScenarios()) {
      const line = sc.demoNarrative[4];
      const named = (name) => line.includes(name.replace(/ (Elementary|Retirement|Neighborhood|Medical Center|Business District|Ranch Homes|Estates|\(Single Exit\))$/, ''));
      const said = line.match(/([^;]*) only hazardous ways out/)?.[1] ?? '';
      for (const [name, r] of Object.entries(tourRoutes(sc.id))) {
        if (r?.safety.status !== 'blocked') continue;
        assert.ok(said && named(name), `${sc.id}: ${name}`);
      }
      const count = Object.values(tourRoutes(sc.id)).filter((r) => r?.safety.status === 'blocked').length;
      assert.equal(said === '' ? 0 : said.split(/, | and /).length, count, sc.id);
    }
  });

  test('Midwest: Pecan Grove and Highway 71 start in heavy smoke, Prairie View goes to the Community Center', () => {
    const r = tourRoutes('MIDWEST_GRASSFIRE');
    assert.ok(r['Pecan Grove Ranch Homes'].safety.smokeM > 0);
    assert.ok(r['Highway 71 Business District'].safety.smokeM > 0);
    assert.equal(r['Prairie View Charter School'].safety.smokeM, 0);
    assert.equal(exitOf(r['Prairie View Charter School']), 'Community Center Shelter');
  });

  test('WUI suburb: only Mountain View Assisted Living leaves without crossing heavy smoke', () => {
    const { 'Mountain View Assisted Living': open, ...rest } = tourRoutes('WUI_SUBURB_SINGLE_EXIT');
    assert.equal(open.safety.smokeM, 0);
    for (const [name, r] of Object.entries(rest)) assert.ok(r.safety.smokeM > 0, name);
  });
});

describe('Communities in heavy smoke at the start keep a labeled way out', () => {
  /** Conditions as the page shows them on load, before any tick. */
  function startRoutes(id) {
    const sc = getScenario(id);
    const { width, height, cellSizeM } = sc.grid;
    const g = new FireGrid(width, height, cellSizeM);
    applyScenario(g, sc);
    const fb = computeFireBehavior(sc.fire);
    const [src] = sc.ignitions;
    const plume = plumeGrid({
      ...sc.plume,
      emissionRateGs: Math.max(estimateEmissionRate(fb, cellSizeM), sc.plume.emissionRateGs * 0.1),
      windDirectionDeg: sc.fire.windDirectionDeg,
      sourceX: src.x * cellSizeM,
      sourceY: src.y * cellSizeM,
      gridWidth: width,
      gridHeight: height,
      cellSizeM,
    });
    const arrival = fireArrivalMinutes(g, sc.fire);
    return (name) => {
      const z = sc.zones.find((zone) => zone.name === name);
      assert.ok(plume[z.y][z.x].aqi > 150, `${name} stands in heavy smoke`);
      return findEvacuationRoutes(g, plume, z, { exits: getZoneExits(sc, z), arrival });
    };
  }

  for (const [id, names] of Object.entries({
    CALIFORNIA_CHAPARRAL: ['Oak View Elementary', 'Golden Years Retirement', 'Sunset Hills Neighborhood'],
    MIDWEST_GRASSFIRE: ['Pecan Grove Ranch Homes', 'Highway 71 Business District'],
    WUI_SUBURB_SINGLE_EXIT: ['Summit Drive (Single Exit)', 'Foothills Elementary', 'Summit Ridge Neighborhood', 'Meadow View Estates'],
  })) {
    test(`${id}: ${names.join(', ')}`, () => {
      const at = startRoutes(id);
      for (const name of names) {
        const { safety } = at(name).bestRoute;
        assert.notEqual(safety.status, 'safe', name);
        assert.equal(safety.cutOff, false, `${name}: the fire cannot get there first`);
        assert.ok(safety.smokeM > 0 && safety.smokeM <= MAX_SMOKE_WALK_M, name);
      }
    });
  }

  test('Canyon Ridge Drive has none, because its only exit is in heavy smoke', () => {
    const r = startRoutes('CALIFORNIA_CHAPARRAL')('Canyon Ridge Drive');
    assert.equal(r.bestRoute, null);
    assert.equal(r.reason, 'exits-in-smoke');
  });
});

describe('What the page and the report list', () => {
  const route = (x, status = 'safe', smokeM = 0) => ({ target: { x, y: 0, name: `Exit ${x}` }, safety: { status, smokeM }, path: [] });
  const zone = (name, x, routes, noRouteReason = null) => ({ name, x, y: 0, routes, noRouteReason });

  test('every community appears once with its best route or its reason, however many there are', () => {
    const zones = [
      zone('A', 0, [route(9)]), zone('B', 1, [], 'smoke'), zone('C', 2, [route(9)]),
      zone('D', 3, [route(9)]), zone('E', 4, [], 'fire'), zone('F', 5, [route(8, 'caution')]),
    ];
    const { routes, withoutRoute } = listRoutes(zones);
    assert.deepEqual(routes.map((r) => r.zoneName), ['A', 'C', 'D', 'F']);
    assert.deepEqual(withoutRoute, [{ zoneName: 'B', reason: 'smoke' }, { zoneName: 'E', reason: 'fire' }]);
  });

  test('a shelter row names its community and only uses exits that community may use', () => {
    const zones = [zone('Near, one exit', 8, [route(5)]), zone('Far', 1, [route(5), route(9, 'caution')])];
    const { routes } = listRoutes(zones, [{ x: 9, y: 0 }, { x: 5, y: 0 }]);
    assert.deepEqual(routes.map((r) => [r.zoneName, r.target.name]), [
      ['Near, one exit', 'Exit 5'], ['Far', 'Exit 5'], ['Far', 'Exit 9'],
    ]);
  });

  test('no hazardous shelter row is added for a community that already has a better route', () => {
    const { routes } = listRoutes([zone('A', 1, [route(5), route(9, 'blocked')])], [{ x: 9, y: 0 }]);
    assert.deepEqual(routes.map((r) => r.target.name), ['Exit 5']);
  });

  test('a hazardous route is never described as open', () => {
    assert.equal(describeRoutes([]), 'no safe route');
    assert.equal(describeRoutes([route(1, 'blocked')]), 'only a hazardous route');
    assert.equal(describeRoutes([route(1, 'blocked'), route(2, 'blocked')]), 'only hazardous routes');
    assert.equal(describeRoutes([route(1), route(2, 'caution'), route(3, 'blocked')]), '2 routes open now');
    assert.equal(describeRoutes([route(1, 'caution', 60)]), '1 route open now, starting in heavy smoke');
  });

  test('the report carries the label, the smoke walk, the names and the communities without a route', () => {
    const sc = getScenario('MIDWEST_GRASSFIRE');
    const report = exportSituationReport({
      scenario: sc,
      fireBehavior: computeFireBehavior(sc.fire),
      grid: new FireGrid(5, 5),
      zones: [],
      routes: [{ ...route(9, 'caution', 42.4), zoneName: 'A', totalCost: 70, distanceM: 300 }],
      zonesWithoutRoute: [{ zoneName: 'B', reason: 'smoke' }],
    });
    const [r] = report.evacuationRoutes;
    assert.deepEqual([r.zoneName, r.targetName, r.status, r.heavySmokeWalkM], ['A', 'Exit 9', 'caution', 42]);
    assert.deepEqual(report.zonesWithoutSafeRoute, [{ name: 'B', reason: 'smoke', onlyHazardRoutes: false }]);
  });
});

describe('Urgency of the communities on the page', () => {
  // The same call the page makes, on the same scenario zones
  const pageZones = (sc, grid, exitsFor = (z) => getZoneExits(sc, z)) => {
    const burning = [];
    grid.cells.forEach((c, i) => { if (c === BURNING) burning.push([i % grid.width, Math.floor(i / grid.width)]); });
    const { cellSizeM } = sc.grid;
    const middle = (k) => burning.length
      ? burning.reduce((sum, c) => sum + c[k], 0) / burning.length
      : [sc.ignitions[0].x, sc.ignitions[0].y][k];
    const plume = plumeGrid({
      ...sc.plume,
      emissionRateGs: Math.max(
        estimateEmissionRate(computeFireBehavior(sc.fire), burning.length * cellSizeM),
        sc.plume.emissionRateGs * 0.1
      ),
      windDirectionDeg: sc.fire.windDirectionDeg,
      sourceX: middle(0) * cellSizeM,
      sourceY: middle(1) * cellSizeM,
      gridWidth: grid.width,
      gridHeight: grid.height,
      cellSizeM,
    });
    return assessZones(grid, plume, sc.zones, sc.fire, exitsFor);
  };
  const start = (sc) => {
    const grid = new FireGrid(sc.grid.width, sc.grid.height, sc.grid.cellSizeM);
    applyScenario(grid, sc);
    return grid;
  };
  const usable = (z) => z.routes.filter((r) => r.safety.status !== 'blocked').length;

  test('each community is scored as the kind of place it is', () => {
    for (const sc of listScenarios()) {
      for (const z of pageZones(sc, start(sc))) {
        assert.equal(z.risk.zoneType, z.type, z.name);
        assert.equal(z.risk.score, computeEvacuationRisk({ ...z, zoneType: z.type }).score, z.name);
      }
    }
  });

  test('an exit reached only by a HAZARD route does not make a community less urgent', () => {
    let onlyHazard = 0;
    for (const sc of listScenarios()) {
      const grid = start(sc);
      const random = createPRNG(7);
      for (let tick = 0; tick <= 30; tick++) {
        if (tick) stepFire(grid, { ...sc.fire, random, burnDurationTicks: 5 });
        if (tick % 10) continue;
        for (const z of pageZones(sc, grid)) {
          const expected = computeEvacuationRisk({ ...z, zoneType: z.type, safeRouteCount: usable(z) });
          assert.equal(z.risk.score, expected.score, `${z.name} tick ${tick}`);
          assert.equal(z.risk.priority, expected.priority, `${z.name} tick ${tick}`);
          if (z.routes.length && !usable(z)) onlyHazard++;
        }
      }
    }
    assert.ok(onlyHazard >= 5, `only ${onlyHazard} cases had nothing but a HAZARD route`);
  });

  test('the suburb tour is right about who is IMMEDIATE', () => {
    const sc = getScenario('WUI_SUBURB_SINGLE_EXIT');
    assert.match(sc.demoNarrative[2], /Summit Drive as IMMEDIATE priority, along with every other place whose only ways out are hazardous/);
    const zones = pageZones(sc, start(sc));
    const trapped = zones.filter((z) => usable(z) === 0);
    assert.ok(trapped.length > 1 && trapped.some((z) => z.name.startsWith('Summit Drive')));
    for (const z of trapped) assert.equal(z.risk.priority, 'IMMEDIATE', z.name);
  });

  test('an exit counts whenever a way there keeps clear of fire, whatever the other exits are like', () => {
    const pnw = getScenario('PACIFIC_NW_TIMBER');
    const zones = pageZones(pnw, start(pnw));
    for (const name of ['Cascade Mountain School', 'Evergreen Senior Living']) {
      const z = zones.find((c) => c.name === name);
      assert.deepEqual([z.risk.score, z.risk.priority, z.safeRouteCount], [49, 'PREPARE', 2], name);
      assert.equal(describeRoutes(z.routes), '2 routes open now', name);
    }
    // On its own or among others, an exit gets the same verdict
    for (const sc of listScenarios()) {
      const grid = start(sc);
      const random = createPRNG(7);
      for (let tick = 0; tick <= 45; tick++) {
        if (tick) stepFire(grid, { ...sc.fire, random, burnDurationTicks: 5 });
        if (tick % 15) continue;
        const together = pageZones(sc, grid);
        for (const exit of sc.roadExits) {
          const alone = pageZones(sc, grid, (z) => getZoneExits(sc, z).filter((e) => e.name === exit.name));
          for (const z of together) {
            const status = (c) => c.routes.find((r) => r.target.name === exit.name)?.safety.status;
            if (!getZoneExits(sc, z).some((e) => e.name === exit.name)) continue;
            assert.equal(status(z), status(alone.find((c) => c.name === z.name)), `${z.name} to ${exit.name}, tick ${tick}`);
          }
        }
      }
    }
  });

  test('in all four fires no SAFE or CAUTION route leaves less than the spare time', () => {
    let checked = 0;
    for (const sc of listScenarios()) {
      const grid = start(sc);
      const random = createPRNG(7);
      for (let tick = 0; tick <= 60; tick++) {
        if (tick) stepFire(grid, { ...sc.fire, random, burnDurationTicks: 5 });
        if (tick % 6) continue;
        const arrival = fireArrivalMinutes(grid, sc.fire);
        for (const z of pageZones(sc, grid)) for (const r of z.routes) {
          let walked = 0;
          let least = Infinity;
          r.path.forEach((p, i) => {
            if (i) walked += Math.hypot(p.x - r.path[i - 1].x, p.y - r.path[i - 1].y) * grid.cellSizeM;
            least = Math.min(least, arrival[grid.index(p.x, p.y)] - walked / WALKING_PACE_M_MIN);
          });
          if (r.safety.status === 'blocked') continue;
          checked++;
          assert.ok(least >= SPARE_TIME_MIN - 1e-9, `${z.name} to ${r.target.name}, tick ${tick}: ${least} min`);
        }
      }
    }
    assert.ok(checked > 50);
  });

  test('a cheaper way through more smoke never hides a way with at most 80 m of it', () => {
    const cases = {
      CALIFORNIA_CHAPARRAL: [['Oak View Elementary', 13], ['Oak View Elementary', 44], ['Sunset Hills Neighborhood', 15]],
      WUI_SUBURB_SINGLE_EXIT: [['Foothills Elementary', 13], ['Foothills Elementary', 15]],
    };
    for (const [id, wanted] of Object.entries(cases)) {
      const sc = getScenario(id);
      const grid = start(sc);
      let seed = 0;
      for (const c of id) seed = ((seed << 5) - seed + c.charCodeAt(0)) | 0;
      const random = createPRNG(Math.abs(seed));
      for (let tick = 1; tick <= 44; tick++) {
        stepFire(grid, { ...sc.fire, random, burnDurationTicks: 5 });
        for (const [name] of wanted.filter(([, t]) => t === tick)) {
          const z = pageZones(sc, grid).find((c) => c.name === name);
          const best = z.routes[0].safety;
          assert.equal(best.status, 'caution', `${name} tick ${tick}: ${best.smokeM} m of heavy smoke`);
          assert.ok(best.smokeM > 0 && best.smokeM <= SMOKE_CAUTION_M);
          assert.equal(z.risk.priority, 'IMMEDIATE');
        }
      }
    }
  });

  test('Oak View Elementary stays IMMEDIATE while its only route gets tighter, with no dip in between', () => {
    const sc = getScenario('CALIFORNIA_CHAPARRAL');
    const grid = start(sc);
    // The seed the page uses for this scenario
    let seed = 0;
    for (const c of sc.id) seed = ((seed << 5) - seed + c.charCodeAt(0)) | 0;
    const random = createPRNG(Math.abs(seed));
    for (let tick = 1; tick <= 34; tick++) {
      stepFire(grid, { ...sc.fire, random, burnDurationTicks: 5 });
      const oak = pageZones(sc, grid).find((z) => z.name === 'Oak View Elementary');
      assert.equal(oak.risk.priority, 'IMMEDIATE', `tick ${tick}: ${oak.risk.score}`);
      if (tick < 30 || tick > 32) continue;
      // About 2 minutes or less to spare: this used to read EVACUATE 64
      assert.ok(oak.routes[0].safety.spareMin < 3 && !oak.routes[0].safety.cutOff);
      assert.equal(listRoutes([oak]).onlyHazard[0].reason,
        'Only hazardous routes, the best of which fire could reach less than 5 min after a walker has passed');
    }
  });

  test('the report lists communities with only hazardous routes as having no safe route', () => {
    const sc = getScenario('WUI_SUBURB_SINGLE_EXIT');
    const zones = pageZones(sc, start(sc));
    const { routes, withoutRoute, onlyHazard } = listRoutes(zones, sc.shelters);
    const report = exportSituationReport({
      scenario: sc, fireBehavior: computeFireBehavior(sc.fire), grid: start(sc), zones, routes,
      zonesWithoutRoute: withoutRoute, zonesOnlyHazard: onlyHazard,
    });
    assert.deepEqual(report.zonesWithoutSafeRoute.map((z) => z.name).sort(),
      zones.filter((z) => usable(z) === 0).map((z) => z.name).sort());
    const summit = report.zonesWithoutSafeRoute.find((z) => z.name.startsWith('Summit Drive'));
    assert.deepEqual(summit, {
      name: 'Summit Drive (Single Exit)', reason: 'Only a hazardous route, which starts with 85 m of heavy smoke', onlyHazardRoutes: true,
    });
  });

  test('the headline minutes and the route card minutes come from the same estimate', () => {
    let same = 0;
    for (const sc of listScenarios()) {
      const grid = start(sc);
      const random = createPRNG(7);
      for (let tick = 0; tick <= 20; tick++) {
        if (tick) stepFire(grid, { ...sc.fire, random, burnDurationTicks: 5 });
        if (tick % 10) continue;
        const arrival = fireArrivalMinutes(grid, sc.fire);
        for (const z of pageZones(sc, grid)) {
          assert.equal(z.fireArrivalMin, arrival[grid.index(z.x, z.y)], z.name);
          // The route starts at the community, so fire cannot reach it later than the community
          for (const r of z.routes) assert.ok(r.safety.fireArrivalMin <= z.fireArrivalMin, z.name);
          if (z.routes[0]?.safety.fireArrivalMin === z.fireArrivalMin) same++;
        }
      }
    }
    assert.ok(same > 10);
    assert.equal(describeArrival('A', 16.9, true), `fire could reach A in ${formatMinutes(16.9)}`);
    assert.equal(describeArrival('A', 0, true), 'fire is burning at A');
    assert.equal(describeArrival('A', Infinity, true), 'fire has no path to A');
    assert.equal(describeArrival('A', Infinity, false), 'no fire is burning');
  });

  test('no community starts with a lower label than in the first released version', () => {
    const first = {
      'Oak View Elementary': 'IMMEDIATE', 'Golden Years Retirement': 'IMMEDIATE', 'Canyon Ridge Drive': 'IMMEDIATE',
      'Sunset Hills Neighborhood': 'IMMEDIATE', 'Valley Medical Center': 'EVACUATE',
      'Highway 71 Business District': 'IMMEDIATE', 'County Road 142': 'IMMEDIATE',
      'Pecan Grove Ranch Homes': 'EVACUATE', 'Prairie View Charter School': 'MONITOR',
      'Riverbend Valley Homes': 'PREPARE', 'Cascade Mountain School': 'PREPARE',
      'Evergreen Senior Living': 'PREPARE', 'Valley General Hospital': 'PREPARE',
      'Summit Drive (Single Exit)': 'IMMEDIATE', 'Summit Ridge Neighborhood': 'IMMEDIATE',
      'Meadow View Estates': 'IMMEDIATE', 'Foothills Elementary': 'EVACUATE',
      'Mountain View Assisted Living': 'PREPARE', 'Foothills Medical Center': 'PREPARE',
    };
    const order = ['MONITOR', 'PREPARE', 'EVACUATE', 'IMMEDIATE'];
    const zones = listScenarios().flatMap((sc) => pageZones(sc, start(sc)));
    assert.equal(zones.length, Object.keys(first).length);
    for (const z of zones) {
      assert.ok(order.indexOf(z.risk.priority) >= order.indexOf(first[z.name]), `${z.name}: ${first[z.name]} to ${z.risk.priority}`);
    }
  });
});
