/**
 * EmberWatch Evacuation Priority Classifier & Safe Routing Engine
 * Evacuation urgency scored by a genuine on-device trained ML model
 * (physics-coupled 2-layer MLP with 5-member bootstrap ensemble trained
 * deterministically on physics-generated labels; see engine/ml-model.js).
 * Dijkstra shortest-safe-path routing with a binary min-heap priority queue
 * (O((V+E) log V)) avoids fire/smoke cells and targets discrete road exits.
 * Pure JavaScript, zero external dependencies.
 */

import { aqiSeverityLevel } from './plume.js';
import { computeFireBehavior, directionalRos } from './rothermel.js';
import { CELL_STATE, NEIGHBOR_STEPS, cellSpreadRate } from './cellular.js';
import {
  getDefaultModel,
  predictProbabilities,
  probabilitiesToScore,
  FEATURE_NAMES,
  FEATURE_LABELS,
  FEATURE_DESCRIPTIONS,
} from './ml-model.js';

// ---------------------------------------------------------------------------
// Vulnerable Community Zone Types
// ---------------------------------------------------------------------------

export const ZONE_TYPES = {
  SCHOOL: {
    id: 'SCHOOL',
    name: 'School',
    icon: 'school',
    baseVulnerability: 0.8,
    description: 'K-12 school with children requiring supervised evacuation',
  },
  HOSPITAL: {
    id: 'HOSPITAL',
    name: 'Hospital',
    icon: 'hospital',
    baseVulnerability: 0.95,
    description: 'Medical facility with non-ambulatory patients',
  },
  SENIOR_CENTER: {
    id: 'SENIOR_CENTER',
    name: 'Senior Center',
    icon: 'senior',
    baseVulnerability: 0.85,
    description: 'Elderly care facility with mobility-limited residents',
  },
  SINGLE_EXIT_ROAD: {
    id: 'SINGLE_EXIT_ROAD',
    name: 'Single-Exit Road',
    icon: 'road',
    baseVulnerability: 0.9,
    description: 'Neighborhood with only one egress route',
  },
  RESIDENTIAL: {
    id: 'RESIDENTIAL',
    name: 'Residential',
    icon: 'home',
    baseVulnerability: 0.5,
    description: 'General residential neighborhood',
  },
  COMMERCIAL: {
    id: 'COMMERCIAL',
    name: 'Commercial',
    icon: 'store',
    baseVulnerability: 0.3,
    description: 'Commercial / business district',
  },
};

// ---------------------------------------------------------------------------
// Multi-Feature Risk Model
// Feature importances LEARNED by the on-device trained multinomial logistic
// regression model (engine/ml-model.js), normalized to sum to 1. These are
// not hand-set weights: they are derived from the model's trained weights
// (mean absolute weight per feature across classes).
// ---------------------------------------------------------------------------

const trainedModel = getDefaultModel();

export const RISK_FEATURE_WEIGHTS = Object.fromEntries(
  FEATURE_NAMES.map(name => [
    name,
    {
      weight: trainedModel.importances[name],
      label: FEATURE_LABELS[name],
      description: FEATURE_DESCRIPTIONS[name],
    },
  ])
);

/**
 * Compute evacuation priority risk score for a vulnerable zone.
 * The score derives from the trained ML model's live class probabilities
 * (expected priority-band midpoint), not from hand-set weights.
 * Returns a score 0-100 with an explainable feature attribution breakdown.
 *
 * @param {Object} params
 * @param {string} params.zoneType - One of ZONE_TYPES keys
 * @param {number} params.distanceToFireM - Distance to nearest active fire (meters)
 * @param {number} params.aqi - PM2.5 AQI at zone location
 * @param {number} params.safeRouteCount - Number of exits with a SAFE or CAUTION route
 * @param {number} params.populationDensity - Relative population density (0-1)
 * @param {number} params.maxFireDistanceM - Distance at which fire proximity risk = 0 (default 5000m)
 * @returns {Object} Risk score, priority, model probabilities, and feature breakdown
 */
export function computeEvacuationRisk(params) {
  const {
    zoneType = 'RESIDENTIAL',
    distanceToFireM = 10000,
    aqi = 50,
    safeRouteCount = 2,
    populationDensity = 0.5,
    maxFireDistanceM = 5000,
  } = params;

  const zone = ZONE_TYPES[zoneType] || ZONE_TYPES.RESIDENTIAL;

  // Feature 1: Fire proximity (0-1, inverse distance)
  const fireProx = Math.max(0, Math.min(1, 1 - distanceToFireM / maxFireDistanceM));

  // Feature 2: Smoke severity (AQI normalized to 0-1, 0-300 AQI range)
  const smokeSev = Math.max(0, Math.min(1, aqi / 300));

  // Feature 3: Zone vulnerability (from zone type)
  const zoneVuln = zone.baseVulnerability;

  // Feature 4: Route availability (0-1, fewer routes = higher risk)
  // 0 routes = 1.0 risk, 1 route = 0.7, 2 routes = 0.4, 3+ routes = 0.1
  let routeRisk;
  if (safeRouteCount <= 0) routeRisk = 1.0;
  else if (safeRouteCount === 1) routeRisk = 0.7;
  else if (safeRouteCount === 2) routeRisk = 0.4;
  else routeRisk = 0.1;

  // Feature 5: Population density (0-1)
  const popDensity = Math.max(0, Math.min(1, populationDensity));

  const featureValues = {
    fireProximity: fireProx,
    smokeSeverity: smokeSev,
    zoneVulnerability: zoneVuln,
    routeAvailability: routeRisk,
    populationDensity: popDensity,
  };

  // Run the trained on-device ML model
  const featureVector = FEATURE_NAMES.map(name => featureValues[name]);
  const { probabilities, predictedClass, uncertainty } = predictProbabilities(trainedModel, featureVector);
  const score = probabilitiesToScore(probabilities);

  // Priority classification directly from the model's predicted class
  const priority = predictedClass;

  // Explainable attribution: each feature's share of the final score,
  // proportional to (normalized value x learned importance).
  const rawAttr = FEATURE_NAMES.map(name => featureValues[name] * trainedModel.importances[name]);
  const attrTotal = rawAttr.reduce((s, v) => s + v, 0);
  const features = {};
  FEATURE_NAMES.forEach((name, i) => {
    const share = attrTotal > 0 ? rawAttr[i] / attrTotal : trainedModel.importances[name];
    features[name] = {
      value: featureValues[name],
      weight: trainedModel.importances[name],
      contribution: (score / 100) * share,
      label: FEATURE_LABELS[name],
    };
  });

  return {
    score,
    priority,
    zoneType,
    zoneName: zone.name,
    features,
    probabilities,
    predictedClass,
    uncertainty,
    modelMetrics: {
      accuracy: trainedModel.metrics.accuracy,
      macroF1: trainedModel.metrics.macroF1,
      brierScore: trainedModel.metrics.brierScore,
      trainSize: trainedModel.trainSize,
      testSize: trainedModel.testSize,
    },
    inputs: { distanceToFireM, aqi, safeRouteCount, populationDensity },
  };
}

/**
 * Rank multiple zones by evacuation priority (highest risk first).
 */
export function rankZonesByRisk(zones) {
  return zones
    .map(z => ({ ...z, risk: computeEvacuationRisk({ zoneType: z.type, ...z }) }))
    .sort((a, b) => b.risk.score - a.risk.score);
}

// ---------------------------------------------------------------------------
// Dijkstra Safe Evacuation Routing
// ---------------------------------------------------------------------------

/**
 * Compute the movement cost for entering a cell.
 * Returns Infinity for impassable cells.
 *
 * @param {FireGrid} grid - Fire simulation grid
 * @param {Array<Array<Object>>} plumeGrid - AQI grid from plume model
 * @param {number} x - Cell X
 * @param {number} y - Cell Y
 * @param {Object} options
 * @param {number} options.smokeCost - Cost multiplier per AQI severity level (default 5)
 * @param {number} options.baseCost - Base movement cost (default 1)
 * @param {number} options.maxSafeAQI - AQI above which cells are impassable (default 150)
 * @returns {number} Movement cost (Infinity = impassable)
 */
export function cellCost(grid, plume, x, y, options = {}) {
  const {
    smokeCost = 5,
    baseCost = 1,
    maxSafeAQI = 150,
  } = options;

  if (!grid.inBounds(x, y)) return Infinity;

  const state = grid.getState(x, y);

  // Impassable: actively burning cells and unburnable terrain
  if (state === CELL_STATE.BURNING) return Infinity;
  if (state === CELL_STATE.UNBURNABLE) return Infinity;

  // Ground cost: firebreaks are cleared but exposed, burned ground is hazardous
  let groundCost = baseCost;
  if (state === CELL_STATE.FIREBREAK) groundCost = baseCost * 2;
  if (state === CELL_STATE.BURNED) groundCost = baseCost * 3;

  // Smoke cost from plume grid. Smoke hangs over every kind of ground, so it
  // is added to the ground cost and never replaced by it.
  let smokePenalty = 0;
  if (plume && plume[y] && plume[y][x]) {
    const cellAqi = plume[y][x].aqi || 0;
    if (cellAqi > maxSafeAQI) return Infinity; // Too hazardous to traverse
    const severity = aqiSeverityLevel(cellAqi);
    smokePenalty = severity * smokeCost;
  }

  return groundCost + smokePenalty;
}

/**
 * Everything the route search needs to know about each cell, worked out once
 * so that all communities can share it.
 *
 * @returns {Object} cost: cost to enter, smoke included, Infinity for fire and water
 *                   smoky: 1 where the smoke is over the limit
 *                   burning: 1 where the cell is on fire
 *                   besideFire: 1 where the cell or one of its 8 neighbors burns
 *                   lowestCost: the cheapest cell outside heavy smoke
 */
export function buildRouteMap(grid, plume, options = {}) {
  const { width, height } = grid;
  const maxSafeAQI = options.maxSafeAQI ?? 150;
  const openSmoke = { ...options, maxSafeAQI: Infinity };
  const cost = new Float64Array(width * height);
  const smoky = new Uint8Array(width * height);
  const burning = new Uint8Array(width * height);
  const besideFire = new Uint8Array(width * height);
  let lowestCost = Infinity;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      cost[idx] = cellCost(grid, plume, x, y, openSmoke);
      if ((plume?.[y]?.[x]?.aqi || 0) > maxSafeAQI) smoky[idx] = 1;
      else if (cost[idx] < lowestCost) lowestCost = cost[idx];
      if (grid.cells[idx] !== CELL_STATE.BURNING) continue;
      burning[idx] = 1;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          besideFire[ny * width + nx] = 1;
        }
      }
    }
  }
  return { cost, smoky, burning, besideFire, lowestCost };
}

/**
 * True if a diagonal step is closed to people: it would brush the corner of a
 * burning cell, or squeeze between two closed cells that touch at a corner.
 * Heavy smoke counts as closed except on the first stretch out of it.
 */
function isStepClosed(map, sideA, sideB, inSmoke) {
  if (map.burning[sideA] || map.burning[sideB]) return true;
  return (map.cost[sideA] === Infinity || (!inSmoke && map.smoky[sideA] === 1)) &&
    (map.cost[sideB] === Infinity || (!inSmoke && map.smoky[sideB] === 1));
}

/**
 * Binary min-heap priority queue for Dijkstra's algorithm.
 * Provides O(log n) insert and extract-min operations, giving overall
 * O((V + E) log V) Dijkstra complexity.
 */
class MinHeap {
  constructor() {
    this.priorities = [];
    this.values = [];
  }

  get size() {
    return this.values.length;
  }

  push(priority, value) {
    const { priorities, values } = this;
    let idx = values.length;
    // Move larger parents down until the new entry fits
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (priorities[parent] <= priority) break;
      priorities[idx] = priorities[parent];
      values[idx] = values[parent];
      idx = parent;
    }
    priorities[idx] = priority;
    values[idx] = value;
  }

  pop() {
    const { priorities, values } = this;
    if (values.length === 0) return null;
    const top = [priorities[0], values[0]];
    const priority = priorities.pop();
    const value = values.pop();
    const n = values.length;
    if (n === 0) return top;
    // Move smaller children up until the last entry fits
    let idx = 0;
    while (true) {
      let child = 2 * idx + 1;
      if (child >= n) break;
      if (child + 1 < n && priorities[child + 1] < priorities[child]) child++;
      if (priorities[child] >= priority) break;
      priorities[idx] = priorities[child];
      values[idx] = values[child];
      idx = child;
    }
    priorities[idx] = priority;
    values[idx] = value;
    return top;
  }
}

/**
 * Length of a path in meters. A diagonal step is 1.41 cells long, not 1.
 */
function pathLengthM(path, cellSizeM) {
  let cells = 0;
  for (let i = 1; i < path.length; i++) {
    cells += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  }
  return cells * cellSizeM;
}

/** Assumed walking pace of people on a route, in meters per minute (4.8 km/h). */
export const WALKING_PACE_M_MIN = 80;

/** A route the fire could reach within this many minutes is never called safe. */
export const FIRE_MARGIN_MIN = 30;

/** A route that leaves a walker less than this many minutes ahead of the fire is a hazard. */
export const SPARE_TIME_MIN = 5;

/** Longest walk through heavy smoke a route may start with: 5 minutes on foot. */
export const MAX_SMOKE_WALK_M = 400;

/** A longer first walk through heavy smoke than this (1 minute) is a hazard. */
export const SMOKE_CAUTION_M = 80;

/** Heavy smoke costs this many times its usual cost, to favor the short way out. */
const HEAVY_SMOKE_FACTOR = 2;

/**
 * One Dijkstra search from a start to any number of targets, on a binary
 * min-heap, O((V + E) log V). Never enters fire or water. Heavy smoke is open
 * only as one unbroken first stretch: people who already stand in it may walk
 * the shortest way out, up to MAX_SMOKE_WALK_M, and once in clean air the
 * route never goes back. The queue is ordered by cost so far plus the least
 * the rest can cost (A*), which finds the same lowest cost with less searching.
 *
 * @param {FireGrid} grid
 * @param {Object} map - Result of buildRouteMap()
 * @param {number} startIdx
 * @param {number[]} targets - Cell indices to reach
 * @param {Float64Array|null} arrival - If given, also keep away from cells
 *   beside fire and from cells the fire could reach before the walker
 * @returns {{dist: Float64Array, prev: Int32Array, tooFar: boolean}}
 */
function searchRoutes(grid, map, startIdx, targets, arrival = null, maxSmokeM = MAX_SMOKE_WALK_M) {
  const { width, height, cellSizeM } = grid;
  const total = width * height;
  const dist = new Float64Array(total).fill(Infinity);
  const prev = new Int32Array(total).fill(-1);
  const walkedM = new Float64Array(total);
  const visited = new Uint8Array(total);
  const queue = new MinHeap();
  let tooFar = false;

  // Call visit(neighbor index, step length in cells) for every open step
  const openSteps = (idx, inSmoke, visit) => {
    const x = idx % width;
    const y = (idx - x) / width;
    for (let k = 0; k < NEIGHBOR_STEPS.length; k++) {
      const step = NEIGHBOR_STEPS[k];
      const dx = step.dx;
      const dy = step.dy;
      const length = step.dist;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const n = ny * width + nx;
      if (visited[n] || map.cost[n] === Infinity) continue;
      if (map.smoky[n] && !inSmoke) continue;
      if (dx !== 0 && dy !== 0 && isStepClosed(map, y * width + nx, ny * width + x, inSmoke)) continue;
      if (arrival && (map.besideFire[n] ||
          arrival[n] - (walkedM[idx] + length * cellSizeM) / WALKING_PACE_M_MIN < SPARE_TIME_MIN)) continue;
      visit(n, length);
    }
  };

  // Leave out exits nobody can enter, or the search floods the whole map
  const open = new Set(targets.filter(i => map.cost[i] !== Infinity && !map.smoky[i] &&
    !(arrival && map.besideFire[i])));
  // With many targets (the map edge) working out the estimate costs more than it saves
  const goals = open.size <= 8 ? [...open].map(i => [i % width, Math.floor(i / width)]) : [];
  const atLeast = (idx) => {
    if (goals.length === 0) return 0;
    const x = idx % width;
    const y = (idx - x) / width;
    let least = Infinity;
    for (const [gx, gy] of goals) {
      const ax = Math.abs(gx - x);
      const ay = Math.abs(gy - y);
      least = Math.min(least, Math.max(ax, ay) + (Math.SQRT2 - 1) * Math.min(ax, ay));
    }
    return least * map.lowestCost * (1 - 1e-9);
  };

  if (map.smoky[startIdx]) {
    // Shortest walk out of the smoke, then on from every clean cell it reaches
    const smokeM = new Float64Array(total).fill(Infinity);
    const smokeCost = new Float64Array(total);
    const inSmoke = new MinHeap();
    const cleanCells = new Set();
    smokeM[startIdx] = 0;
    inSmoke.push(0, startIdx);
    while (inSmoke.size > 0) {
      const [, idx] = inSmoke.pop();
      if (visited[idx]) continue;
      visited[idx] = 1;
      openSteps(idx, true, (n, length) => {
        const m = smokeM[idx] + length * cellSizeM;
        const c = smokeCost[idx] + map.cost[n] * length * (map.smoky[n] ? HEAVY_SMOKE_FACTOR : 1);
        if (m > maxSmokeM) { tooFar = true; return; }
        if (map.smoky[n] ? m >= smokeM[n] : c >= dist[n]) return;
        prev[n] = idx;
        walkedM[n] = m;
        if (map.smoky[n]) {
          smokeM[n] = m;
          smokeCost[n] = c;
          inSmoke.push(m, n);
        } else {
          dist[n] = c;
          cleanCells.add(n);
        }
      });
    }
    for (const n of cleanCells) queue.push(dist[n] + atLeast(n), n);
    if (cleanCells.size > 0) tooFar = false;
  } else {
    dist[startIdx] = 0;
    queue.push(0, startIdx);
  }

  while (queue.size > 0 && open.size > 0) {
    const [, idx] = queue.pop();
    if (visited[idx]) continue;
    visited[idx] = 1;
    open.delete(idx);
    openSteps(idx, false, (n, length) => {
      const d = dist[idx] + map.cost[n] * length;
      if (d >= dist[n]) return;
      dist[n] = d;
      prev[n] = idx;
      walkedM[n] = walkedM[idx] + length * cellSizeM;
      queue.push(d + atLeast(n), n);
    });
  }
  return { dist, prev, tooFar };
}

/**
 * Read the route to one target out of a finished search.
 */
function readRoute(grid, map, search, startIdx, endIdx) {
  if (search.dist[endIdx] === Infinity) return null;
  const path = [];
  for (let i = endIdx; i !== -1; i = search.prev[i]) {
    path.push({ x: i % grid.width, y: Math.floor(i / grid.width) });
  }
  path.reverse();
  return {
    path,
    totalCost: search.dist[endIdx],
    found: true,
    distanceM: pathLengthM(path, grid.cellSizeM),
  };
}

/**
 * Dijkstra shortest-safe-path from one cell to one other cell.
 * Avoids active fire, heavy smoke past a first stretch, and unburnable terrain.
 *
 * @param {FireGrid} grid - Fire simulation grid
 * @param {Array<Array<Object>>} plume - AQI grid from plume model
 * @param {{x: number, y: number}} start - Start cell
 * @param {{x: number, y: number}} end - Destination cell
 * @param {Object} options - Cost options (see cellCost)
 * @returns {Object} { path: Array<{x,y}>, totalCost: number, found: boolean }
 */
export function dijkstraSafeRoute(grid, plume, start, end, options = {}) {
  const info = findEvacuationRoutes(grid, plume, start, { ...options, exits: [end] });
  if (!info.bestRoute) {
    return { path: [], totalCost: Infinity, found: false, reason: info.reason };
  }
  const { target, ...route } = info.bestRoute;
  return route;
}

// ---------------------------------------------------------------------------
// Route Safety Over Time
// ---------------------------------------------------------------------------

/**
 * Earliest time in minutes at which the fire could reach each cell, if the
 * wind and fuel stay as they are. Uses the spread rates, barriers and corner
 * rule of stepFire(). stepFire() lets fire enter any open neighbor within one
 * tick by chance, even against the wind, so each step here takes one tick at
 * most, and less where the computed rate of spread is faster than that. The
 * fire on the map can therefore arrive later than this but never sooner.
 *
 * @param {FireGrid} grid
 * @param {Object} fireParams - Same fire inputs as stepFire()
 * @returns {Float64Array} Minutes per cell: 0 if burning, Infinity if never
 */
export function fireArrivalMinutes(grid, fireParams) {
  const fb = computeFireBehavior(fireParams);
  const tickMinutes = fireParams.tickMinutes ?? 1;
  const minutes = new Float64Array(grid.width * grid.height).fill(Infinity);
  const queue = new MinHeap();
  const steps = NEIGHBOR_STEPS.map(step => ({
    ...step,
    ros: directionalRos(fb.headRosMMin, fb.lengthToBreadthRatio, step.az, fb.effectiveSpreadDirectionDeg),
  }));
  for (let i = 0; i < minutes.length; i++) {
    if (grid.cells[i] !== CELL_STATE.BURNING) continue;
    minutes[i] = 0;
    queue.push(0, i);
  }
  while (queue.size > 0) {
    const [now, idx] = queue.pop();
    if (now > minutes[idx]) continue;
    const x = idx % grid.width;
    const y = Math.floor(idx / grid.width);
    for (const step of steps) {
      const nx = x + step.dx;
      const ny = y + step.dy;
      if (grid.getState(nx, ny) !== CELL_STATE.UNBURNED) continue;
      if (grid.isBarrier(nx, ny) || grid.isCornerSealed(x, y, nx, ny)) continue;
      const rate = cellSpreadRate(grid, x, y, step, step.ros, 1);
      if (!(rate > 0)) continue;
      const nIdx = grid.index(nx, ny);
      const t = now + Math.min(tickMinutes, step.dist / rate);
      if (t < minutes[nIdx]) {
        minutes[nIdx] = t;
        queue.push(t, nIdx);
      }
    }
  }
  return minutes;
}

/**
 * Judge a route against the map as it is now and against the fire to come.
 *
 * blocked: it touches fire, passes beside a burning cell, starts with more
 *          than SMOKE_CAUTION_M of heavy smoke, meets heavy smoke anywhere
 *          else, or the fire could reach some part of it less than
 *          SPARE_TIME_MIN after a person walking the route is past.
 * caution: it starts in heavy smoke, crosses AQI above 100, is long or costly
 *          overall, or the fire could reach it within FIRE_MARGIN_MIN.
 * safe:    none of the above.
 *
 * @param {FireGrid} grid
 * @param {Array<Array<Object>>} plume
 * @param {Object} route - Result of dijkstraSafeRoute()
 * @param {Float64Array|null} arrival - Result of fireArrivalMinutes()
 * @param {Object} options - Cost options (see cellCost), or a ready routeMap
 * @returns {Object} status, worstAqi, smokeM (walk from the start to clean
 *   air, 0 if the start is clean), fireArrivalMin, spareMin (minutes
 *   a walker is ahead of the fire at the tightest point), cutOff, besideFire
 */
export function assessRoute(grid, plume, route, arrival = null, options = {}) {
  const map = options.routeMap || buildRouteMap(grid, plume, options);
  let closed = false;
  let besideFire = false;
  let spareMin = Infinity;
  let worstAqi = 0;
  let fireArrivalMin = Infinity;
  let walkedM = 0;
  let smokeM = 0;
  let inFirstSmoke = map.smoky[grid.index(route.path[0].x, route.path[0].y)] === 1;

  route.path.forEach((p, i) => {
    const prev = route.path[i - 1];
    const idx = grid.index(p.x, p.y);
    if (prev) {
      walkedM += Math.hypot(p.x - prev.x, p.y - prev.y) * grid.cellSizeM;
      if (inFirstSmoke) smokeM = walkedM;
      if (p.x !== prev.x && p.y !== prev.y &&
          isStepClosed(map, grid.index(p.x, prev.y), grid.index(prev.x, p.y), inFirstSmoke)) closed = true;
    }
    if (!map.smoky[idx]) inFirstSmoke = false;
    else if (!inFirstSmoke) closed = true;
    if (map.burning[idx]) closed = true;
    if (map.besideFire[idx]) besideFire = true;
    worstAqi = Math.max(worstAqi, plume?.[p.y]?.[p.x]?.aqi || 0);
    if (arrival) {
      fireArrivalMin = Math.min(fireArrivalMin, arrival[idx]);
      spareMin = Math.min(spareMin, arrival[idx] - walkedM / WALKING_PACE_M_MIN);
    }
  });
  if (inFirstSmoke || smokeM > MAX_SMOKE_WALK_M) closed = true; // never gets out of the smoke

  let status = 'safe';
  if (worstAqi > 100 || route.totalCost >= 50 || fireArrivalMin <= FIRE_MARGIN_MIN) status = 'caution';
  if (closed || besideFire || spareMin < SPARE_TIME_MIN || smokeM > SMOKE_CAUTION_M) status = 'blocked';
  return { status, worstAqi, smokeM, fireArrivalMin, spareMin, cutOff: spareMin <= 0, besideFire };
}

const STATUS_RANK = { safe: 0, caution: 1, blocked: 2 };

/**
 * Find evacuation routes from a zone to discrete road exit nodes, with one
 * search for all exits. When options.exits is provided (array of {x, y, name}),
 * only those named road exits are targeted and viableRouteCount counts
 * reachable exits, so route-loss risk genuinely discriminates (a single-exit
 * neighborhood whose exit is lost scores 0 viable routes). Without
 * options.exits, falls back to targeting all grid-edge cells (legacy behavior).
 *
 * With options.arrival every route is judged as well (route.safety) and the
 * best label comes first, the lowest cost second. If the route to any exit
 * is a hazard, a second search looks for ways that are not.
 *
 * @param {FireGrid} grid
 * @param {Array} plume
 * @param {{x: number, y: number}} start
 * @param {Object} options
 * @param {Array<{x: number, y: number, name?: string}>} [options.exits] - Discrete road exit nodes
 * @param {Float64Array} [options.arrival] - Result of fireArrivalMinutes()
 * @param {Object} [options.routeMap] - Result of buildRouteMap(), to share it
 * @returns {Object} { bestRoute, viableRouteCount, usableRouteCount, routes, reason }
 *   where usableRouteCount leaves out HAZARD routes and reason says why there is
 *   no route: start-fire, exits-in-smoke, smoke-too-long, cut-off
 */
export function findEvacuationRoutes(grid, plume, start, options = {}) {
  const { width, height } = grid;

  let targets;
  if (Array.isArray(options.exits) && options.exits.length > 0) {
    // Discrete road exit nodes defined per scenario
    targets = options.exits.map(e => ({ x: e.x, y: e.y, name: e.name || 'Road Exit' }));
  } else {
    // Legacy fallback: target all edge cells as potential evacuation endpoints
    targets = [];
    for (let x = 0; x < width; x++) {
      targets.push({ x, y: 0 });
      targets.push({ x, y: height - 1 });
    }
    for (let y = 1; y < height - 1; y++) {
      targets.push({ x: 0, y });
      targets.push({ x: width - 1, y });
    }
  }
  targets = targets.filter(t => grid.inBounds(t.x, t.y));

  const none = reason => ({ bestRoute: null, viableRouteCount: 0, usableRouteCount: 0, routes: [], reason });
  if (!grid.inBounds(start.x, start.y) || targets.length === 0) return none('cut-off');
  if (grid.getState(start.x, start.y) === CELL_STATE.BURNING) return none('start-fire');

  const map = options.routeMap || buildRouteMap(grid, plume, options);
  const { arrival } = options;
  const startIdx = grid.index(start.x, start.y);
  const targetIdx = targets.map(t => grid.index(t.x, t.y));

  const collect = (search) => targets.flatMap((target, i) => {
    const route = readRoute(grid, map, search, startIdx, targetIdx[i]);
    if (!route) return [];
    if (!arrival) return [{ target, ...route }];
    const safety = assessRoute(grid, plume, route, arrival, { routeMap: map });
    return [{ target, ...route, safety }];
  });
  const byBest = (a, b) =>
    (arrival ? STATUS_RANK[a.safety.status] - STATUS_RANK[b.safety.status] : 0) || a.totalCost - b.totalCost;

  const search = searchRoutes(grid, map, startIdx, targetIdx);
  let routes = collect(search).sort(byBest);
  if (routes.length === 0) {
    if (targetIdx.every(i => map.smoky[i])) return none('exits-in-smoke');
    return none(search.tooFar ? 'smoke-too-long' : 'cut-off');
  }

  // The cheapest way can be a HAZARD while a dearer one is not: look for ways
  // that keep clear of the fire and of any smoke walk over SMOKE_CAUTION_M
  const hazards = routes.filter(r => r.safety?.status === 'blocked');
  if (hazards.length > 0 && !map.besideFire[startIdx] && arrival[startIdx] >= SPARE_TIME_MIN) {
    const again = hazards.map(r => grid.index(r.target.x, r.target.y));
    const clear = collect(searchRoutes(grid, map, startIdx, again, arrival, SMOKE_CAUTION_M));
    routes = routes
      .map(r => {
        const other = clear.find(c => c.target === r.target);
        return other && byBest(other, r) < 0 ? other : r;
      })
      .sort(byBest);
  }

  return {
    bestRoute: routes[0],
    viableRouteCount: routes.length,
    usableRouteCount: routes.filter(r => r.safety?.status !== 'blocked').length,
    routes: routes.slice(0, 5), // Top 5 routes
  };
}

/**
 * Judge every community as the page shows it: distance to fire, smoke, routes
 * and urgency, most urgent first. Shared fire and smoke maps are built once.
 *
 * @param {FireGrid} grid
 * @param {Array} plume
 * @param {Array} zones - Scenario zones ({ type, x, y, name, populationDensity })
 * @param {Object} fire - Fire inputs with tickMinutes, for fireArrivalMinutes()
 * @param {Function} exitsFor - Returns the road exits a zone can use
 * @returns {Array} Zones with distanceToFireM, fireArrivalMin, aqi, routes and risk added
 */
export function assessZones(grid, plume, zones, fire, exitsFor) {
  const routeMap = buildRouteMap(grid, plume, { maxSafeAQI: 150 });
  const arrival = fireArrivalMinutes(grid, fire);

  return rankZonesByRisk(zones.map(z => {
    const distFire = distanceToNearestFire(grid, z.x, z.y);
    const aqi = plume?.[z.y]?.[z.x]?.aqi || 50;
    // Smoke above AQI 150 closes a cell (unified threshold across app and docs),
    // except on a short first stretch out of it.
    const routeInfo = findEvacuationRoutes(grid, plume, { x: z.x, y: z.y }, {
      exits: exitsFor(z),
      routeMap,
      arrival,
    });
    return {
      ...z,
      distanceToFireM: distFire === Infinity ? 99999 : distFire,
      aqi,
      fireArrivalMin: arrival[grid.index(z.x, z.y)],
      // Our own choice: a HAZARD route is shown, but its exit does not count
      safeRouteCount: routeInfo.usableRouteCount,
      routes: routeInfo.routes,
      noRouteReason: routeInfo.bestRoute ? null : noRouteText(routeInfo.reason, aqi),
    };
  }));
}

function noRouteText(reason, aqi) {
  const here = aqi > 150 ? `Heavy smoke here, AQI ${aqi}` : null;
  switch (reason) {
    case 'start-fire':
      return 'Fire is burning here';
    case 'exits-in-smoke':
      return here ? `${here}, and at every exit it can use` : 'Heavy smoke at every exit it can use';
    case 'smoke-too-long':
      return `${here}, and still above AQI 150 everywhere within a ${MAX_SMOKE_WALK_M} m walk`;
    default:
      return 'Fire, heavy smoke or water closes every way out';
  }
}

/**
 * Choose what to list: the best route of every community in the order given,
 * then for each shelter not yet covered the nearest community with a route to
 * it that is not a hazard, every community that has no route at all, and every
 * community whose routes are all hazardous.
 *
 * @param {Array} zones - Each with name, x, y, routes, noRouteReason
 * @param {Array<{x: number, y: number}>} shelters
 * @returns {{routes: Array, withoutRoute: Array<{zoneName: string, reason: string}>, onlyHazard: Array<{zoneName: string, reason: string}>}}
 */
export function listRoutes(zones, shelters = []) {
  const entry = (zone, route) => ({ ...route, zoneName: zone.name });
  const routes = zones.filter(z => z.routes.length > 0).map(z => entry(z, z.routes[0]));
  for (const shelter of shelters) {
    const leadsHere = r => r.target.x === shelter.x && r.target.y === shelter.y;
    const worthAdding = r => leadsHere(r) && r.safety.status !== 'blocked';
    if (routes.some(leadsHere)) continue;
    const [nearest] = zones
      .filter(z => z.routes.some(worthAdding))
      .sort((a, b) => Math.hypot(a.x - shelter.x, a.y - shelter.y) - Math.hypot(b.x - shelter.x, b.y - shelter.y));
    if (nearest) routes.push(entry(nearest, nearest.routes.find(worthAdding)));
  }
  return {
    routes,
    withoutRoute: zones
      .filter(z => z.routes.length === 0)
      .map(z => ({ zoneName: z.name, reason: z.noRouteReason })),
    onlyHazard: zones
      .filter(z => z.routes.length > 0 && z.routes.every(r => r.safety.status === 'blocked'))
      .map(z => ({ zoneName: z.name, reason: hazardText(z.routes) })),
  };
}

function hazardText([best, ...others]) {
  const { besideFire, cutOff, smokeM, spareMin, fireArrivalMin } = best.safety;
  const why = besideFire
    ? 'has fire beside it now'
    : cutOff
      ? `fire could cut off in ${formatMinutes(fireArrivalMin)}`
      : spareMin < SPARE_TIME_MIN
        ? `fire could reach less than ${SPARE_TIME_MIN} min after a walker has passed`
        : `starts with ${Math.round(smokeM)} m of heavy smoke`;
  return others.length === 0
    ? `Only a hazardous route, which ${why}`
    : `Only hazardous routes, the best of which ${why}`;
}

export function formatMinutes(min) {
  return min < 1 ? 'under 1 min' : `as little as ${Math.floor(min)} min`;
}

/**
 * Say when fire could reach a community, from the same estimate as the minutes
 * on the route cards (fireArrivalMinutes). A card can show less, because fire
 * may reach another part of the route first.
 */
export function describeArrival(name, min, burning) {
  if (!burning) return 'no fire is burning';
  if (min === 0) return `fire is burning at ${name}`;
  return Number.isFinite(min) ? `fire could reach ${name} in ${formatMinutes(min)}` : `fire has no path to ${name}`;
}

/**
 * Say in a few words what ways out a community has. Only routes that are not
 * a hazard count as open.
 */
export function describeRoutes(routes) {
  if (routes.length === 0) return 'no safe route';
  const open = routes.filter(r => r.safety.status !== 'blocked');
  if (open.length === 0) return routes.length === 1 ? 'only a hazardous route' : 'only hazardous routes';
  const text = open.length === 1 ? '1 route open now' : `${open.length} routes open now`;
  return open.some(r => r.safety.smokeM === 0) ? text : `${text}, starting in heavy smoke`;
}

/**
 * Compute distance from a point to the nearest burning cell.
 *
 * @param {FireGrid} grid
 * @param {number} x - Cell X
 * @param {number} y - Cell Y
 * @returns {number} Distance in meters (Infinity if no fire)
 */
export function distanceToNearestFire(grid, x, y) {
  let minDist = Infinity;
  for (let i = 0; i < grid.cells.length; i++) {
    if (grid.cells[i] !== CELL_STATE.BURNING) continue;
    const gx = i % grid.width;
    const gy = Math.floor(i / grid.width);
    const d = Math.sqrt((gx - x) ** 2 + (gy - y) ** 2) * grid.cellSizeM;
    if (d < minDist) minDist = d;
  }
  return minDist;
}
