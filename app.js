/**
 * EmberWatch - Main Application
 * Wires the fire physics engine to the UI.
 * Zero external dependencies. Offline-first.
 */

import {
  computeFireBehavior,
  directionalRos,
  FUEL_MODELS,
} from './engine/rothermel.js';

import {
  FireGrid,
  CELL_STATE,
  stepFire,
  runFire,
  createPRNG,
} from './engine/cellular.js';

import {
  gaussianPlume,
  plumeGrid,
  pm25ToAQI,
  aqiColor,
  estimateEmissionRate,
  PM25_AQI_BREAKPOINTS,
  aqiSeverityLevel,
} from './engine/plume.js';

import {
  assessZones,
  listRoutes,
  describeRoutes,
  describeArrival,
  formatMinutes,
  WALKING_PACE_M_MIN,
  SPARE_TIME_MIN,
  RISK_FEATURE_WEIGHTS,
  ZONE_TYPES,
} from './engine/evacuate.js';

import {
  SCENARIOS,
  getScenario,
  listScenarios,
  applyScenario,
  getGuidedDemoSteps,
  getZoneExits,
} from './engine/scenarios.js';

import { LINE_HEIGHT, placeName } from './engine/map-labels.js';

import {
  getDefaultModel,
  MODEL_CARD,
  PRIORITY_CLASSES,
  FEATURE_NAMES,
  FEATURE_LABELS,
} from './engine/ml-model.js';

import {
  exportFirePerimeterGeoJSON,
  exportPlumeGeoJSON,
  exportZonesGeoJSON,
  exportRoutesGeoJSON,
  exportFireBehaviorCSV,
  exportZoneRiskCSV,
  exportTelemetryCSV,
  exportSituationReport,
  downloadFile,
} from './engine/export.js';

// ---------------------------------------------------------------------------
// Application State
// ---------------------------------------------------------------------------

const state = {
  // Current scenario
  scenarioId: 'CALIFORNIA_CHAPARRAL',
  scenario: null,

  // Fire grid
  grid: null,

  // Fire behavior results
  fireBehavior: null,

  // Simulation
  running: false,
  simInterval: null,
  simSpeed: 5, // ticks per second
  tickMinutes: 1,
  prng: null,
  telemetryHistory: [],

  // Interaction mode
  interactionMode: 'ignite', // 'ignite' | 'firebreak' | 'retardant' | 'select'
  isDrawing: false,
  lastDrawCell: null,

  // Plume
  plume: null,
  showPlume: true,
  showZones: true,
  showRoutes: true,
  showGrid: false,

  // Zones and routes
  zones: [],
  routes: [],
  zonesWithoutRoute: [],
  routesComputed: false,
  refreshTimer: null,
  unburnedColors: null,
  selectedZoneName: null,

  // Guided demo
  demoActive: false,
  demoStep: 0,
  demoSteps: [],

  // Theme
  theme: 'dark',

  // Canvas
  canvas: null,
  ctx: null,
  cellPixelSize: 10,
  canvasOffsetX: 0,
  canvasOffsetY: 0,
};

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

function init() {
  state.canvas = $('fire-canvas');
  state.ctx = state.canvas.getContext('2d');

  loadTheme();
  buildWeightsList();
  buildMLPanel();
  buildAQIReference();
  bindEvents();
  loadScenario(state.scenarioId);
  resizeCanvas();
  observeCanvasContainer();
  render();
  registerServiceWorker();
  updateOfflineStatus();
}

// ---------------------------------------------------------------------------
// HTML Escaping (XSS prevention for innerHTML templates)
// ---------------------------------------------------------------------------

/**
 * Escape a string for safe interpolation into innerHTML.
 * Prevents XSS when dynamic values (zone names, labels, etc.) are embedded
 * in template literals assigned to innerHTML.
 *
 * @param {*} s - Value to escape
 * @returns {string} HTML-escaped string
 */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function loadTheme() {
  const saved = localStorage.getItem('emberwatch-theme');
  if (saved) {
    state.theme = saved;
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    state.theme = 'light';
  }
  applyTheme();
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('emberwatch-theme', state.theme);
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  render();
}

/** Paper is white, so print in the light theme. The map is a canvas and needs a redraw. */
function showTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  render();
}

// ---------------------------------------------------------------------------
// Service Worker
// ---------------------------------------------------------------------------

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {
      // SW registration failed - app still works online
    });
  }
}

function updateOfflineStatus() {
  const badge = $('offline-badge');
  const text = $('offline-text');
  if (navigator.onLine) {
    badge.classList.remove('offline');
    text.textContent = 'Offline Ready';
  } else {
    badge.classList.add('offline');
    text.textContent = 'Offline Mode';
  }
}

// ---------------------------------------------------------------------------
// Scenario Loading
// ---------------------------------------------------------------------------

function loadScenario(scenarioId) {
  const scenario = getScenario(scenarioId);
  if (!scenario) return;

  state.scenarioId = scenarioId;
  state.scenario = scenario;

  // Update UI
  $('scenario-select').value = scenarioId;
  $('scenario-desc').textContent = scenario.description;

  // Update fire behavior inputs from scenario
  $('fuel-model').value = scenario.fire.fuelModelId;
  $('wind-speed').value = scenario.fire.windSpeedMph;
  $('wind-direction').value = scenario.fire.windDirectionDeg;
  $('slope').value = scenario.fire.slopeDeg;
  $('fuel-moisture').value = Math.round(scenario.fire.deadFuelMoisture * 100);
  updateSliderLabels();

  // Create and configure grid
  const { width, height, cellSizeM } = scenario.grid;
  state.grid = new FireGrid(width, height, cellSizeM);
  applyScenario(state.grid, scenario);

  // Initialize PRNG with deterministic seed based on scenario
  state.prng = createPRNG(hashString(scenarioId));

  // Reset simulation state
  clearTimeout(state.refreshTimer);
  state.refreshTimer = null;
  state.telemetryHistory = [];
  state.running = false;
  if (state.simInterval) {
    clearInterval(state.simInterval);
    state.simInterval = null;
  }

  // Compute initial fire behavior
  computeAndDisplayFireBehavior();

  // Compute plume
  computePlume();

  // Compute zone risks, with no community of the last scenario selected
  state.selectedZoneName = null;
  computeZoneRisks();

  // Setup demo steps
  state.demoSteps = getGuidedDemoSteps(scenario);
  state.demoStep = 0;
  state.demoActive = false;
  updateDemoPanel();

  // Clear routes
  state.routes = [];
  state.zonesWithoutRoute = [];
  state.routesComputed = false;
  updateRouteList();

  resizeCanvas();
  render();
  updateTelemetry();

  toast(`Loaded: ${scenario.name}`, 'success');
}

function hashString(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

// ---------------------------------------------------------------------------
// Fire Behavior Computation
// ---------------------------------------------------------------------------

function getFireParams() {
  return {
    fuelModelId: $('fuel-model').value,
    windSpeedMph: parseFloat($('wind-speed').value),
    windDirectionDeg: parseFloat($('wind-direction').value),
    slopeDeg: parseFloat($('slope').value),
    slopeAspectDeg: state.scenario?.fire?.slopeAspectDeg || 180,
    deadFuelMoisture: parseFloat($('fuel-moisture').value) / 100,
  };
}

function computeAndDisplayFireBehavior() {
  const params = getFireParams();
  const fb = computeFireBehavior(params);
  state.fireBehavior = fb;

  // Update result cards
  $('result-ros').textContent = fb.rateOfSpread_mMin.toFixed(1);
  $('result-intensity').textContent = fb.byramIntensity_kWM.toFixed(0);
  $('result-flame').textContent = fb.flameLength_m.toFixed(1);

  const sevEl = $('result-severity');
  sevEl.textContent = fb.severityClass.replace('_', ' ');
  sevEl.className = `result-value result-severity ${fb.severityClass}`;

  // Update detail
  $('fire-detail').innerHTML = `
    L/B Ratio: ${fb.lengthToBreadthRatio.toFixed(2)} |
    Head: ${fb.headRosMMin.toFixed(1)} m/min |
    Back: ${fb.backingRosMMin.toFixed(1)} m/min |
    Wind Factor: ${fb.windFactor.toFixed(2)} |
    Slope Factor: ${fb.slopeFactor.toFixed(2)}
  `;

  // Update telemetry head ROS
  $('telemetry-head-ros').textContent = `${fb.headRosMMin.toFixed(1)} m/min`;

  // Update intensity chart
  renderIntensityChart(fb);

  // Update verdict strip
  updateVerdictStrip();

  return fb;
}

// ---------------------------------------------------------------------------
// Plume Computation
// ---------------------------------------------------------------------------

function computePlume() {
  if (!state.grid || !state.scenario) return;

  const scenario = state.scenario;
  const fb = state.fireBehavior;

  // Find active fire cells for source location
  let sourceX = scenario.ignitions[0]?.x || 0;
  let sourceY = scenario.ignitions[0]?.y || 0;

  // Use centroid of burning cells if any
  const burningCells = [];
  for (let y = 0; y < state.grid.height; y++) {
    for (let x = 0; x < state.grid.width; x++) {
      if (state.grid.getState(x, y) === CELL_STATE.BURNING) {
        burningCells.push({ x, y });
      }
    }
  }
  if (burningCells.length > 0) {
    sourceX = burningCells.reduce((s, c) => s + c.x, 0) / burningCells.length;
    sourceY = burningCells.reduce((s, c) => s + c.y, 0) / burningCells.length;
  }

  // Estimate emission rate from fire behavior
  const emissionRate = fb
    ? estimateEmissionRate(fb, burningCells.length * state.grid.cellSizeM)
    : scenario.plume.emissionRateGs;

  const plumeParams = {
    emissionRateGs: Math.max(emissionRate, scenario.plume.emissionRateGs * 0.1),
    windSpeedMs: scenario.plume.windSpeedMs,
    windDirectionDeg: parseFloat($('wind-direction').value),
    stabilityClass: scenario.plume.stabilityClass,
    sourceX: sourceX * state.grid.cellSizeM,
    sourceY: sourceY * state.grid.cellSizeM,
    plumeHeightM: scenario.plume.plumeHeightM,
    backgroundPm25: scenario.plume.backgroundPm25,
    gridWidth: state.grid.width,
    gridHeight: state.grid.height,
    cellSizeM: state.grid.cellSizeM,
    originX: 0,
    originY: 0,
  };

  state.plume = plumeGrid(plumeParams);

  // Render AQI chart (downwind profile)
  renderAQIChart();
}

// ---------------------------------------------------------------------------
// Zone Risk Computation
// ---------------------------------------------------------------------------

function computeZoneRisks() {
  if (!state.grid || !state.scenario) return;

  // Worked out once here and shared by every community, the route panel, the
  // status line and the exports
  state.zones = assessZones(state.grid, state.plume, state.scenario.zones, {
    ...getFireParams(),
    tickMinutes: state.scenario.fire.tickMinutes || 1,
  }, z => getZoneExits(state.scenario, z));
  updateZoneList();
  updateMLPanel();
  updateVerdictStrip();
}

/**
 * Bring smoke, zones and any routes on the map up to date after a change,
 * so a route that was safe a moment ago never keeps that label.
 */
function refreshConditions() {
  clearTimeout(state.refreshTimer);
  state.refreshTimer = null;
  computePlume();
  computeZoneRisks();
  if (state.routesComputed) updateRoutes();
}

/** Refresh after a pause, by default once a slider has rested. */
function refreshSoon(delayMs = 200) {
  clearTimeout(state.refreshTimer);
  state.refreshTimer = setTimeout(finishRefresh, delayMs);
}

/** Do a waiting refresh now, so nothing reads or exports outdated routes. */
function finishRefresh() {
  if (!state.refreshTimer) return;
  refreshConditions();
  render();
}

// ---------------------------------------------------------------------------
// Live Verdict Strip
// ---------------------------------------------------------------------------

function updateVerdictStrip() {
  const el = $('verdict-text');
  if (!el) return;

  const fb = state.fireBehavior;
  const topZone = state.zones[0];

  if (!fb || !topZone || !topZone.risk) {
    el.textContent = 'Analyzing current conditions...';
    return;
  }

  // Fire spread risk from Rothermel outputs
  const ros = fb.headRosMMin;
  const severity = fb.severityClass.replace(/_/g, ' ').toLowerCase();

  // The same fire arrival estimate as on the route cards
  const arrivalStr = describeArrival(topZone.name, topZone.fireArrivalMin, topZone.distanceToFireM < 99999);

  // Route status
  const routeStr = describeRoutes(topZone.routes);

  // MLP ensemble prediction
  const predicted = topZone.risk.predictedClass;
  const prob = topZone.risk.probabilities?.[predicted] || 0;
  const probPct = Math.round(prob * 100);

  el.textContent =
    `Fire spread risk is ${severity} at ${ros.toFixed(1)} m/min; ` +
    `${arrivalStr}, with ${routeStr}; ` +
    `the ML ensemble predicts ${predicted} at ${probPct}% confidence.`;
}

// ---------------------------------------------------------------------------
// UI Updates
// ---------------------------------------------------------------------------

function updateSliderLabels() {
  $('wind-speed-val').textContent = `${$('wind-speed').value} mph`;
  $('wind-direction-val').textContent = `${$('wind-direction').value}\u00B0`;
  $('slope-val').textContent = `${$('slope').value}\u00B0`;
  $('fuel-moisture-val').textContent = `${$('fuel-moisture').value}%`;
  $('sim-speed-val').textContent = `${$('sim-speed').value} ticks/s`;

  // Update wind compass arrow
  const deg = parseFloat($('wind-direction').value);
  const rad = (deg - 90) * Math.PI / 180; // Convert to math angle
  const arrow = $('wind-arrow');
  if (arrow) {
    const cx = 50, cy = 50, len = 35;
    // Wind direction is where wind comes FROM; arrow points where it blows TOWARD
    const towardRad = ((deg + 180) % 360 - 90) * Math.PI / 180;
    arrow.setAttribute('x2', cx + len * Math.cos(towardRad));
    arrow.setAttribute('y2', cy + len * Math.sin(towardRad));
  }
}

function updateTelemetry() {
  if (!state.grid) return;

  const counts = state.grid.countStates();
  $('telemetry-tick').textContent = state.grid.tick;
  $('telemetry-burning').textContent = counts.burning;
  $('telemetry-burned').textContent = counts.burned;
  $('telemetry-area').textContent = `${state.grid.burnedAreaHectares().toFixed(1)} ha`;
  $('telemetry-containment').textContent = `${state.grid.containmentPercent().toFixed(0)}%`;

  updateSparkline();
}

function updateSparkline() {
  const history = state.telemetryHistory;
  if (history.length < 2) return;

  const maxArea = Math.max(...history.map(h => h.burnedAreaHa), 1);
  const w = 200, h = 40;

  const areaPoints = history.map((ht, i) => {
    const x = (i / (history.length - 1)) * w;
    const y = h - (ht.burnedAreaHa / maxArea) * (h - 4) - 2;
    return `${x},${y}`;
  }).join(' ');

  const conjPoints = history.map((ht, i) => {
    const x = (i / (history.length - 1)) * w;
    const y = h - (ht.containmentPct / 100) * (h - 4) - 2;
    return `${x},${y}`;
  }).join(' ');

  $('sparkline-burned').setAttribute('points', areaPoints);
  $('sparkline-containment').setAttribute('points', conjPoints);
}

function updateZoneList() {
  const container = $('zone-list');

  if (state.zones.length === 0) {
    container.innerHTML = '<p class="empty-state">Run a scenario to see evacuation priorities.</p>';
    return;
  }

  container.innerHTML = state.zones.map((zone, idx) => {
    const r = zone.risk;
    const features = Object.values(r.features).map(f => `
      <div class="zone-feature-row">
        <span style="min-width:80px">${escapeHtml(f.label)}</span>
        <div class="zone-feature-bar">
          <div class="zone-feature-bar-fill" style="width:${f.value * 100}%"></div>
        </div>
        <span class="zone-feature-value">${(f.contribution * 100).toFixed(1)}</span>
      </div>
    `).join('');

    const zoneTypeName = ZONE_TYPES[zone.type]?.name || zone.type;
    return `
      <div class="zone-card priority-${escapeHtml(r.priority)}" data-zone-idx="${idx}">
        <div class="zone-card-header">
          <span class="zone-name">${zoneNumber(zone.name)}${escapeHtml(zone.name)}</span>
          <span class="zone-score priority-${escapeHtml(r.priority)}">${escapeHtml(r.score)}</span>
        </div>
        <div class="zone-meta">
          <span class="zone-priority-badge priority-${escapeHtml(r.priority)}">${escapeHtml(r.priority)}</span>
          <span>${escapeHtml(zoneTypeName)}</span>
          <span>AQI ${escapeHtml(zone.aqi)}</span>
        </div>
        <div class="zone-features">${features}</div>
      </div>
    `;
  }).join('');

  // Bind click to expand
  container.querySelectorAll('.zone-card').forEach(card => {
    card.addEventListener('click', () => {
      card.classList.toggle('expanded');
      const idx = parseInt(card.dataset.zoneIdx);
      state.selectedZoneName = state.zones[idx].name;
      updateMLPanel();
      render();
    });
  });
}

/** Place in the priority list, shown there, on the route cards and on the map. */
function zoneNumber(name) {
  return `<span class="zone-number"><span class="sr-only">Priority </span>${state.zones.findIndex(z => z.name === name) + 1}<span class="sr-only">: </span></span>`;
}

function updateRouteList() {
  const container = $('route-list');

  if (!state.routesComputed) {
    container.innerHTML = '<p class="empty-state">Compute routes after running simulation.</p>';
    return;
  }

  container.innerHTML = state.routes.map(route => {
    const { status, worstAqi, smokeM, fireArrivalMin, spareMin, cutOff, besideFire } = route.safety;
    const statusLabel = status === 'safe' ? 'SAFE' : status === 'caution' ? 'CAUTION' : 'HAZARD';
    const smokeNote = smokeM > 0
      ? `Starts in heavy smoke: ${Math.round(smokeM)} m, ${formatWalk(smokeM)}, before AQI falls to 150 or less | `
      : '';
    const tightNote = spareMin < SPARE_TIME_MIN ? `, less than ${SPARE_TIME_MIN} min after a walker has passed` : '';
    const fireNote = besideFire
      ? 'Fire is beside this route now'
      : cutOff
        ? `Fire could cut this route off in ${formatMinutes(fireArrivalMin)}`
        : Number.isFinite(fireArrivalMin)
          ? `Fire could reach this route in ${formatMinutes(fireArrivalMin)}${tightNote}`
          : 'Fire has no path to this route';
    return `
      <div class="route-item">
        <div class="route-header">
          <span class="route-name">${zoneNumber(route.zoneName)}${escapeHtml(route.zoneName)} to ${escapeHtml(route.target.name)}</span>
          <span class="route-status ${status}">${statusLabel}</span>
        </div>
        <div class="route-meta">
          ${smokeNote}Distance: ${(route.distanceM / 1000).toFixed(2)} km |
          Cost: ${route.totalCost.toFixed(0)} |
          Waypoints: ${route.path.length} |
          Worst AQI: ${worstAqi} |
          ${fireNote}
        </div>
      </div>
    `;
  }).join('') + state.zonesWithoutRoute.map(z => `
      <div class="route-item">
        <div class="route-header">
          <span class="route-name">${zoneNumber(z.zoneName)}${escapeHtml(z.zoneName)}</span>
          <span class="route-status blocked">NO SAFE ROUTE</span>
        </div>
        <div class="route-meta">${escapeHtml(z.reason)}</div>
      </div>
    `).join('');
}

function formatWalk(meters) {
  const min = Math.ceil(meters / WALKING_PACE_M_MIN);
  return min <= 1 ? 'up to 1 min on foot' : `about ${min} min on foot`;
}

function buildWeightsList() {
  const container = $('weights-list');
  const weights = Object.values(RISK_FEATURE_WEIGHTS);
  const maxWeight = Math.max(...weights.map(w => w.weight));

  container.innerHTML = weights.map(w => `
    <div class="weight-item">
      <div class="weight-header">
        <span class="weight-label">${escapeHtml(w.label)}</span>
        <span class="weight-value">${(w.weight * 100).toFixed(1)}%</span>
      </div>
      <div class="weight-bar">
        <div class="weight-bar-fill" style="width:${(w.weight / maxWeight) * 100}%"></div>
      </div>
      <span class="weight-desc">${escapeHtml(w.description)}</span>
    </div>
  `).join('');
}

// ---------------------------------------------------------------------------
// Evacuation Urgency ML Model Panel
// ---------------------------------------------------------------------------

function buildMLPanel() {
  const model = getDefaultModel();
  const metrics = model.metrics;

  // Held-out metrics
  const metricsEl = $('ml-model-metrics');
  if (metricsEl) {
    metricsEl.innerHTML = `
      <div class="telemetry-grid">
        <div class="telemetry-item">
          <span class="telemetry-label">Held-out Accuracy</span>
          <span class="telemetry-value">${(metrics.accuracy * 100).toFixed(1)}%</span>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Held-out Macro F1</span>
          <span class="telemetry-value">${(metrics.macroF1 * 100).toFixed(1)}%</span>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">Train / Test</span>
          <span class="telemetry-value">${model.trainSize} / ${model.testSize}</span>
        </div>
      </div>
    `;
  }

  // Baseline comparison
  const baselinesEl = $('ml-baselines');
  if (baselinesEl) {
    const m = model.metrics;
    const maj = model.baselines.majority;
    const lin = model.baselines.linearRule;
    baselinesEl.innerHTML = `
      <div class="telemetry-grid">
        <div class="telemetry-item">
          <span class="telemetry-label">Brier Score</span>
          <span class="telemetry-value">${m.brierScore.toFixed(4)}</span>
        </div>
        <div class="telemetry-item">
          <span class="telemetry-label">ECE</span>
          <span class="telemetry-value">${m.expectedCalibrationError.toFixed(4)}</span>
        </div>
      </div>
      <table class="baseline-table">
        <tr><th>Model</th><th>Acc</th><th>F1</th><th>Brier</th></tr>
        <tr><td>MLP Ensemble</td><td>${(m.accuracy * 100).toFixed(1)}%</td><td>${(m.macroF1 * 100).toFixed(1)}%</td><td>${m.brierScore.toFixed(3)}</td></tr>
        <tr><td>Majority</td><td>${(maj.accuracy * 100).toFixed(1)}%</td><td>${(maj.macroF1 * 100).toFixed(1)}%</td><td>${maj.brierScore.toFixed(3)}</td></tr>
        <tr><td>Distance Rule</td><td>${(lin.accuracy * 100).toFixed(1)}%</td><td>${(lin.macroF1 * 100).toFixed(1)}%</td><td>${lin.brierScore.toFixed(3)}</td></tr>
      </table>
    `;
  }

  // Learned feature importances
  const impEl = $('ml-importances');
  if (impEl) {
    const maxImp = Math.max(...Object.values(model.importances));
    impEl.innerHTML = FEATURE_NAMES.map(name => `
      <div class="weight-item">
        <div class="weight-header">
          <span class="weight-label">${escapeHtml(FEATURE_LABELS[name])}</span>
          <span class="weight-value">${(model.importances[name] * 100).toFixed(1)}%</span>
        </div>
        <div class="weight-bar">
          <div class="weight-bar-fill" style="width:${(model.importances[name] / maxImp) * 100}%"></div>
        </div>
      </div>
    `).join('');
  }

  // Synthetic-data limits
  const limitsEl = $('ml-limits');
  if (limitsEl) {
    limitsEl.innerHTML = `<ul class="ml-limits-list">${MODEL_CARD.limitations.map(l => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`;
  }
}

function updateMLPanel() {
  const container = $('ml-probabilities');
  if (!container) return;

  // Looked up by name, because every refresh makes new zone objects
  const zone = state.zones.find(z => z.name === state.selectedZoneName) || state.zones[0];
  if (!zone || !zone.risk || !zone.risk.probabilities) {
    container.innerHTML = '<p class="empty-state">Run a scenario to see live model probabilities.</p>';
    return;
  }

  const probs = zone.risk.probabilities;
  const rows = PRIORITY_CLASSES.map(cls => {
    const p = probs[cls] || 0;
    const isPredicted = cls === zone.risk.predictedClass;
    return `
      <div class="zone-feature-row">
        <span style="min-width:80px">${escapeHtml(cls)}${isPredicted ? ' *' : ''}</span>
        <div class="zone-feature-bar">
          <div class="zone-feature-bar-fill" style="width:${p * 100}%"></div>
        </div>
        <span class="zone-feature-value">${(p * 100).toFixed(1)}%</span>
      </div>
    `;
  }).join('');

  const unc = zone.risk.uncertainty;
  const uncStr = unc ? `CI95: [${(unc.ci95Low * 100).toFixed(0)}%, ${(unc.ci95High * 100).toFixed(0)}%]` : '';

  container.innerHTML = `
    <p class="ml-zone-label">${escapeHtml(zone.name)}: ${escapeHtml(zone.risk.score)} ${escapeHtml(zone.risk.priority)} (* = predicted) ${uncStr}</p>
    ${rows}
  `;
}

function buildAQIReference() {
  const container = $('aqi-reference');
  container.innerHTML = PM25_AQI_BREAKPOINTS.map(bp => `
    <div class="aqi-ref-row">
      <span class="aqi-ref-swatch" style="background:${aqiColor(bp.aqiLow)}"></span>
      <span class="aqi-ref-range">${bp.aqiLow}-${bp.aqiHigh}</span>
      <span class="aqi-ref-category">${escapeHtml(bp.category)}</span>
    </div>
  `).join('');
}

// ---------------------------------------------------------------------------
// Canvas Rendering
// ---------------------------------------------------------------------------

/** Room for the legend and for the wind dial, in CSS pixels. */
const MAP_KEYS_WIDTH = 130;

function resizeCanvas() {
  // Defer to the next animation frame so CSS grid/flex layout has resolved
  // before we measure the container. On desktop the .main grid uses min-height:0
  // with flex:1, and getBoundingClientRect() can return 0x0 if called before
  // the browser has completed layout.
  requestAnimationFrame(() => {
    const container = state.canvas.parentElement;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    // Guard against zero or near-zero dimensions (layout not yet resolved).
    // Retry on the next frame rather than sizing the canvas to 0x0.
    if (rect.width < 50 || rect.height < 50) {
      requestAnimationFrame(resizeCanvas);
      return;
    }

    const dpr = window.devicePixelRatio || 1;

    state.canvas.width = Math.round(rect.width * dpr);
    state.canvas.height = Math.round(rect.height * dpr);
    state.canvas.style.width = `${rect.width}px`;
    state.canvas.style.height = `${rect.height}px`;

    state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (state.grid) {
      // On wide screens the legend and the wind dial stand beside the map
      const beside = window.matchMedia('(min-width: 1280px)').matches ? 2 * MAP_KEYS_WIDTH : 0;
      const scaleX = (rect.width - beside) / state.grid.width;
      const scaleY = rect.height / state.grid.height;
      state.cellPixelSize = Math.max(2, Math.floor(Math.min(scaleX, scaleY)));
      state.canvasOffsetX = Math.floor((rect.width - state.cellPixelSize * state.grid.width) / 2);
      state.canvasOffsetY = Math.floor((rect.height - state.cellPixelSize * state.grid.height) / 2);
    }

    render();
  });
}

function observeCanvasContainer() {
  const container = state.canvas?.parentElement;
  if (!container || typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => {
    resizeCanvas();
  });
  observer.observe(container);
}

/**
 * Color of every unburned cell, from its fuel load and elevation. Neither
 * changes while a grid is in use, so this runs once per grid.
 */
function getUnburnedColors(grid) {
  if (state.unburnedColors?.grid !== grid) {
    const colors = Array.from(grid.cells, (_, i) => {
      const fuel = grid.fuelLoad[i];
      const elevFactor = Math.min(1, grid.elevation[i] / 2000);
      const r = Math.floor(26 + fuel * 20 + elevFactor * 30);
      const g = Math.floor(58 + fuel * 30 + elevFactor * 20);
      const b = Math.floor(26 + fuel * 10);
      return `rgb(${r},${g},${b})`;
    });
    state.unburnedColors = { grid, colors };
  }
  return state.unburnedColors.colors;
}

function render() {
  if (!state.grid || !state.ctx) return;

  const ctx = state.ctx;
  const grid = state.grid;
  const cellSize = state.cellPixelSize;
  const offsetX = state.canvasOffsetX;
  const offsetY = state.canvasOffsetY;

  // Size in CSS pixels as set by resizeCanvas(); measuring the page here would
  // force a layout on every frame
  const dpr = window.devicePixelRatio || 1;
  const W = state.canvas.width / dpr;
  const H = state.canvas.height / dpr;

  // Clear
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim();
  ctx.fillRect(0, 0, W, H);

  const unburnedColors = getUnburnedColors(grid);

  // Read theme colors once per frame; reading them for every cell is slow
  const terrainColors = {
    [CELL_STATE.UNBURNABLE]: getCssVar('--unburnable'),
    [CELL_STATE.BURNED]: getCssVar('--burned'),
    [CELL_STATE.FIREBREAK]: getCssVar('--firebreak'),
    [CELL_STATE.RETARDANT]: getCssVar('--retardant'),
  };

  // Paint the map row by row, neighbors of the same color as one rectangle
  const paintCells = (colorAt) => {
    for (let y = 0; y < grid.height; y++) {
      let from = 0;
      let color = colorAt(0, y);
      for (let x = 1; x <= grid.width; x++) {
        const next = x < grid.width ? colorAt(x, y) : undefined;
        if (next === color && x < grid.width) continue;
        if (color) {
          ctx.fillStyle = color;
          ctx.fillRect(offsetX + from * cellSize, offsetY + y * cellSize, (x - from) * cellSize, cellSize);
        }
        from = x;
        color = next;
      }
    }
  };

  // Draw terrain cells FIRST so the smoke plume can overlay them
  paintCells((x, y) => {
    const idx = grid.index(x, y);
    switch (grid.cells[idx]) {
      case CELL_STATE.UNBURNED:
        return unburnedColors[idx];
      case CELL_STATE.BURNING: {
        // Animated fire color based on burn timer
        const intensity = grid.burnTimer[idx] / 8;
        return `rgb(255,${Math.floor(77 + intensity * 100)},${Math.floor(intensity * 30)})`;
      }
      default:
        return terrainColors[grid.cells[idx]];
    }
  });

  // Draw smoke plume AFTER terrain with semi-transparent compositing so the
  // Plume layer toggle visibly overlays smoke on the map
  if (state.showPlume && state.plume) {
    const smokeColors = new Map();
    paintCells((x, y) => {
      const aqi = state.plume[y]?.[x]?.aqi;
      if (!(aqi > 50)) return null;
      if (!smokeColors.has(aqi)) {
        smokeColors.set(aqi, hexToRgba(aqiColor(aqi), Math.min(0.55, (aqi / 300) * 0.55)));
      }
      return smokeColors.get(aqi);
    });
  }

  // Draw grid lines
  if (state.showGrid) {
    ctx.strokeStyle = getCssVar('--border');
    ctx.lineWidth = 0.5;
    for (let x = 0; x <= grid.width; x++) {
      ctx.beginPath();
      ctx.moveTo(offsetX + x * cellSize, offsetY);
      ctx.lineTo(offsetX + x * cellSize, offsetY + grid.height * cellSize);
      ctx.stroke();
    }
    for (let y = 0; y <= grid.height; y++) {
      ctx.beginPath();
      ctx.moveTo(offsetX, offsetY + y * cellSize);
      ctx.lineTo(offsetX + grid.width * cellSize, offsetY + y * cellSize);
      ctx.stroke();
    }
  }

  // Draw evacuation routes
  if (state.showRoutes && state.routes.length > 0) {
    for (let i = 0; i < state.routes.length; i++) {
      const route = state.routes[i];
      if (!route.path || route.path.length < 2) continue;

      ctx.beginPath();
      const routeColors = { safe: '#00c853', caution: '#ffab00', blocked: '#ff1744' };
      ctx.strokeStyle = hexToRgba(routeColors[route.safety.status], i === 0 ? 1 : 0.7);
      ctx.lineWidth = i === 0 ? 3 : 1.5;
      ctx.setLineDash(i === 0 ? [] : [4, 4]);

      for (let j = 0; j < route.path.length; j++) {
        const p = route.path[j];
        const px = offsetX + p.x * cellSize + cellSize / 2;
        const py = offsetY + p.y * cellSize + cellSize / 2;
        if (j === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Draw shelters
  if (state.scenario?.shelters) {
    for (const shelter of state.scenario.shelters) {
      const px = offsetX + shelter.x * cellSize + cellSize / 2;
      const py = offsetY + shelter.y * cellSize + cellSize / 2;

      // Shield icon
      ctx.beginPath();
      ctx.moveTo(px, py - 8);
      ctx.lineTo(px + 6, py - 4);
      ctx.lineTo(px + 6, py + 2);
      ctx.lineTo(px, py + 8);
      ctx.lineTo(px - 6, py + 2);
      ctx.lineTo(px - 6, py - 4);
      ctx.closePath();
      ctx.fillStyle = '#00b0ff';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  if (state.showZones && state.zones.length > 0) drawCommunities(ctx, grid, cellSize, offsetX, offsetY);

  drawWindIndicator();
}

/**
 * Draw a numbered marker for every community, with the names under the markers
 * so that no marker is ever hidden. The number is the place in the priority
 * list. A name stands right beside its marker or is left out: small maps name
 * the selected and the most urgent community, larger ones all that fit.
 */
function drawCommunities(ctx, grid, cellSize, offsetX, offsetY) {
  const priorityColors = {
    IMMEDIATE: '#ff1744',
    EVACUATE: '#ff4d00',
    PREPARE: '#ffab00',
    MONITOR: '#00c853',
  };
  const center = p => ({ x: (p.x + 0.5) * cellSize, y: (p.y + 0.5) * cellSize });
  const dots = state.zones.map((zone, i) => {
    const selected = zone.name === state.selectedZoneName;
    return { ...center(zone), r: (cellSize < 5 ? 6 : 8) + (selected ? 1 : 0), zone, number: i + 1, selected };
  });
  const shelters = (state.scenario.shelters || []).map(s => ({ ...center(s), r: 8 }));
  const [first, ...rest] = dots;
  const byNeed = [...dots.filter(d => d.selected), first, ...(cellSize >= 7 ? rest : [])];

  ctx.save();
  ctx.translate(offsetX, offsetY);

  // White on a dark outline reads on the dark map in both themes and on paper
  ctx.font = '600 10px -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.fillStyle = '#fff';
  const size = { w: grid.width * cellSize, h: grid.height * cellSize };
  const placed = [];
  for (const dot of new Set(byNeed)) {
    const others = [...dots.filter(d => d !== dot), ...shelters];
    const box = placeName(dot.zone.name, t => ctx.measureText(t).width + 4, dot, others, placed, size);
    if (!box) continue;
    placed.push(box);
    const side = box.x >= dot.x ? 'left' : box.x + box.w <= dot.x ? 'right' : 'center';
    ctx.textAlign = side;
    const x = side === 'left' ? box.x + 2 : side === 'right' ? box.x + box.w - 2 : box.x + box.w / 2;
    box.lines.forEach((line, i) => {
      const y = box.y + 1 + (i + 0.5) * LINE_HEIGHT;
      ctx.strokeText(line, x, y);
      ctx.fillText(line, x, y);
    });
  }

  // The most urgent and the selected community on top of the others
  ctx.textAlign = 'center';
  ctx.font = `700 ${cellSize < 5 ? 9 : 10}px -apple-system, sans-serif`;
  for (const dot of [...dots].reverse().sort((a, b) => a.selected - b.selected)) {
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
    ctx.fillStyle = priorityColors[dot.zone.risk.priority] || '#888';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = dot.selected ? 3 : 1.5;
    ctx.stroke();
    ctx.fillStyle = '#000';
    ctx.fillText(dot.number, dot.x, dot.y + 0.5);
  }
  ctx.restore();
}

/** Draw the wind dial on its own canvas, so it never lies on the map. */
function drawWindIndicator() {
  const canvas = $('wind-dial');
  const deg = parseFloat($('wind-direction').value);
  const speed = parseFloat($('wind-speed').value);
  const dpr = window.devicePixelRatio || 1;
  const theme = document.documentElement.getAttribute('data-theme');
  const key = [deg, speed, dpr, theme].join();
  if (state.windDialKey === key) return;
  state.windDialKey = key;

  canvas.width = Math.round(80 * dpr);
  canvas.height = Math.round(90 * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (speed === 0) return;

  const cx = 40;
  const cy = 40;
  const radius = 30;

  // Circle background
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fill();
  ctx.strokeStyle = getCssVar('--border-light');
  ctx.lineWidth = 1;
  ctx.stroke();

  // Wind arrow (points where wind blows TOWARD)
  const towardRad = ((deg + 180) % 360 - 90) * Math.PI / 180;
  const arrowLen = radius * 0.7;

  ctx.beginPath();
  ctx.moveTo(cx - arrowLen * Math.cos(towardRad), cy - arrowLen * Math.sin(towardRad));
  ctx.lineTo(cx + arrowLen * Math.cos(towardRad), cy + arrowLen * Math.sin(towardRad));
  ctx.strokeStyle = getCssVar('--accent');
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Arrowhead
  const ax = cx + arrowLen * Math.cos(towardRad);
  const ay = cy + arrowLen * Math.sin(towardRad);
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(ax - 8 * Math.cos(towardRad - 0.4), ay - 8 * Math.sin(towardRad - 0.4));
  ctx.lineTo(ax - 8 * Math.cos(towardRad + 0.4), ay - 8 * Math.sin(towardRad + 0.4));
  ctx.closePath();
  ctx.fillStyle = getCssVar('--accent');
  ctx.fill();

  // Speed label
  ctx.fillStyle = getCssVar('--text-primary');
  ctx.font = '10px -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${speed} mph`, cx, cy + radius + 14);
}

function getCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

// ---------------------------------------------------------------------------
// SVG Charts
// ---------------------------------------------------------------------------

function renderAQIChart() {
  const svg = $('aqi-chart');
  if (!svg || !state.plume) return;

  const W = 400, H = 200;
  const padL = 40, padR = 20, padT = 20, padB = 30;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  // Compute downwind profile: sample along the wind direction from source
  const scenario = state.scenario;
  const windDeg = parseFloat($('wind-direction').value);
  const windRad = ((windDeg + 180) % 360) * Math.PI / 180;
  const windUx = Math.sin(windRad);
  const windUy = Math.cos(windRad);

  // Find source (centroid of burning cells or ignition point)
  let sx = scenario.ignitions[0]?.x || 0;
  let sy = scenario.ignitions[0]?.y || 0;

  const profile = [];
  const maxDist = Math.max(state.grid.width, state.grid.height);
  for (let d = 0; d < maxDist; d++) {
    const gx = Math.round(sx + windUx * d);
    // Grid Y increases southward (up = North = -dy), matching engine/plume.js
    const gy = Math.round(sy - windUy * d);
    if (gx < 0 || gx >= state.grid.width || gy < 0 || gy >= state.grid.height) break;
    const cell = state.plume[gy]?.[gx];
    if (cell) {
      profile.push({ dist: d * state.grid.cellSizeM, aqi: cell.aqi, pm25: cell.pm25UgM3 });
    }
  }

  if (profile.length === 0) {
    svg.innerHTML = '<text x="200" y="100" text-anchor="middle" fill="var(--text-muted)" font-size="12">No plume data</text>';
    return;
  }

  const maxAQI = Math.max(...profile.map(p => p.aqi), 100);
  const maxDistM = profile[profile.length - 1].dist;

  let html = '';

  // AQI category background bands
  const bands = [
    { max: 50, color: '#00e400', label: 'Good' },
    { max: 100, color: '#ffff00', label: 'Moderate' },
    { max: 150, color: '#ff7e00', label: 'USG' },
    { max: 200, color: '#ff0000', label: 'Unhealthy' },
    { max: 300, color: '#8f3f97', label: 'Very Unhealthy' },
    { max: 500, color: '#7e0023', label: 'Hazardous' },
  ];

  for (const band of bands) {
    const y1 = padT + chartH - (Math.min(band.max, maxAQI) / maxAQI) * chartH;
    const prevMax = bands[bands.indexOf(band) - 1]?.max || 0;
    const y2 = padT + chartH - (Math.min(prevMax, maxAQI) / maxAQI) * chartH;
    if (y1 < padT + chartH) {
      html += `<rect x="${padL}" y="${y1}" width="${chartW}" height="${Math.max(0, y2 - y1)}" fill="${band.color}" opacity="0.15"/>`;
    }
  }

  // Axes
  html += `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + chartH}" stroke="var(--border-light)" stroke-width="1"/>`;
  html += `<line x1="${padL}" y1="${padT + chartH}" x2="${padL + chartW}" y2="${padT + chartH}" stroke="var(--border-light)" stroke-width="1"/>`;

  // Y-axis labels
  for (let i = 0; i <= 4; i++) {
    const val = (maxAQI / 4) * i;
    const y = padT + chartH - (val / maxAQI) * chartH;
    html += `<text x="${padL - 6}" y="${y + 4}" text-anchor="end" fill="var(--text-muted)" font-size="9">${Math.round(val)}</text>`;
  }

  // X-axis labels
  for (let i = 0; i <= 4; i++) {
    const val = (maxDistM / 4) * i;
    const x = padL + (val / maxDistM) * chartW;
    html += `<text x="${x}" y="${padT + chartH + 14}" text-anchor="middle" fill="var(--text-muted)" font-size="9">${(val / 1000).toFixed(1)}km</text>`;
  }

  // AQI line
  const points = profile.map(p => {
    const x = padL + (p.dist / maxDistM) * chartW;
    const y = padT + chartH - (p.aqi / maxAQI) * chartH;
    return `${x},${y}`;
  }).join(' ');

  html += `<polyline points="${points}" fill="none" stroke="var(--accent)" stroke-width="2"/>`;

  // Axis titles
  html += `<text x="${padL + chartW / 2}" y="${H - 4}" text-anchor="middle" fill="var(--text-muted)" font-size="10">Downwind Distance</text>`;
  html += `<text x="12" y="${padT + chartH / 2}" text-anchor="middle" fill="var(--text-muted)" font-size="10" transform="rotate(-90,12,${padT + chartH / 2})">AQI</text>`;

  svg.innerHTML = html;
}

function renderIntensityChart(fb) {
  const svg = $('intensity-chart');
  if (!svg || !fb) return;

  const W = 400, H = 200;
  const padL = 50, padR = 50, padT = 20, padB = 30;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  // Data: intensity and flame length at different wind speeds
  const baseParams = getFireParams();
  const windSpeeds = [0, 5, 10, 15, 20, 30, 40, 50, 60, 80];
  const data = windSpeeds.map(ws => {
    const result = computeFireBehavior({ ...baseParams, windSpeedMph: ws });
    return {
      wind: ws,
      intensity: result.byramIntensity_kWM,
      flame: result.flameLength_m,
      ros: result.rateOfSpread_mMin,
    };
  });

  const maxIntensity = Math.max(...data.map(d => d.intensity), 1);
  const maxFlame = Math.max(...data.map(d => d.flame), 1);

  let html = '';

  // Axes
  html += `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + chartH}" stroke="var(--border-light)" stroke-width="1"/>`;
  html += `<line x1="${padL}" y1="${padT + chartH}" x2="${padL + chartW}" y2="${padT + chartH}" stroke="var(--border-light)" stroke-width="1"/>`;
  html += `<line x1="${padL + chartW}" y1="${padT}" x2="${padL + chartW}" y2="${padT + chartH}" stroke="var(--border-light)" stroke-width="1"/>`;

  // Y-axis labels (left: intensity)
  for (let i = 0; i <= 4; i++) {
    const val = (maxIntensity / 4) * i;
    const y = padT + chartH - (val / maxIntensity) * chartH;
    html += `<text x="${padL - 6}" y="${y + 4}" text-anchor="end" fill="var(--accent)" font-size="9">${Math.round(val)}</text>`;
  }

  // Y-axis labels (right: flame length)
  for (let i = 0; i <= 4; i++) {
    const val = (maxFlame / 4) * i;
    const y = padT + chartH - (val / maxFlame) * chartH;
    html += `<text x="${padL + chartW + 6}" y="${y + 4}" text-anchor="start" fill="var(--info)" font-size="9">${val.toFixed(1)}</text>`;
  }

  // X-axis labels
  for (let i = 0; i < data.length; i++) {
    const x = padL + (i / (data.length - 1)) * chartW;
    html += `<text x="${x}" y="${padT + chartH + 14}" text-anchor="middle" fill="var(--text-muted)" font-size="9">${data[i].wind}</text>`;
  }

  // Intensity bars
  const barWidth = chartW / data.length * 0.6;
  for (let i = 0; i < data.length; i++) {
    const x = padL + (i / (data.length - 1)) * chartW - barWidth / 2;
    const barH = (data[i].intensity / maxIntensity) * chartH;
    const y = padT + chartH - barH;
    const isCurrent = Math.abs(data[i].wind - baseParams.windSpeedMph) < 3;
    html += `<rect x="${x}" y="${y}" width="${barWidth}" height="${barH}" fill="var(--accent)" opacity="${isCurrent ? 1 : 0.4}" rx="2"/>`;
  }

  // Flame length line
  const flamePoints = data.map((d, i) => {
    const x = padL + (i / (data.length - 1)) * chartW;
    const y = padT + chartH - (d.flame / maxFlame) * chartH;
    return `${x},${y}`;
  }).join(' ');
  html += `<polyline points="${flamePoints}" fill="none" stroke="var(--info)" stroke-width="2"/>`;

  // Data point circles on flame line
  for (let i = 0; i < data.length; i++) {
    const x = padL + (i / (data.length - 1)) * chartW;
    const y = padT + chartH - (data[i].flame / maxFlame) * chartH;
    html += `<circle cx="${x}" cy="${y}" r="3" fill="var(--info)"/>`;
  }

  // Legend
  html += `<rect x="${padL + 10}" y="${padT + 5}" width="10" height="10" fill="var(--accent)" rx="2"/>`;
  html += `<text x="${padL + 24}" y="${padT + 14}" fill="var(--text-muted)" font-size="9">Intensity (kW/m)</text>`;
  html += `<line x1="${padL + 130}" y1="${padT + 10}" x2="${padL + 145}" y2="${padT + 10}" stroke="var(--info)" stroke-width="2"/>`;
  html += `<text x="${padL + 150}" y="${padT + 14}" fill="var(--text-muted)" font-size="9">Flame (m)</text>`;

  // Axis titles
  html += `<text x="${padL + chartW / 2}" y="${H - 4}" text-anchor="middle" fill="var(--text-muted)" font-size="10">Wind Speed (mph)</text>`;

  svg.innerHTML = html;
}

// ---------------------------------------------------------------------------
// Simulation Control
// ---------------------------------------------------------------------------

/**
 * Advance one tick. With last set to false only the fire moves: the caller
 * takes more ticks at once and shows the map after the final one.
 */
function stepSimulation(last = true) {
  if (!state.grid || !state.fireBehavior) return;

  const params = {
    fuelModelId: $('fuel-model').value,
    windSpeedMph: parseFloat($('wind-speed').value),
    windDirectionDeg: parseFloat($('wind-direction').value),
    slopeDeg: parseFloat($('slope').value),
    slopeAspectDeg: state.scenario?.fire?.slopeAspectDeg || 180,
    deadFuelMoisture: parseFloat($('fuel-moisture').value) / 100,
    tickMinutes: state.scenario?.fire?.tickMinutes || 1,
    random: state.prng,
    burnDurationTicks: 5,
  };

  const stats = stepFire(state.grid, params);
  state.telemetryHistory.push(stats);

  // Keep history bounded
  if (state.telemetryHistory.length > 200) {
    state.telemetryHistory = state.telemetryHistory.slice(-200);
  }

  if (!last) return;

  updateTelemetry();

  // Recompute smoke, zones and routes every third tick while running. A single
  // step shows the fire at once and refreshes the rest right after, so what is
  // on screen while paused is always current
  const fireOut = stats.burning === 0 && stats.newIgnitions === 0;
  if (fireOut || (state.running && state.grid.tick % 3 === 0)) refreshConditions();
  else if (!state.running) refreshSoon(0);

  render();

  // Stop if fire is out
  if (fireOut && state.grid.tick > 0) {
    stopSimulation();
    toast('Fire simulation complete - no active burning cells', 'success');
  }
}

function startSimulation() {
  if (state.running) return;
  state.running = true;
  $('btn-run').textContent = 'Pause';
  $('btn-run').classList.remove('btn-primary');
  $('btn-run').classList.add('btn-secondary');

  const interval = 1000 / state.simSpeed;
  state.simInterval = setInterval(() => stepSimulation(), interval);
}

function stopSimulation() {
  state.running = false;
  if (state.simInterval) {
    clearInterval(state.simInterval);
    state.simInterval = null;
  }
  $('btn-run').textContent = 'Run';
  $('btn-run').classList.add('btn-primary');
  $('btn-run').classList.remove('btn-secondary');
}

function resetSimulation() {
  stopSimulation();
  loadScenario(state.scenarioId);
}

// ---------------------------------------------------------------------------
// Canvas Interaction
// ---------------------------------------------------------------------------

function canvasToCell(clientX, clientY) {
  const rect = state.canvas.getBoundingClientRect();
  const x = clientX - rect.left - state.canvasOffsetX;
  const y = clientY - rect.top - state.canvasOffsetY;
  const cellX = Math.floor(x / state.cellPixelSize);
  const cellY = Math.floor(y / state.cellPixelSize);
  return { x: cellX, y: cellY };
}

function handleCanvasClick(e) {
  if (!state.grid) return;
  const cell = canvasToCell(e.clientX, e.clientY);
  if (!state.grid.inBounds(cell.x, cell.y)) return;

  switch (state.interactionMode) {
    case 'ignite':
      if (state.grid.ignite(cell.x, cell.y, 8)) {
        toast(`Ignition point dropped at (${cell.x}, ${cell.y})`, 'warning');
        refreshConditions();
        render();
      }
      break;
    case 'firebreak':
      state.grid.setState(cell.x, cell.y, CELL_STATE.FIREBREAK);
      render();
      break;
    case 'retardant':
      state.grid.setState(cell.x, cell.y, CELL_STATE.RETARDANT);
      render();
      break;
  }
}

function handleCanvasMouseDown(e) {
  if (state.interactionMode === 'ignite') {
    handleCanvasClick(e);
    return;
  }
  state.isDrawing = true;
  state.lastDrawCell = canvasToCell(e.clientX, e.clientY);
  handleCanvasClick(e);
}

function handleCanvasMouseMove(e) {
  const cell = canvasToCell(e.clientX, e.clientY);
  $('map-coords').textContent = state.grid?.inBounds(cell.x, cell.y)
    ? `${cell.x}, ${cell.y}`
    : '--, --';

  if (!state.isDrawing || !state.grid) return;
  if (state.interactionMode === 'ignite') return;

  const newState = state.interactionMode === 'firebreak'
    ? CELL_STATE.FIREBREAK
    : CELL_STATE.RETARDANT;

  if (state.lastDrawCell) {
    state.grid.drawLine(
      state.lastDrawCell.x, state.lastDrawCell.y,
      cell.x, cell.y,
      newState
    );
  }
  state.lastDrawCell = cell;
  render();
}

function handleCanvasMouseUp() {
  if (state.isDrawing) {
    refreshConditions();
    updateTelemetry();
    render();
  }
  state.isDrawing = false;
  state.lastDrawCell = null;
}

/**
 * Finish a line that leaves the map. A fast drag can skip the last cells, and
 * a gap at the map edge would let the fire around the end of the line.
 */
function handleCanvasMouseLeave(e) {
  handleCanvasMouseMove(e);
  handleCanvasMouseUp();
}

// ---------------------------------------------------------------------------
// Evacuation Routes
// ---------------------------------------------------------------------------

function computeRoutes() {
  if (!state.grid || !state.zones.length) {
    toast('Run a scenario first', 'warning');
    return;
  }

  finishRefresh();
  state.routesComputed = true;
  updateRoutes();
  render();
  toast(`Computed ${state.routes.length} evacuation routes`, 'success');
}

/**
 * Show the routes the last zone update found. Runs no search of its own.
 */
function updateRoutes() {
  const { routes, withoutRoute } = listRoutes(state.zones, state.scenario?.shelters);
  state.routes = routes;
  state.zonesWithoutRoute = withoutRoute;
  updateRouteList();
}

// ---------------------------------------------------------------------------
// Guided Demo
// ---------------------------------------------------------------------------

function updateDemoPanel() {
  const step = state.demoSteps[state.demoStep];
  if (!step) return;

  $('demo-step-indicator').textContent = `Step ${step.step} of ${state.demoSteps.length}`;
  $('demo-step-title').textContent = step.title;
  $('demo-step-desc').textContent = step.description;
  $('demo-narration').textContent = state.demoActive ? step.narration : '';
  $('demo-progress-bar').style.width = `${(state.demoStep / state.demoSteps.length) * 100}%`;

  $('btn-demo-prev').disabled = state.demoStep === 0;

  if (state.demoStep === 0 && !state.demoActive) {
    $('btn-demo-next').textContent = 'Show me';
  } else if (state.demoStep === state.demoSteps.length - 1) {
    $('btn-demo-next').textContent = 'Finish';
  } else {
    $('btn-demo-next').textContent = 'Next Step';
  }

  $('btn-demo-exit').style.display = state.demoActive ? 'inline-flex' : 'none';
}

function demoNext() {
  if (!state.demoActive && state.demoStep === 0) {
    state.demoActive = true;
    executeDemoStep(0);
    updateDemoPanel();
    return;
  }

  if (state.demoStep < state.demoSteps.length - 1) {
    state.demoStep++;
    executeDemoStep(state.demoStep);
    updateDemoPanel();
  } else {
    // Demo complete
    state.demoActive = false;
    toast('Tour complete. Export a report to finish.', 'success');
    updateDemoPanel();
  }
}

function demoPrev() {
  if (state.demoStep > 0) {
    state.demoStep--;
    updateDemoPanel();
  }
}

function demoExit() {
  state.demoActive = false;
  state.demoStep = 0;
  updateDemoPanel();
}

function showMe() {
  // Scroll the demo panel into view
  const panel = $('demo-panel');
  if (panel) {
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  // Start or restart the tour if not currently active
  if (!state.demoActive) {
    state.demoStep = 0;
    demoNext();
  }
}

function executeDemoStep(stepIdx) {
  const step = state.demoSteps[stepIdx];
  if (!step) return;

  switch (step.action) {
    case 'load_scenario':
      // Already loaded
      break;
    case 'show_fire_behavior':
      computeAndDisplayFireBehavior();
      document.querySelector('#fire-results-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      break;
    case 'run_simulation':
      // Run several steps
      for (let i = 1; i <= 10; i++) {
        stepSimulation(i === 10);
      }
      finishRefresh();
      break;
    case 'show_plume':
      state.showPlume = true;
      refreshConditions();
      render();
      break;
    case 'show_routes':
      state.showRoutes = true;
      computeRoutes();
      break;
    case 'export_report':
      toast('Use the Export panel to download your situation report', 'success');
      break;
  }
}

// ---------------------------------------------------------------------------
// Export Functions
// ---------------------------------------------------------------------------

function doExportGeoJSON() {
  if (!state.grid) return;
  const geojson = exportFirePerimeterGeoJSON(state.grid, {
    scenarioName: state.scenario?.name || 'EmberWatch',
    origin: state.scenario?.origin,
  });
  downloadFile(JSON.stringify(geojson, null, 2), 'emberwatch-fire-perimeter.geojson', 'application/geo+json');
  toast('GeoJSON fire perimeter exported', 'success');
}

function doExportPlumeGeoJSON() {
  if (!state.plume) {
    toast('No plume data to export', 'warning');
    return;
  }
  const geojson = exportPlumeGeoJSON(state.plume, {
    scenarioName: state.scenario?.name || 'Smoke Plume',
    origin: state.scenario?.origin,
    cellSizeM: state.grid?.cellSizeM || 30,
  });
  downloadFile(JSON.stringify(geojson, null, 2), 'emberwatch-smoke-plume.geojson', 'application/geo+json');
  toast('GeoJSON smoke plume exported', 'success');
}

function doExportZonesGeoJSON() {
  finishRefresh();
  if (state.zones.length === 0) {
    toast('No zone data to export', 'warning');
    return;
  }
  const geojson = exportZonesGeoJSON(state.zones, {
    scenarioName: state.scenario?.name || 'Vulnerable Zones',
    origin: state.scenario?.origin,
    cellSizeM: state.grid?.cellSizeM || 30,
  });
  downloadFile(JSON.stringify(geojson, null, 2), 'emberwatch-zones.geojson', 'application/geo+json');
  toast('GeoJSON vulnerable zones exported', 'success');
}

function doExportRoutesGeoJSON() {
  finishRefresh();
  if (state.routes.length === 0) {
    toast('Compute evacuation routes first', 'warning');
    return;
  }
  const geojson = exportRoutesGeoJSON(state.routes, {
    scenarioName: state.scenario?.name || 'Evacuation Routes',
    origin: state.scenario?.origin,
    cellSizeM: state.grid?.cellSizeM || 30,
  });
  downloadFile(JSON.stringify(geojson, null, 2), 'emberwatch-routes.geojson', 'application/geo+json');
  toast('GeoJSON evacuation routes exported', 'success');
}

function doExportCSV() {
  if (state.telemetryHistory.length === 0) {
    toast('Run the simulation first to generate telemetry', 'warning');
    return;
  }
  const csv = exportTelemetryCSV(state.telemetryHistory);
  downloadFile(csv, 'emberwatch-telemetry.csv', 'text/csv');
  toast('Telemetry CSV exported', 'success');
}

function doExportJSON() {
  if (!state.grid || !state.fireBehavior) return;
  finishRefresh();
  const { routes, withoutRoute, onlyHazard } = listRoutes(state.zones, state.scenario?.shelters);
  const report = exportSituationReport({
    scenario: state.scenario,
    fireBehavior: state.fireBehavior,
    grid: state.grid,
    plume: state.plume,
    zones: state.zones,
    routes,
    zonesWithoutRoute: withoutRoute,
    zonesOnlyHazard: onlyHazard,
    telemetryHistory: state.telemetryHistory,
  });
  downloadFile(JSON.stringify(report, null, 2), 'emberwatch-situation-report.json', 'application/json');
  toast('Situation report JSON exported', 'success');
}

function doExportZoneCSV() {
  finishRefresh();
  if (state.zones.length === 0) {
    toast('No zone data to export', 'warning');
    return;
  }
  const csv = exportZoneRiskCSV(state.zones);
  downloadFile(csv, 'emberwatch-zone-risk.csv', 'text/csv');
  toast('Zone risk CSV exported', 'success');
}

// ---------------------------------------------------------------------------
// Toast Notifications
// ---------------------------------------------------------------------------

function toast(message, type = 'info') {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);

  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  }, 3000);
}

// ---------------------------------------------------------------------------
// Event Binding
// ---------------------------------------------------------------------------

function bindEvents() {
  // Theme
  $('theme-toggle').addEventListener('click', toggleTheme);
  window.addEventListener('beforeprint', () => showTheme('light'));
  window.addEventListener('afterprint', () => showTheme(state.theme));

  // Scenario
  $('scenario-select').addEventListener('change', (e) => {
    loadScenario(e.target.value);
  });

  // Sliders
  ['wind-speed', 'wind-direction', 'slope', 'fuel-moisture', 'sim-speed'].forEach(id => {
    $(id).addEventListener('input', () => {
      updateSliderLabels();
      if (id === 'sim-speed') {
        state.simSpeed = parseFloat($('sim-speed').value);
        if (state.running) {
          stopSimulation();
          startSimulation();
        }
      } else {
        computeAndDisplayFireBehavior();
        computePlume();
        render();
        refreshSoon();
      }
    });
    $(id).addEventListener('change', finishRefresh);
  });

  // Fuel model
  $('fuel-model').addEventListener('change', () => {
    computeAndDisplayFireBehavior();
    refreshConditions();
    render();
  });

  // Compute button
  $('btn-compute').addEventListener('click', () => {
    computeAndDisplayFireBehavior();
    refreshConditions();
    render();
    toast('Fire behavior computed', 'success');
  });

  // Interaction mode buttons
  $('btn-ignite-mode').addEventListener('click', () => setInteractionMode('ignite'));
  $('btn-firebreak-mode').addEventListener('click', () => setInteractionMode('firebreak'));
  $('btn-retardant-mode').addEventListener('click', () => setInteractionMode('retardant'));

  // Simulation controls
  $('btn-run').addEventListener('click', () => {
    if (state.running) {
      stopSimulation();
      refreshConditions();
      render();
    } else startSimulation();
  });
  $('btn-step').addEventListener('click', () => stepSimulation());
  $('btn-reset').addEventListener('click', resetSimulation);

  // Map toolbar toggles
  $('btn-toggle-plume').addEventListener('click', () => {
    state.showPlume = !state.showPlume;
    $('btn-toggle-plume').classList.toggle('active', state.showPlume);
    render();
  });
  $('btn-toggle-zones').addEventListener('click', () => {
    state.showZones = !state.showZones;
    $('btn-toggle-zones').classList.toggle('active', state.showZones);
    render();
  });
  $('btn-toggle-routes').addEventListener('click', () => {
    state.showRoutes = !state.showRoutes;
    $('btn-toggle-routes').classList.toggle('active', state.showRoutes);
    render();
  });
  $('btn-toggle-grid').addEventListener('click', () => {
    state.showGrid = !state.showGrid;
    $('btn-toggle-grid').classList.toggle('active', state.showGrid);
    render();
  });

  // Set initial toggle states
  $('btn-toggle-plume').classList.add('active');
  $('btn-toggle-zones').classList.add('active');
  $('btn-toggle-routes').classList.add('active');

  // Canvas events
  state.canvas.addEventListener('mousedown', handleCanvasMouseDown);
  state.canvas.addEventListener('mousemove', handleCanvasMouseMove);
  state.canvas.addEventListener('mouseup', handleCanvasMouseUp);
  state.canvas.addEventListener('mouseleave', handleCanvasMouseLeave);

  // Touch events for mobile
  state.canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const touch = e.touches[0];
    handleCanvasMouseDown({ clientX: touch.clientX, clientY: touch.clientY });
  });
  state.canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const touch = e.touches[0];
    handleCanvasMouseMove({ clientX: touch.clientX, clientY: touch.clientY });
  });
  state.canvas.addEventListener('touchend', handleCanvasMouseUp);
  state.canvas.addEventListener('touchcancel', handleCanvasMouseUp);

  // Routes
  $('btn-compute-routes').addEventListener('click', computeRoutes);

  // Export
  $('btn-export-geojson').addEventListener('click', doExportGeoJSON);
  $('btn-export-plume').addEventListener('click', doExportPlumeGeoJSON);
  $('btn-export-zones-geojson').addEventListener('click', doExportZonesGeoJSON);
  $('btn-export-routes').addEventListener('click', doExportRoutesGeoJSON);
  $('btn-export-csv').addEventListener('click', doExportCSV);
  $('btn-export-json').addEventListener('click', doExportJSON);
  $('btn-export-zones').addEventListener('click', doExportZoneCSV);

  // Demo
  $('btn-demo-next').addEventListener('click', demoNext);
  $('btn-demo-prev').addEventListener('click', demoPrev);
  $('btn-demo-exit').addEventListener('click', demoExit);

  // Header Show me button
  $('btn-show-me').addEventListener('click', showMe);

  // Resize
  window.addEventListener('resize', resizeCanvas);

  // Online/offline
  window.addEventListener('online', updateOfflineStatus);
  window.addEventListener('offline', updateOfflineStatus);
}

function setInteractionMode(mode) {
  state.interactionMode = mode;

  // Update button states
  $('btn-ignite-mode').classList.toggle('active', mode === 'ignite');
  $('btn-firebreak-mode').classList.toggle('active', mode === 'firebreak');
  $('btn-retardant-mode').classList.toggle('active', mode === 'retardant');

  // Update toolbar label
  const labels = {
    ignite: 'Select mode: Ignite (click to drop fire)',
    firebreak: 'Select mode: Firebreak (drag to draw)',
    retardant: 'Select mode: Retardant (drag to draw)',
  };
  $('toolbar-mode').textContent = labels[mode];

  // Update cursor
  state.canvas.style.cursor = mode === 'ignite' ? 'crosshair' : 'cell';
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
