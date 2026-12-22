# EmberWatch

Offline Wildfire Rothermel Spread, Smoke Plume & Evacuation Corridor Early-Warning Workbench

A zero-backend, offline-first static web application for wildfire behavior modeling, smoke dispersion analysis, and evacuation corridor planning. Built for the AI for Humanity hackathon (https://ai-for-humanity.devpost.com/).

**Live App:** https://aariv.xyz/emberwatch/
**Repository:** https://github.com/draarivpatel-ui/emberwatch

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Fire Physics Engine](#fire-physics-engine)
- [Smoke Plume and AQI Model](#smoke-plume-and-aqi-model)
- [Evacuation Risk Classifier](#evacuation-risk-classifier)
- [Regional Scenarios](#regional-scenarios)
- [Guided Judge Demo](#guided-judge-demo)
- [Installation and Usage](#installation-and-usage)
- [Testing](#testing)
- [Project Structure](#project-structure)
- [Technical Details](#technical-details)
- [AI-Assisted Development Disclosure](#ai-assisted-development-disclosure)
- [Disclaimer](#disclaimer)
- [License](#license)

---

## Overview

EmberWatch is a deterministic wildfire early-warning workbench that runs entirely in the browser with zero external dependencies, zero backend services, and zero network requests. Every computation is reproducible: the same inputs always produce the same outputs.

The application combines three scientific models into a single interactive workspace:

1. **Rothermel (1972) Surface Fire Spread Model** with Anderson (1982) fuel models for computing rate of spread, Byram fireline intensity, and flame length.
2. **Gaussian Smoke Plume Model** with Pasquill-Gifford dispersion coefficients and US EPA PM2.5 AQI breakpoints for downwind air quality assessment.
3. **Multi-Feature Evacuation Risk Classifier** with explainable weights and Dijkstra shortest-safe-path routing for evacuation corridor optimization.

An interactive 2D cellular automata fire perimeter simulator ties these models together on an HTML5 Canvas, allowing users to drop ignition points, draw firebreaks and retardant lines, and watch deterministic fire spread with real-time burned-area and containment telemetry.

---

## Features

- **Deterministic fire physics**: Rothermel surface fire spread with 4 Anderson fuel models (Short Grass FM1, Chaparral Brush FM4, Timber Litter FM10, Slash FM12)
- **Interactive canvas simulation**: Click to ignite, draw firebreaks and retardant lines, watch fire spread with wind and slope bias
- **Real-time telemetry**: Burned area (hectares), containment percentage, active burning cells, head fire ROS
- **Gaussian smoke plume**: Downwind PM2.5 concentrations mapped to US EPA AQI categories with 6 breakpoint levels
- **Evacuation priority classifier**: 5-feature explainable risk model scoring schools, hospitals, senior centers, single-exit roads, and residential zones
- **Dijkstra safe routing**: Shortest-path evacuation corridors avoiding active fire, burned areas, and hazardous smoke cells
- **4 regional scenarios**: California Chaparral (Santa Ana), Texas Hill Country Grassfire, Pacific NW Timber Ridge, WUI Suburb Single-Exit
- **6-step guided judge demo**: Narrated walkthrough from scenario load to situation report export
- **Export formats**: GeoJSON (fire perimeter, plume, zones, routes), CSV (telemetry, fire behavior, zone risk), JSON (full situation report)
- **Offline-first**: Service worker caches all assets; fully functional without network
- **Light and dark themes**: Emergency-operations editorial UI, responsive at 390px and 1280px
- **Zero external URLs**: No CDNs, no external fonts, no analytics, no network calls

---

## Fire Physics Engine

### Rothermel Surface Fire Spread Model

The Rothermel (1972) model computes the rate of spread (ROS) of a surface fire through a homogeneous fuel bed. EmberWatch implements the full equation set:

```
R = (I_R * xi * (1 + phi_E)) / (rho_b * epsilon * Q_ig)
```

Where:
- `I_R` = reaction intensity (BTU/(ft^2 * min))
- `xi` = propagating flux ratio (dimensionless)
- `phi_E` = combined wind and slope factor
- `rho_b` = fuel bed bulk density (lb/ft^3)
- `epsilon` = effective heating number (dimensionless)
- `Q_ig` = heat of preignition (BTU/lb)

### Anderson Fuel Models

| Fuel Model | ID | Depth | Moisture of Extinction | Typical Use |
|---|---|---|---|---|
| Short Grass | FM1 | 1.0 ft | 12% | Prairie, grassland |
| Chaparral Brush | FM4 | 6.0 ft | 20% | Southern California brush |
| Timber Litter | FM10 | 1.0 ft | 25% | Forest understory |
| Slash | FM12 | 2.3 ft | 20% | Post-logging debris |

### Derived Fire Behavior Metrics

- **Byram Fireline Intensity** (kW/m): `I_B = H * w * r` where H = 18,000 kJ/kg heat yield, w = fuel consumed in the flaming zone (kg/m^2), r = ROS (m/s)
- **Flame Length** (m): Byram (1959) relation `L = 0.0775 * I_B^0.46`
- **Length-to-Breadth Ratio**: Anderson (1983) wind-driven ellipse parameter
- **Directional ROS**: Double-ellipse model for spread in any azimuth relative to the head fire direction
- **Severity Classification**: LOW, MODERATE, HIGH, VERY_HIGH, EXTREME based on NWCG interpretation guidelines

### Input Parameters

| Parameter | Range | Description |
|---|---|---|
| Wind Speed | 0-80 mph | 20-ft wind speed, adjusted to midflame (0.4 factor) |
| Wind Direction | 0-359 deg | Meteorological: direction wind comes FROM |
| Terrain Slope | 0-60 deg | Slope steepness |
| Slope Aspect | 0-359 deg | Direction slope faces (downhill) |
| Dead Fuel Moisture | 1-50% | Fine dead fuel moisture content |

---

## Smoke Plume and AQI Model

### Gaussian Plume Equation

```
C(x,y,z) = Q / (2 * pi * u * sigma_y * sigma_z)
           * exp(-y^2 / (2 * sigma_y^2))
           * [exp(-(z-H)^2 / (2*sigma_z^2)) + exp(-(z+H)^2 / (2*sigma_z^2))]
```

Where Q = emission rate (g/s), u = wind speed (m/s), sigma_y and sigma_z = Pasquill-Gifford dispersion coefficients, H = effective plume height, and the second vertical term accounts for ground reflection.

### Pasquill-Gifford Stability Classes

Six stability classes (A through F) from very unstable to stable, each with power-law dispersion coefficient curves for rural conditions.

### US EPA PM2.5 AQI Breakpoints (2024)

| AQI | PM2.5 (ug/m^3) | Category | Color |
|---|---|---|---|
| 0-50 | 0.0-9.0 | Good | Green |
| 51-100 | 9.1-35.4 | Moderate | Yellow |
| 101-150 | 35.5-55.4 | Unhealthy for Sensitive Groups | Orange |
| 151-200 | 55.5-125.4 | Unhealthy | Red |
| 201-300 | 125.5-225.4 | Very Unhealthy | Purple |
| 301-500 | 225.5-325.4 | Hazardous | Maroon |

### Emission Rate Estimation

PM2.5 emission rates are estimated from fire behavior using an emission factor approach: 12 g PM2.5 per kg of fuel consumed, scaled by the active fire front length and rate of spread.

---

## Evacuation Risk Classifier

### Multi-Feature Risk Model

Each vulnerable zone receives a 0-100 risk score from five weighted features:

| Feature | Weight | Description |
|---|---|---|
| Fire Proximity | 30% | Inverse distance to nearest active fire cell |
| Smoke Severity | 25% | PM2.5 AQI at zone centroid (normalized to 0-300 AQI) |
| Zone Vulnerability | 20% | Base vulnerability of facility type |
| Route Availability | 15% | Number of safe egress routes (0 routes = highest risk) |
| Population Density | 10% | Relative population in the zone |

### Zone Types and Base Vulnerability

| Zone Type | Base Vulnerability | Description |
|---|---|---|
| Hospital | 0.95 | Non-ambulatory patients |
| Single-Exit Road | 0.90 | Neighborhood with one egress route |
| Senior Center | 0.85 | Mobility-limited residents |
| School | 0.80 | Children requiring supervised evacuation |
| Residential | 0.50 | General neighborhood |
| Commercial | 0.30 | Business district |

### Priority Classifications

| Score | Priority |
|---|---|
| 70-100 | IMMEDIATE |
| 50-69 | HIGH |
| 30-49 | ELEVATED |
| 15-29 | MODERATE |
| 0-14 | LOW |

### Dijkstra Safe Routing

Shortest-safe-path routing on the fire grid using Dijkstra's algorithm with 8-directional movement. Cell costs account for:

- Active fire cells: impassable (infinite cost)
- Unburnable terrain: impassable
- Burned cells: 3x base cost (residual hazard)
- Firebreak cells: 2x base cost (cleared but exposed)
- Smoke cells: cost scales with AQI severity level
- Cells above max safe AQI (default 150): impassable

---

## Regional Scenarios

### 1. California Chaparral - Santa Ana Winds

Wind-driven chaparral fire under extreme Santa Ana conditions. 45 mph northeast winds, 4% fuel moisture, 25-degree slopes. Based on conditions similar to the 2017 Thomas Fire. Tests extreme wind-driven fire behavior and rapid evacuation corridor compromise.

### 2. Texas Hill Country Grassfire

Fast-moving grassfire under dry cold front conditions. 25 mph southerly winds, cured short grass fuels. Based on the 2011 Bastrop County Complex. Demonstrates how fuel model selection dramatically changes predicted fire behavior.

### 3. Pacific NW Timber Ridge

Slope-driven fire in dense timber litter on steep Cascades terrain. 35-degree east-facing slopes, stable atmospheric conditions trapping smoke in river valleys. Based on the 2020 Oregon Labor Day fires. Tests topographic slope influence and long-range smoke transport.

### 4. WUI Suburb - Single-Exit Neighborhood

Wind-driven fire threatening a wildland-urban interface suburb with limited egress. 55 mph winds, single-exit road serving 400 homes. Based on the 2021 Marshall Fire (Colorado). Tests evacuation bottleneck identification and creative corridor routing.

---

## Guided Judge Demo

A 6-step narrated walkthrough designed for hackathon judging:

1. **Load Scenario**: Select and load a regional scenario with terrain, fuel, and community data
2. **Fire Behavior Analysis**: Rothermel model computes ROS, Byram intensity, and flame length
3. **Run Fire Spread Simulation**: Cellular automata advances the fire perimeter with live telemetry
4. **Smoke Plume and AQI Impact**: Gaussian plume maps downwind PM2.5; risk classifier scores vulnerable zones
5. **Evacuation Route Optimization**: Dijkstra finds safe corridors avoiding fire and smoke
6. **Export Situation Report**: Generate GeoJSON, CSV, and JSON reports for incident command

---

## Installation and Usage

### Quick Start (No Build Required)

EmberWatch is a static web application. No build step, no package installation, no server required.

1. Clone the repository
2. Open `index.html` in any modern web browser
3. Or serve the directory with any static file server:

```
python3 -m http.server 8080
# Open http://localhost:8080
```

### Running Tests

Requires Node.js 18 or later.

```
npm test        # Run 373 deterministic unit tests
npm run check   # Validate syntax, zero external URLs, .nojekyll
```

### Deployment

Deploy to any static host (GitHub Pages, Netlify, Cloudflare Pages, S3). The `.nojekyll` file ensures GitHub Pages serves all files correctly. The service worker (`sw.js`) enables offline functionality after the first visit.

---

## Testing

**373 deterministic unit tests** across 5 test files, all passing:

| Test File | Tests | Coverage |
|---|---|---|
| `tests/rothermel.test.js` | 88 | Fuel models, ROS monotonicity (wind/slope/moisture), Byram intensity, flame length, directional ROS, input clamping, intermediate coefficients |
| `tests/cellular.test.js` | 72 | Grid construction, bounds, state manipulation, line drawing, ignition, telemetry, PRNG determinism, fire spread, firebreak containment, slope effects |
| `tests/plume.test.js` | 75 | PM2.5-to-AQI breakpoints, AQI colors, severity levels, stability classes, dispersion coefficients, Gaussian plume, plume grid, emission estimation |
| `tests/evacuate.test.js` | 78 | Zone types, risk weights, risk computation, zone ranking, cell costs, Dijkstra routing, evacuation routes, fire distance |
| `tests/scenarios-export.test.js` | 60 | Scenario definitions, terrain generation, scenario application, demo steps, GeoJSON export, CSV export, situation reports, full pipeline integration |

### Test Categories

- **Rothermel ROS monotonicity**: Wind speed (8 tests), slope (6 tests), fuel moisture (6 tests)
- **Byram intensity and flame length**: Power-law verification, intensity-ROS proportionality, severity classification
- **Cellular automata firebreak containment**: Complete ring containment, partial barriers, retardant lines
- **Gaussian plume PM2.5 to AQI**: All 6 EPA breakpoint boundaries, interpolation, monotonicity
- **Dijkstra safe-route avoidance**: Fire avoidance, smoke avoidance, unburnable terrain, walled-off detection
- **Export validation**: GeoJSON structure, CSV formatting, situation report completeness
- **Determinism**: Same-seed PRNG reproducibility, identical pipeline outputs

---

## Project Structure

```
emberwatch/
  .nojekyll                    # GitHub Pages: serve all files
  index.html                   # Main application shell
  app.js                       # UI wiring, canvas rendering, interactions
  styles.css                   # Emergency-ops editorial UI (light + dark)
  sw.js                        # Offline service worker
  check.js                     # Syntax + external URL + .nojekyll validator
  package.json                 # npm test / npm run check scripts
  engine/
    rothermel.js               # Rothermel fire spread + Byram intensity
    cellular.js                # Cellular automata fire perimeter simulator
    plume.js                   # Gaussian smoke plume + EPA AQI
    evacuate.js                # Risk classifier + Dijkstra safe routing
    scenarios.js               # 4 regional scenarios + terrain generation
    export.js                  # GeoJSON / CSV / JSON report generation
  tests/
    rothermel.test.js          # 88 tests
    cellular.test.js           # 72 tests
    plume.test.js              # 75 tests
    evacuate.test.js           # 78 tests
    scenarios-export.test.js   # 60 tests
  README.md                    # This file
  DEVPOST_SUBMISSION_PACK.md   # Hackathon submission documentation
```

---

## Technical Details

### Zero External Dependencies

- No runtime npm packages
- No CDNs or external URLs
- No web fonts (system font stack only)
- No analytics or tracking
- No network requests after initial page load

### Determinism

All computations are deterministic. The cellular automata uses a seeded mulberry32 PRNG, ensuring identical fire evolution for identical inputs and seed. This makes every simulation reproducible and every test reliable.

### Browser Compatibility

- ES 2020+ modules
- HTML5 Canvas 2D context
- SVG for charts
- Service Worker API (optional, graceful degradation)
- CSS Custom Properties for theming
- Responsive breakpoints at 390px, 767px, and 1279px

### Performance

- Fire grid: up to 60x40 cells (2,400 cells) at 30m resolution
- Dijkstra routing: O(V log V) on grid graph
- Plume grid: computed on demand, cached between frames
- Canvas rendering: optimized with typed arrays (Uint8Array, Float32Array)

---

## AI-Assisted Development Disclosure

This project was developed with AI assistance. The following outlines the nature and extent of AI involvement:

- **Code generation**: The Rothermel fire physics engine, cellular automata simulator, Gaussian plume model, evacuation risk classifier, Dijkstra routing, UI components, and test suite were generated with assistance from an AI coding agent (Mistral Vibe, powered by Mistral AI).
- **Architecture and design decisions**: The overall system architecture, choice of scientific models (Rothermel 1972, Gaussian plume, Pasquill-Gifford, Byram 1959, Anderson 1982 fuel models), and UI/UX design were directed by the human developer with AI implementation support.
- **Testing**: The 373-test suite was AI-generated and verified by the human developer. All tests pass deterministically.
- **Documentation**: This README and the DEVPOST submission pack were AI-assisted drafts reviewed and finalized by the human developer.
- **Human oversight**: All scientific model implementations were reviewed against published equations. The human developer verified test results, validated physical reasonableness of outputs, and made all final decisions.

No AI model is used at runtime. The application itself is fully deterministic, rule-based, and offline. "AI" in this project refers only to the development process, not the running application.

---

## Disclaimer

EmberWatch is an educational and planning tool. It is NOT a substitute for official fire behavior predictions, evacuation orders, or emergency management decisions. Always follow instructions from local fire authorities, emergency management agencies, and public safety officials. The models implemented here are simplified representations of complex natural phenomena and should not be used for real-world emergency response without validation by qualified fire behavior analysts.

---

## License

MIT License. See LICENSE file for details.

---

Built for AI for Humanity (https://ai-for-humanity.devpost.com/)
