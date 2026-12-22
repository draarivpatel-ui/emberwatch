/**
 * EmberWatch Evacuation Priority Classifier & Safe Routing Engine
 * Deterministic multi-feature risk model with explainable weights.
 * Dijkstra shortest-safe-path routing avoiding fire/smoke cells.
 * Pure JavaScript, zero external dependencies.
 */

import { aqiSeverityLevel } from './plume.js';
import { CELL_STATE } from './cellular.js';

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
// Explainable feature weights for evacuation priority scoring.
// ---------------------------------------------------------------------------

export const RISK_FEATURE_WEIGHTS = {
  // Proximity to active fire (0-1, closer = higher risk)
  fireProximity: { weight: 0.30, label: 'Fire Proximity', description: 'Distance to nearest active fire cell' },
  // Smoke / AQI severity at zone location (0-5 normalized to 0-1)
  smokeSeverity: { weight: 0.25, label: 'Smoke Severity', description: 'PM2.5 AQI level at zone centroid' },
  // Inherent vulnerability of zone type (0-1)
  zoneVulnerability: { weight: 0.20, label: 'Zone Vulnerability', description: 'Base vulnerability of facility type' },
  // Evacuation route availability (0-1, fewer routes = higher risk)
  routeAvailability: { weight: 0.15, label: 'Route Availability', description: 'Number of safe egress routes' },
  // Population density factor (0-1)
  populationDensity: { weight: 0.10, label: 'Population Density', description: 'Relative population in zone' },
};

/**
 * Compute evacuation priority risk score for a vulnerable zone.
 * Returns a score 0-100 with explainable feature breakdown.
 *
 * @param {Object} params
 * @param {string} params.zoneType - One of ZONE_TYPES keys
 * @param {number} params.distanceToFireM - Distance to nearest active fire (meters)
 * @param {number} params.aqi - PM2.5 AQI at zone location
 * @param {number} params.safeRouteCount - Number of safe evacuation routes available
 * @param {number} params.populationDensity - Relative population density (0-1)
 * @param {number} params.maxFireDistanceM - Distance at which fire proximity risk = 0 (default 5000m)
 * @returns {Object} Risk score and feature breakdown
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

  // Feature 2: Smoke severity (AQI normalized to 0-1, 0-500 AQI range)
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

  // Weighted sum
  const w = RISK_FEATURE_WEIGHTS;
  const rawScore =
    fireProx * w.fireProximity.weight +
    smokeSev * w.smokeSeverity.weight +
    zoneVuln * w.zoneVulnerability.weight +
    routeRisk * w.routeAvailability.weight +
    popDensity * w.populationDensity.weight;

  // Scale to 0-100
  const score = Math.round(rawScore * 100);

  // Priority classification
  let priority;
  if (score >= 70) priority = 'IMMEDIATE';
  else if (score >= 50) priority = 'HIGH';
  else if (score >= 30) priority = 'ELEVATED';
  else if (score >= 15) priority = 'MODERATE';
  else priority = 'LOW';

  return {
    score,
    priority,
    zoneType,
    zoneName: zone.name,
    features: {
      fireProximity: { value: fireProx, weight: w.fireProximity.weight, contribution: fireProx * w.fireProximity.weight, label: w.fireProximity.label },
      smokeSeverity: { value: smokeSev, weight: w.smokeSeverity.weight, contribution: smokeSev * w.smokeSeverity.weight, label: w.smokeSeverity.label },
      zoneVulnerability: { value: zoneVuln, weight: w.zoneVulnerability.weight, contribution: zoneVuln * w.zoneVulnerability.weight, label: w.zoneVulnerability.label },
      routeAvailability: { value: routeRisk, weight: w.routeAvailability.weight, contribution: routeRisk * w.routeAvailability.weight, label: w.routeAvailability.label },
      populationDensity: { value: popDensity, weight: w.populationDensity.weight, contribution: popDensity * w.populationDensity.weight, label: w.populationDensity.label },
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
 * @param {number} options.fireCost - Cost multiplier for burning cells (default 1000)
 * @param {number} options.smokeCost - Cost multiplier per AQI severity level (default 5)
 * @param {number} options.baseCost - Base movement cost (default 1)
 * @returns {number} Movement cost (Infinity = impassable)
 */
export function cellCost(grid, plume, x, y, options = {}) {
  const {
    fireCost = 10000,
    smokeCost = 5,
    baseCost = 1,
    maxSafeAQI = 150,
  } = options;

  if (!grid.inBounds(x, y)) return Infinity;

  const state = grid.getState(x, y);

  // Impassable: actively burning, firebreak (unless it's a road), unburnable terrain
  if (state === CELL_STATE.BURNING) return Infinity;
  if (state === CELL_STATE.UNBURNABLE) return Infinity;

  // Firebreak cells are passable but at higher cost (they represent cleared areas)
  if (state === CELL_STATE.FIREBREAK) return baseCost * 2;

  // Recently burned cells are passable but hazardous
  if (state === CELL_STATE.BURNED) return baseCost * 3;

  // Smoke cost from plume grid
  let smokePenalty = 0;
  if (plume && plume[y] && plume[y][x]) {
    const cellAqi = plume[y][x].aqi || 0;
    if (cellAqi > maxSafeAQI) return Infinity; // Too hazardous to traverse
    const severity = aqiSeverityLevel(cellAqi);
    smokePenalty = severity * smokeCost;
  }

  return baseCost + smokePenalty;
}

/**
 * Dijkstra shortest-safe-path algorithm on the fire grid.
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

  dist[startIdx] = 0;

  // Simple priority queue using array (sufficient for grid sizes used here)
  // For larger grids, a binary heap would be more efficient
  const queue = [[0, startIdx]]; // [distance, cellIndex]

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

  while (queue.length > 0) {
    // Extract minimum distance node (linear scan - fine for grid sizes here)
    let minIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i][0] < queue[minIdx][0]) minIdx = i;
    }
    const [currentDist, currentIdx] = queue.splice(minIdx, 1)[0];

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

      const newDist = currentDist + moveCost * dir.cost;
      if (newDist < dist[nIdx]) {
        dist[nIdx] = newDist;
        prev[nIdx] = currentIdx;
        queue.push([newDist, nIdx]);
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
    distanceM: (path.length - 1) * grid.cellSizeM,
  };
}

/**
 * Find all safe evacuation routes from a zone to any edge of the grid.
 * Returns the best route and count of viable routes.
 *
 * @param {FireGrid} grid
 * @param {Array} plume
 * @param {{x: number, y: number}} start
 * @param {Object} options
 * @returns {Object} { bestRoute, viableRouteCount, routes }
 */
export function findEvacuationRoutes(grid, plume, start, options = {}) {
  const { width, height } = grid;
  const routes = [];

  // Target all edge cells as potential evacuation endpoints
  const targets = [];
  for (let x = 0; x < width; x++) {
    targets.push({ x, y: 0 });
    targets.push({ x, y: height - 1 });
  }
  for (let y = 1; y < height - 1; y++) {
    targets.push({ x: 0, y });
    targets.push({ x: width - 1, y });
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
