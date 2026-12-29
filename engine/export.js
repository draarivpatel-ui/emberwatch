/**
 * EmberWatch Export Module
 * GeoJSON, CSV, and JSON situation report generation.
 * Pure JavaScript, zero external dependencies.
 */

/**
 * Convert grid coordinates to approximate lon/lat.
 * Uses a simple linear mapping centered on a reference point.
 * NORTH-UP SIGN CONVENTION (aligned with engine/cellular.js and
 * engine/plume.js): grid X increases east (longitude increases), grid Y
 * increases SOUTH (latitude DECREASES). This function is for
 * demonstration/export purposes only.
 *
 * @param {number} gridX - Grid X coordinate (increases east)
 * @param {number} gridY - Grid Y coordinate (increases south)
 * @param {number} cellSizeM - Meters per cell
 * @param {Object} origin - { lat, lon } reference point (northwest corner of grid)
 * @returns {{ lat: number, lon: number }}
 */
export function gridToLonLat(gridX, gridY, cellSizeM, origin = { lat: 34.0, lon: -118.0 }) {
  // Approximate: 1 degree lat ~ 111,000m, 1 degree lon ~ 111,000m * cos(lat)
  const metersPerDegLat = 111000;
  const metersPerDegLon = 111000 * Math.cos(origin.lat * Math.PI / 180);

  const dLat = (gridY * cellSizeM) / metersPerDegLat;
  const dLon = (gridX * cellSizeM) / metersPerDegLon;

  return {
    lat: origin.lat - dLat, // grid Y increases southward: latitude decreases
    lon: origin.lon + dLon, // grid X increases eastward: longitude increases
  };
}

/**
 * Export fire perimeter as GeoJSON.
 *
 * @param {FireGrid} grid - Fire simulation grid
 * @param {Object} options
 * @param {Object} options.origin - { lat, lon } reference point
 * @param {string} options.scenarioName - Name of the scenario
 * @returns {Object} GeoJSON FeatureCollection
 */
export function exportFirePerimeterGeoJSON(grid, options = {}) {
  const { origin = { lat: 34.0, lon: -118.0 }, scenarioName = 'EmberWatch Simulation' } = options;

  const features = [];

  // Export burning cells as points
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const state = grid.getState(x, y);
      if (state === 2) { // BURNING
        const { lat, lon } = gridToLonLat(x, y, grid.cellSizeM, origin);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: {
            type: 'active_fire',
            state: 'burning',
            gridX: x,
            gridY: y,
            elevation_m: grid.getElevation(x, y),
          },
        });
      } else if (state === 3) { // BURNED
        const { lat, lon } = gridToLonLat(x, y, grid.cellSizeM, origin);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: {
            type: 'burned_area',
            state: 'burned',
            gridX: x,
            gridY: y,
          },
        });
      } else if (state === 4) { // FIREBREAK
        const { lat, lon } = gridToLonLat(x, y, grid.cellSizeM, origin);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: {
            type: 'firebreak',
            state: 'firebreak',
            gridX: x,
            gridY: y,
          },
        });
      }
    }
  }

  return {
    type: 'FeatureCollection',
    name: scenarioName,
    metadata: {
      generator: 'EmberWatch',
      version: '1.0.0',
      gridWidth: grid.width,
      gridHeight: grid.height,
      cellSizeM: grid.cellSizeM,
      tick: grid.tick,
      burnedAreaHa: grid.burnedAreaHectares(),
      containmentPct: grid.containmentPercent(),
    },
    features,
  };
}

/**
 * Export AQI plume grid as GeoJSON.
 *
 * @param {Array<Array<Object>>} plume - 2D plume grid
 * @param {Object} options
 * @returns {Object} GeoJSON FeatureCollection
 */
export function exportPlumeGeoJSON(plume, options = {}) {
  const { origin = { lat: 34.0, lon: -118.0 }, cellSizeM = 30, scenarioName = 'Smoke Plume' } = options;

  const features = [];

  for (let y = 0; y < plume.length; y++) {
    for (let x = 0; x < plume[y].length; x++) {
      const cell = plume[y][x];
      if (cell.aqi > 50) { // Only export Moderate+ AQI
        const { lat, lon } = gridToLonLat(x, y, cellSizeM, origin);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lon, lat] },
          properties: {
            type: 'aqi_zone',
            aqi: cell.aqi,
            category: cell.category,
            pm25_ugm3: Math.round(cell.pm25UgM3 * 10) / 10,
            gridX: x,
            gridY: y,
          },
        });
      }
    }
  }

  return {
    type: 'FeatureCollection',
    name: scenarioName,
    metadata: {
      generator: 'EmberWatch',
      version: '1.0.0',
      pollutant: 'PM2.5',
      standard: 'US EPA AQI 2024',
    },
    features,
  };
}

/**
 * Export vulnerable zones with risk scores as GeoJSON.
 *
 * @param {Array} zones - Array of zone objects with risk scores
 * @param {Object} options
 * @returns {Object} GeoJSON FeatureCollection
 */
export function exportZonesGeoJSON(zones, options = {}) {
  const { origin = { lat: 34.0, lon: -118.0 }, cellSizeM = 30, scenarioName = 'Vulnerable Zones' } = options;

  const features = zones.map(zone => {
    const { lat, lon } = gridToLonLat(zone.x, zone.y, cellSizeM, origin);
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: {
        type: 'vulnerable_zone',
        name: zone.name,
        zoneType: zone.type,
        riskScore: zone.risk?.score || 0,
        priority: zone.risk?.priority || 'UNKNOWN',
        populationDensity: zone.populationDensity || 0,
        gridX: zone.x,
        gridY: zone.y,
      },
    };
  });

  return {
    type: 'FeatureCollection',
    name: scenarioName,
    metadata: {
      generator: 'EmberWatch',
      version: '1.0.0',
      zoneCount: zones.length,
    },
    features,
  };
}

/** Safety fields of a route for export; null means the fire has no path to it. */
function routeSafetyFields(route) {
  if (!route.safety) return {};
  const { status, worstAqi, smokeM, fireArrivalMin } = route.safety;
  return {
    status,
    worstAqi,
    heavySmokeWalkM: Math.round(smokeM),
    fireArrivalMin: Number.isFinite(fireArrivalMin) ? Math.round(fireArrivalMin * 10) / 10 : null,
  };
}

/**
 * Export evacuation routes as GeoJSON.
 *
 * @param {Array} routes - Array of route objects with path arrays
 * @param {Object} options
 * @returns {Object} GeoJSON FeatureCollection
 */
export function exportRoutesGeoJSON(routes, options = {}) {
  const { origin = { lat: 34.0, lon: -118.0 }, cellSizeM = 30, scenarioName = 'Evacuation Routes' } = options;

  const features = routes.map((route, idx) => {
    const coordinates = route.path.map(p => {
      const { lat, lon } = gridToLonLat(p.x, p.y, cellSizeM, origin);
      return [lon, lat];
    });

    return {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates },
      properties: {
        type: 'evacuation_route',
        routeIndex: idx,
        totalCost: Math.round(route.totalCost * 100) / 100,
        distanceM: route.distanceM || 0,
        targetName: route.target?.name || `Exit ${idx}`,
        ...(route.zoneName ? { zoneName: route.zoneName } : {}),
        ...routeSafetyFields(route),
      },
    };
  });

  return {
    type: 'FeatureCollection',
    name: scenarioName,
    metadata: {
      generator: 'EmberWatch',
      version: '1.0.0',
      routeCount: routes.length,
    },
    features,
  };
}

/**
 * Sanitize a single CSV field per RFC 4180 and neutralize formula injection.
 *
 * - Formula injection: strings beginning with =, +, -, @ (after optional
 *   leading spaces/tabs/CR) are prefixed with a single quote so spreadsheet
 *   applications treat them as text, not formulas. Genuine JS numbers
 *   (including negatives like -5) are passed through unchanged.
 * - RFC 4180 escaping: embedded double quotes are doubled, and the field is
 *   wrapped in double quotes. Fields containing commas, quotes, CR, or LF
 *   are safely quoted.
 *
 * @param {*} value - Field value (string, number, etc.)
 * @returns {string} Sanitized, quoted CSV field
 */
export function sanitizeCSVField(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `"${value}"`;
  }
  let s = String(value);
  // Neutralize formula injection: check after stripping leading whitespace
  // (spaces, tabs, CR) that spreadsheet apps may skip before evaluating.
  const trimmed = s.replace(/^[ \t\r]+/, '');
  if (/^[=+\-@]/.test(trimmed)) {
    s = "'" + s;
  }
  // RFC 4180: escape embedded double quotes by doubling them
  s = s.replace(/"/g, '""');
  return `"${s}"`;
}

/**
 * Join a row of values into a CSV line using sanitizeCSVField for each cell.
 *
 * @param {Array} row - Array of field values
 * @returns {string} CSV line
 */
function csvRow(row) {
  return row.map(c => sanitizeCSVField(c)).join(',');
}

/**
 * Export fire behavior summary as CSV.
 *
 * @param {Object} fireBehavior - Result from computeFireBehavior
 * @returns {string} CSV string
 */
export function exportFireBehaviorCSV(fireBehavior) {
  const rows = [
    ['Parameter', 'Value', 'Unit'],
    ['Fuel Model', fireBehavior.fuelModelName, ''],
    ['Wind Speed', fireBehavior.windSpeedMph.toFixed(1), 'mph'],
    ['Wind Direction', fireBehavior.windDirectionDeg.toFixed(0), 'deg'],
    ['Slope', fireBehavior.slopeDeg.toFixed(1), 'deg'],
    ['Dead Fuel Moisture', (fireBehavior.deadFuelMoisture * 100).toFixed(1), '%'],
    ['Rate of Spread', fireBehavior.rateOfSpread_mMin.toFixed(2), 'm/min'],
    ['Rate of Spread', fireBehavior.rateOfSpread_ftMin.toFixed(2), 'ft/min'],
    ['Byram Fireline Intensity', fireBehavior.byramIntensity_kWM.toFixed(0), 'kW/m'],
    ['Flame Length', fireBehavior.flameLength_m.toFixed(2), 'm'],
    ['Flame Length', fireBehavior.flameLength_ft.toFixed(2), 'ft'],
    ['Length-to-Breadth Ratio', fireBehavior.lengthToBreadthRatio.toFixed(2), ''],
    ['Head Fire ROS', fireBehavior.headRosMMin.toFixed(2), 'm/min'],
    ['Backing Fire ROS', fireBehavior.backingRosMMin.toFixed(2), 'm/min'],
    ['Flank Fire ROS', fireBehavior.flankRosMMin.toFixed(2), 'm/min'],
    ['Severity Class', fireBehavior.severityClass, ''],
    ['Packing Ratio', fireBehavior.packingRatio.toFixed(4), ''],
    ['Reaction Intensity', fireBehavior.reactionIntensity_BTUft2min.toFixed(0), 'BTU/(ft2*min)'],
    ['Wind Factor', fireBehavior.windFactor.toFixed(3), ''],
    ['Slope Factor', fireBehavior.slopeFactor.toFixed(3), ''],
  ];

  return rows.map(csvRow).join('\n');
}

/**
 * Export zone risk scores as CSV.
 *
 * @param {Array} zones - Array of zone objects with risk scores
 * @returns {string} CSV string
 */
export function exportZoneRiskCSV(zones) {
  const rows = [
    ['Zone Name', 'Zone Type', 'Risk Score', 'Priority', 'Fire Proximity', 'Smoke Severity', 'Zone Vulnerability', 'Route Availability', 'Population Density'],
  ];

  for (const zone of zones) {
    const r = zone.risk;
    if (!r) continue;
    rows.push([
      zone.name,
      zone.type,
      r.score.toString(),
      r.priority,
      r.features.fireProximity.value.toFixed(3),
      r.features.smokeSeverity.value.toFixed(3),
      r.features.zoneVulnerability.value.toFixed(3),
      r.features.routeAvailability.value.toFixed(3),
      r.features.populationDensity.value.toFixed(3),
    ]);
  }

  return rows.map(csvRow).join('\n');
}

/**
 * Export simulation telemetry as CSV.
 *
 * @param {Array} history - Array of step statistics from runFire
 * @returns {string} CSV string
 */
export function exportTelemetryCSV(history) {
  const rows = [
    ['Tick', 'New Ignitions', 'Burning Cells', 'Burned Cells', 'Unburned Cells', 'Burned Area (ha)', 'Containment (%)'],
  ];

  for (const h of history) {
    rows.push([
      h.tick.toString(),
      h.newIgnitions.toString(),
      h.burning.toString(),
      h.burned.toString(),
      h.unburned.toString(),
      h.burnedAreaHa.toFixed(2),
      h.containmentPct.toFixed(1),
    ]);
  }

  return rows.map(csvRow).join('\n');
}

/**
 * Export a complete situation report as JSON.
 *
 * @param {Object} params
 * @returns {Object} Complete situation report
 */
export function exportSituationReport(params) {
  const {
    scenario,
    fireBehavior,
    grid,
    plume,
    zones,
    routes,
    zonesWithoutRoute = [],
    zonesOnlyHazard = [],
    telemetryHistory,
    timestamp,
  } = params;

  return {
    reportType: 'EmberWatch Situation Report',
    version: '1.0.0',
    generatedAt: timestamp || new Date().toISOString(),
    scenario: {
      id: scenario.id,
      name: scenario.name,
      region: scenario.region,
      description: scenario.description,
    },
    fireBehavior: {
      fuelModel: fireBehavior.fuelModelName,
      rateOfSpread_mMin: fireBehavior.rateOfSpread_mMin,
      byramIntensity_kWM: fireBehavior.byramIntensity_kWM,
      flameLength_m: fireBehavior.flameLength_m,
      severityClass: fireBehavior.severityClass,
      windSpeedMph: fireBehavior.windSpeedMph,
      deadFuelMoisture: fireBehavior.deadFuelMoisture,
    },
    simulation: {
      tick: grid.tick,
      gridDimensions: { width: grid.width, height: grid.height },
      cellSizeM: grid.cellSizeM,
      burnedAreaHa: grid.burnedAreaHectares(),
      containmentPct: grid.containmentPercent(),
      cellCounts: grid.countStates(),
    },
    smokePlume: {
      maxAQI: plume ? Math.max(...plume.flat().map(c => c.aqi)) : 0,
      avgPm25: plume ? plume.flat().reduce((s, c) => s + c.pm25UgM3, 0) / plume.flat().length : 0,
    },
    vulnerableZones: zones.map(z => ({
      name: z.name,
      type: z.type,
      riskScore: z.risk?.score,
      priority: z.risk?.priority,
    })),
    evacuationRoutes: routes ? routes.map(r => ({
      ...(r.zoneName ? { zoneName: r.zoneName, targetName: r.target?.name } : {}),
      distanceM: r.distanceM,
      totalCost: r.totalCost,
      waypoints: r.path.length,
      ...routeSafetyFields(r),
    })) : [],
    zonesWithoutSafeRoute: [
      ...zonesWithoutRoute.map(z => ({ name: z.zoneName, reason: z.reason, onlyHazardRoutes: false })),
      ...zonesOnlyHazard.map(z => ({ name: z.zoneName, reason: z.reason, onlyHazardRoutes: true })),
    ],
    telemetry: telemetryHistory ? telemetryHistory.map(h => ({
      tick: h.tick,
      burnedAreaHa: h.burnedAreaHa,
      containmentPct: h.containmentPct,
      burning: h.burning,
    })) : [],
    disclaimer:
      'This report was generated by EmberWatch, an offline deterministic fire behavior ' +
      'simulation workbench. Results are for educational and planning purposes only. ' +
      'Always follow official evacuation orders from local authorities.',
  };
}

/**
 * Download a file in the browser (client-side only).
 * This function is only called from browser context.
 */
export function downloadFile(content, filename, mimeType = 'application/json') {
  if (typeof document === 'undefined') return false;

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}
