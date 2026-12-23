# EmberWatch

Offline Wildfire Rothermel Spread, Smoke Plume & Evacuation Corridor Early-Warning Workbench

A zero-backend, offline-first static web application for wildfire behavior modeling, smoke dispersion analysis, and evacuation corridor planning. Built for the AI for Humanity hackathon (https://ai-for-humanity.devpost.com/).

**Live App:** https://aariv.xyz/emberwatch/
**Demo Video:** https://youtu.be/rRSsRFPFhmM
**Repository:** https://github.com/draarivpatel-ui/emberwatch

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Fire Physics Engine](#fire-physics-engine)
- [Smoke Plume and AQI Model](#smoke-plume-and-aqi-model)
- [Evacuation Urgency ML Model](#evacuation-urgency-ml-model)
- [Regional Scenarios](#regional-scenarios)
- [Guided Judge Demo](#guided-judge-demo)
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

1. **Rothermel (1972) Surface Fire Spread Model** with Anderson (1982) fuel models for computing rate of spread, Byram fireline intensity, and flame length.
2. **Gaussian Smoke Plume Model** with Pasquill-Gifford dispersion coefficients and US EPA PM2.5 AQI breakpoints for downwind air quality assessment.
3. **Trained Evacuation Urgency Classifier**: a multinomial logistic regression model trained on-device at load time via seeded gradient descent on a labeled synthetic dataset, producing live probability outputs and learned feature importances for vulnerable community zones.
4. **Dijkstra shortest-safe-path routing** to discrete road exit nodes for evacuation corridor optimization.

An interactive 2D cellular automata fire perimeter simulator ties these models together on an HTML5 Canvas, allowing users to drop ignition points, draw firebreaks and retardant lines, and watch deterministic fire spread with real-time burned-area and containment telemetry.

---

## Features

- **Deterministic fire physics**: Rothermel surface fire spread with 4 Anderson fuel models (Short Grass FM1, Chaparral Brush FM4, Timber Litter FM10, Slash FM12), standard mineral damping (eta_s = 0.4174 for S_e = 0.01)
- **Interactive canvas simulation**: Click to ignite, draw firebreaks and retardant lines, watch fire spread with wind and slope bias; the UI slope slider is wired directly into the spread engine
- **Real-time telemetry**: Burned area (hectares), containment percentage, active burning cells, head fire ROS
- **Gaussian smoke plume**: Downwind PM2.5 concentrations mapped to US EPA AQI categories with 6 continuous breakpoint levels (no gaps); smoke is drawn as a semi-transparent overlay above terrain and travels in the same compass direction as the fire
- **Trained on-device ML classifier**: multinomial logistic regression trained at load time on a labeled synthetic dataset (70/30 train/held-out split), with live class probabilities, learned feature importances, and held-out accuracy/F1 displayed in the UI
- **Discrete road exit routing**: Dijkstra shortest-safe-path corridors to named road exit nodes (1-3 per scenario) instead of arbitrary map-edge cells; single-exit neighborhoods genuinely lose their only route when it is threatened
- **4 regional scenarios**: California Chaparral (Santa Ana), Texas Hill Country Grassfire, Pacific NW Timber Ridge, WUI Suburb Single-Exit
- **6-step guided judge demo**: Narrated walkthrough from scenario load to situation report export
- **Export formats**: GeoJSON (fire perimeter, smoke plume, vulnerable zones, evacuation routes, each with per-scenario geographic origins), CSV (telemetry, fire behavior, zone risk), JSON (full situation report)
- **Offline-first**: Service worker caches all assets under an app-namespaced cache; fully functional without network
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
| Terrain Slope | 0-60 deg | Slope steepness, wired from the UI slider into both the Rothermel engine and the cellular automata |
| Slope Aspect | 0-359 deg | Direction slope faces (downhill); uphill is the opposite direction |
| Dead Fuel Moisture | 1-50% | Fine dead fuel moisture content |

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

PM2.5 emission rates are estimated from fire behavior using an emission factor approach: 12 g PM2.5 per kg of fuel consumed, scaled by the active fire front length and rate of spread.

---

## Evacuation Urgency ML Model

### A Genuine Trained On-Device Model

Evacuation priority is scored by a real machine learning model, not hand-set weights. The model is a **multinomial logistic regression (softmax) classifier** over five priority classes (LOW, MODERATE, ELEVATED, HIGH, IMMEDIATE), implemented in `engine/ml-model.js`.

**Training (runs on-device at page load, fully deterministic):**

- **Dataset**: 2,000 synthetic wildfire evacuation scenarios. Features (fire proximity, smoke severity, zone vulnerability, route availability, population density) are sampled from plausible distributions with a seeded PRNG. Labels are assigned by a documented expert-rule heuristic (a monotonic urgency score with a compounding fire-proximity x route-loss interaction) plus small seeded noise, thresholded at fixed quantiles for balanced classes.
- **Split**: clean 70/30 train/held-out-test split (1,400 train / 600 held-out) via deterministic seeded shuffle.
- **Optimizer**: full-batch gradient descent with L2 regularization (1,500 epochs, learning rate 0.8, lambda 0.0005), weights initialized to zero. The fixed seed means the learned weights are identical on every device and every run.

**Held-out test metrics (measured on the 600-sample held-out set):**

| Metric | Value |
|---|---|
| Accuracy | 77.7% |
| Macro F1 | 76.5% |
| Per-class F1 | LOW 68%, MODERATE 77%, ELEVATED 76%, HIGH 78%, IMMEDIATE 84% |

**Learned feature importances** (mean absolute trained weight per feature, normalized):

| Feature | Learned Importance |
|---|---|
| Fire Proximity | 40.0% |
| Route Availability | 21.3% |
| Smoke Severity | 20.8% |
| Zone Vulnerability | 12.0% |
| Population Density | 5.9% |

These importances are learned from data, not hand-set. The UI displays them live, along with the model's per-zone class probabilities, the held-out metrics above, and the synthetic-data limitations.

**Scoring**: the 0-100 urgency score is the probability-weighted expected priority-band midpoint; priority thresholds map the score to LOW/MODERATE/ELEVATED/HIGH/IMMEDIATE. Each zone card shows a normalized attribution breakdown (each feature's share of the final score, proportional to its normalized value x learned importance).

**Synthetic-data limits (also shown in the UI):** the model is trained on synthetic data generated from a documented heuristic, not on real wildfire evacuation records. It learns to approximate that heuristic, not ground truth. Real-world accuracy is unknown and likely lower. False negatives (under-predicting urgency) are the dangerous failure mode. Output must never replace official evacuation orders.

### Dijkstra Safe Routing to Discrete Road Exits

Shortest-safe-path routing on the fire grid using Dijkstra's algorithm with 8-directional movement. Each scenario defines 1-3 named **road exit nodes** (real egress points), and single-exit zones (for example canyon neighborhoods) are served by exactly one exit. When fire or smoke threatens that exit, the zone's viable route count drops to zero and its route-loss risk rises accordingly. Cell costs account for:

- Active fire cells: impassable (infinite cost)
- Unburnable terrain: impassable
- Burned cells: 3x base cost (residual hazard)
- Firebreak cells: 2x base cost (cleared but exposed)
- Smoke cells: cost scales with AQI severity level
- Cells above max safe AQI (150, unified across the app and docs): impassable

---

## Regional Scenarios

### 1. California Chaparral - Santa Ana Winds

Wind-driven chaparral fire under extreme Santa Ana conditions. 45 mph northeast winds, 4% fuel moisture, 25-degree slopes. Based on conditions similar to the 2017 Thomas Fire. Tests extreme wind-driven fire behavior and rapid evacuation corridor compromise. The Canyon Ridge Drive single-exit neighborhood is served by exactly one road exit.

### 2. Texas Hill Country Grassfire

Fast-moving grassfire under dry cold front conditions. 25 mph southerly winds, cured short grass fuels. Based on the 2011 Bastrop County Complex. Demonstrates how fuel model selection dramatically changes predicted fire behavior. Demo narration cites the actual computed spread rate (roughly 78 m/min), verified by a regression test.

### 3. Pacific NW Timber Ridge

Slope-driven fire in dense timber litter on steep Cascades terrain. The slope preset's uphill direction is aligned with the wind-driven spread direction, so raising the slope slider from 0 to 30 to 60 degrees clearly increases the computed spread rate (verified by regression tests). Stable atmospheric conditions trap smoke in river valleys. Based on the 2020 Oregon Labor Day fires.

### 4. WUI Suburb - Single-Exit Neighborhood

Wind-driven fire threatening a wildland-urban interface suburb with limited egress. 55 mph winds, single-exit road serving 400 homes. Based on the 2021 Marshall Fire (Colorado). The Summit Drive neighborhood is served by exactly one of the scenario's two road exits; when that exit is threatened the trained classifier flags the zone IMMEDIATE (verified by a regression test).

---

## Guided Judge Demo

A 6-step narrated walkthrough designed for hackathon judging:

1. **Load Scenario**: Select and load a regional scenario with terrain, fuel, and community data
2. **Fire Behavior Analysis**: Rothermel model computes ROS, Byram intensity, and flame length
3. **Run Fire Spread Simulation**: Cellular automata advances the fire perimeter with live telemetry
4. **Smoke Plume and AQI Impact**: Gaussian plume maps downwind PM2.5; the trained ML classifier scores vulnerable zones with live probabilities
5. **Evacuation Route Optimization**: Dijkstra finds safe corridors to discrete road exits, avoiding fire and smoke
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

**465 deterministic unit tests** across 7 test files, all passing:

| Test File | Tests | Coverage |
|---|---|---|
| `tests/rothermel.test.js` | 85 | Fuel models, ROS monotonicity (wind/slope/moisture), Byram intensity, flame length, directional ROS, input clamping, intermediate coefficients, standard mineral damping |
| `tests/cellular.test.js` | 76 | Grid construction, bounds, state manipulation, line drawing, ignition, telemetry, PRNG determinism, fire spread, firebreak containment, slope slider wiring, north/south fire direction |
| `tests/plume.test.js` | 88 | PM2.5-to-AQI breakpoints, AQI gap regression (35.45/55.45/125.45/225.45), continuous bounds, dispersion, Gaussian plume, north/south smoke alignment with fire |
| `tests/evacuate.test.js` | 83 | Zone types, learned importances, ML model integration, discrete road exit routing, single-exit IMMEDIATE regression, Dijkstra routing, fire distance |
| `tests/scenarios-export.test.js` | 88 | Scenario definitions, road exits, geographic origins, narration accuracy vs computed ROS, PNW slope alignment, terrain, GeoJSON/CSV export, full pipeline integration |
| `tests/ml-model.test.js` | 32 | Synthetic dataset determinism, 70/30 split, training determinism, held-out accuracy/F1 thresholds, inference, importances, model card |
| `tests/project-files.test.js` | 13 | Service worker cache safety, MIT license, .nojekyll, determinism and path constraints, documentation constraints |

### Test Categories

- **Rothermel ROS monotonicity**: Wind speed, slope, and fuel moisture each produce monotonic ROS changes
- **Standard mineral damping**: eta_s = min(1, 0.174 * S_e^-0.19) ~ 0.4174, independent of fuel sigma
- **Byram intensity and flame length**: Power-law verification, intensity-ROS proportionality, severity classification
- **Cellular automata containment**: Complete ring containment, partial barriers, retardant lines
- **Slope wiring**: UI slope parameter reaches the spread engine; 0/30/60 degrees increase head spread
- **Gaussian plume PM2.5 to AQI**: All 6 EPA breakpoint boundaries, continuous bounds with no gaps, interpolation, monotonicity
- **North-south alignment**: Wind from north drives both fire and smoke south; wind from south drives both north
- **Dijkstra safe-route avoidance**: Fire avoidance, smoke avoidance above AQI 150, unburnable terrain, walled-off detection, discrete exit counting
- **ML model**: Training determinism, held-out metrics, probability normalization, monotonicity, model card honesty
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
  sw.js                        # Offline service worker (app-namespaced cache)
  check.js                     # Syntax + URL + determinism + docs validator
  package.json                 # npm test / npm run check scripts
  LICENSE                      # MIT License
  engine/
    rothermel.js               # Rothermel fire spread + Byram intensity
    cellular.js                # Cellular automata fire perimeter simulator
    plume.js                   # Gaussian smoke plume + EPA AQI
    evacuate.js                # ML-driven risk scoring + Dijkstra safe routing
    scenarios.js               # 4 regional scenarios + terrain + road exits
    export.js                  # GeoJSON / CSV / JSON report generation
    ml-model.js                # Trained on-device evacuation urgency classifier
  tests/
    rothermel.test.js
    cellular.test.js
    plume.test.js
    evacuate.test.js
    scenarios-export.test.js
    ml-model.test.js
    project-files.test.js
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
- ML training at load: ~200ms one-time, then inference is microseconds per zone
- Dijkstra routing: O(V log V) on grid graph, targeting 1-3 discrete exits per zone
- Plume grid: computed on demand, cached between frames
- Canvas rendering: optimized with typed arrays (Uint8Array, Float32Array)

---

## Responsible AI Considerations

EmberWatch uses a trained ML model for evacuation triage, a high-stakes domain. We document its limits explicitly:

- **False-negative risk**: under-predicting evacuation urgency is the dangerous failure mode. The model's held-out per-class F1 for IMMEDIATE is 84%, meaning roughly 1 in 6 truly-IMMEDIATE synthetic cases is missed. Real incident command must never rely on this score alone.
- **Synthetic-training bias**: the model is trained on 2,000 synthetic scenarios labeled by a documented heuristic, not on real evacuation records. It learns to approximate that heuristic. Real-world accuracy is unknown and likely lower, and rare but critical combinations of fire behavior and road topology may be under-represented.
- **Human in the loop**: a human decision-maker must remain in the loop for every evacuation decision. The model's probabilities and attribution breakdown are decision support, not decision authority.
- **Never replaces official orders**: EmberWatch output must never replace or delay official evacuation orders from local authorities, fire agencies, or emergency management.
- **Explainability**: every score ships with live class probabilities and a per-feature attribution breakdown so users can inspect why a zone received its priority.
- **Determinism and auditability**: fixed-seed training means the exact model can be reproduced and audited by anyone from the source code.

---

## Development Process

This project was built by a solo high school developer with AI coding assistance, and verified with an automated test suite:

- **Solo developer, AI-assisted implementation**: engine modules, UI, service worker, check script, and tests were drafted with an AI coding agent (Mistral Vibe, powered by Mistral AI) under the developer's direction; all architecture, model selection, and final decisions were made by the human developer.
- **Automated verification**: correctness claims rest on the 465-test automated suite (run with `npm test`) and the `npm run check` validator, not on unverifiable manual review claims. Tests cover equation monotonicity, breakpoint boundaries, routing avoidance, model metrics, and determinism.
- **Iterative audit-driven development**: an independent model audit identified concrete weaknesses (hand-set weights presented as AI, mirrored smoke plume, AQI breakpoint gaps, unwired slope slider, non-standard mineral damping, unwired exports); each was fixed with a corresponding regression test.
- **Honest documentation**: metrics reported here (held-out accuracy 77.7%, macro F1 76.5%) are measured values from the test suite, and limitations are stated explicitly rather than overclaimed.

---

## Disclaimer

EmberWatch is an educational and planning tool. It is NOT a substitute for official fire behavior predictions, evacuation orders, or emergency management decisions. Always follow instructions from local fire authorities, emergency management agencies, and public safety officials. The models implemented here are simplified representations of complex natural phenomena, and the ML classifier is trained on synthetic data; neither should be used for real-world emergency response without validation by qualified fire behavior analysts.

---

## License

MIT License. See LICENSE file for details.

---

Built for AI for Humanity (https://ai-for-humanity.devpost.com/)
