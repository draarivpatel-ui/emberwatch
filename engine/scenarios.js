/**
 * EmberWatch Regional Scenario Definitions
 * Four realistic wildfire scenarios for the guided judge demo.
 * Pure JavaScript, zero external dependencies.
 */

import { FUEL_MODELS } from './rothermel.js';
import { ZONE_TYPES } from './evacuate.js';

// ---------------------------------------------------------------------------
// Scenario Definitions
// ---------------------------------------------------------------------------

export const SCENARIOS = {
  CALIFORNIA_CHAPARRAL: {
    id: 'CALIFORNIA_CHAPARRAL',
    name: 'California Chaparral - Santa Ana Winds',
    shortName: 'CA Chaparral',
    region: 'Southern California',
    description:
      'Wind-driven chaparral fire under extreme Santa Ana conditions. ' +
      'Dry northeast winds push fire rapidly through dense brush toward WUI communities. ' +
      'Based on conditions similar to the 2017 Thomas Fire and 2003 Cedar Fire.',
    longDescription:
      'Santa Ana winds create extreme fire behavior in Southern California chaparral. ' +
      'Single-digit fuel moistures, strong northeast winds, and steep terrain combine to produce ' +
      'rapid fire spread. This scenario tests the Rothermel model\'s ' +
      'ability to capture wind-driven extreme fire behavior and the evacuation router\'s ' +
      'capacity to find safe corridors through rapidly changing conditions.',

    // Grid configuration
    grid: { width: 60, height: 40, cellSizeM: 30 },

    // Geographic origin for GeoJSON export (San Gabriel Mountains, CA)
    origin: { lat: 34.05, lon: -118.25 },

    // Discrete road exit nodes (real egress points, not arbitrary map edges)
    roadExits: [
      { id: 'fairgrounds', x: 2, y: 38, name: 'Fairgrounds Evacuation Center' },
      { id: 'north-school', x: 5, y: 2, name: 'North Ridge Shelter' },
      { id: 'canyon-road', x: 25, y: 39, name: 'Canyon Ridge Drive Exit' },
    ],

    // Fire behavior parameters
    fire: {
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 30,
      windDirectionDeg: 45, // Santa Ana: from NE, blowing toward SW
      slopeDeg: 25,
      slopeAspectDeg: 45, // NE-facing slope: uphill SW, aligned with wind-driven spread
      deadFuelMoisture: 0.04,
      tickMinutes: 2,
    },

    // Smoke plume parameters
    plume: {
      emissionRateGs: 5000,
      windSpeedMs: 20,
      windDirectionDeg: 45,
      stabilityClass: 'D',
      plumeHeightM: 100,
      backgroundPm25: 8,
    },

    // Terrain: elevation function (x, y) => meters
    terrain: {
      type: 'ridge',
      baseElevation: 200,
      ridgeHeight: 800,
      ridgeDirection: 'NW_SE',
    },

    // Initial ignition points (grid coordinates)
    ignitions: [{ x: 50, y: 5 }],

    // Pre-defined firebreaks
    firebreaks: [
      { x0: 10, y0: 20, x1: 10, y1: 35 }, // N-S firebreak on west side
    ],

    // Vulnerable community zones
    zones: [
      { type: 'SCHOOL', x: 15, y: 30, name: 'Oak View Elementary', populationDensity: 0.7 },
      { type: 'HOSPITAL', x: 8, y: 25, name: 'Valley Medical Center', populationDensity: 0.5 },
      { type: 'SENIOR_CENTER', x: 20, y: 35, name: 'Golden Years Retirement', populationDensity: 0.6 },
      { type: 'SINGLE_EXIT_ROAD', x: 25, y: 38, name: 'Canyon Ridge Drive', populationDensity: 0.8, exitIds: ['canyon-road'] },
      { type: 'RESIDENTIAL', x: 12, y: 32, name: 'Sunset Hills Neighborhood', populationDensity: 0.9 },
    ],

    // Evacuation shelter locations (safe destinations)
    shelters: [
      { x: 2, y: 38, name: 'Fairgrounds Evacuation Center' },
      { x: 5, y: 2, name: 'North Ridge Shelter' },
    ],

    // Guided demo narration
    demoNarrative: [
      'Santa Ana winds are pushing a chaparral fire toward foothill communities at over 150 meters per minute.',
      'Watch how the Rothermel model captures the extreme wind-driven spread rate with 4% fuel moisture.',
      'The smoke plume carries PM2.5 deep into populated areas downwind of the fire front.',
      'Oak View Elementary and the Canyon Ridge single-exit neighborhood face immediate evacuation priority.',
      'Canyon Ridge Drive has no route, because its only exit is in heavy smoke; Oak View, Golden Years and Sunset Hills have only hazardous ways out; Valley Medical Center can still reach North Ridge Shelter.',
      'Export the full situation report for incident command review.',
    ],
  },

  MIDWEST_GRASSFIRE: {
    id: 'MIDWEST_GRASSFIRE',
    name: 'Midwest Grassfire - Cold Front',
    shortName: 'Midwest Grassfire',
    region: 'Great Plains',
    description:
      'Fast-moving grassfire in the Great Plains under dry cold front conditions. ' +
      'Cured short grass fuels produce rapid spread rates with moderate intensity. ' +
      'Based on conditions similar to historic plains grassfires.',
    longDescription:
      'Great Plains grassfires are characterized by extremely fast spread rates in cured ' +
      'short grass fuels. While flame lengths are shorter than chaparral or timber fires, the ' +
      'rapid forward progress can outrun evacuation efforts. This scenario demonstrates how ' +
      'fuel model selection dramatically changes predicted fire behavior and how the cellular ' +
      'automaton captures grassfire spread dynamics.',

    grid: { width: 60, height: 40, cellSizeM: 30 },

    // Geographic origin for GeoJSON export (Great Plains region)
    origin: { lat: 38.55, lon: -98.85 },

    // Discrete road exit nodes
    roadExits: [
      { id: 'community-center', x: 2, y: 2, name: 'Community Center Shelter' },
      { id: 'east-fire-station', x: 57, y: 2, name: 'East Side Fire Station' },
      { id: 'county-road-142', x: 40, y: 1, name: 'County Road 142 Exit' },
    ],

    fire: {
      fuelModelId: 'SHORT_GRASS',
      windSpeedMph: 25,
      windDirectionDeg: 180, // From south, blowing north (cold front)
      slopeDeg: 8,
      slopeAspectDeg: 180, // South-facing slope: uphill north, aligned with wind-driven spread
      deadFuelMoisture: 0.06,
      tickMinutes: 1,
    },

    plume: {
      emissionRateGs: 800,
      windSpeedMs: 12,
      windDirectionDeg: 180,
      stabilityClass: 'C',
      plumeHeightM: 30,
      backgroundPm25: 12,
    },

    terrain: {
      type: 'rolling',
      baseElevation: 300,
      ridgeHeight: 150,
      ridgeDirection: 'E_W',
    },

    ignitions: [{ x: 30, y: 35 }],

    firebreaks: [
      { x0: 5, y0: 15, x1: 55, y1: 15 }, // E-W highway firebreak
    ],

    zones: [
      { type: 'SCHOOL', x: 20, y: 10, name: 'Prairie View Charter School', populationDensity: 0.6 },
      { type: 'RESIDENTIAL', x: 35, y: 8, name: 'Pecan Grove Ranch Homes', populationDensity: 0.7 },
      { type: 'SINGLE_EXIT_ROAD', x: 40, y: 12, name: 'County Road 142', populationDensity: 0.5, exitIds: ['county-road-142'] },
      { type: 'COMMERCIAL', x: 25, y: 5, name: 'Highway 71 Business District', populationDensity: 0.4 },
    ],

    shelters: [
      { x: 2, y: 2, name: 'Community Center Shelter' },
      { x: 57, y: 2, name: 'East Side Fire Station' },
    ],

    demoNarrative: [
      'A dry cold front pushes a grassfire north across cured Great Plains rangeland.',
      'Short grass fuels produce spread rates of roughly 78 m/min despite lower flame lengths.',
      'The highway at the middle of the map acts as a partial firebreak, slowing but not stopping spread.',
      'Prairie View Charter School sits directly in the path of the fire front.',
      'Pecan Grove must first walk out of heavy smoke; Highway 71 has only hazardous ways out; Prairie View can go west to the Community Center Shelter without crossing it.',
      'Grassfire scenarios show why early warning time is measured in minutes, not hours.',
    ],
  },

  PACIFIC_NW_TIMBER: {
    id: 'PACIFIC_NW_TIMBER',
    name: 'Pacific NW Timber Ridge',
    shortName: 'PNW Timber',
    region: 'Cascades, Oregon/Washington',
    description:
      'Timing fire in dense Pacific Northwest timber litter and slash on steep terrain. ' +
      'Topographic slope drives uphill spread in dense forest fuels. ' +
      'Based on conditions similar to the 2020 Labor Day fires in Oregon.',
    longDescription:
      'Pacific Northwest timber fires combine heavy fuel loads with steep terrain to produce ' +
      'long-duration, high-intensity fire events. The Rothermel model captures the influence ' +
      'of slope on spread rate, while the smoke plume model tracks PM2.5 impacts on downwind ' +
      'communities in river valleys. This scenario tests slope-driven fire behavior and ' +
      'long-range smoke transport.',

    grid: { width: 60, height: 40, cellSizeM: 30 },

    // Geographic origin for GeoJSON export (Oregon Cascades)
    origin: { lat: 45.35, lon: -122.65 },

    // Discrete road exit nodes
    roadExits: [
      { id: 'county-fairgrounds', x: 57, y: 38, name: 'County Fairgrounds' },
      { id: 'west-ranger', x: 2, y: 2, name: 'West Ridge Ranger Station' },
      { id: 'valley-road', x: 59, y: 20, name: 'Valley Road Exit' },
    ],

    fire: {
      fuelModelId: 'TIMBER_LITTER',
      windSpeedMph: 15,
      windDirectionDeg: 270, // From west (onshore flow), blowing east
      slopeDeg: 35,
      slopeAspectDeg: 270, // West-facing ridge flank: downhill west, uphill EAST, aligned with wind-driven spread
      deadFuelMoisture: 0.10,
      tickMinutes: 2,
    },

    plume: {
      emissionRateGs: 2000,
      windSpeedMs: 8,
      windDirectionDeg: 270,
      stabilityClass: 'E',
      plumeHeightM: 80,
      backgroundPm25: 6,
    },

    terrain: {
      type: 'steep_ridge',
      baseElevation: 500,
      ridgeHeight: 1200,
      ridgeDirection: 'N_S',
    },

    ignitions: [{ x: 10, y: 20 }],

    firebreaks: [
      { x0: 30, y0: 5, x1: 30, y1: 35 }, // N-S ridge road
    ],

    zones: [
      { type: 'RESIDENTIAL', x: 45, y: 15, name: 'Riverbend Valley Homes', populationDensity: 0.6 },
      { type: 'SCHOOL', x: 50, y: 25, name: 'Cascade Mountain School', populationDensity: 0.5 },
      { type: 'SENIOR_CENTER', x: 40, y: 30, name: 'Evergreen Senior Living', populationDensity: 0.7 },
      { type: 'HOSPITAL', x: 55, y: 10, name: 'Valley General Hospital', populationDensity: 0.4 },
    ],

    shelters: [
      { x: 57, y: 38, name: 'County Fairgrounds' },
      { x: 2, y: 2, name: 'West Ridge Ranger Station' },
    ],

    demoNarrative: [
      'A dry lightning storm ignites timber litter on a steep ridge slope in the Cascades.',
      'Topographic slope drives the fire uphill at accelerating rates, aligned with the wind-driven spread.',
      'Stable atmospheric conditions trap smoke in the river valley below.',
      'Riverbend Valley Homes face increasing PM2.5 concentrations as the plume settles.',
      'The ridge road firebreak slows spread, buying time for valley evacuations.',
      'Slope-driven fires demonstrate why terrain matters as much as wind in fire modeling.',
    ],
  },

  WUI_SUBURB_SINGLE_EXIT: {
    id: 'WUI_SUBURB_SINGLE_EXIT',
    name: 'WUI Suburb - Single-Exit Neighborhood',
    shortName: 'WUI Single-Exit',
    region: 'Wildland-Urban Interface, Colorado',
    description:
      'Wind-driven fire threatening a wildland-urban interface suburb with limited egress. ' +
      'Single-exit roads create evacuation bottlenecks under fast-spreading fire conditions. ' +
      'Based on conditions similar to the 2021 Marshall Fire in Colorado.',
    longDescription:
      'Wildland-urban interface fires present unique evacuation challenges when neighborhoods ' +
      'have limited road access. This scenario models a suburban development with a single ' +
      'exit road threatened by a wind-driven fire. The evacuation priority classifier identifies ' +
      'the single-exit neighborhood as IMMEDIATE priority, while the Dijkstra router must find ' +
      'creative safe corridors through partially compromised road networks.',

    grid: { width: 60, height: 40, cellSizeM: 30 },

    // Geographic origin for GeoJSON export (Marshall, CO area)
    origin: { lat: 39.95, lon: -105.25 },

    // Discrete road exit nodes: the suburb has only two egress roads,
    // and the Summit Drive neighborhood is served by exactly one of them.
    roadExits: [
      { id: 'summit-drive', x: 58, y: 2, name: 'Summit Drive Exit' },
      { id: 'south-park', x: 2, y: 38, name: 'South Community Park Exit' },
    ],

    fire: {
      fuelModelId: 'CHAPARRAL_BRUSH',
      windSpeedMph: 35,
      windDirectionDeg: 315, // From NW, blowing SE
      slopeDeg: 12,
      slopeAspectDeg: 315, // NW-facing slope: uphill SE, aligned with wind-driven spread
      deadFuelMoisture: 0.05,
      tickMinutes: 1,
    },

    plume: {
      emissionRateGs: 3000,
      windSpeedMs: 25,
      windDirectionDeg: 315,
      stabilityClass: 'D',
      plumeHeightM: 60,
      backgroundPm25: 10,
    },

    terrain: {
      type: 'gentle',
      baseElevation: 1600,
      ridgeHeight: 200,
      ridgeDirection: 'NW_SE',
    },

    ignitions: [{ x: 5, y: 5 }],

    firebreaks: [
      { x0: 20, y0: 0, x1: 20, y1: 15 }, // Partial defensible space
    ],

    zones: [
      { type: 'SINGLE_EXIT_ROAD', x: 40, y: 30, name: 'Summit Drive (Single Exit)', populationDensity: 0.95, exitIds: ['summit-drive'] },
      { type: 'SCHOOL', x: 35, y: 25, name: 'Foothills Elementary', populationDensity: 0.8 },
      { type: 'RESIDENTIAL', x: 45, y: 35, name: 'Summit Ridge Neighborhood', populationDensity: 0.9 },
      { type: 'RESIDENTIAL', x: 30, y: 35, name: 'Meadow View Estates', populationDensity: 0.7 },
      { type: 'SENIOR_CENTER', x: 50, y: 20, name: 'Mountain View Assisted Living', populationDensity: 0.6 },
      { type: 'HOSPITAL', x: 55, y: 35, name: 'Foothills Medical Center', populationDensity: 0.5 },
    ],

    shelters: [
      { x: 58, y: 2, name: 'Regional Evacuation Center' },
      { x: 2, y: 38, name: 'South Community Park' },
    ],

    demoNarrative: [
      'Extreme winds drive a fire toward a WUI suburb with limited road access.',
      'Summit Drive is the only exit for 400 homes, creating a critical evacuation bottleneck.',
      'The risk classifier flags Summit Drive as IMMEDIATE priority, along with every other place whose only ways out are hazardous.',
      'Watch the fire front approach while the router searches for safe corridors.',
      'Summit Drive, Foothills Elementary, Summit Ridge and Meadow View have only hazardous ways out; Mountain View Assisted Living is the one place that can leave without crossing heavy smoke.',
      'This scenario shows why evacuation planning must account for road network topology.',
    ],
  },
};

// ---------------------------------------------------------------------------
// Scenario Utilities
// ---------------------------------------------------------------------------

/**
 * Get a scenario by ID.
 */
export function getScenario(id) {
  return SCENARIOS[id] || null;
}

/**
 * Get all scenario IDs.
 */
export function listScenarioIds() {
  return Object.keys(SCENARIOS);
}

/**
 * Get all scenarios as an array.
 */
export function listScenarios() {
  return Object.values(SCENARIOS);
}

/**
 * Get the discrete road exit nodes serving a zone.
 * Zones with an exitIds array are served only by those named exits
 * (e.g. a single-exit canyon neighborhood); all other zones can use
 * every exit defined in the scenario.
 *
 * @param {Object} scenario - Scenario definition
 * @param {Object} zone - Zone definition (may have exitIds)
 * @returns {Array<{id: string, x: number, y: number, name: string}>}
 */
export function getZoneExits(scenario, zone) {
  const exits = scenario.roadExits || [];
  if (zone && Array.isArray(zone.exitIds) && zone.exitIds.length > 0) {
    return exits.filter(e => zone.exitIds.includes(e.id));
  }
  return exits;
}

/**
 * Generate elevation grid from a scenario terrain definition.
 *
 * @param {Object} terrain - Terrain definition from scenario
 * @param {number} width - Grid width
 * @param {number} height - Grid height
 * @returns {Float32Array} Elevation values
 */
export function generateTerrain(terrain, width, height) {
  const elevations = new Float32Array(width * height);
  const { type, baseElevation, ridgeHeight, ridgeDirection } = terrain;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const nx = x / width;  // 0-1 normalized
      const ny = y / height; // 0-1 normalized

      switch (type) {
        case 'ridge': {
          // NW-SE trending ridge
          const ridgePos = ridgeDirection === 'NW_SE'
            ? Math.abs(nx - ny)
            : Math.abs(nx + ny - 1);
          elevations[idx] = baseElevation + ridgeHeight * Math.exp(-(ridgePos * ridgePos) / 0.05);
          break;
        }
        case 'steep_ridge': {
          // N-S trending steep ridge
          const distFromCenter = Math.abs(nx - 0.3);
          elevations[idx] = baseElevation + ridgeHeight * Math.exp(-(distFromCenter * distFromCenter) / 0.02);
          break;
        }
        case 'rolling': {
          // Gentle rolling hills
          elevations[idx] = baseElevation +
            ridgeHeight * 0.5 * Math.sin(nx * Math.PI * 2) * Math.cos(ny * Math.PI * 2) +
            ridgeHeight * 0.3 * Math.sin(nx * Math.PI * 4);
          break;
        }
        case 'gentle': {
          // Very gentle terrain
          elevations[idx] = baseElevation + ridgeHeight * nx * 0.3 + ridgeHeight * ny * 0.2;
          break;
        }
        default: {
          elevations[idx] = baseElevation;
        }
      }
    }
  }

  return elevations;
}

/**
 * Apply a scenario to a FireGrid.
 * Sets terrain, firebreaks, and initial ignitions.
 *
 * @param {FireGrid} grid - The grid to configure
 * @param {Object} scenario - Scenario definition
 */
export function applyScenario(grid, scenario) {
  // Set terrain
  const elevations = generateTerrain(scenario.terrain, grid.width, grid.height);
  for (let i = 0; i < elevations.length; i++) {
    grid.elevation[i] = elevations[i];
  }

  // Set fuel load variation (some cells have less fuel)
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const idx = grid.index(x, y);
      // Deterministic fuel variation based on position
      const variation = 0.7 + 0.3 * Math.sin(x * 0.3) * Math.cos(y * 0.2);
      grid.fuelLoad[idx] = Math.max(0.3, Math.min(1.0, variation));
    }
  }

  // Apply firebreaks
  for (const fb of scenario.firebreaks || []) {
    grid.drawLine(fb.x0, fb.y0, fb.x1, fb.y1, 4); // CELL_STATE.FIREBREAK
  }

  // Set initial ignitions
  for (const ign of scenario.ignitions || []) {
    grid.ignite(ign.x, ign.y, 8);
  }
}

/**
 * Get the 6-step guided judge demo steps.
 * Returns a generic 6-step structure that works with any scenario.
 */
export function getGuidedDemoSteps(scenario) {
  return [
    {
      step: 1,
      title: 'Load Scenario',
      description: `Loading ${scenario.name}. ${scenario.description}`,
      action: 'load_scenario',
      narration: scenario.demoNarrative[0],
    },
    {
      step: 2,
      title: 'Fire Behavior Analysis',
      description: 'Rothermel surface fire spread model computes rate of spread, Byram intensity, and flame length from fuel, wind, slope, and moisture inputs.',
      action: 'show_fire_behavior',
      narration: scenario.demoNarrative[1],
    },
    {
      step: 3,
      title: 'Run Fire Spread Simulation',
      description: 'Cellular automata advances the fire perimeter across the landscape with wind and slope bias. Watch the burned area and containment telemetry update in real time.',
      action: 'run_simulation',
      narration: scenario.demoNarrative[2],
    },
    {
      step: 4,
      title: 'Smoke Plume & AQI Impact',
      description: 'Gaussian plume model computes downwind PM2.5 concentrations and maps US EPA AQI zones. Vulnerable communities are scored by the multi-feature risk classifier.',
      action: 'show_plume',
      narration: scenario.demoNarrative[3],
    },
    {
      step: 5,
      title: 'Evacuation Route Optimization',
      description: 'Dijkstra shortest-safe-path algorithm finds evacuation corridors avoiding active fire and hazardous smoke cells. Compare routes for each vulnerable zone.',
      action: 'show_routes',
      narration: scenario.demoNarrative[4],
    },
    {
      step: 6,
      title: 'Export Situation Report',
      description: 'Generate a complete GeoJSON/CSV/JSON situation report for incident command. All computations are deterministic and reproducible offline.',
      action: 'export_report',
      narration: scenario.demoNarrative[5],
    },
  ];
}
