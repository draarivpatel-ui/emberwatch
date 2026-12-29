/**
 * EmberWatch Cellular Automata Fire Perimeter Simulator
 * Deterministic 2D grid-based fire spread with wind/slope bias.
 * Pure JavaScript, zero external dependencies.
 */

import { computeFireBehavior, directionalRos, FUEL_MODELS } from './rothermel.js';

// Cell states
export const CELL_STATE = {
  UNBURNABLE: 0,   // Water, rock, bare ground - cannot burn
  UNBURNED: 1,     // Available fuel, not yet ignited
  BURNING: 2,      // Actively burning
  BURNED: 3,       // Already burned (spent fuel)
  FIREBREAK: 4,    // Human-constructed firebreak (cannot burn)
  RETARDANT: 5,    // Aerial retardant drop (temporary barrier)
};

// Cell size in meters (each grid cell represents this real-world distance)
export const DEFAULT_CELL_SIZE_M = 30;

/**
 * Fire simulation grid using cellular automata.
 * Each cell tracks its state, fuel load, elevation, and burn timer.
 */
export class FireGrid {
  /**
   * @param {number} width - Grid width in cells
   * @param {number} height - Grid height in cells
   * @param {number} cellSizeM - Real-world meters per cell
   */
  constructor(width, height, cellSizeM = DEFAULT_CELL_SIZE_M) {
    this.width = width;
    this.height = height;
    this.cellSizeM = cellSizeM;
    this.cells = new Uint8Array(width * height);
    this.fuelLoad = new Float32Array(width * height); // 0-1 multiplier
    this.elevation = new Float32Array(width * height); // meters above sea level
    this.burnTimer = new Uint16Array(width * height);  // ticks remaining for burning cells
    this.ignitionTick = new Int32Array(width * height).fill(-1);
    this.tick = 0;

    // Initialize all cells as burnable unburned fuel
    this.cells.fill(CELL_STATE.UNBURNED);
    this.fuelLoad.fill(1.0);
  }

  index(x, y) {
    return y * this.width + x;
  }

  inBounds(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  getState(x, y) {
    if (!this.inBounds(x, y)) return CELL_STATE.UNBURNABLE;
    return this.cells[this.index(x, y)];
  }

  setState(x, y, state) {
    if (!this.inBounds(x, y)) return;
    this.cells[this.index(x, y)] = state;
  }

  getFuelLoad(x, y) {
    if (!this.inBounds(x, y)) return 0;
    return this.fuelLoad[this.index(x, y)];
  }

  setFuelLoad(x, y, load) {
    if (!this.inBounds(x, y)) return;
    this.fuelLoad[this.index(x, y)] = Math.max(0, Math.min(1, load));
  }

  getElevation(x, y) {
    if (!this.inBounds(x, y)) return 0;
    return this.elevation[this.index(x, y)];
  }

  setElevation(x, y, elev) {
    if (!this.inBounds(x, y)) return;
    this.elevation[this.index(x, y)] = elev;
  }

  /**
   * True if fire can never enter this cell: water, rock, firebreak,
   * retardant, ground without fuel, or anything off the map.
   */
  isBarrier(x, y) {
    if (!this.inBounds(x, y)) return true;
    const idx = this.index(x, y);
    const s = this.cells[idx];
    return s === CELL_STATE.UNBURNABLE || s === CELL_STATE.FIREBREAK ||
      s === CELL_STATE.RETARDANT || this.fuelLoad[idx] <= 0;
  }

  /**
   * True if a diagonal step between two cells is sealed because both cells
   * beside the shared corner are barriers. A slanted line is a staircase of
   * cells that touch only at corners, so without this rule fire would pass
   * through every step of it. Straight steps are never sealed.
   */
  isCornerSealed(x0, y0, x1, y1) {
    return x0 !== x1 && y0 !== y1 && this.isBarrier(x1, y0) && this.isBarrier(x0, y1);
  }

  /**
   * Set a rectangular region to a specific state.
   */
  fillRect(x0, y0, x1, y1, state) {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
        this.setState(x, y, state);
      }
    }
  }

  /**
   * Draw a line of cells (Bresenham) with a given state.
   * Used for firebreaks and retardant lines. The cells of a slanted line
   * touch at corners; isCornerSealed() is what makes such a line hold.
   */
  drawLine(x0, y0, x1, y1, state) {
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let x = x0;
    let y = y0;

    while (true) {
      this.setState(x, y, state);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
    }
  }

  /**
   * Ignite a cell (set to BURNING).
   */
  ignite(x, y, burnDurationTicks = 5) {
    if (!this.inBounds(x, y)) return false;
    const idx = this.index(x, y);
    const state = this.cells[idx];
    if (state !== CELL_STATE.UNBURNED) return false;
    if (this.fuelLoad[idx] <= 0) return false;
    this.cells[idx] = CELL_STATE.BURNING;
    this.burnTimer[idx] = burnDurationTicks;
    this.ignitionTick[idx] = this.tick;
    return true;
  }

  /**
   * Count cells by state.
   */
  countStates() {
    const counts = {
      unburnable: 0,
      unburned: 0,
      burning: 0,
      burned: 0,
      firebreak: 0,
      retardant: 0,
    };
    for (let i = 0; i < this.cells.length; i++) {
      switch (this.cells[i]) {
        case CELL_STATE.UNBURNABLE: counts.unburnable++; break;
        case CELL_STATE.UNBURNED: counts.unburned++; break;
        case CELL_STATE.BURNING: counts.burning++; break;
        case CELL_STATE.BURNED: counts.burned++; break;
        case CELL_STATE.FIREBREAK: counts.firebreak++; break;
        case CELL_STATE.RETARDANT: counts.retardant++; break;
      }
    }
    return counts;
  }

  /**
   * Get burned area in hectares.
   */
  burnedAreaHectares() {
    const cellAreaM2 = this.cellSizeM * this.cellSizeM;
    let burnedCells = 0;
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === CELL_STATE.BURNED || this.cells[i] === CELL_STATE.BURNING) {
        burnedCells++;
      }
    }
    return (burnedCells * cellAreaM2) / 10000;
  }

  /**
   * Get total burnable area in hectares.
   */
  totalBurnableHectares() {
    const cellAreaM2 = this.cellSizeM * this.cellSizeM;
    let burnable = 0;
    for (let i = 0; i < this.cells.length; i++) {
      const s = this.cells[i];
      if (s === CELL_STATE.UNBURNED || s === CELL_STATE.BURNING || s === CELL_STATE.BURNED) {
        burnable++;
      }
    }
    return (burnable * cellAreaM2) / 10000;
  }

  /**
   * Compute containment percentage (fireline held / total perimeter).
   * Only UNBURNABLE, FIREBREAK, RETARDANT, and out-of-bounds count as
   * containment lines. BURNED cells do NOT count: spent fuel can re-ignite
   * from adjacent burning cells and does not represent a held fireline.
   * A diagonal edge sealed by barriers on both sides is held as well.
   */
  containmentPercent() {
    let perimeterCells = 0;
    let containedEdges = 0;

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.getState(x, y) !== CELL_STATE.BURNING) continue;
        // Check 8 neighbors
        const neighbors = [
          [x - 1, y - 1], [x, y - 1], [x + 1, y - 1],
          [x - 1, y],                      [x + 1, y],
          [x - 1, y + 1], [x, y + 1], [x + 1, y + 1],
        ];
        for (const [nx, ny] of neighbors) {
          perimeterCells++;
          const ns = this.getState(nx, ny);
          if (ns === CELL_STATE.UNBURNABLE || ns === CELL_STATE.FIREBREAK ||
              ns === CELL_STATE.RETARDANT ||
              !this.inBounds(nx, ny) || this.isCornerSealed(x, y, nx, ny)) {
            containedEdges++;
          }
        }
      }
    }

    if (perimeterCells === 0) return 100;
    return (containedEdges / perimeterCells) * 100;
  }

  /**
   * Clone the grid (deep copy).
   */
  clone() {
    const g = new FireGrid(this.width, this.height, this.cellSizeM);
    g.cells.set(this.cells);
    g.fuelLoad.set(this.fuelLoad);
    g.elevation.set(this.elevation);
    g.burnTimer.set(this.burnTimer);
    g.ignitionTick.set(this.ignitionTick);
    g.tick = this.tick;
    return g;
  }
}

// ---------------------------------------------------------------------------
// Cellular Automata Fire Spread Step
// ---------------------------------------------------------------------------

/**
 * Compute the slope between two adjacent cells.
 * Returns slope in degrees (positive = uphill in direction of spread).
 */
function cellSlope(grid, x0, y0, x1, y1) {
  const e0 = grid.getElevation(x0, y0);
  const e1 = grid.getElevation(x1, y1);
  const distM = grid.cellSizeM * Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2);
  if (distM === 0) return 0;
  const rise = e1 - e0;
  const slopeRad = Math.atan(rise / distM);
  return slopeRad * 180 / Math.PI;
}

/** The 8 neighbor steps: offset, length in cells, compass azimuth. */
export const NEIGHBOR_STEPS = [
  { dx: -1, dy: -1, dist: Math.SQRT2, az: 315 },
  { dx:  0, dy: -1, dist: 1,          az: 0   },
  { dx:  1, dy: -1, dist: Math.SQRT2, az: 45  },
  { dx: -1, dy:  0, dist: 1,          az: 270 },
  { dx:  1, dy:  0, dist: 1,          az: 90  },
  { dx: -1, dy:  1, dist: Math.SQRT2, az: 225 },
  { dx:  0, dy:  1, dist: 1,          az: 180 },
  { dx:  1, dy:  1, dist: Math.SQRT2, az: 135 },
];

/**
 * Rate of spread in cells per tick from one cell to a neighbor: directional
 * Rothermel rate, faster uphill, scaled by the fuel in the target cell.
 * dirRos is directionalRos() for the azimuth of the step, in m/min.
 */
export function cellSpreadRate(grid, x, y, step, dirRos, tickMinutes) {
  const nx = x + step.dx;
  const ny = y + step.dy;
  const dirRosCellsPerTick = (dirRos * tickMinutes) / grid.cellSizeM;
  const slope = cellSlope(grid, x, y, nx, ny);
  const slopeMultiplier = 1 + Math.max(0, slope) * 0.05; // uphill accelerates
  return dirRosCellsPerTick * slopeMultiplier * grid.fuelLoad[grid.index(nx, ny)];
}

/**
 * Advance the fire simulation by one tick.
 * Uses Rothermel ROS with directional ellipse and probabilistic ignition.
 *
 * @param {FireGrid} grid - The fire grid
 * @param {Object} params - Fire behavior parameters
 * @param {number} params.tickMinutes - Real minutes per simulation tick
 * @param {number} params.slopeDeg - Terrain slope in degrees (0-60), wired from the UI slope slider
 * @param {number} params.slopeAspectDeg - Direction the slope faces (downhill), 0-360
 * @param {Function} params.random - Deterministic PRNG function returning [0,1)
 * @returns {Object} Step statistics
 */
export function stepFire(grid, params) {
  const {
    fuelModelId = 'CHAPARRAL_BRUSH',
    windSpeedMph = 10,
    windDirectionDeg = 270,
    slopeDeg = 0,
    slopeAspectDeg = 180,
    deadFuelMoisture = 0.08,
    tickMinutes = 1,
    random = null,
    burnDurationTicks = 5,
  } = params;

  // Deterministic fallback PRNG (fixed seed) when no PRNG is supplied.
  // Never uses unseeded randomness: all fire evolution must be reproducible.
  const rand = random || getDefaultPRNG();

  const fb = computeFireBehavior({
    fuelModelId,
    windSpeedMph,
    windDirectionDeg,
    slopeDeg,
    slopeAspectDeg,
    deadFuelMoisture,
  });

  // Directional rate of spread for each of the 8 neighbor steps
  const steps = NEIGHBOR_STEPS.map(step => ({
    ...step,
    ros: directionalRos(fb.headRosMMin, fb.lengthToBreadthRatio, step.az, fb.effectiveSpreadDirectionDeg),
  }));

  const newIgnitions = [];
  const stillBurning = [];

  // First pass: process currently burning cells
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const idx = grid.index(x, y);
      if (grid.cells[idx] !== CELL_STATE.BURNING) continue;

      // Decrement burn timer
      grid.burnTimer[idx]--;
      if (grid.burnTimer[idx] <= 0) {
        grid.cells[idx] = CELL_STATE.BURNED;
        continue;
      }
      stillBurning.push([x, y]);

      // Attempt to spread to 8 neighbors
      for (const n of steps) {
        const nx = x + n.dx;
        const ny = y + n.dy;
        if (!grid.inBounds(nx, ny)) continue;

        const nIdx = grid.index(nx, ny);
        const nState = grid.cells[nIdx];

        // Can only ignite UNBURNED cells with fuel
        if (nState !== CELL_STATE.UNBURNED) continue;
        if (grid.fuelLoad[nIdx] <= 0) continue;

        // Fire cannot squeeze between two barrier cells that touch at a corner
        if (grid.isCornerSealed(x, y, nx, ny)) continue;

        // Effective spread rate to this cell
        const effectiveRos = cellSpreadRate(grid, x, y, n, n.ros, tickMinutes);

        // Probability of ignition this tick = effective ROS (capped at 1)
        // This is deterministic given the PRNG
        const ignProb = Math.min(1, effectiveRos / n.dist);

        if (rand() < ignProb) {
          newIgnitions.push([nx, ny]);
        }
      }
    }
  }

  // Second pass: apply new ignitions
  for (const [x, y] of newIgnitions) {
    grid.ignite(x, y, burnDurationTicks);
  }

  grid.tick++;

  const counts = grid.countStates();
  return {
    tick: grid.tick,
    newIgnitions: newIgnitions.length,
    stillBurning: stillBurning.length + newIgnitions.length,
    burned: counts.burned,
    burning: counts.burning,
    unburned: counts.unburned,
    burnedAreaHa: grid.burnedAreaHectares(),
    containmentPct: grid.containmentPercent(),
  };
}

/**
 * Run the fire simulation for a specified number of ticks.
 *
 * @param {FireGrid} grid
 * @param {Object} params
 * @param {number} numTicks
 * @param {Function} onTick - Optional callback after each tick
 * @returns {Array} Array of step statistics
 */
export function runFire(grid, params, numTicks, onTick = null) {
  const history = [];
  for (let i = 0; i < numTicks; i++) {
    const stats = stepFire(grid, params);
    history.push(stats);
    if (onTick) onTick(stats, grid);
    // Early stop if no more burning cells
    if (stats.burning === 0 && stats.newIgnitions === 0) break;
  }
  return history;
}

/**
 * Create a deterministic PRNG (mulberry32).
 * Same seed always produces same sequence.
 */
export function createPRNG(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Module-level default PRNG (fixed seed) used only when stepFire is called
// without an explicit PRNG. Deterministic across runs; callers that need
// independent streams should pass their own createPRNG(seed) instance.
let defaultPRNG = null;
function getDefaultPRNG() {
  if (!defaultPRNG) defaultPRNG = createPRNG(0x5EED1234);
  return defaultPRNG;
}
