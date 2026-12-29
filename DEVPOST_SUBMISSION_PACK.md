# EmberWatch - Devpost Submission Pack

**Hackathon:** AI for Humanity (https://ai-for-humanity.devpost.com/)
**Submission Deadline:** December 27, 2026
**Track:** Worldwide

---

## Project Summary

| Field | Value |
|---|---|
| **Project Name** | EmberWatch |
| **Tagline** | Offline Wildfire Rothermel Spread, Smoke Plume & Evacuation Corridor Early-Warning Workbench |
| **Live URL** | https://aariv.xyz/emberwatch/ |
| **Demo Video** | https://youtu.be/VSMvkkIkTKg |
| **Repo URL** | https://github.com/draarivpatel-ui/emberwatch |
| **Type** | Zero-backend, offline-first static web application |
| **External Dependencies** | Zero (no CDNs, no runtime packages, no network calls) |
| **Test Count** | 600 deterministic unit tests, all passing |
| **Check Status** | `npm run check` passes: syntax valid, zero external URLs, zero unseeded randomness, .nojekyll present, docs constraints enforced |

---

## The Problem

Wildfires are increasing in frequency, intensity, and wildland-urban interface (WUI) encroachment worldwide. Communities in fire-prone regions need accessible tools to understand fire behavior, assess smoke impacts on vulnerable populations, and plan evacuation corridors. Existing fire behavior systems (BehavePlus, FARSITE, FlamMap) are powerful but require specialized training, licensed software, and connectivity. During a wildfire emergency, internet connectivity is often the first infrastructure to fail.

Vulnerable populations (children in schools, patients in hospitals, elderly in care facilities, residents of single-exit neighborhoods) face disproportionate risk during wildfire events. Evacuation planning tools rarely account for the specific needs of these groups or the compounding effects of smoke on evacuation routes.

---

## Our Solution

EmberWatch is a fully offline, deterministic wildfire early-warning workbench that runs entirely in any modern web browser. It combines established scientific models with a genuine trained on-device machine learning classifier in a single interactive workspace:

1. **Rothermel (1972) Surface Fire Spread Model** with Anderson (1982) fuel models, computing rate of spread, Byram fireline intensity, and flame length from wind, slope, fuel moisture, and fuel type inputs, using the standard mineral damping coefficient (eta_s ~ 0.4174) and the standard load-weighted characteristic sigma.

2. **Gaussian Smoke Plume Model** with Pasquill-Gifford dispersion coefficients, mapping downwind PM2.5 concentrations to US EPA AQI categories across six continuous breakpoint levels (no gaps between categories), with smoke travel aligned to the same compass direction as fire spread. Emission rates use actual Rothermel fuel consumption, so chaparral emits ~28x more PM2.5 than short grass at equal 20 mph wind.

3. **Physics-Coupled Evacuation Urgency Classifier**: a 2-layer MLP with 5-member bootstrap ensemble trained on-device at load time via seeded gradient descent. Ground-truth labels come from coupled nonlinear wildfire physics (Rothermel fireline arrival, plume AQI exceedance, road bottleneck interactions, wind-gust shifts), not a linear formula. Includes Brier score calibration, reliability bins, and ensemble uncertainty quantification. Held-out: 74.0% accuracy, 70.8% macro F1, 0.3473 Brier, beating both majority-class (44.4% / 15.4% / 1.1120) and distance-only rule (49.6% / 44.5% / 1.0080) baselines on all metrics.

4. **Dijkstra shortest-safe-path routing** with binary min-heap (O((V+E) log V)) to discrete named road exit nodes (1-3 per scenario), avoiding active fire, and smoke cells above AQI 150 except on a first stretch for people who already stand in them.

An interactive 2D cellular automata fire perimeter simulator on HTML5 Canvas ties these models together. Users drop ignition points, draw firebreaks and retardant lines, and watch deterministic fire spread with real-time burned-area and containment telemetry (BURNED cells correctly excluded from containment lines). The UI slope slider is wired directly into the spread engine.

---

## How It Works

### Fire Physics (Rothermel 1972)

The Rothermel model computes surface fire rate of spread from fuel bed characteristics (load, depth, surface-area-to-volume ratio, particle density), environmental inputs (wind speed, wind direction, terrain slope, fuel moisture), and empirically derived sub-models for reaction velocity, propagating flux, wind factor, slope factor, moisture damping, and mineral damping (`eta_s = min(1.0, 0.174 * S_e^(-0.19))` with `S_e = 0.01`, giving ~0.4174).

The characteristic surface-area-to-volume ratio uses the standard Rothermel (1972) load-weighted arithmetic mean: `sigma = sum(w_i * sigma_i) / sum(w_i)` across all fuel size classes, matching Albini (1976) and BehavePlus benchmarks. Golden validation tests verify sigma values against published Anderson (1982) ranges.

EmberWatch implements four Anderson fuel models:

| Fuel Model | Code | Sigma (ft^-1) | Fuel Consumed (kg/m^2) | Ecosystem |
|---|---|---|---|---|
| Short Grass | FM1 | 3500.0 | 0.166 | Prairie, grassland |
| Chaparral Brush | FM4 | 1119.9 | 2.431 | Southern California |
| Timber Litter | FM10 | 637.6 | 1.403 | Pacific Northwest forest |
| Slash | FM12 | 232.6 | 4.967 | Post-harvest debris |

Derived metrics include Byram fireline intensity (kW/m), flame length (m) via the Byram (1959) power law, length-to-breadth ratio via Anderson (1983), and directional spread rates via the double-ellipse model.

### Smoke Dispersion (Gaussian Plume)

The Gaussian plume equation computes PM2.5 concentration at any receptor point from an emission source, accounting for wind speed, atmospheric stability (six Pasquill-Gifford classes A through F), plume height, and ground reflection. Concentrations are converted to US EPA AQI values using the 2024 PM2.5 breakpoint table with continuous bounds (6 categories from Good to Hazardous, no gaps between categories). Grid coordinates share one convention with the fire engine (up = North), so wind from the north drives both fire and smoke south.

PM2.5 emission rates are estimated from fire behavior using a 12 g/kg emission factor scaled by active fire front length and rate of spread. The fuel consumed per unit area comes from the Rothermel calculation, so chaparral brush (2.431 kg/m^2) emits roughly 28x more PM2.5 than short grass (0.166 kg/m^2) at equal 20 mph wind and fire front length (fuel-consumed ratio ~14.7x multiplied by ROS ratio ~2.0x). A unit test verifies this relationship.

### Evacuation Intelligence (Physics-Coupled Trained On-Device ML)

Evacuation priority is scored by a **genuine trained machine learning model**: a 2-layer MLP (tanh hidden, softmax output) with a 5-member bootstrap ensemble over four priority classes (MONITOR, PREPARE, EVACUATE, IMMEDIATE), implemented in `engine/ml-model.js` and trained on-device at page load.

**Ground-truth labels come from coupled nonlinear wildfire physics:**

1. Rothermel fireline arrival time (sigmoid urgency decay, 50% at 20 min)
2. Cross-wind Gaussian plume AQI exceedance (nonlinear EPA breakpoint thresholds)
3. Road-corridor bottleneck blockage (super-linear fire x route interaction)
4. Stochastic wind-gust shifts (0.7x-1.3x multiplicative noise)

**Training details:**

- **Training data**: 850 synthetic wildfire evacuation scenarios (600 train / 250 held-out test), each generated by sampling physical parameters and running the full coupled physics pipeline.
- **Architecture**: 5 inputs, 16 tanh hidden units, 4 softmax outputs, L2 regularization (lambda=0.001), 800 epochs full-batch gradient descent.
- **Ensemble**: 5 MLP members on bootstrap samples; predictions average member probabilities; uncertainty = 95% CI across members.
- **Held-out metrics**: 74.0% accuracy, 70.8% macro F1, 0.3473 Brier score, 0.0394 ECE on the 250-sample held-out set.
- **Baseline comparison**: beats majority-class (44.4% acc, 15.4% F1, 1.1120 Brier) AND distance-only rule (49.6% acc, 44.5% F1, 1.0080 Brier) on all three metrics.
- **Per-class F1**: MONITOR 83.8%, PREPARE 65.4%, EVACUATE 50.0%, IMMEDIATE 84.0%.
- **Learned feature importances** (not hand-set): Fire Proximity 35.2%, Route Availability 26.7%, Smoke Severity 17.1%, Zone Vulnerability 11.9%, Population Density 9.1%.

The UI displays the model's live per-zone class probabilities, ensemble 95% confidence intervals, learned importances, held-out metrics, the full model vs baseline comparison table, Brier score, reliability bins, and explicit synthetic-data limitations. Every score includes a normalized attribution breakdown showing each factor's share of the final score.

Dijkstra's algorithm with a **binary min-heap priority queue** (O((V+E) log V)) computes shortest-safe-path evacuation routes on the fire grid to **discrete named road exit nodes** (1-3 per scenario; single-exit neighborhoods are served by exactly one exit), treating active fire cells as impassable and excessive-smoke cells (AQI above 150) as impassable except on a first stretch of up to 400 m for people who already stand in it (never labeled safe), burned cells as 3x cost, and smoke on any kind of ground as an added scaled cost. Exits with only a HAZARD route do not count in the urgency score (our own choice). When a single-exit neighborhood's sole exit is threatened, its count of usable exits drops to zero and the classifier flags it IMMEDIATE (covered by a regression test).

### Cellular Automata Fire Simulator

A 2D grid (up to 60x40 cells at 30m resolution) advances fire spread using the Rothermel directional ROS with a double-ellipse model. Each tick, burning cells attempt to ignite their 8 neighbors with probability derived from the directional rate of spread, adjusted for slope (the UI slope slider is wired into the engine) and fuel load. A seeded mulberry32 PRNG (with a fixed-seed fallback; unseeded randomness is banned by the check script) ensures identical results for identical inputs.

Users interact directly with the grid: click to drop ignition points, drag to draw firebreak lines or retardant barriers, and watch the fire perimeter evolve with live telemetry (burned area in hectares, containment percentage, active burning cell count, head fire ROS). Containment counting correctly excludes BURNED cells: only UNBURNABLE, FIREBREAK, RETARDANT, and out-of-bounds edges, plus corners sealed between two barriers, count as held fireline (regression-tested). Smoke is rendered as a semi-transparent overlay above the terrain so the Plume layer toggle visibly composites smoke on the map.

---

## Regional Scenarios

Four realistic scenarios demonstrate the system across different fire environments:

1. **California Chaparral - Santa Ana Winds**: 30 mph NE winds, 4% fuel moisture, chaparral fuel. Computed ROS 198.3 m/min. Extreme wind-driven behavior threatening foothill communities, including a single-exit canyon neighborhood served by one road exit.
2. **Midwest Grassfire - Cold Front**: 25 mph cold front, cured short grass. Computed ROS 78.7 m/min; demo narration cites the actual computed value (verified by a regression test).
3. **Pacific NW Timber Ridge**: 35-degree slopes with uphill aligned to the wind-driven spread direction, timber litter, stable atmosphere. Computed ROS 10.7 m/min at preset. Raising the slope slider from 0 to 30 to 60 degrees clearly increases the computed spread rate on all four scenarios (verified by regression tests).
4. **WUI Suburb - Single-Exit**: 35 mph winds threatening a 400-home neighborhood served by one of two road exits. Computed ROS 194.4 m/min. When the sole exit is threatened, the trained classifier flags the zone IMMEDIATE (verified by a regression test).

Each scenario includes terrain generation, fuel load variation, pre-positioned firebreaks, vulnerable community zones, discrete road exit nodes, evacuation shelters, a per-scenario geographic origin for GeoJSON export, and a 6-step narrated demo script.

---

## AI Integration

EmberWatch satisfies the AI requirement with a **real trained model running at application runtime**: the Physics-Coupled Evacuation Urgency Classifier is a 2-layer MLP with 5-member bootstrap ensemble trained on-device in the browser at load time via seeded gradient descent on physics-generated labels, with a clean 600/250 train/held-out-test split.

The model processes wildfire simulation outputs (fire proximity, smoke dispersion, zone vulnerability, road exit availability, population density) and produces live probability distributions over four evacuation priority classes for vulnerable community zones. Its held-out performance (74.0% accuracy, 70.8% macro F1, 0.3473 Brier score) is measured on a 250-sample held-out test set and displayed in the UI alongside the model's learned feature importances, baseline comparisons, and explicit synthetic-data limitations.

What makes this genuinely difficult ML, not decorative:

- **Nonlinear ground truth**: labels emerge from coupled physics (Rothermel + Gaussian plume + road bottleneck + wind gusts), not a linear formula. A linear model cannot capture the sigmoid arrival-time decay, AQI threshold effects, or super-linear bottleneck interactions.
- **Baseline verification**: the model must and does beat both a majority-class baseline and a simple distance-only rule on accuracy, macro F1, and Brier score. Tests enforce this.
- **Calibration**: Brier score and Expected Calibration Error measure probability quality, not just argmax accuracy. Reliability bins show where the model is over/under-confident.
- **Uncertainty quantification**: the 5-member bootstrap ensemble provides per-prediction 95% confidence intervals, correctly signaling low confidence on ambiguous inputs.
- **Interpretability**: every prediction ships with its full probability distribution, ensemble uncertainty interval, and per-feature attribution breakdown.

Additionally, the entire application was developed with AI coding assistance (disclosed below), and the project is submitted to an AI-focused hackathon.

---

## Technical Highlights

- **Zero backend**: All computation runs client-side in the browser
- **Zero external dependencies**: No npm runtime packages, no CDNs, no external fonts, no analytics
- **Offline-first**: Service worker caches all assets under an app-namespaced cache (emberwatch-v8, only ever deletes its own caches); fully functional without network
- **Deterministic**: Seeded PRNG and fixed-seed model training ensure reproducible simulations and identical model weights; unseeded randomness is banned by the check script
- **600 unit tests**: Comprehensive coverage of fire physics monotonicity, plume/AQI breakpoint continuity, north-south fire/smoke alignment, slope wiring, discrete exit routing, ML training determinism, baseline comparison, Brier calibration, uncertainty quantification, containment correctness, emission rate fuel coupling, characteristic sigma golden validation, and export formats
- **Responsive**: Emergency-ops editorial UI with light and dark themes, tested at 390px and 1280px
- **Export capable**: GeoJSON (fire perimeter, smoke plume, vulnerable zones, evacuation routes, each with per-scenario geographic origins and North-up coordinate signs), CSV (telemetry, risk scores), JSON (full situation report)

---

## Testing Evidence

```
npm test
  tests 600
  pass 600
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
| Characteristic sigma | Load-weighted arithmetic mean; golden validation against Anderson (1982) ranges and BehavePlus plausible ROS |
| Byram intensity and flame length | Power-law relationship, intensity-ROS proportionality, severity thresholds |
| Cellular automata containment | Firebreak rings contain fire, retardant blocks spread, BURNED cells excluded from containment (regression) |
| Slope wiring | UI slope parameter reaches the engine; 0/30/60 degrees increase head spread |
| Gaussian plume to AQI | All 6 EPA breakpoint boundaries, continuous bounds with no gaps, interpolation, monotonicity |
| Emission rate fuel coupling | Chaparral emits >3x more PM2.5 than short grass at equal wind/front (regression) |
| North-south alignment | Wind from north drives both fire and smoke south; from south drives both north |
| Dijkstra safe routing | Binary min-heap O((V+E) log V), fire avoidance, smoke avoidance above AQI 150, discrete exit counting, single-exit IMMEDIATE regression |
| ML model | Physics-coupled nonlinear ground truth, training determinism, 600/250 split, ensemble architecture, beats both baselines on accuracy/F1/Brier, Brier calibration, reliability bins, ECE, uncertainty quantification, probability normalization, model card honesty |
| Narration accuracy | Demo narration numbers match computed engine output |
| Export formats | GeoJSON structure, per-scenario origins, North-up signs, CSV formatting, situation report completeness |
| Determinism | Same-seed reproducibility across all engine modules; no unseeded randomness |
| Scenario integrity | All 4 scenarios have valid parameters, road exits in bounds, zones in bounds, demo steps complete |

---

## Responsible AI Considerations

Because the trained classifier supports evacuation triage, a high-stakes use case, we document its limits explicitly in the UI and in the README:

- **False-negative evacuation risks**: under-predicting urgency is the dangerous failure mode. Held-out per-class F1 for IMMEDIATE is 84.0%, so roughly 1 in 6 truly-IMMEDIATE synthetic cases is missed. The score is decision support, never decision authority.
- **Synthetic-training bias**: the model trains on 850 synthetic scenarios labeled by coupled physics simulations, not real evacuation records. The physics models are simplified. Real-world accuracy is unknown and likely lower; rare but critical fire/road-topology combinations may be under-represented.
- **Calibration awareness**: Brier score 0.3473 and ECE 0.0394 indicate reasonable but imperfect calibration. Ensemble 95% confidence intervals help users identify low-confidence predictions.
- **Human-in-the-loop requirement**: a human decision-maker must remain in the loop for every evacuation decision.
- **Never replacing official emergency orders**: EmberWatch output must never replace or delay official evacuation orders from local authorities.
- **Explainability and auditability**: fixed-seed training makes the exact model reproducible from source; every prediction includes live probabilities, ensemble uncertainty intervals, and per-feature attribution.

---

## Development Process

- **Solo developer, AI-assisted**: a solo developer directed the project; engine modules, UI, and tests were drafted with an AI coding agent under the developer's direction, with all architecture, model selection, and final decisions made by the human developer.
- **Automated verification over manual claims**: correctness rests on the 600-test automated suite (`npm test`) and the `npm run check` validator, which enforce syntax, zero external URLs, determinism, path hygiene, and documentation constraints. Reported metrics (74.0% held-out accuracy, 70.8% macro F1, 0.3473 Brier) are measured values produced by the suite.
- **Audit-driven iteration**: an independent model audit identified concrete weaknesses (decorative ML with linear labels presented as AI, hardcoded emission rates, non-standard characteristic sigma, BURNED cells counted as containment, O(V^2) Dijkstra, personal info in docs, panel subtitle clutter); each fix ships with a regression test.
- **Honest disclosure**: limitations of the synthetic training data and the model are stated explicitly in the UI, README, and this pack rather than overclaimed.

---

## What Makes EmberWatch Judge-Worthy

1. **Genuine runtime AI with verified superiority**: a real 2-layer MLP with 5-member bootstrap ensemble trained on-device at load time on physics-coupled nonlinear labels, verified to beat both majority-class and distance-only rule baselines on accuracy, macro F1, and Brier score, with calibration metrics (Brier, ECE, reliability bins) and uncertainty quantification (95% CI) displayed in the UI.

2. **Scientific rigor**: implements peer-reviewed models (Rothermel 1972 with standard mineral damping AND standard load-weighted characteristic sigma, Byram 1959, Anderson 1982/1983, Pasquill-Gifford, US EPA 2024 AQI with continuous breakpoints) with automated monotonicity, boundary, and golden validation tests.

3. **Explainable AI**: every score shows live class probabilities, ensemble uncertainty intervals, learned feature importances, and a per-feature attribution breakdown, addressing the critical need for interpretable AI in emergency management.

4. **Offline-first design**: during wildfires, connectivity fails first. EmberWatch works entirely offline after initial load, directly addressing a real emergency-response constraint.

5. **Deterministic and tested**: 600 passing tests verify monotonicity, containment correctness, breakpoint continuity, routing avoidance, model metrics, baseline superiority, calibration, and reproducibility. Judges can run `npm test` and verify every claim.

6. **Zero dependencies**: No CDNs, no trackers, no external requests. The entire application is auditable source code.

7. **Humanitarian focus**: specifically scores vulnerable populations (schools, hospitals, senior centers, single-exit roads) for evacuation priority, with discrete road exit modeling that captures real egress bottlenecks, directly serving the AI for Humanity mission.

8. **Complete package**: interactive simulation, Show me guided tour, 4 regional scenarios, multi-format export with per-scenario geographic origins, responsive UI, dark/light themes, MIT license, and comprehensive honest documentation.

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
**Demo Video:** https://youtu.be/VSMvkkIkTKg

---

*Submitted to AI for Humanity (https://ai-for-humanity.devpost.com/)*
