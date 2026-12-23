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
| **Demo Video** | https://youtu.be/rRSsRFPFhmM |
| **Repo URL** | https://github.com/draarivpatel-ui/emberwatch |
| **Type** | Zero-backend, offline-first static web application |
| **External Dependencies** | Zero (no CDNs, no runtime packages, no network calls) |
| **Test Count** | 465 deterministic unit tests, all passing |
| **Check Status** | `npm run check` passes: syntax valid, zero external URLs, zero unseeded randomness, .nojekyll present, docs constraints enforced |

---

## The Problem

Wildfires are increasing in frequency, intensity, and wildland-urban interface (WUI) encroachment worldwide. Communities in fire-prone regions need accessible tools to understand fire behavior, assess smoke impacts on vulnerable populations, and plan evacuation corridors. Existing fire behavior systems (BehavePlus, FARSITE, FlamMap) are powerful but require specialized training, licensed software, and connectivity. During a wildfire emergency, internet connectivity is often the first infrastructure to fail.

Vulnerable populations (children in schools, patients in hospitals, elderly in care facilities, residents of single-exit neighborhoods) face disproportionate risk during wildfire events. Evacuation planning tools rarely account for the specific needs of these groups or the compounding effects of smoke on evacuation routes.

---

## Our Solution

EmberWatch is a fully offline, deterministic wildfire early-warning workbench that runs entirely in any modern web browser. It combines established scientific models with a genuine trained on-device machine learning classifier in a single interactive workspace:

1. **Rothermel (1972) Surface Fire Spread Model** with Anderson (1982) fuel models, computing rate of spread, Byram fireline intensity, and flame length from wind, slope, fuel moisture, and fuel type inputs, using the standard mineral damping coefficient (eta_s ~ 0.4174).

2. **Gaussian Smoke Plume Model** with Pasquill-Gifford dispersion coefficients, mapping downwind PM2.5 concentrations to US EPA AQI categories across six continuous breakpoint levels (no gaps between categories), with smoke travel aligned to the same compass direction as fire spread.

3. **Trained Evacuation Urgency Classifier**: a multinomial logistic regression model trained on-device at load time via seeded gradient descent on a labeled synthetic dataset (70/30 train/held-out split), producing live class probabilities, learned feature importances, and held-out accuracy/F1 for vulnerable community zones.

4. **Dijkstra shortest-safe-path routing** to discrete named road exit nodes (1-3 per scenario), avoiding active fire and smoke cells above AQI 150.

An interactive 2D cellular automata fire perimeter simulator on HTML5 Canvas ties these models together. Users drop ignition points, draw firebreaks and retardant lines, and watch deterministic fire spread with real-time burned-area and containment telemetry. The UI slope slider is wired directly into the spread engine.

---

## How It Works

### Fire Physics (Rothermel 1972)

The Rothermel model computes surface fire rate of spread from fuel bed characteristics (load, depth, surface-area-to-volume ratio, particle density), environmental inputs (wind speed, wind direction, terrain slope, fuel moisture), and empirically derived sub-models for reaction velocity, propagating flux, wind factor, slope factor, moisture damping, and mineral damping (`eta_s = min(1.0, 0.174 * S_e^(-0.19))` with `S_e = 0.01`, giving ~0.4174).

EmberWatch implements four Anderson fuel models:

| Fuel Model | Code | Ecosystem |
|---|---|---|
| Short Grass | FM1 | Prairie, grassland |
| Chaparral Brush | FM4 | Southern California |
| Timber Litter | FM10 | Pacific Northwest forest |
| Slash | FM12 | Post-harvest debris |

Derived metrics include Byram fireline intensity (kW/m), flame length (m) via the Byram (1959) power law, length-to-breadth ratio via Anderson (1983), and directional spread rates via the double-ellipse model.

### Smoke Dispersion (Gaussian Plume)

The Gaussian plume equation computes PM2.5 concentration at any receptor point from an emission source, accounting for wind speed, atmospheric stability (six Pasquill-Gifford classes A through F), plume height, and ground reflection. Concentrations are converted to US EPA AQI values using the 2024 PM2.5 breakpoint table with continuous bounds (6 categories from Good to Hazardous, no gaps between categories). Grid coordinates share one convention with the fire engine (up = North), so wind from the north drives both fire and smoke south.

PM2.5 emission rates are estimated from fire behavior using a 12 g/kg emission factor scaled by active fire front length and rate of spread.

### Evacuation Intelligence (Trained On-Device ML)

Evacuation priority is scored by a **genuine trained machine learning model**: a multinomial logistic regression (softmax) classifier over five priority classes, implemented in `engine/ml-model.js` and trained on-device at page load:

- **Training data**: 2,000 synthetic wildfire evacuation scenarios with features sampled from plausible distributions; labels assigned by a documented expert-rule heuristic plus small seeded noise, thresholded at fixed quantiles for balanced classes.
- **Split**: clean 70/30 train/held-out-test split (1,400 / 600) via deterministic seeded shuffle.
- **Training**: full-batch gradient descent with L2 regularization (1,500 epochs), fixed seed, zero-initialized weights. Identical weights on every device and every run.
- **Held-out metrics**: 77.7% accuracy, 76.5% macro F1 on the 600-sample held-out set (per-class F1: LOW 68%, MODERATE 77%, ELEVATED 76%, HIGH 78%, IMMEDIATE 84%).
- **Learned feature importances** (not hand-set): Fire Proximity 40.0%, Route Availability 21.3%, Smoke Severity 20.8%, Zone Vulnerability 12.0%, Population Density 5.9%.

The UI displays the model's live per-zone class probabilities, learned importances, held-out metrics, and explicit synthetic-data limitations. Every score includes a normalized attribution breakdown showing each factor's share of the final score.

Dijkstra's algorithm computes shortest-safe-path evacuation routes on the fire grid to **discrete named road exit nodes** (1-3 per scenario; single-exit neighborhoods are served by exactly one exit), treating active fire cells and excessive-smoke cells (AQI above 150) as impassable, burned cells as 3x cost, and smoke-affected cells as scaled-cost penalties. When a single-exit neighborhood's sole exit is threatened, its viable route count drops to zero and the classifier flags it IMMEDIATE (covered by a regression test).

### Cellular Automata Fire Simulator

A 2D grid (up to 60x40 cells at 30m resolution) advances fire spread using the Rothermel directional ROS with a double-ellipse model. Each tick, burning cells attempt to ignite their 8 neighbors with probability derived from the directional rate of spread, adjusted for slope (the UI slope slider is wired into the engine) and fuel load. A seeded mulberry32 PRNG (with a fixed-seed fallback; unseeded randomness is banned by the check script) ensures identical results for identical inputs.

Users interact directly with the grid: click to drop ignition points, drag to draw firebreak lines or retardant barriers, and watch the fire perimeter evolve with live telemetry (burned area in hectares, containment percentage, active burning cell count, head fire ROS). Smoke is rendered as a semi-transparent overlay above the terrain so the Plume layer toggle visibly composites smoke on the map.

---

## Regional Scenarios

Four realistic scenarios demonstrate the system across different fire environments:

1. **California Chaparral - Santa Ana Winds**: 45 mph NE winds, 4% fuel moisture, chaparral fuel. Extreme wind-driven behavior (computed ROS over 150 m/min) threatening foothill communities, including a single-exit canyon neighborhood served by one road exit.
2. **Texas Hill Country Grassfire**: 25 mph cold front, cured short grass. Computed spread rate roughly 78 m/min; demo narration cites the actual computed value (verified by a regression test).
3. **Pacific NW Timber Ridge**: 35-degree slopes with uphill aligned to the wind-driven spread direction, timber litter, stable atmosphere. Raising the slope slider from 0 to 30 to 60 degrees clearly increases the computed spread rate (verified by regression tests).
4. **WUI Suburb - Single-Exit**: 55 mph winds threatening a 400-home neighborhood served by one of two road exits. When the sole exit is threatened, the trained classifier flags the zone IMMEDIATE (verified by a regression test).

Each scenario includes terrain generation, fuel load variation, pre-positioned firebreaks, vulnerable community zones, discrete road exit nodes, evacuation shelters, a per-scenario geographic origin for GeoJSON export, and a 6-step narrated demo script.

---

## AI Integration

EmberWatch satisfies the AI requirement with a **real trained model running at application runtime**: the Evacuation Urgency Classifier is a multinomial logistic regression model trained on-device in the browser at load time via seeded gradient descent on a labeled synthetic dataset, with a clean 70/30 train/held-out-test split.

The model processes wildfire simulation outputs (fire proximity, smoke dispersion, zone vulnerability, road exit availability, population density) and produces live probability distributions over five evacuation priority classes for vulnerable community zones. Its held-out performance (77.7% accuracy, 76.5% macro F1) is measured on a 600-sample held-out test set and displayed in the UI alongside the model's learned feature importances and explicit synthetic-data limitations.

The classifier is interpretable by design: logistic regression weights are inspectable, every prediction ships with its full probability distribution, and each zone score includes a normalized per-feature attribution breakdown. This explainability is critical for high-stakes emergency management applications where black-box predictions are unacceptable.

Additionally, the entire application was developed with AI coding assistance (disclosed below), and the project is submitted to an AI-focused hackathon.

---

## Technical Highlights

- **Zero backend**: All computation runs client-side in the browser
- **Zero external dependencies**: No npm runtime packages, no CDNs, no external fonts, no analytics
- **Offline-first**: Service worker caches all assets under an app-namespaced cache (only ever deletes its own caches); fully functional without network
- **Deterministic**: Seeded PRNG and fixed-seed model training ensure reproducible simulations and identical model weights; unseeded randomness is banned by the check script
- **465 unit tests**: Comprehensive coverage of fire physics monotonicity, plume/AQI breakpoint continuity, north-south fire/smoke alignment, slope wiring, discrete exit routing, ML training determinism and held-out metrics, and export formats
- **Responsive**: Emergency-ops editorial UI with light and dark themes, tested at 390px and 1280px
- **Export capable**: GeoJSON (fire perimeter, smoke plume, vulnerable zones, evacuation routes, each with per-scenario geographic origins and North-up coordinate signs), CSV (telemetry, risk scores), JSON (full situation report)

---

## Testing Evidence

```
npm test
  tests 465
  pass 465
  fail 0
```

```
npm run check
  [1/7] JavaScript Syntax Check     -- all files valid
  [2/7] External Runtime URL Check   -- no external URLs found
  [3/7] .nojekyll Check              -- exists, 0 bytes
  [4/7] Required Files Check         -- all present (incl. LICENSE, engine/ml-model.js)
  [5/7] Determinism Check            -- no unseeded randomness references
  [6/7] Absolute Path Check          -- no absolute user paths
  [7/7] Documentation Dash Check     -- no em/en dashes in submission docs
  ALL CHECKS PASSED
```

### Test Coverage Summary

| Category | What Is Verified |
|---|---|
| Rothermel ROS monotonicity | Wind speed, slope, and moisture each produce monotonic ROS changes |
| Standard mineral damping | eta_s = min(1, 0.174 * S_e^-0.19) ~ 0.4174, independent of fuel sigma |
| Byram intensity and flame length | Power-law relationship, intensity-ROS proportionality, severity thresholds |
| Cellular automata containment | Firebreak rings contain fire, retardant blocks spread, zero-fuel barriers hold |
| Slope wiring | UI slope parameter reaches the engine; 0/30/60 degrees increase head spread |
| Gaussian plume to AQI | All 6 EPA breakpoint boundaries, continuous bounds with no gaps (35.45/55.45/125.45/225.45 regression tests), interpolation, monotonicity |
| North-south alignment | Wind from north drives both fire and smoke south; from south drives both north |
| Dijkstra safe routing | Fire avoidance, smoke avoidance above AQI 150, discrete exit counting, single-exit IMMEDIATE regression |
| ML model | Training determinism, 70/30 split integrity, held-out accuracy/F1 thresholds, probability normalization, learned importances, model card honesty |
| Narration accuracy | Demo narration numbers match computed engine output |
| Export formats | GeoJSON structure, per-scenario origins, North-up signs, CSV formatting, situation report completeness |
| Determinism | Same-seed reproducibility across all engine modules; no unseeded randomness |
| Scenario integrity | All 4 scenarios have valid parameters, road exits in bounds, zones in bounds, demo steps complete |

---

## Responsible AI Considerations

Because the trained classifier supports evacuation triage, a high-stakes use case, we document its limits explicitly in the UI and in the README:

- **False-negative evacuation risks**: under-predicting urgency is the dangerous failure mode. Held-out per-class F1 for IMMEDIATE is 84%, so roughly 1 in 6 truly-IMMEDIATE synthetic cases is missed. The score is decision support, never decision authority.
- **Synthetic-training bias**: the model trains on 2,000 synthetic scenarios labeled by a documented heuristic, not real evacuation records. Real-world accuracy is unknown and likely lower; rare but critical fire/road-topology combinations may be under-represented.
- **Human-in-the-loop requirement**: a human decision-maker must remain in the loop for every evacuation decision.
- **Never replacing official emergency orders**: EmberWatch output must never replace or delay official evacuation orders from local authorities.
- **Explainability and auditability**: fixed-seed training makes the exact model reproducible from source; every prediction includes live probabilities and per-feature attribution.

---

## Development Process

- **Solo developer, AI-assisted**: a solo high school developer directed the project; engine modules, UI, and tests were drafted with an AI coding agent (Mistral Vibe, powered by Mistral AI) under the developer's direction, with all architecture, model selection, and final decisions made by the human developer.
- **Automated verification over manual claims**: correctness rests on the 465-test automated suite (`npm test`) and the `npm run check` validator, which enforce syntax, zero external URLs, determinism, path hygiene, and documentation constraints. Reported metrics (77.7% held-out accuracy, 76.5% macro F1) are measured values produced by the suite.
- **Audit-driven iteration**: an independent model audit identified concrete weaknesses (hand-set weights presented as AI, a north-south mirrored smoke plume, AQI breakpoint gaps, an unwired slope slider, non-standard mineral damping, unwired GeoJSON exports, an unsafe service worker cache wipe); each fix ships with a regression test.
- **Honest disclosure**: limitations of the synthetic training data and the model are stated explicitly in the UI, README, and this pack rather than overclaimed.

---

## What Makes EmberWatch Judge-Worthy

1. **Genuine runtime AI**: a real multinomial logistic regression model trained on-device at load time, with measured held-out metrics, live probabilities, and learned importances displayed in the UI.

2. **Scientific rigor**: implements peer-reviewed models (Rothermel 1972 with standard mineral damping, Byram 1959, Anderson 1982/1983, Pasquill-Gifford, US EPA 2024 AQI with continuous breakpoints) with automated monotonicity and boundary tests.

3. **Explainable AI**: every score shows live class probabilities, learned feature importances, and a per-feature attribution breakdown, addressing the critical need for interpretable AI in emergency management.

4. **Offline-first design**: during wildfires, connectivity fails first. EmberWatch works entirely offline after initial load, directly addressing a real emergency-response constraint.

5. **Deterministic and tested**: 465 passing tests verify monotonicity, containment, breakpoint continuity, routing avoidance, model metrics, and reproducibility. Judges can run `npm test` and verify every claim.

6. **Zero dependencies**: No CDNs, no trackers, no external requests. The entire application is auditable source code.

7. **Humanitarian focus**: specifically scores vulnerable populations (schools, hospitals, senior centers, single-exit roads) for evacuation priority, with discrete road exit modeling that captures real egress bottlenecks, directly serving the AI for Humanity mission.

8. **Complete package**: interactive simulation, guided demo, 4 regional scenarios, multi-format export with per-scenario geographic origins, responsive UI, dark/light themes, MIT license, and comprehensive honest documentation.

---

## Future Work

- Integrate real-time weather data feeds (when connectivity is available)
- Add crown fire transition modeling (Van Wagner 1977)
- Expand fuel model library to all 13 Anderson models + Scott-Burgan 40
- Train the classifier on real historical evacuation data (with appropriate partnerships and privacy review) to replace synthetic labels
- Mobile-native wrapper for offline field use
- Multi-language support for international deployment
- Validation against historical fire perimeters (e.g., NIFC data)

---

## Contact

**Developer:** draarivpatel-ui
**GitHub:** https://github.com/draarivpatel-ui/emberwatch
**Live Demo:** https://aariv.xyz/emberwatch/
**Demo Video:** https://youtu.be/rRSsRFPFhmM

---

*Submitted to AI for Humanity (https://ai-for-humanity.devpost.com/)*
