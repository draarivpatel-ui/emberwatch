# EmberWatch - Devpost Submission Pack

**Hackathon:** AI for Humanity (https://ai-for-humanity.devpost.com/)
**Submission Deadline:** December 27, 2026
**Track:** High School, Worldwide

---

## Project Summary

| Field | Value |
|---|---|
| **Project Name** | EmberWatch |
| **Tagline** | Offline Wildfire Rothermel Spread, Smoke Plume & Evacuation Corridor Early-Warning Workbench |
| **Live URL** | https://aariv.xyz/emberwatch/ |
| **Repo URL** | https://github.com/draarivpatel-ui/emberwatch |
| **Type** | Zero-backend, offline-first static web application |
| **External Dependencies** | Zero (no CDNs, no runtime packages, no network calls) |
| **Test Count** | 373 deterministic unit tests, all passing |
| **Check Status** | `npm run check` passes: syntax valid, zero external URLs, .nojekyll present |

---

## The Problem

Wildfires are increasing in frequency, intensity, and wildland-urban interface (WUI) encroachment worldwide. Communities in fire-prone regions need accessible tools to understand fire behavior, assess smoke impacts on vulnerable populations, and plan evacuation corridors. Existing fire behavior systems (BehavePlus, FARSITE, FlamMap) are powerful but require specialized training, licensed software, and connectivity. During a wildfire emergency, internet connectivity is often the first infrastructure to fail.

Vulnerable populations (children in schools, patients in hospitals, elderly in care facilities, residents of single-exit neighborhoods) face disproportionate risk during wildfire events. Evacuation planning tools rarely account for the specific needs of these groups or the compounding effects of smoke on evacuation routes.

---

## Our Solution

EmberWatch is a fully offline, deterministic wildfire early-warning workbench that runs entirely in any modern web browser. It combines three established scientific models into a single interactive workspace:

1. **Rothermel (1972) Surface Fire Spread Model** with Anderson (1982) fuel models, computing rate of spread, Byram fireline intensity, and flame length from wind, slope, fuel moisture, and fuel type inputs.

2. **Gaussian Smoke Plume Model** with Pasquill-Gifford dispersion coefficients, mapping downwind PM2.5 concentrations to US EPA AQI categories across six severity levels.

3. **Multi-Feature Evacuation Risk Classifier** with explainable weights, scoring vulnerable community zones (schools, hospitals, senior centers, single-exit roads) and computing Dijkstra shortest-safe-path evacuation corridors that avoid active fire and hazardous smoke cells.

An interactive 2D cellular automata fire perimeter simulator on HTML5 Canvas ties these models together. Users drop ignition points, draw firebreaks and retardant lines, and watch deterministic fire spread with real-time burned-area and containment telemetry.

---

## How It Works

### Fire Physics (Rothermel 1972)

The Rothermel model computes surface fire rate of spread from fuel bed characteristics (load, depth, surface-area-to-volume ratio, particle density), environmental inputs (wind speed, wind direction, terrain slope, fuel moisture), and empirically derived sub-models for reaction velocity, propagating flux, wind factor, slope factor, and moisture damping.

EmberWatch implements four Anderson fuel models:

| Fuel Model | Code | Ecosystem |
|---|---|---|
| Short Grass | FM1 | Prairie, grassland |
| Chaparral Brush | FM4 | Southern California |
| Timber Litter | FM10 | Pacific Northwest forest |
| Slash | FM12 | Post-harvest debris |

Derived metrics include Byram fireline intensity (kW/m), flame length (m) via the Byram (1959) power law, length-to-breadth ratio via Anderson (1983), and directional spread rates via the double-ellipse model.

### Smoke Dispersion (Gaussian Plume)

The Gaussian plume equation computes PM2.5 concentration at any receptor point from an emission source, accounting for wind speed, atmospheric stability (six Pasquill-Gifford classes A through F), plume height, and ground reflection. Concentrations are converted to US EPA AQI values using the 2024 PM2.5 breakpoint table (6 categories from Good to Hazardous).

PM2.5 emission rates are estimated from fire behavior using a 12 g/kg emission factor scaled by active fire front length and rate of spread.

### Evacuation Intelligence

A deterministic 5-feature risk model scores each vulnerable zone from 0-100:

| Feature | Weight |
|---|---|
| Fire proximity | 30% |
| Smoke severity (AQI) | 25% |
| Zone vulnerability | 20% |
| Route availability | 15% |
| Population density | 10% |

Scores map to five priority levels: LOW, MODERATE, ELEVATED, HIGH, IMMEDIATE. Every score includes a full feature breakdown showing each factor's value, weight, and contribution, making the model fully explainable.

Dijkstra's algorithm computes shortest-safe-path evacuation routes on the fire grid, treating active fire cells and excessive-smoke cells (AQI above 150) as impassable, burned cells as 3x cost, and smoke-affected cells as scaled-cost penalties.

### Cellular Automata Fire Simulator

A 2D grid (up to 60x40 cells at 30m resolution) advances fire spread using the Rothermel directional ROS with a double-ellipse model. Each tick, burning cells attempt to ignite their 8 neighbors with probability derived from the directional rate of spread, adjusted for slope (uphill acceleration) and fuel load. A seeded mulberry32 PRNG ensures identical results for identical inputs.

Users interact directly with the grid: click to drop ignition points, drag to draw firebreak lines or retardant barriers, and watch the fire perimeter evolve with live telemetry (burned area in hectares, containment percentage, active burning cell count, head fire ROS).

---

## Regional Scenarios

Four realistic scenarios demonstrate the system across different fire environments:

1. **California Chaparral - Santa Ana Winds**: 45 mph NE winds, 4% fuel moisture, chaparral fuel. Extreme wind-driven behavior threatening foothill communities.
2. **Texas Hill Country Grassfire**: 25 mph cold front, cured short grass. Rapid spread rates with moderate intensity.
3. **Pacific NW Timber Ridge**: 35-degree slopes, timber litter, stable atmosphere. Slope-driven spread with valley smoke pooling.
4. **WUI Suburb - Single-Exit**: 55 mph winds threatening a 400-home neighborhood with one egress road. Evacuation bottleneck focus.

Each scenario includes terrain generation, fuel load variation, pre-positioned firebreaks, vulnerable community zones, evacuation shelters, and a 6-step narrated demo script.

---

## AI Integration

EmberWatch satisfies the AI requirement through its **AI-assisted risk triage engine**: a deterministic multi-feature machine-learning-style classifier that processes wildfire simulation outputs (fire proximity, smoke dispersion, terrain, infrastructure) and produces explainable evacuation priority scores for vulnerable community zones.

The risk classifier functions as an interpretable scoring model: each prediction includes the full feature weight breakdown, allowing emergency managers to understand exactly why a zone received its priority level. This explainability is critical for high-stakes emergency management applications where black-box predictions are unacceptable.

Additionally, the entire application was developed with AI coding assistance (disclosed below), and the project is submitted to an AI-focused hackathon.

---

## Technical Highlights

- **Zero backend**: All computation runs client-side in the browser
- **Zero external dependencies**: No npm runtime packages, no CDNs, no external fonts, no analytics
- **Offline-first**: Service worker caches all assets; fully functional without network
- **Deterministic**: Seeded PRNG ensures reproducible simulations; same inputs always produce same outputs
- **373 unit tests**: Comprehensive coverage of fire physics monotonicity, plume/AQI breakpoints, routing avoidance, and export formats
- **Responsive**: Emergency-ops editorial UI with light and dark themes, tested at 390px and 1280px
- **Export capable**: GeoJSON (fire perimeter, plume zones, evacuation routes), CSV (telemetry, risk scores), JSON (full situation report)

---

## Testing Evidence

```
npm test
  tests 373
  suites 50
  pass 373
  fail 0
```

```
npm run check
  [1/4] JavaScript Syntax Check     -- all files valid
  [2/4] External Runtime URL Check   -- no external URLs found
  [3/4] .nojekyll Check              -- exists, 0 bytes
  [4/4] Required Files Check         -- all present
  ALL CHECKS PASSED
```

### Test Coverage Summary

| Category | Tests | What Is Verified |
|---|---|---|
| Rothermel ROS monotonicity | 20+ | Wind speed, slope, and moisture each produce monotonic ROS changes |
| Byram intensity and flame length | 10+ | Power-law relationship, intensity-ROS proportionality, severity thresholds |
| Cellular automata containment | 15+ | Firebreak rings contain fire, retardant blocks spread, zero-fuel barriers hold |
| Gaussian plume to AQI | 20+ | All 6 EPA breakpoint boundaries, interpolation accuracy, monotonicity |
| Dijkstra safe routing | 15+ | Fire avoidance, smoke avoidance, unburnable terrain, walled-off detection |
| Export formats | 15+ | GeoJSON structure, CSV formatting, situation report completeness |
| Determinism | 10+ | Same-seed reproducibility across all engine modules |
| Scenario integrity | 20+ | All 4 scenarios have valid parameters, zones in bounds, demo steps complete |

---

## AI-Assisted Development Disclosure

This project was developed with AI assistance. Full disclosure:

- **Code implementation**: All engine modules (Rothermel fire physics, cellular automata, Gaussian plume, evacuation classifier, Dijkstra routing), UI components (HTML, CSS, JavaScript), service worker, check script, and the complete 373-test suite were generated with assistance from an AI coding agent (Mistral Vibe, powered by Mistral AI).
- **Scientific model selection**: The choice to implement Rothermel (1972), Anderson (1982) fuel models, Byram (1959) flame length, Pasquill-Gifford dispersion, and US EPA AQI breakpoints was directed by the human developer based on domain research, with AI assistance for equation implementation.
- **Architecture**: The zero-backend, offline-first, deterministic architecture was a human-directed design decision implemented with AI support.
- **Documentation**: This submission pack and the README were AI-assisted drafts reviewed and finalized by the human developer.
- **Verification**: The human developer ran all tests, validated output reasonableness against published fire behavior expectations, and made all final submission decisions.

No AI model runs at application runtime. EmberWatch is a fully deterministic, rule-based application. The "AI" component of this submission is the explainable risk-triage classifier (a deterministic multi-feature scoring model) and the AI-assisted development process.

---

## What Makes EmberWatch Judge-Worthy

1. **Scientific rigor**: Implements peer-reviewed models (Rothermel 1972, Byram 1959, Anderson 1982/1983, Pasquill-Gifford, US EPA 2024 AQI) with correct equations and physically reasonable outputs.

2. **Explainable AI**: The risk classifier shows every feature weight and contribution, addressing the critical need for interpretable AI in emergency management.

3. **Offline-first design**: During wildfires, connectivity fails first. EmberWatch works entirely offline after initial load, directly addressing a real emergency-response constraint.

4. **Deterministic and tested**: 373 passing tests verify monotonicity, containment, breakpoint accuracy, routing avoidance, and reproducibility. Judges can run `npm test` and verify every claim.

5. **Zero dependencies**: No CDNs, no trackers, no external requests. The entire application is auditable source code.

6. **Humanitarian focus**: Specifically scores vulnerable populations (schools, hospitals, senior centers, single-exit roads) for evacuation priority, directly serving the AI for Humanity mission.

7. **Complete package**: Interactive simulation, guided demo, 4 regional scenarios, multi-format export, responsive UI, dark/light themes, and comprehensive documentation.

---

## Future Work

- Integrate real-time weather data feeds (when connectivity is available)
- Add crown fire transition modeling (Van Wagner 1977)
- Expand fuel model library to all 13 Anderson models + Scott-Burgan 40
- Mobile-native wrapper for offline field use
- Multi-language support for international deployment
- Validation against historical fire perimeters (e.g., NIFC data)

---

## Contact

**Developer:** draarivpatel-ui
**GitHub:** https://github.com/draarivpatel-ui/emberwatch
**Live Demo:** https://aariv.xyz/emberwatch/

---

*Submitted to AI for Humanity (https://ai-for-humanity.devpost.com/)*
