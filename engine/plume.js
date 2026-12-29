/**
 * EmberWatch Gaussian Smoke Plume & PM2.5 / AQI Engine
 * Deterministic Gaussian dispersion model with US EPA AQI breakpoints.
 * Pure JavaScript, zero external dependencies.
 */

// ---------------------------------------------------------------------------
// US EPA PM2.5 AQI Breakpoints (2024 standard)
// Concentration in ug/m^3. Bounds are CONTINUOUS: each category's cLow equals
// the previous category's cHigh, so no concentration value ever falls into a
// gap between breakpoints (e.g. 35.45 ug/m^3 correctly maps to the USG band
// instead of falling through to AQI 0). Boundary values belong to the lower
// category, matching EPA truncation convention.
// ---------------------------------------------------------------------------

export const PM25_AQI_BREAKPOINTS = [
  { cLow: 0.0,   cHigh: 9.0,   aqiLow: 0,   aqiHigh: 50,  category: 'Good' },
  { cLow: 9.0,   cHigh: 35.4,  aqiLow: 51,  aqiHigh: 100, category: 'Moderate' },
  { cLow: 35.4,  cHigh: 55.4,  aqiLow: 101, aqiHigh: 150, category: 'Unhealthy for Sensitive Groups' },
  { cLow: 55.4,  cHigh: 125.4, aqiLow: 151, aqiHigh: 200, category: 'Unhealthy' },
  { cLow: 125.4, cHigh: 225.4, aqiLow: 201, aqiHigh: 300, category: 'Very Unhealthy' },
  { cLow: 225.4, cHigh: 325.4, aqiLow: 301, aqiHigh: 500, category: 'Hazardous' },
];

/**
 * Convert PM2.5 concentration (ug/m^3) to US EPA AQI value.
 * Uses linear interpolation within breakpoints. Breakpoint bounds are
 * continuous (no gaps); a value exactly on a shared boundary is assigned
 * to the lower category.
 *
 * @param {number} concentration - PM2.5 in ug/m^3
 * @returns {Object} { aqi, category, breakpoint }
 */
export function pm25ToAQI(concentration) {
  const c = Math.max(0, concentration);

  // Above the highest breakpoint
  if (c > 325.4) {
    // Extrapolate beyond 500 AQI
    const aqi = Math.min(500, 301 + (c - 225.4) / (325.4 - 225.4) * (500 - 301));
    return { aqi: Math.round(aqi), category: 'Hazardous', breakpoint: PM25_AQI_BREAKPOINTS[5] };
  }

  for (const bp of PM25_AQI_BREAKPOINTS) {
    if (c <= bp.cHigh) {
      const aqi = bp.aqiLow + (c - bp.cLow) / (bp.cHigh - bp.cLow) * (bp.aqiHigh - bp.aqiLow);
      return { aqi: Math.round(aqi), category: bp.category, breakpoint: bp };
    }
  }

  // Fallback (unreachable: continuous bounds cover [0, 325.4])
  return { aqi: 500, category: 'Hazardous', breakpoint: PM25_AQI_BREAKPOINTS[5] };
}

/**
 * Get AQI category color (hex) for UI display.
 */
export function aqiColor(aqi) {
  if (aqi <= 50) return '#00e400';
  if (aqi <= 100) return '#ffff00';
  if (aqi <= 150) return '#ff7e00';
  if (aqi <= 200) return '#ff0000';
  if (aqi <= 300) return '#8f3f97';
  return '#7e0023';
}

// ---------------------------------------------------------------------------
// Pasquill-Gifford Stability Classes
// A=very unstable, B=unstable, C=slightly unstable, D=neutral,
// E=slightly stable, F=stable
// ---------------------------------------------------------------------------

export const STABILITY_CLASSES = {
  A: { name: 'Very Unstable', sigmaY: [0.22, 0.0001], sigmaZ: [0.20, 0.0001] },
  B: { name: 'Unstable',       sigmaY: [0.16, 0.0001], sigmaZ: [0.12, 0.0001] },
  C: { name: 'Slightly Unstable', sigmaY: [0.11, 0.0001], sigmaZ: [0.08, 0.0002] },
  D: { name: 'Neutral',        sigmaY: [0.08, 0.0001], sigmaZ: [0.06, 0.0015] },
  E: { name: 'Slightly Stable', sigmaY: [0.06, 0.0001], sigmaZ: [0.03, 0.0003] },
  F: { name: 'Stable',         sigmaY: [0.04, 0.0001], sigmaZ: [0.016, 0.0003] },
};

// Power-law approximations for Pasquill-Gifford curves:
// sigma = 1000 * a * (x/1000)^b where x is in meters.
// These are fitted coefficients for rural conditions.
const DISPERSION_COEFFICIENTS = {
  A: { sy_a: 0.22, sy_b: 0.894, sz_a: 0.20, sz_b: 0.894 },
  B: { sy_a: 0.16, sy_b: 0.894, sz_a: 0.12, sz_b: 0.894 },
  C: { sy_a: 0.11, sy_b: 0.894, sz_a: 0.08, sz_b: 0.894 },
  D: { sy_a: 0.08, sy_b: 0.894, sz_a: 0.06, sz_b: 0.894 },
  E: { sy_a: 0.06, sy_b: 0.894, sz_a: 0.03, sz_b: 0.897 },
  F: { sy_a: 0.04, sy_b: 0.894, sz_a: 0.016, sz_b: 0.889 },
};

/**
 * Compute dispersion coefficients sigma_y and sigma_z (meters).
 * Uses Pasquill-Gifford curves: sigma = a * x^b where x is downwind distance in meters.
 * Simplified power-law form: sigma_y = a * x^0.894, sigma_z = c * x^d
 *
 * @param {string} stabilityClass - One of A-F
 * @param {number} downwindDistM - Downwind distance from source (meters)
 * @returns {{ sigmaY: number, sigmaZ: number }}
 */
export function dispersionCoefficients(stabilityClass, downwindDistM) {
  const cls = STABILITY_CLASSES[stabilityClass] || STABILITY_CLASSES.D;
  const x = Math.max(1, downwindDistM);

  const c = DISPERSION_COEFFICIENTS[stabilityClass] || DISPERSION_COEFFICIENTS.D;
  const xKm = x / 1000;

  const sigmaY = 1000 * c.sy_a * Math.pow(xKm, c.sy_b);
  const sigmaZ = 1000 * c.sz_a * Math.pow(xKm, c.sz_b);

  return { sigmaY: Math.max(1, sigmaY), sigmaZ: Math.max(1, sigmaZ) };
}

// ---------------------------------------------------------------------------
// Gaussian Plume Model
// ---------------------------------------------------------------------------

/**
 * Compute PM2.5 concentration at a receptor point using the Gaussian plume equation.
 *
 * C(x,y,z) = Q / (2 * pi * u * sigma_y * sigma_z) *
 *             exp(-y^2 / (2 * sigma_y^2)) *
 *             [exp(-(z-H)^2 / (2*sigma_z^2)) + exp(-(z+H)^2 / (2*sigma_z^2))]
 *
 * @param {Object} params
 * @param {number} params.emissionRateGs - PM2.5 emission rate (grams/second)
 * @param {number} params.windSpeedMs - Wind speed at stack height (m/s)
 * @param {number} params.windDirectionDeg - Meteorological wind direction, direction wind comes FROM (0-360)
 * @param {number} params.stabilityClass - Pasquill stability class (A-F)
 * @param {number} params.sourceX - Source X coordinate (meters, grid space)
 * @param {number} params.sourceY - Source Y coordinate (meters, grid space)
 * @param {number} params.receptorX - Receptor X coordinate (meters)
 * @param {number} params.receptorY - Receptor Y coordinate (meters)
 * @param {number} params.plumeHeightM - Effective plume height (meters, default 50)
 * @param {number} params.receptorHeightM - Receptor height above ground (meters, default 2)
 * @param {number} params.backgroundPm25 - Background PM2.5 (ug/m^3, default 5)
 * @returns {Object} Concentration results
 */
export function gaussianPlume(params) {
  const {
    emissionRateGs = 100,
    windSpeedMs = 5,
    windDirectionDeg = 270,
    stabilityClass = 'D',
    sourceX = 0,
    sourceY = 0,
    receptorX = 1000,
    receptorY = 0,
    plumeHeightM = 50,
    receptorHeightM = 2,
    backgroundPm25 = 5,
  } = params;

  const u = Math.max(0.5, windSpeedMs); // Minimum wind speed to avoid division by zero
  const Q = Math.max(0, emissionRateGs);

  // Vector from source to receptor.
  // GRID CONVENTION (aligned with engine/cellular.js): grid X increases east,
  // grid Y increases SOUTH (screen-down; up = North = -dy). The plume math
  // below uses the standard math convention (y increases north), so the grid
  // dy is negated here. This keeps smoke travel aligned with fire spread:
  // wind FROM the north blows both fire and smoke SOUTH (+grid y).
  const dx = receptorX - sourceX;
  const dy = -(receptorY - sourceY);
  const distM = Math.sqrt(dx * dx + dy * dy);

  if (distM < 1) {
    // At the source: very high concentration
    const c = Q / (2 * Math.PI * u * 1 * 1) * 1e6; // ug/m^3
    return {
      concentrationUgM3: c + backgroundPm25,
      pm25UgM3: c + backgroundPm25,
      ...pm25ToAQI(c + backgroundPm25),
      downwindDistM: 0,
      crosswindDistM: 0,
      sigmaY: 1,
      sigmaZ: 1,
    };
  }

  // Wind direction unit vector (direction wind blows TOWARD)
  // Meteorological: 0=from north (wind blows toward south), 90=from east (blows toward west)
  // Convert to math angle: windToward = (windDirectionDeg + 180) % 360
  // In math convention: 0=east, 90=north
  const windTowardRad = ((windDirectionDeg + 180) % 360) * Math.PI / 180;
  // Unit vector in math convention (x=east, y=north)
  const windUx = Math.sin(windTowardRad);
  const windUy = Math.cos(windTowardRad);

  // Downwind distance (projection onto wind vector)
  const downwindDistM = dx * windUx + dy * windUy;

  // Crosswind distance (perpendicular to wind)
  const crosswindDistM = Math.abs(-dx * windUy + dy * windUx);

  // If receptor is upwind, plume contribution is zero; total = background only
  if (downwindDistM <= 0) {
    return {
      concentrationUgM3: 0,
      pm25UgM3: backgroundPm25,
      ...pm25ToAQI(backgroundPm25),
      downwindDistM: 0,
      crosswindDistM: crosswindDistM < 1e-10 ? 0 : crosswindDistM,
      sigmaY: 0,
      sigmaZ: 0,
    };
  }

  // Dispersion coefficients at this downwind distance
  const { sigmaY, sigmaZ } = dispersionCoefficients(stabilityClass, downwindDistM);

  // Gaussian plume equation
  const H = plumeHeightM;
  const z = receptorHeightM;

  const crosswindTerm = Math.exp(-(crosswindDistM * crosswindDistM) / (2 * sigmaY * sigmaY));
  const verticalTerm1 = Math.exp(-((z - H) * (z - H)) / (2 * sigmaZ * sigmaZ));
  const verticalTerm2 = Math.exp(-((z + H) * (z + H)) / (2 * sigmaZ * sigmaZ));

  // Concentration in g/m^3, then convert to ug/m^3 (multiply by 1e6)
  const concentrationGM3 = (Q / (2 * Math.PI * u * sigmaY * sigmaZ)) *
    crosswindTerm * (verticalTerm1 + verticalTerm2);
  const concentrationUgM3 = concentrationGM3 * 1e6;

  const totalPm25 = concentrationUgM3 + backgroundPm25;

  // Clean up floating-point noise in crosswind distance
  const cleanCrosswind = crosswindDistM < 1e-10 ? 0 : crosswindDistM;
  const cleanDownwind = downwindDistM < 1e-10 ? 0 : downwindDistM;

  return {
    concentrationUgM3,
    pm25UgM3: totalPm25,
    ...pm25ToAQI(totalPm25),
    downwindDistM: cleanDownwind,
    crosswindDistM: cleanCrosswind,
    sigmaY,
    sigmaZ,
  };
}

/**
 * Compute PM2.5 concentration grid over an area.
 * Returns a 2D array of AQI values.
 *
 * @param {Object} params - Same as gaussianPlume plus grid params
 * @param {number} params.gridWidth - Number of cells in X
 * @param {number} params.gridHeight - Number of cells in Y
 * @param {number} params.cellSizeM - Meters per cell
 * @param {number} params.originX - Grid origin X (meters)
 * @param {number} params.originY - Grid origin Y (meters)
 * @returns {Array<Array<Object>>} 2D grid of concentration results
 */
export function plumeGrid(params) {
  const {
    gridWidth = 50,
    gridHeight = 50,
    cellSizeM = 30,
    originX = 0,
    originY = 0,
    ...plumeParams
  } = params;

  const grid = [];
  for (let gy = 0; gy < gridHeight; gy++) {
    const row = [];
    for (let gx = 0; gx < gridWidth; gx++) {
      const rx = originX + gx * cellSizeM;
      const ry = originY + gy * cellSizeM;
      const result = gaussianPlume({
        ...plumeParams,
        receptorX: rx,
        receptorY: ry,
      });
      row.push(result);
    }
    grid.push(row);
  }
  return grid;
}

/**
 * Estimate PM2.5 emission rate from fire behavior.
 * Uses emission factor approach: EF_pm25 * fuel_consumed * area_burning_rate
 * Fuel consumed per unit area comes from the Rothermel fuel model, so
 * chaparral brush emits realistically more PM2.5 than short grass.
 *
 * @param {Object} fireBehavior - Result from computeFireBehavior (must include fuelConsumedKgM2)
 * @param {number} activeFireFrontM - Length of active fire front (meters)
 * @returns {number} Emission rate in grams/second
 */
export function estimateEmissionRate(fireBehavior, activeFireFrontM = 100) {
  // PM2.5 emission factor for wildland fire: ~12 g/kg fuel consumed
  const emissionFactorGPerKg = 12;

  // Fuel consumed per unit area (kg/m^2) from the Rothermel fuel model.
  // Falls back to 0.5 only if the caller passes a partial fireBehavior object.
  const fuelConsumedKgM2 = fireBehavior.fuelConsumedKgM2 ?? 0.5;

  // Fire front spread rate (m/s)
  const rosMS = fireBehavior.rateOfSpread_mS || 0;

  // Area burning per second = ROS * fire front length
  const areaRateM2S = rosMS * activeFireFrontM;

  // Fuel consumption rate (kg/s)
  const fuelRateKgS = areaRateM2S * fuelConsumedKgM2;

  // PM2.5 emission rate (g/s)
  const emissionGs = fuelRateKgS * emissionFactorGPerKg;

  return Math.max(0, emissionGs);
}

/**
 * Compute the AQI zone classification for a grid cell.
 * Returns a severity level 0-5 for use in evacuation routing.
 */
export function aqiSeverityLevel(aqi) {
  if (aqi <= 50) return 0;
  if (aqi <= 100) return 1;
  if (aqi <= 150) return 2;
  if (aqi <= 200) return 3;
  if (aqi <= 300) return 4;
  return 5;
}
