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
import { computeFireBehavior } from './rothermel.js';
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
 * @param {number} params.safeRouteCount - Number of safe evacuation routes available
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
    .map(z => ({ ...z, risk: computeEvacuationRisk(z) }))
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
 * True if a diagonal step is closed to people: it would brush the corner of a
 * burning cell, or squeeze between two closed cells that touch at a corner.
 */
function isStepClosed(grid, plume, x0, y0, x1, y1, options) {
  if (x0 === x1 || y0 === y1) return false;
  if (grid.getState(x1, y0) === CELL_STATE.BURNING ||
      grid.getState(x0, y1) === CELL_STATE.BURNING) return true;
  return cellCost(grid, plume, x1, y0, options) === Infinity &&
    cellCost(grid, plume, x0, y1, options) === Infinity;
}

/**
 * Binary min-heap priority queue for Dijkstra's algorithm.
 * Provides O(log n) insert and extract-min operations, giving overall
 * O((V + E) log V) Dijkstra complexity.
 */
class MinHeap {
  constructor() {
    this.heap = []; // array of [priority, value]
  }

  get size() {
    return this.heap.length;
  }

  push(priority, value) {
    this.heap.push([priority, value]);
    this._bubbleUp(this.heap.length - 1);
  }

  pop() {
    if (this.heap.length === 0) return null;
    const top = this.heap[0];
    const last = this.heap.pop();
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this._bubbleDown(0);
    }
    return top;
  }

  _bubbleUp(idx) {
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.heap[parent][0] <= this.heap[idx][0]) break;
      [this.heap[parent], this.heap[idx]] = [this.heap[idx], this.heap[parent]];
      idx = parent;
    }
  }

  _bubbleDown(idx) {
    const n = this.heap.length;
    while (true) {
      const left = 2 * idx + 1;
      const right = 2 * idx + 2;
      let smallest = idx;
      if (left < n && this.heap[left][0] < this.heap[smallest][0]) smallest = left;
      if (right < n && this.heap[right][0] < this.heap[smallest][0]) smallest = right;
      if (smallest === idx) break;
      [this.heap[idx], this.heap[smallest]] = [this.heap[smallest], this.heap[idx]];
      idx = smallest;
    }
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

/**
 * Dijkstra shortest-safe-path algorithm on the fire grid.
 * Uses a binary min-heap priority queue for O((V + E) log V) complexity.
 * Avoids active fire, excessive smoke, and unburnable terrain.
 *
 * @param {FireGrid} grid - Fire simulation grid
 * @param {Array<Array<Object>>} plume - AQI grid from plume model
 * @param {{x: number, y: number}} start - Start cell
 * @param {{x: number, y: number}} end - Destination cell
 * @param {Object} options - Cost options (see cellCost)
 * @returns {Object} { path: Array<{x,y}>, totalCost: number, found: boolean }
 */
export function dijkstraSafeRoute(grid, plume, start, end, options = {}) {
  const { width, height } = grid;
  const totalCells = width * height;

  // Distance array and previous-cell tracking
  const dist = new Float64Array(totalCells).fill(Infinity);
  const prev = new Int32Array(totalCells).fill(-1);
  const visited = new Uint8Array(totalCells);

  const startIdx = grid.index(start.x, start.y);
  const endIdx = grid.index(end.x, end.y);

  // Verify start and end are valid
  if (!grid.inBounds(start.x, start.y) || !grid.inBounds(end.x, end.y)) {
    return { path: [], totalCost: Infinity, found: false };
  }

  // A route is not safe if people begin it in fire or in smoke over the limit.
  // A start on water or rock is allowed: people there can still walk off it.
  const startAqi = plume?.[start.y]?.[start.x]?.aqi || 0;
  if (grid.getState(start.x, start.y) === CELL_STATE.BURNING) {
    return { path: [], totalCost: Infinity, found: false, reason: 'start-fire' };
  }
  if (startAqi > (options.maxSafeAQI ?? 150)) {
    return { path: [], totalCost: Infinity, found: false, reason: 'start-smoke' };
  }

  dist[startIdx] = 0;

  // Binary min-heap priority queue: O(log n) insert and extract-min
  const queue = new MinHeap();
  queue.push(0, startIdx);

  // 8-directional movement
  const directions = [
    { dx: -1, dy: -1, cost: Math.SQRT2 },
    { dx:  0, dy: -1, cost: 1 },
    { dx:  1, dy: -1, cost: Math.SQRT2 },
    { dx: -1, dy:  0, cost: 1 },
    { dx:  1, dy:  0, cost: 1 },
    { dx: -1, dy:  1, cost: Math.SQRT2 },
    { dx:  0, dy:  1, cost: 1 },
    { dx:  1, dy:  1, cost: Math.SQRT2 },
  ];

  while (queue.size > 0) {
    const entry = queue.pop();
    if (!entry) break;
    const [currentDist, currentIdx] = entry;

    if (visited[currentIdx]) continue;
    visited[currentIdx] = 1;

    if (currentIdx === endIdx) break;

    const cx = currentIdx % width;
    const cy = Math.floor(currentIdx / width);

    for (const dir of directions) {
      const nx = cx + dir.dx;
      const ny = cy + dir.dy;
      if (!grid.inBounds(nx, ny)) continue;

      const nIdx = grid.index(nx, ny);
      if (visited[nIdx]) continue;

      const moveCost = cellCost(grid, plume, nx, ny, options);
      if (moveCost === Infinity) continue;
      if (isStepClosed(grid, plume, cx, cy, nx, ny, options)) continue;

      const newDist = currentDist + moveCost * dir.cost;
      if (newDist < dist[nIdx]) {
        dist[nIdx] = newDist;
        prev[nIdx] = currentIdx;
        queue.push(newDist, nIdx);
      }
    }
  }

  // Reconstruct path
  if (dist[endIdx] === Infinity) {
    return { path: [], totalCost: Infinity, found: false };
  }

  const path = [];
  let current = endIdx;
  while (current !== -1) {
    const x = current % width;
    const y = Math.floor(current / width);
    path.unshift({ x, y });
    current = prev[current];
  }

  return {
    path,
    totalCost: dist[endIdx],
    found: true,
    distanceM: pathLengthM(path, grid.cellSizeM),
  };
}

// ---------------------------------------------------------------------------
// Route Safety Over Time
// ---------------------------------------------------------------------------

/** Assumed walking pace of people on a route, in meters per minute (4.8 km/h). */
export const WALKING_PACE_M_MIN = 80;

/** A route the fire could reach within this many minutes is never called safe. */
export const FIRE_MARGIN_MIN = 30;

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
    for (const step of NEIGHBOR_STEPS) {
      const nx = x + step.dx;
      const ny = y + step.dy;
      if (grid.getState(nx, ny) !== CELL_STATE.UNBURNED) continue;
      if (grid.isBarrier(nx, ny) || grid.isCornerSealed(x, y, nx, ny)) continue;
      const rate = cellSpreadRate(grid, x, y, step, fb, 1);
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
 * blocked: it touches fire or smoke over the limit, passes beside a burning
 *          cell, or the fire could reach some part of it before a person
 *          walking the route is past. Very costly routes count as well.
 * caution: it crosses AQI above 100, is costly overall, or the fire could
 *          reach it within FIRE_MARGIN_MIN.
 * safe:    none of the above.
 *
 * @param {FireGrid} grid
 * @param {Array<Array<Object>>} plume
 * @param {Object} route - Result of dijkstraSafeRoute()
 * @param {Float64Array|null} arrival - Result of fireArrivalMinutes()
 * @param {Object} options - Cost options (see cellCost)
 * @returns {{status: string, worstAqi: number, fireArrivalMin: number, cutOff: boolean, besideFire: boolean}}
 */
export function assessRoute(grid, plume, route, arrival = null, options = {}) {
  let closed = false;
  let besideFire = false;
  let cutOff = false;
  let worstAqi = 0;
  let fireArrivalMin = Infinity;
  let walkedM = 0;

  route.path.forEach((p, i) => {
    const prev = route.path[i - 1];
    if (prev) walkedM += Math.hypot(p.x - prev.x, p.y - prev.y) * grid.cellSizeM;
    const aqi = plume?.[p.y]?.[p.x]?.aqi || 0;
    worstAqi = Math.max(worstAqi, aqi);
    if (grid.getState(p.x, p.y) === CELL_STATE.BURNING) closed = true;
    if (aqi > (options.maxSafeAQI ?? 150)) closed = true;
    if (prev && isStepClosed(grid, plume, prev.x, prev.y, p.x, p.y, options)) closed = true;
    if (NEIGHBOR_STEPS.some(s => grid.getState(p.x + s.dx, p.y + s.dy) === CELL_STATE.BURNING)) {
      besideFire = true;
    }
    if (arrival) {
      const fireMin = arrival[grid.index(p.x, p.y)];
      fireArrivalMin = Math.min(fireArrivalMin, fireMin);
      if (fireMin <= walkedM / WALKING_PACE_M_MIN) cutOff = true;
    }
  });

  let status = 'safe';
  if (worstAqi > 100 || route.totalCost >= 50 || fireArrivalMin <= FIRE_MARGIN_MIN) status = 'caution';
  if (closed || besideFire || cutOff || route.totalCost >= 200) status = 'blocked';
  return { status, worstAqi, fireArrivalMin, cutOff, besideFire };
}

/**
 * Find safe evacuation routes from a zone to discrete road exit nodes.
 * When options.exits is provided (array of {x, y, name}), only those named
 * road exits are targeted and viableRouteCount counts reachable exits, so
 * route-loss risk genuinely discriminates (a single-exit neighborhood served
 * by one threatened exit scores 0 viable routes). Without options.exits,
 * falls back to targeting all grid-edge cells (legacy behavior).
 *
 * @param {FireGrid} grid
 * @param {Array} plume
 * @param {{x: number, y: number}} start
 * @param {Object} options
 * @param {Array<{x: number, y: number, name?: string}>} [options.exits] - Discrete road exit nodes
 * @returns {Object} { bestRoute, viableRouteCount, routes }
 */
export function findEvacuationRoutes(grid, plume, start, options = {}) {
  const { width, height } = grid;
  const routes = [];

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

  for (const target of targets) {
    const result = dijkstraSafeRoute(grid, plume, start, target, options);
    if (result.found) {
      routes.push({ target, ...result });
    }
  }

  // Sort by total cost (best first)
  routes.sort((a, b) => a.totalCost - b.totalCost);

  return {
    bestRoute: routes.length > 0 ? routes[0] : null,
    viableRouteCount: routes.length,
    routes: routes.slice(0, 5), // Top 5 routes
  };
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
  for (let gy = 0; gy < grid.height; gy++) {
    for (let gx = 0; gx < grid.width; gx++) {
      if (grid.getState(gx, gy) === CELL_STATE.BURNING) {
        const d = Math.sqrt((gx - x) ** 2 + (gy - y) ** 2) * grid.cellSizeM;
        if (d < minDist) minDist = d;
      }
    }
  }
  return minDist;
}
