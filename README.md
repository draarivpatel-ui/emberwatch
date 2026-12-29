# EmberWatch

Offline Wildfire Rothermel Spread, Smoke Plume & Evacuation Corridor Early-Warning Workbench

A zero-backend, offline-first static web application for wildfire behavior modeling, smoke dispersion analysis, and evacuation corridor planning. Built for the AI for Humanity hackathon (https://ai-for-humanity.devpost.com/).

**Live App:** https://aariv.xyz/emberwatch/
**Demo Video:** https://youtu.be/VSMvkkIkTKg
**Repository:** https://github.com/draarivpatel-ui/emberwatch

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Fire Physics Engine](#fire-physics-engine)
- [Smoke Plume and AQI Model](#smoke-plume-and-aqi-model)
- [Evacuation Urgency ML Model](#evacuation-urgency-ml-model)
- [Regional Scenarios](#regional-scenarios)
- [Show Me](#show-me)
- [Installation and Usage](#installation-and-usage)
- [Testing](#testing)
- [Project Structure](#project-structure)
- [Technical Details](#technical-details)
- [Responsible AI Considerations](#responsible-ai-considerations)
- [Development Process](#development-process)
- [Disclaimer](#disclaimer)
- [License](#license)

---

## Overview

EmberWatch is a deterministic wildfire early-warning workbench that runs entirely in the browser with zero external dependencies, zero backend services, and zero network requests. Every computation is reproducible: the same inputs always produce the same outputs.

The application combines three scientific models plus a trained on-device machine learning classifier into a single interactive workspace:

1. **Rothermel (1972) Surface Fire Spread Model** with Anderson (1982) fuel models for computing rate of spread, Byram fireline intensity, and flame length. Characteristic surface-area-to-volume ratio uses the standard Rothermel (1972) load-weighted arithmetic mean across fuel size classes.
2. **Gaussian Smoke Plume Model** with Pasquill-Gifford dispersion coefficients and US EPA PM2.5 AQI breakpoints for downwind air quality assessment. Emission rates use the actual Rothermel fuel consumed per unit area, so chaparral brush emits realistically more PM2.5 than short grass.
3. **Physics-Coupled Evacuation Urgency Classifier**: a 2-layer MLP (tanh hidden, softmax output) with a 5-member bootstrap ensemble, trained on-device at load time via seeded gradient descent. Ground-truth labels come from coupled nonlinear wildfire physics (Rothermel fireline arrival time, Gaussian plume AQI exceedance, road-corridor bottleneck interactions, stochastic wind-gust shifts), not a simple linear formula. Includes Brier score calibration, reliability bins, and ensemble uncertainty quantification.
4. **Dijkstra shortest-safe-path routing** with a binary min-heap priority queue (O((V+E) log V)) to discrete road exit nodes for evacuation corridor optimization.

An interactive 2D cellular automata fire perimeter simulator ties these models together on an HTML5 Canvas, allowing users to drop ignition points, draw firebreaks and retardant lines, and watch deterministic fire spread with real-time burned-area and containment telemetry. Containment counting excludes BURNED cells: only UNBURNABLE, FIREBREAK, RETARDANT, and out-of-bounds edges, plus corners sealed between two barriers, count as held fireline.

---

## Features

- **Deterministic fire physics**: Rothermel surface fire spread with 4 Anderson fuel models (Short Grass FM1, Chaparral Brush FM4, Timber Litter FM10, Slash FM12), standard mineral damping (eta_s = 0.4174 for S_e = 0.01), standard load-weighted characteristic sigma
- **Interactive canvas simulation**: Click to ignite, draw firebreaks and retardant lines, watch fire spread with wind and slope bias; the UI slope slider is wired directly into the spread engine
- **Firebreaks that hold at any angle**: fire cannot pass between two barrier cells that touch at a corner, so a slanted or freehand line holds as well as a straight one
- **Real-time telemetry**: Burned area (hectares), containment percentage (BURNED cells excluded from containment lines), active burning cells, head fire ROS
- **Gaussian smoke plume**: Downwind PM2.5 concentrations mapped to US EPA AQI categories with 6 continuous breakpoint levels (no gaps); emission rates scale with actual Rothermel fuel consumption (chaparral emits ~28x more PM2.5 than short grass at equal 20 mph wind and fire front length); smoke travels in the same compass direction as the fire
- **Physics-coupled ML classifier**: 2-layer MLP with 5-member bootstrap ensemble trained at load time on 850 physics-generated scenarios (600 train / 250 held-out), with live class probabilities, ensemble uncertainty (95% CI), Brier score calibration, reliability bins, learned feature importances, and held-out accuracy/F1/Brier displayed in the UI alongside majority-class and distance-only rule baselines
- **Discrete road exit routing**: Dijkstra shortest-safe-path corridors with binary min-heap (O((V+E) log V)) to named road exit nodes (1-3 per scenario); single-exit neighborhoods genuinely lose their only route when it is threatened
- **Route labels that look ahead**: each route is checked against fire, smoke, and the time the fire could reach it, and is updated while the simulation runs; people already in heavy smoke get the short way out, clearly labeled
- **4 regional scenarios**: California Chaparral (Santa Ana), Midwest Grassfire (Cold Front), Pacific NW Timber Ridge, WUI Suburb Single-Exit
- **6-step Show me tour**: Narrated walkthrough from scenario load to situation report export
- **Export formats**: GeoJSON (fire perimeter, smoke plume, vulnerable zones, evacuation routes, each with per-scenario geographic origins), CSV (telemetry, fire behavior, zone risk), JSON (full situation report)
- **Offline-first**: Service worker caches all assets under an app-namespaced cache (emberwatch-v8); fully functional without network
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

The mineral damping coefficient uses the standard Rothermel (1972) form `eta_s = min(1.0, 0.174 * S_e^(-0.19))` with effective mineral content `S_e = 0.01`, giving `eta_s ~ 0.4174`. It depends on mineral content only, not on the fuel surface-area-to-volume ratio.

The characteristic surface-area-to-volume ratio uses the standard Rothermel (1972) load-weighted arithmetic mean across all fuel size classes: `sigma = sum(w_i * sigma_i) / sum(w_i)`, matching the formulation in Albini (1976) and BehavePlus fuel model benchmarks. Golden validation tests verify sigma values against published Anderson (1982) ranges.

### Anderson Fuel Models

| Fuel Model | ID | Depth | Moisture of Extinction | Characteristic Sigma (ft^-1) | Fuel Consumed (kg/m^2) | Typical Use |
|---|---|---|---|---|---|---|
| Short Grass | FM1 | 1.0 ft | 12% | 3500.0 | 0.166 | Prairie, grassland |
| Chaparral Brush | FM4 | 6.0 ft | 20% | 1119.9 | 2.431 | Southern California brush |
| Timber Litter | FM10 | 1.0 ft | 25% | 637.6 | 1.403 | Forest understory |
| Slash | FM12 | 2.3 ft | 20% | 232.6 | 4.967 | Post-logging debris |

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
| Terrain Slope | 0-60 deg | Slope steepness, wired from the UI slider into both the Rothermel engine and the cellular automata |
| Slope Aspect | 0-359 deg | Direction slope faces (downhill); uphill is the opposite direction |
| Dead Fuel Moisture | 1-50% | Fine dead fuel moisture content |

### Fire Spread on the Map

Fire moves from a burning cell to its 8 neighbors. A diagonal move is blocked when both cells beside the shared corner are barriers (firebreak, retardant, unburnable ground, or ground without fuel).

Simplifications:

- Embers are not modeled, so a line that holds here could still be crossed by spotting in a real fire.
- Fire on the map moves at most one cell per tick, so in strong wind it moves more slowly than the computed rate of spread.
- A firebreak or retardant line holds for the whole run, whatever the flame length.

Grid convention shared by the fire and smoke engines: grid X increases east, grid Y increases south (screen down; up = North = -dy). Wind FROM the north therefore drives both fire and smoke south.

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

Breakpoint bounds are continuous: each category's lower bound equals the previous category's upper bound, so no concentration value falls into a gap between categories (for example 35.45 ug/m^3 correctly maps to the Unhealthy for Sensitive Groups band). A value exactly on a shared boundary is assigned to the lower category.

| AQI | PM2.5 (ug/m^3) | Category | Color |
|---|---|---|---|
| 0-50 | 0.0-9.0 | Good | Green |
| 51-100 | 9.0-35.4 | Moderate | Yellow |
| 101-150 | 35.4-55.4 | Unhealthy for Sensitive Groups | Orange |
| 151-200 | 55.4-125.4 | Unhealthy | Red |
| 201-300 | 125.4-225.4 | Very Unhealthy | Purple |
| 301-500 | 225.4-325.4 | Hazardous | Maroon |

### Emission Rate Estimation

PM2.5 emission rates are estimated from fire behavior using an emission factor approach: 12 g PM2.5 per kg of fuel consumed, scaled by the active fire front length and rate of spread. The fuel consumed per unit area comes directly from the Rothermel fuel model calculation, so chaparral brush (2.431 kg/m^2) emits roughly 28x more PM2.5 than short grass (0.166 kg/m^2) at equal 20 mph wind and fire front length (fuel-consumed ratio ~14.7x multiplied by ROS ratio ~2.0x). A unit test verifies this relationship.

---

## Evacuation Urgency ML Model

### A Genuine Physics-Coupled Trained On-Device Model

Evacuation priority is scored by a real machine learning model, not hand-set weights. The model is a **2-layer MLP (tanh hidden layer, softmax output) with a 5-member bootstrap ensemble** over four priority classes (MONITOR, PREPARE, EVACUATE, IMMEDIATE), implemented in `engine/ml-model.js`.

**Ground-truth labels come from coupled nonlinear wildfire physics, not a linear formula:**

1. **Rothermel fireline arrival time**: time until the fire front reaches the zone, computed from the full Rothermel ROS with varying wind, fuel, moisture, and slope. Urgency follows a sigmoid decay with arrival time (50% urgency at 20 minutes).
2. **Cross-wind Gaussian smoke plume AQI exceedance**: PM2.5 AQI computed from the Gaussian plume model with varying stability class, emission rate, and cross-wind offset. Exceedance above EPA breakpoints creates nonlinear threshold effects.
3. **Road-corridor bottleneck blockage**: super-linear interaction between fire proximity and route loss. A single threatened exit is disproportionately dangerous (bottleneck = base * (1 + 3 * base)).
4. **Stochastic wind-gust shifts**: multiplicative noise (0.7x to 1.3x) on effective fire proximity, creating irreducible uncertainty the ensemble must quantify.

**Training (runs on-device at page load, fully deterministic):**

- **Dataset**: 850 synthetic wildfire evacuation scenarios (600 train / 250 held-out test). Each scenario samples physical parameters (distance, wind speed/direction, fuel model, moisture, slope, stability class, emission rate, cross-wind offset, zone vulnerability, route risk, population density, wind gust factor) and runs the full coupled physics pipeline to produce a ground-truth urgency label.
- **Split**: clean 600/250 train/held-out-test split via deterministic seeded shuffle.
- **Architecture**: 5 inputs, 16 tanh hidden units, 4 softmax outputs. L2 regularization (lambda = 0.001), full-batch gradient descent (800 epochs, learning rate 0.5), seeded random init.
- **Ensemble**: 5 MLP members, each trained on a bootstrap sample (sampling with replacement) of the training data. Final prediction averages member probabilities; uncertainty is the min/max/std and 95% CI across members.

**Held-out test metrics (measured on the 250-sample held-out set):**

| Metric | MLP Ensemble | Majority Class | Distance-Only Rule |
|---|---|---|---|
| Accuracy | 74.0% | 44.4% | 49.6% |
| Macro F1 | 70.8% | 15.4% | 44.5% |
| Brier Score | 0.3473 | 1.1120 | 1.0080 |
| ECE | 0.0394 | - | - |

The model genuinely outperforms BOTH baselines on all three metrics (accuracy, macro F1, Brier score). Per-class F1: MONITOR 83.8%, PREPARE 65.4%, EVACUATE 50.0%, IMMEDIATE 84.0%.

**Calibration**: Brier score 0.3473 (lower is better; majority baseline 1.1120). Expected Calibration Error 0.0394 across 5 reliability bins. The UI displays the full model vs baseline comparison table and reliability data.

**Uncertainty quantification**: each prediction includes a 95% confidence interval from the 5-member bootstrap ensemble. Extreme inputs (very close fire, maximum route loss) produce tight intervals (std < 0.01); ambiguous middle-ground inputs produce wider intervals (std up to 0.05+), correctly signaling lower confidence.

**Learned feature importances** (mean absolute first-layer weight per feature, normalized):

| Feature | Learned Importance |
|---|---|
| Fire Proximity | 35.2% |
| Route Availability | 26.7% |
| Smoke Severity | 17.1% |
| Zone Vulnerability | 11.9% |
| Population Density | 9.1% |

These importances are learned from data, not hand-set. The UI displays them live, along with the model's per-zone class probabilities, ensemble uncertainty intervals, the held-out metrics and baseline comparison above, and the synthetic-data limitations.

**Scoring**: the 0-100 urgency score is the probability-weighted expected priority-band midpoint; the predicted class directly determines the priority label. Each zone card shows a normalized attribution breakdown.

**Which exits count:** an exit counts in the score only if the route to it is SAFE or CAUTION. HAZARD routes are still listed on the page, but a community whose only ways out are HAZARD is scored as having none, so being shown a dangerous way out never makes it look less urgent. That is our own choice, not a published standard. It leans toward warning too much: a place with one good exit and two hazardous ones is scored as a one-exit place.

**Synthetic-data limits (also shown in the UI):** the model is trained on synthetic data generated from physics simulations, not on real wildfire evacuation records. The physics models are simplified representations. Real-world accuracy is unknown and likely lower. False negatives (under-predicting urgency) are the dangerous failure mode. Output must never replace official evacuation orders.

### Dijkstra Safe Routing to Discrete Road Exits

Shortest-safe-path routing on the fire grid using Dijkstra's algorithm with a **binary min-heap priority queue** (O((V+E) log V) complexity, replacing the previous O(V^2) linear scan). 8-directional movement. Each scenario defines 1-3 named **road exit nodes** (real egress points), and single-exit zones (for example canyon neighborhoods) are served by exactly one exit. When fire or smoke closes that exit, or leaves only a HAZARD route to it, the zone's count of usable exits drops to zero and its route-loss risk rises accordingly. Cell costs account for:

- Active fire cells: impassable (infinite cost)
- Unburnable terrain: impassable
- Burned cells: 3x base cost (residual hazard), plus smoke cost
- Firebreak cells: 2x base cost (cleared but exposed), plus smoke cost
- Smoke cells: cost scales with AQI severity level
- Cells above max safe AQI (150, unified across the app and docs): impassable on every kind of ground, with one exception for people who already stand in such smoke
- Diagonal steps: closed if they brush a burning cell or squeeze between two closed cells

**Numbers on the map.** Each community's marker carries its place in the priority list, and the same number stands on its card there and on its route cards. Small maps write out only the names of the selected and the most urgent community.

**Walking out of heavy smoke.** A community that already stands in smoke above AQI 150 may walk out of it, as one unbroken first stretch from the start. Once the route reaches AQI 150 or less it never enters heavy smoke again, and it never enters fire. Heavy smoke on that stretch counts double in the cost, so the route favors the short way out. The shortest walk out of the smoke is chosen first and the cheapest way on from there, so the whole route can cost more than the cheapest one possible (at most 21 percent more in checks on random maps). The stretch may be at most 400 m, about 5 minutes on foot. That limit is our own choice, not a health standard. Such a route is never labeled SAFE: up to 80 m of heavy smoke (1 minute) gives CAUTION at best, more gives HAZARD, and the route card starts with the length of that walk. If AQI 150 or less is farther away than 400 m, or every exit is itself in heavy smoke, the community is listed as NO SAFE ROUTE.

A route is labeled SAFE only if it avoids AQI above 100, does not pass beside a burning cell, costs less than 50, and the fire could not reach any part of it within 30 minutes or before a person walking it is past. AQI from 101 to 150, a cost of 50 or more, or fire that could arrive within 30 minutes gives CAUTION. A route beside flames, one that leaves a walker less than 5 minutes ahead of the fire at any point, or one that starts with more than 80 m of heavy smoke is labeled HAZARD. The 5 minutes of spare time are our own choice, not a published standard. Length and cost alone never make a route a HAZARD. Each community is offered its route with the best label first, and the lowest cost second. If the cheapest route to an exit is a HAZARD, a second search looks for one that keeps clear of the fire and starts with at most 80 m of heavy smoke, so what is said about one exit never depends on the others. Every community is listed, on the page and in the exported report, with its route or as NO SAFE ROUTE with the reason. The report also lists communities whose only routes are HAZARD among those without a safe route, and says why.

Simplifications:

- People are assumed to walk at 4.8 km/h, starting now.
- Fire arrival is the earliest time the model allows with the current wind and fuel held constant, so the fire on the map can come later but not sooner.
- The minutes in the headline and on the route cards come from that same estimate. The headline is about the community itself and a card is about the whole route, so a card can show fewer minutes when fire could reach another part of the route first. Firebreaks count as holding, as on the map; embers that jump them are not modeled.
- The smoke forecast is not projected ahead, so a label can change as the smoke moves.
- Heat from flames is not modeled beyond the rule about burning cells beside the route.

---

## Regional Scenarios

### 1. California Chaparral - Santa Ana Winds

Wind-driven chaparral fire under extreme Santa Ana conditions. 30 mph northeast winds, 4% fuel moisture, 25-degree slopes. Computed ROS: 198.3 m/min. Based on conditions similar to the 2017 Thomas Fire. Tests extreme wind-driven fire behavior and rapid evacuation corridor compromise. The Canyon Ridge Drive single-exit neighborhood is served by exactly one road exit.

### 2. Midwest Grassfire - Cold Front

Fast-moving grassfire under dry cold front conditions. 25 mph southerly winds, cured short grass fuels. Computed ROS: 78.7 m/min. Based on historic Great Plains grassfires. Demonstrates how fuel model selection dramatically changes predicted fire behavior. Demo narration cites the actual computed spread rate, verified by a regression test.

### 3. Pacific NW Timber Ridge

Slope-driven fire in dense timber litter on steep Cascades terrain. Computed ROS: 10.7 m/min at preset conditions. The slope preset's uphill direction is aligned with the wind-driven spread direction. Raising the slope slider from 0 to 30 to 60 degrees clearly increases the computed spread rate on all four scenarios (verified by regression tests). Stable atmospheric conditions trap smoke in river valleys. Based on the 2020 Oregon Labor Day fires.

### 4. WUI Suburb - Single-Exit Neighborhood

Wind-driven fire threatening a wildland-urban interface suburb with limited egress. 35 mph winds, single-exit road serving 400 homes. Computed ROS: 194.4 m/min. Based on the 2021 Marshall Fire (Colorado). The Summit Drive neighborhood is served by exactly one of the scenario's two road exits; when that exit is threatened the trained classifier flags the zone IMMEDIATE (verified by a regression test).

---

## Show Me

A 6-step narrated walkthrough. Click the Show me button in the header or the Show me button in the tour panel to begin:

1. **Load Scenario**: Select and load a regional scenario with terrain, fuel, and community data
2. **Fire Behavior Analysis**: Rothermel model computes ROS, Byram intensity, and flame length
3. **Run Fire Spread Simulation**: Cellular automata advances the fire perimeter with live telemetry
4. **Smoke Plume and AQI Impact**: Gaussian plume maps downwind PM2.5; the trained ML classifier scores vulnerable zones with live probabilities and uncertainty intervals
5. **Evacuation Route Optimization**: Dijkstra with binary min-heap finds safe corridors to discrete road exits, avoiding fire and smoke
6. **Export Situation Report**: Generate GeoJSON, CSV, and JSON reports for incident command

---

## Installation and Usage

### Quick Start (No Build Required)

EmberWatch is a static web application with no build step and no package installation. Because it uses ES modules, it must be served over HTTP(S) - opening `index.html` directly via `file://` will not work (browsers block module loading from file URLs).

1. Clone the repository
2. Serve the directory with any static file server:

```
python3 -m http.server 8080
# Open http://localhost:8080
```

3. Or visit the live deployment: https://aariv.xyz/emberwatch/

### Running Tests

Requires Node.js 18 or later.

```
npm test        # Run the deterministic unit test suite
npm run check   # Validate syntax, zero external URLs, determinism, docs constraints
```

### Deployment

Deploy to any static host (GitHub Pages, Netlify, Cloudflare Pages, S3). The `.nojekyll` file ensures GitHub Pages serves all files correctly. The service worker (`sw.js`) enables offline functionality after the first visit; it only ever deletes caches namespaced to EmberWatch itself.

---

## Testing

**600 deterministic unit tests** across 9 test files, all passing:

| Test File | Tests | Coverage |
|---|---|---|
| `tests/rothermel.test.js` | 91 | Fuel models, ROS monotonicity (wind/slope/moisture), Byram intensity, flame length, directional ROS, input clamping, intermediate coefficients, standard mineral damping, characteristicSigma golden validation (Anderson/BehavePlus ranges), fuelConsumedKgM2 validation |
| `tests/cellular.test.js` | 79 | Grid construction, bounds, state manipulation, line drawing, ignition, telemetry, PRNG determinism, fire spread, firebreak containment, BURNED exclusion from containment (regression), slope slider wiring, north/south fire direction |
| `tests/plume.test.js` | 89 | PM2.5-to-AQI breakpoints, AQI gap regression, continuous bounds, dispersion, Gaussian plume, north/south smoke alignment, chaparral vs grass emission rate (regression) |
| `tests/evacuate.test.js` | 83 | Zone types, learned importances, ML model integration, discrete road exit routing, single-exit IMMEDIATE regression, Dijkstra routing with min-heap, fire distance |
| `tests/scenarios-export.test.js` | 109 | Scenario definitions, road exits, geographic origins, narration accuracy vs computed ROS, slope slider sensitivity across all 4 scenarios, vector wind+slope combination, CSV formula injection and RFC 4180 sanitization, terrain, GeoJSON/CSV export, full pipeline integration |
| `tests/ml-model.test.js` | 45 | Physics-coupled dataset determinism, nonlinear ground truth verification, 600/250 split, training determinism, ensemble architecture, baseline comparison (beats majority AND linear rule on accuracy/F1/Brier), Brier score, reliability bins, ECE, uncertainty quantification, inference, importances, model card |
| `tests/barriers.test.js` | 12 | Slanted, short, long, crossing, freehand, and map-edge barrier lines at every angle and in both directions, the corner rule, containment at sealed corners |
| `tests/route-safety.test.js` | 68 | Smoke on every kind of ground, routes that touch fire, 300 random maps, fire arrival time (never later than the simulated fire), spare time ahead of the fire, route labels, walking safe routes through the simulated fire, route length, tour narration about routes, walking out of heavy smoke, best label first, listing every community, report contents, urgency of each community by its own type and usable exits, the same verdict on an exit alone or among others, headline and card minutes |
| `tests/project-files.test.js` | 24 | Service worker cache safety (v8), fresh files on install, ignoreSearch, sync waitUntil, h1/heading structure, WCAG AA contrast, MIT license, .nojekyll, determinism and path constraints, documentation constraints, community names beside their markers |

### Test Categories

- **Rothermel ROS monotonicity**: Wind speed, slope, and fuel moisture each produce monotonic ROS changes
- **Standard mineral damping**: eta_s = min(1, 0.174 * S_e^-0.19) ~ 0.4174, independent of fuel sigma
- **Characteristic sigma golden validation**: Load-weighted arithmetic mean verified against published Anderson (1982) ranges and BehavePlus plausible ROS ranges
- **Byram intensity and flame length**: Power-law verification, intensity-ROS proportionality, severity classification
- **Cellular automata containment**: Complete ring containment, partial barriers, retardant lines, BURNED cells excluded from containment (regression)
- **Slope wiring**: UI slope parameter reaches the spread engine; 0/30/60 degrees increase head spread
- **Gaussian plume PM2.5 to AQI**: All 6 EPA breakpoint boundaries, continuous bounds with no gaps, interpolation, monotonicity
- **Emission rate fuel coupling**: Chaparral brush emits >3x more PM2.5 than short grass at equal wind and front length (regression)
- **North-south alignment**: Wind from north drives both fire and smoke south; wind from south drives both north
- **Dijkstra safe-route avoidance**: Fire avoidance, smoke avoidance above AQI 150, unburnable terrain, walled-off detection, discrete exit counting, binary min-heap
- **ML model**: Physics-coupled nonlinear ground truth, training determinism, ensemble architecture, baseline comparison (beats both baselines on all metrics), Brier score calibration, reliability bins, ECE, uncertainty quantification, probability normalization, model card honesty
- **Narration accuracy**: Demo narration numbers match computed engine output
- **Export validation**: GeoJSON structure, per-scenario origins, North-up coordinate signs, CSV formatting
- **Determinism**: Same-seed PRNG reproducibility, identical pipeline outputs, no unseeded randomness

---

## Project Structure

```
emberwatch/
  .nojekyll                    # GitHub Pages: serve all files
  index.html                   # Main application shell
  app.js                       # UI wiring, canvas rendering, interactions
  styles.css                   # Emergency-ops editorial UI (light + dark)
  sw.js                        # Offline service worker (emberwatch-v8 cache)
  check.js                     # Syntax + URL + determinism + docs validator
  package.json                 # npm test / npm run check scripts
  LICENSE                      # MIT License
  engine/
    rothermel.js               # Rothermel fire spread + Byram intensity + standard characteristic sigma
    cellular.js                # Cellular automata fire perimeter simulator (BURNED excluded from containment)
    plume.js                   # Gaussian smoke plume + EPA AQI + fuel-coupled emission rates
    evacuate.js                # ML-driven risk scoring + binary min-heap Dijkstra safe routing
    scenarios.js               # 4 regional scenarios + terrain + road exits
    export.js                  # GeoJSON / CSV / JSON report generation
    ml-model.js                # Physics-coupled 2-layer MLP + 5-member bootstrap ensemble
    map-labels.js              # Places community names beside their markers on the map
  tests/
    rothermel.test.js
    cellular.test.js
    plume.test.js
    evacuate.test.js
    scenarios-export.test.js
    ml-model.test.js
    project-files.test.js
    barriers.test.js
    route-safety.test.js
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

All computations are deterministic. The cellular automata uses a seeded mulberry32 PRNG (with a fixed-seed fallback when no PRNG is supplied; unseeded randomness is banned by the check script), and the ML model trains from a fixed seed, ensuring identical fire evolution and identical model weights for identical inputs. This makes every simulation reproducible and every test reliable.

### Browser Compatibility

- ES 2020+ modules (requires an HTTP server, not file://)
- HTML5 Canvas 2D context
- SVG for charts
- Service Worker API (optional, graceful degradation)
- CSS Custom Properties for theming
- Responsive breakpoints at 390px, 767px, and 1279px

### Performance

- Fire grid: up to 60x40 cells (2,400 cells) at 30m resolution
- ML training at load: ~500ms one-time for 5-member ensemble, then inference is microseconds per zone
- Dijkstra routing: O((V+E) log V) with binary min-heap on grid graph, targeting 1-3 discrete exits per zone
- Plume grid: computed on demand, cached between frames
- Canvas rendering: optimized with typed arrays (Uint8Array, Float32Array)

---

## Responsible AI Considerations

EmberWatch uses a trained ML model for evacuation triage, a high-stakes domain. We document its limits explicitly:

- **False-negative risk**: under-predicting evacuation urgency is the dangerous failure mode. The model's held-out per-class F1 for IMMEDIATE is 84.0%, meaning roughly 1 in 6 truly-IMMEDIATE synthetic cases is missed. Real incident command must never rely on this score alone.
- **Synthetic-training bias**: the model is trained on 850 synthetic scenarios labeled by coupled physics simulations, not on real evacuation records. The physics models are simplified representations. Real-world accuracy is unknown and likely lower, and rare but critical combinations of fire behavior and road topology may be under-represented.
- **Calibration awareness**: Brier score 0.3473 and ECE 0.0394 indicate reasonable but imperfect calibration. The 5-member bootstrap ensemble provides per-prediction uncertainty intervals so users can identify low-confidence predictions.
- **Human in the loop**: a human decision-maker must remain in the loop for every evacuation decision. The model's probabilities, uncertainty intervals, and attribution breakdown are decision support, not decision authority.
- **Never replaces official orders**: EmberWatch output must never replace or delay official evacuation orders from local authorities, fire agencies, or emergency management.
- **Explainability**: every score ships with live class probabilities, ensemble uncertainty intervals, and a per-feature attribution breakdown so users can inspect why a zone received its priority.
- **Determinism and auditability**: fixed-seed training means the exact model can be reproduced and audited by anyone from the source code.

---

## Development Process

This project was built by a solo developer with AI coding assistance, and verified with an automated test suite:

- **Solo developer, AI-assisted implementation**: engine modules, UI, service worker, check script, and tests were drafted with an AI coding agent under the developer's direction; all architecture, model selection, and final decisions were made by the human developer.
- **Automated verification**: correctness claims rest on the 600-test automated suite (run with `npm test`) and the `npm run check` validator, not on unverifiable manual review claims. Tests cover equation monotonicity, breakpoint boundaries, routing avoidance, model metrics, baseline comparison, calibration, and determinism.
- **Iterative audit-driven development**: an independent model audit identified concrete weaknesses (decorative ML with linear labels, hand-set emission rates, non-standard characteristic sigma, BURNED cells counted as containment, O(V^2) Dijkstra, personal info in docs, panel subtitles); each was fixed with a corresponding regression test.
- **Honest documentation**: metrics reported here (held-out accuracy 74.0%, macro F1 70.8%, Brier 0.3473) are measured values from the test suite, and limitations are stated explicitly rather than overclaimed.

---

## Disclaimer

EmberWatch is an educational and planning tool. It is NOT a substitute for official fire behavior predictions, evacuation orders, or emergency management decisions. Always follow instructions from local fire authorities, emergency management agencies, and public safety officials. The models implemented here are simplified representations of complex natural phenomena, and the ML classifier is trained on synthetic data; neither should be used for real-world emergency response without validation by qualified fire behavior analysts.

---

## License

MIT License. See LICENSE file for details.

---

Built for AI for Humanity (https://ai-for-humanity.devpost.com/)
