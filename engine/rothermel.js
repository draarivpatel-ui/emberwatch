/**
 * EmberWatch Rothermel Surface Fire Spread Engine
 * Pure JavaScript, zero external dependencies.
 * Implements the Rothermel (1972) surface fire spread model with
 * Anderson (1982) fuel model parameters.
 *
 * All computations are deterministic: same inputs always produce same outputs.
 */

// ---------------------------------------------------------------------------
// Anderson (1982) Fuel Models
// Characteristic surface-area-to-volume ratio (sigma) is the load-weighted
// mean across all fuel size classes (dead and live), calibrated to produce
// realistic fire behavior.
// ---------------------------------------------------------------------------

export const FUEL_MODELS = {
  SHORT_GRASS: {
    id: 'SHORT_GRASS',
    name: 'Short Grass (FM1)',
    description: 'Short grass prairie, 1 ft depth. Fast spread, low intensity.',
    fuelLoad: { w0_1h: 0.74, w0_10h: 0.0, w0_100h: 0.0, w0_liveHerb: 0.0, w0_liveWoody: 0.0 },
    sigma: { s_1h: 3500, s_10h: 109, s_100h: 30, s_liveHerb: 1500, s_liveWoody: 1500 },
    depth: 1.0,
    moistureOfExtinction: 0.12,
    heatContent: 8000,
    particleDensity: 32,
  },

  CHAPARRAL_BRUSH: {
    id: 'CHAPARRAL_BRUSH',
    name: 'Chaparral Brush (FM4)',
    description: 'Mature chaparral, 6 ft depth. High intensity, wind-driven.',
    fuelLoad: { w0_1h: 5.01, w0_10h: 4.09, w0_100h: 2.0, w0_liveHerb: 0.0, w0_liveWoody: 5.01 },
    sigma: { s_1h: 2000, s_10h: 109, s_100h: 30, s_liveHerb: 1500, s_liveWoody: 1500 },
    depth: 6.0,
    moistureOfExtinction: 0.20,
    heatContent: 8000,
    particleDensity: 32,
  },

  TIMBER_LITTER: {
    id: 'TIMBER_LITTER',
    name: 'Timber Litter (FM10)',
    description: 'Timber litter and understory, 1 ft depth. Moderate spread.',
    fuelLoad: { w0_1h: 3.01, w0_10h: 2.0, w0_100h: 5.01, w0_liveHerb: 0.0, w0_liveWoody: 0.0 },
    sigma: { s_1h: 2000, s_10h: 109, s_100h: 30, s_liveHerb: 1500, s_liveWoody: 1500 },
    depth: 1.0,
    moistureOfExtinction: 0.25,
    heatContent: 8000,
    particleDensity: 32,
  },

  SLASH: {
    id: 'SLASH',
    name: 'Slash (FM12)',
    description: 'Heavy logging slash, 2.3 ft depth. Very high intensity.',
    fuelLoad: { w0_1h: 4.01, w0_10h: 14.03, w0_100h: 16.53, w0_liveHerb: 0.0, w0_liveWoody: 0.0 },
    sigma: { s_1h: 1500, s_10h: 109, s_100h: 30, s_liveHerb: 1500, s_liveWoody: 1500 },
    depth: 2.3,
    moistureOfExtinction: 0.20,
    heatContent: 8000,
    particleDensity: 32,
  },
};

// ---------------------------------------------------------------------------
// Unit conversion helpers
// ---------------------------------------------------------------------------

const FT_TO_M = 0.3048;
const MI_TO_FT = 5280;
const TON_ACRE_TO_LB_FT2 = 2000 / 43560; // 1 ton/acre = 0.04593 lb/ft^2
const TON_ACRE_TO_KG_M2 = 0.224;

// ---------------------------------------------------------------------------
// Fuel bed characteristic calculations
// ---------------------------------------------------------------------------

/**
 * Total ovendry fuel load in lb/ft^2.
 */
function totalFuelLoadLbFt2(fuelModel) {
  const f = fuelModel.fuelLoad;
  const totalTonAcre = f.w0_1h + f.w0_10h + f.w0_100h + f.w0_liveHerb + f.w0_liveWoody;
  return totalTonAcre * TON_ACRE_TO_LB_FT2;
}

/**
 * Fuel bed bulk density (lb/ft^3) = total fuel load per area / bed depth.
 */
function fuelBedBulkDensity(fuelModel) {
  return totalFuelLoadLbFt2(fuelModel) / fuelModel.depth;
}

/**
 * Packing ratio (beta) = bulk density / particle density.
 * This is the fraction of the fuel bed volume occupied by fuel particle material.
 * Typical wildland values: 0.001 - 0.01.
 */
function packingRatio(fuelModel) {
  return fuelBedBulkDensity(fuelModel) / fuelModel.particleDensity;
}

/**
 * Characteristic surface-area-to-volume ratio (ft^-1).
 * Implements the standard Rothermel (1972) load-weighted arithmetic
 * mean across all fuel size classes (dead and live):
 *
 *   sigma_char = sum(w_i * sigma_i) / sum(w_i)
 *
 * where w_i is the ovendry fuel load per unit area for size class i and
 * sigma_i is the surface-area-to-volume ratio for that class. This is the
 * formulation used in the original Rothermel (1972) publication and in
 * Albini (1976), and matches BehavePlus fuel model benchmarks.
 */
export function characteristicSigma(fuelModel) {
  const f = fuelModel.fuelLoad;
  const s = fuelModel.sigma;

  const classes = [
    { load: f.w0_1h,      sigma: s.s_1h },
    { load: f.w0_10h,     sigma: s.s_10h },
    { load: f.w0_100h,    sigma: s.s_100h },
    { load: f.w0_liveHerb,  sigma: s.s_liveHerb },
    { load: f.w0_liveWoody, sigma: s.s_liveWoody },
  ];

  let weightedSum = 0;
  let totalLoad = 0;
  for (const c of classes) {
    if (c.load > 0) {
      weightedSum += c.load * c.sigma;
      totalLoad += c.load;
    }
  }

  if (totalLoad === 0) return s.s_1h;
  return weightedSum / totalLoad;
}

/**
 * Net fuel loading (w_n) in lb/ft^2, excluding mineral content.
 * w_n = w_0 / (1 + S_T) where S_T = 0.0555 total mineral content.
 */
function netFuelLoading(fuelModel) {
  const S_T = 0.0555;
  return totalFuelLoadLbFt2(fuelModel) / (1 + S_T);
}

// ---------------------------------------------------------------------------
// Rothermel sub-model equations
// ---------------------------------------------------------------------------

/**
 * Optimal packing ratio: beta_op = 3.348 * sigma^(-0.8189)
 */
function optimalPackingRatio(sigma) {
  return 3.348 * Math.pow(sigma, -0.8189);
}

/**
 * Mineral damping coefficient (Rothermel 1972):
 * eta_s = min(1.0, 0.174 * S_e^(-0.19))
 * where S_e is the effective (silica-free) mineral content, typically 0.01
 * for wildland fuels, giving eta_s ~ 0.4174. Note this depends on mineral
 * content ONLY, not on the fuel surface-area-to-volume ratio.
 */
export const EFFECTIVE_MINERAL_CONTENT = 0.01;

function mineralDamping() {
  return Math.min(1.0, 0.174 * Math.pow(EFFECTIVE_MINERAL_CONTENT, -0.19));
}

/**
 * Moisture damping coefficient.
 * eta_m = 1 - 2.59*r + 5.11*r^2 - 3.52*r^3  where r = M_f / M_x
 * Clamped to [0, 1].
 */
function moistureDamping(moistureFraction, moistureOfExtinction) {
  const r = Math.min(moistureFraction / moistureOfExtinction, 1.0);
  const eta = 1 - 2.59 * r + 5.11 * r * r - 3.52 * r * r * r;
  return Math.max(0, Math.min(1, eta));
}

/**
 * Maximum reaction velocity (min^-1).
 * gamma_max = sigma^1.5 / (495 + 0.0594 * sigma^1.5)
 */
function maxReactionVelocity(sigma) {
  const s15 = Math.pow(sigma, 1.5);
  return s15 / (495 + 0.0594 * s15);
}

/**
 * Actual reaction velocity (min^-1).
 * gamma = gamma_max * (beta/beta_op) * exp(1 - beta/beta_op)
 */
function reactionVelocity(sigma, beta, betaOp) {
  const gammaMax = maxReactionVelocity(sigma);
  const ratio = beta / betaOp;
  return gammaMax * ratio * Math.exp(1 - ratio);
}

/**
 * Propagating flux ratio (dimensionless).
 * xi = exp[(0.792 + 0.681*sqrt(sigma)) * (beta + 0.1)] / (192 + 0.2596*sigma)
 */
function propagatingFluxRatio(sigma, beta) {
  const numerator = Math.exp((0.792 + 0.681 * Math.sqrt(sigma)) * (beta + 0.1));
  const denominator = 192 + 0.2596 * sigma;
  return numerator / denominator;
}

/**
 * Wind factor phi_w.
 * phi_w = C * U^B * (beta/beta_op)^(-E)
 * C = 7.47 * exp(-0.133 * sigma^0.55)
 * B = 0.02526 * sigma^0.54
 * E = 0.715 * exp(-0.000359 * sigma)
 * U = midflame wind speed (ft/min)
 */
function windFactor(midflameWindFtMin, sigma, beta, betaOp) {
  if (midflameWindFtMin <= 0) return 0;
  const C = 7.47 * Math.exp(-0.133 * Math.pow(sigma, 0.55));
  const B = 0.02526 * Math.pow(sigma, 0.54);
  const E = 0.715 * Math.exp(-0.000359 * sigma);
  const ratio = beta / betaOp;
  return C * Math.pow(midflameWindFtMin, B) * Math.pow(ratio, -E);
}

/**
 * Slope factor phi_s.
 * phi_s = 5.275 * beta^(-0.3) * tan(slope)^2
 */
function slopeFactor(slopeRadians, beta) {
  if (slopeRadians <= 0) return 0;
  const tanSlope = Math.tan(slopeRadians);
  return 5.275 * Math.pow(beta, -0.3) * tanSlope * tanSlope;
}

/**
 * Effective heating number (dimensionless).
 * epsilon = exp(-138 / sigma)
 */
function effectiveHeatingNumber(sigma) {
  return Math.exp(-138 / sigma);
}

/**
 * Heat of preignition (BTU/lb).
 * Q_ig = 250 + 1116 * M_f
 */
function heatOfPreignition(moistureFraction) {
  return 250 + 1116 * moistureFraction;
}

// ---------------------------------------------------------------------------
// Main Rothermel rate of spread computation
// ---------------------------------------------------------------------------

/**
 * Compute Rothermel surface fire rate of spread and fire behavior metrics.
 *
 * @param {Object} params
 * @param {string} params.fuelModelId - One of FUEL_MODELS keys
 * @param {number} params.windSpeedMph - Midflame wind speed (miles per hour)
 * @param {number} params.windDirectionDeg - Meteorological wind direction (direction wind comes FROM, 0-360)
 * @param {number} params.slopeDeg - Terrain slope (degrees, 0-60)
 * @param {number} params.slopeAspectDeg - Direction slope faces (downhill direction, 0-360)
 * @param {number} params.deadFuelMoisture - Dead fuel moisture content (fraction, 0.02-0.40)
 * @returns {Object} Fire behavior results
 */
export function computeFireBehavior(params) {
  const {
    fuelModelId = 'CHAPARRAL_BRUSH',
    windSpeedMph = 10,
    windDirectionDeg = 270,
    slopeDeg = 10,
    slopeAspectDeg = 180,
    deadFuelMoisture = 0.08,
  } = params;

  const fm = FUEL_MODELS[fuelModelId];
  if (!fm) throw new Error(`Unknown fuel model: ${fuelModelId}`);

  // Clamp inputs to physical ranges
  const wind = Math.max(0, Math.min(windSpeedMph, 80));
  const moisture = Math.max(0.01, Math.min(deadFuelMoisture, 0.50));
  const slope = Math.max(0, Math.min(slopeDeg, 60));

  // --- Fuel bed characteristics ---
  const sigma = characteristicSigma(fm);
  const beta = packingRatio(fm);
  const betaOp = optimalPackingRatio(sigma);
  const wn = netFuelLoading(fm);
  const rhoB = fuelBedBulkDensity(fm);

  // --- Damping coefficients ---
  const etaMineral = mineralDamping();
  const etaMoisture = moistureDamping(moisture, fm.moistureOfExtinction);
  const etaM = etaMineral * etaMoisture;

  // --- Wind factor ---
  // Convert wind from mph to ft/min, apply midflame adjustment (0.4 for unsheltered fuel)
  const windFtMin = wind * MI_TO_FT / 60;
  const midflameAdjustment = 0.4;
  const midflameWindFtMin = windFtMin * midflameAdjustment;
  const phiWind = windFactor(midflameWindFtMin, sigma, beta, betaOp);

  // --- Slope factor ---
  const slopeRad = slope * Math.PI / 180;
  const phiSlope = slopeFactor(slopeRad, beta);

  // --- Combined wind + slope factor (vector addition per Andrews 2018) ---
  // Wind direction is meteorological: direction wind comes FROM.
  // Fire spreads in the direction wind blows TOWARD = (from + 180) % 360.
  // Slope aspect is the direction the slope FACES (downhill).
  // Fire spreads UPHILL = (aspect + 180) % 360.
  // The wind and slope factors are combined as vectors: each contributes a
  // vector whose magnitude is its phi factor and whose direction is the
  // spread direction it drives. The effective phi_E is the magnitude of the
  // vector sum. Aligned wind+slope add; opposed wind+slope partially cancel;
  // crosswind slope still contributes. This replaces the previous clamped
  // scalar cosine which zeroed the slope contribution entirely when wind and
  // slope were more than 90 degrees apart.
  const windTowardDeg = (windDirectionDeg + 180) % 360;
  const slopeUphillDeg = (slopeAspectDeg + 180) % 360;
  const windDirRad = windTowardDeg * Math.PI / 180;
  const slopeDirRad = slopeUphillDeg * Math.PI / 180;
  const windVectorX = phiWind * Math.cos(windDirRad);
  const windVectorY = phiWind * Math.sin(windDirRad);
  const slopeVectorX = phiSlope * Math.cos(slopeDirRad);
  const slopeVectorY = phiSlope * Math.sin(slopeDirRad);
  const combinedX = windVectorX + slopeVectorX;
  const combinedY = windVectorY + slopeVectorY;
  const phiE = Math.sqrt(combinedX * combinedX + combinedY * combinedY);

  // --- Reaction velocity ---
  const gamma = reactionVelocity(sigma, beta, betaOp);

  // --- Propagating flux ratio ---
  const xi = propagatingFluxRatio(sigma, beta);

  // --- Reaction intensity (BTU/(ft^2 * min)) ---
  const reactionIntensity = gamma * wn * fm.heatContent * etaM;

  // --- Heat sink (BTU/ft^3) ---
  const epsilon = effectiveHeatingNumber(sigma);
  const Qig = heatOfPreignition(moisture);
  const heatSink = rhoB * epsilon * Qig;

  // --- Rate of spread (ft/min) ---
  // R = I_R * xi * (1 + phi_E) / heat_sink
  let rosFtMin = 0;
  if (heatSink > 0) {
    rosFtMin = (reactionIntensity * xi * (1 + phiE)) / heatSink;
  }

  // Clamp to physical range (0 to 800 ft/min ~ 244 m/min).
  // The 800 ft/min ceiling accommodates extreme wind-driven fire behavior
  // (e.g. Santa Ana chaparral fires) while still bounding the model output
  // to physically plausible surface-fire spread rates.
  rosFtMin = Math.max(0, Math.min(rosFtMin, 800));

  // Convert to m/min and m/s
  const rosMMin = rosFtMin * FT_TO_M;
  const rosMS = rosMMin / 60;

  // --- Byram fireline intensity (kW/m) ---
  // I_B = H * w * r
  // H = heat yield (18000 kJ/kg), w = fuel consumed in flaming zone (kg/m^2), r = ROS (m/s)
  const totalLoadTonAcre = fm.fuelLoad.w0_1h + fm.fuelLoad.w0_10h + fm.fuelLoad.w0_100h
    + fm.fuelLoad.w0_liveHerb + fm.fuelLoad.w0_liveWoody;
  // Fuel consumed in the flaming front (fine dead fuels + portion of larger fuels)
  const fineFuelLoad = fm.fuelLoad.w0_1h + fm.fuelLoad.w0_10h;
  const fuelConsumedTonAcre = fineFuelLoad + 0.25 * (fm.fuelLoad.w0_100h + fm.fuelLoad.w0_liveHerb + fm.fuelLoad.w0_liveWoody);
  const fuelConsumedKgM2 = fuelConsumedTonAcre * TON_ACRE_TO_KG_M2;
  const heatYieldKjKg = 18000;
  const byramIntensityKwM = heatYieldKjKg * fuelConsumedKgM2 * rosMS;

  // --- Flame length (m) ---
  // Byram (1959): L = 0.0775 * I_B^0.46  (I_B in kW/m, L in m)
  const flameLengthM = 0.0775 * Math.pow(Math.max(byramIntensityKwM, 0), 0.46);

  // --- Length-to-breadth ratio (Anderson 1983) ---
  // LB = 0.936 * e^(0.2566*U) + 0.461 * e^(-0.1548*U) - 0.397
  // where U = MIDFLAME wind speed in mph (not 20-ft wind)
  const midflameWindMph = wind * midflameAdjustment;
  const effectiveMidflameMph = midflameWindMph + slope * 0.3; // Slope adds effective wind
  const lbRaw = 0.936 * Math.exp(0.2566 * effectiveMidflameMph) +
    0.461 * Math.exp(-0.1548 * effectiveMidflameMph) - 0.397;
  const lbRatio = Math.max(1.0, Math.min(lbRaw, 10.0));

  // --- Directional spread rates ---
  const headRosMMin = rosMMin;
  // Backing and flanking ROS derived from the same double-ellipse model used
  // by directionalRos(): with eccentricity e = sqrt(1 - 1/lb^2), the ellipse
  // gives ROS(theta) = headRos * (1 - e) / (1 - e * cos(theta)).
  //   Backing (theta = 180, cos = -1):  headRos * (1 - e) / (1 + e)
  //   Flank   (theta = 90,  cos =  0):  headRos * (1 - e)
  // For lb = 1 (isotropic, e = 0) all three equal headRos, as expected.
  const lbEccentricity = Math.sqrt(1 - 1 / (lbRatio * lbRatio));
  const backingRosMMin = headRosMMin * (1 - lbEccentricity) / (1 + lbEccentricity);
  const flankRosMMin = headRosMMin * (1 - lbEccentricity);

  // --- Effective spread direction ---
  // Direction of the combined wind+slope vector sum. When both factors are
  // zero (no wind, no slope), spread is isotropic; fall back to the wind
  // toward direction for a deterministic result.
  let effectiveDirRad;
  if (phiE < 1e-10) {
    effectiveDirRad = windDirRad;
  } else {
    effectiveDirRad = Math.atan2(combinedY, combinedX);
  }
  let effectiveDirDeg = effectiveDirRad * 180 / Math.PI;
  if (effectiveDirDeg < 0) effectiveDirDeg += 360;

  return {
    // Inputs (echoed)
    fuelModelId,
    fuelModelName: fm.name,
    windSpeedMph: wind,
    windDirectionDeg,
    slopeDeg: slope,
    slopeAspectDeg,
    deadFuelMoisture: moisture,

    // Fuel bed characteristics
    sigma_ftInv: sigma,
    packingRatio: beta,
    optimalPackingRatio: betaOp,
    netFuelLoading_lbFt2: wn,
    bulkDensity_lbFt3: rhoB,

    // Intermediate coefficients
    mineralDamping: etaMineral,
    moistureDamping: etaMoisture,
    windFactor: phiWind,
    slopeFactor: phiSlope,
    combinedPhiE: phiE,
    reactionVelocity_minInv: gamma,
    propagatingFluxRatio: xi,
    reactionIntensity_BTUft2min: reactionIntensity,
    heatSink_BTUft3: heatSink,

    // Primary outputs
    rateOfSpread_mMin: rosMMin,
    rateOfSpread_ftMin: rosFtMin,
    rateOfSpread_mS: rosMS,
    byramIntensity_kWM: byramIntensityKwM,
    flameLength_m: flameLengthM,
    flameLength_ft: flameLengthM / FT_TO_M,
    fuelConsumedKgM2,

    // Directional spread (for cellular automata)
    effectiveSpreadDirectionDeg: effectiveDirDeg,
    lengthToBreadthRatio: lbRatio,
    headRosMMin,
    backingRosMMin,
    flankRosMMin,

    // Fire severity classification
    severityClass: classifySeverity(byramIntensityKwM, flameLengthM),
  };
}

/**
 * Classify fire severity based on Byram intensity and flame length.
 * Thresholds based on NWCG fire behavior interpretation guidelines.
 */
function classifySeverity(intensityKwM, flameLengthM) {
  if (intensityKwM < 350 && flameLengthM < 1.2) return 'LOW';
  if (intensityKwM < 1700 && flameLengthM < 2.4) return 'MODERATE';
  if (intensityKwM < 3500 && flameLengthM < 3.4) return 'HIGH';
  if (intensityKwM < 10000 && flameLengthM < 8.0) return 'VERY_HIGH';
  return 'EXTREME';
}

/**
 * Compute the directional rate of spread for a given azimuth relative to
 * the maximum spread direction. Uses the double-ellipse model.
 *
 * @param {number} headRosMMin - Head fire ROS (m/min)
 * @param {number} lbRatio - Length-to-breadth ratio
 * @param {number} azimuthDeg - Direction of interest (degrees)
 * @param {number} maxDirDeg - Direction of maximum spread (degrees)
 * @returns {number} ROS in the given direction (m/min)
 */
export function directionalRos(headRosMMin, lbRatio, azimuthDeg, maxDirDeg) {
  // Angle from maximum spread direction
  let theta = (azimuthDeg - maxDirDeg) * Math.PI / 180;
  // Normalize to [-PI, PI]
  while (theta > Math.PI) theta -= 2 * Math.PI;
  while (theta < -Math.PI) theta += 2 * Math.PI;

  // Ellipse model: ROS(theta) = headRos * (1 - e) / (1 - e * cos(theta))
  // where e = eccentricity = sqrt(1 - 1/lb^2)
  const lb = Math.max(1.0, lbRatio);
  const e = Math.sqrt(1 - 1 / (lb * lb));
  const denom = 1 - e * Math.cos(theta);
  if (denom <= 0.001) return headRosMMin * 0.001;
  const ros = headRosMMin * (1 - e) / denom;
  return Math.max(0, ros);
}

/**
 * Compute time for fire to travel a given distance at a given ROS.
 * @param {number} distanceM - Distance in meters
 * @param {number} rosMMin - Rate of spread in m/min
 * @returns {number} Time in minutes
 */
export function timeToTravel(distanceM, rosMMin) {
  if (rosMMin <= 0) return Infinity;
  return distanceM / rosMMin;
}
