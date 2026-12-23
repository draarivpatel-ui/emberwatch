/**
 * EmberWatch Evacuation Urgency ML Model
 * A genuine on-device trained classifier: multinomial logistic regression
 * (softmax) trained deterministically via seeded full-batch gradient descent
 * on a labeled synthetic wildfire evacuation dataset with a clean 70/30
 * train/held-out-test split.
 *
 * Training runs at module load with a fixed seed, so the learned weights are
 * identical on every device and every run. No network, no external data.
 * Pure JavaScript, zero external dependencies.
 */

// ---------------------------------------------------------------------------
// Deterministic PRNG (mulberry32)
// ---------------------------------------------------------------------------

function createPRNG(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Model definition
// ---------------------------------------------------------------------------

export const FEATURE_NAMES = [
  'fireProximity',
  'smokeSeverity',
  'zoneVulnerability',
  'routeAvailability',
  'populationDensity',
];

export const FEATURE_LABELS = {
  fireProximity: 'Fire Proximity',
  smokeSeverity: 'Smoke Severity',
  zoneVulnerability: 'Zone Vulnerability',
  routeAvailability: 'Route Availability',
  populationDensity: 'Population Density',
};

export const FEATURE_DESCRIPTIONS = {
  fireProximity: 'Distance to nearest active fire cell (normalized 0-1, closer = higher)',
  smokeSeverity: 'PM2.5 AQI at zone centroid (normalized 0-1 over 0-300 AQI)',
  zoneVulnerability: 'Base vulnerability of facility type (0-1)',
  routeAvailability: 'Egress route risk from discrete road exits (0-1, fewer exits = higher)',
  populationDensity: 'Relative population in zone (0-1)',
};

export const PRIORITY_CLASSES = ['LOW', 'MODERATE', 'ELEVATED', 'HIGH', 'IMMEDIATE'];

// Score midpoints of each priority band (0-100 scale), used to map class
// probabilities to a continuous 0-100 urgency score.
export const CLASS_SCORE_MIDPOINTS = {
  LOW: 0.075,
  MODERATE: 0.225,
  ELEVATED: 0.40,
  HIGH: 0.60,
  IMMEDIATE: 0.85,
};

// ---------------------------------------------------------------------------
// Training configuration (fixed, deterministic)
// ---------------------------------------------------------------------------

export const TRAINING_CONFIG = {
  seed: 20261227,
  datasetSize: 2000,
  trainFraction: 0.7,
  epochs: 1500,
  learningRate: 0.8,
  l2Lambda: 0.0005,
  labelNoise: 0.06,
};

// ---------------------------------------------------------------------------
// Synthetic dataset generation
// Features are sampled from plausible wildfire-evacuation distributions.
// Labels come from a documented expert-rule labeling function (domain
// heuristic with a compounding fire-and-route interaction term) plus small
// seeded noise, then thresholded into the five priority classes.
// ---------------------------------------------------------------------------

const ZONE_VULNERABILITY_VALUES = [0.30, 0.50, 0.80, 0.85, 0.90, 0.95];
const ROUTE_RISK_VALUES = [1.0, 0.7, 0.4, 0.1];
const ROUTE_RISK_WEIGHTS = [0.15, 0.25, 0.30, 0.30];

function pickWeighted(rng, values, weights) {
  const r = rng();
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += weights[i];
    if (r <= acc) return values[i];
  }
  return values[values.length - 1];
}

/**
 * Expert-rule labeling function used to label the synthetic training data.
 * Monotonic in every feature; includes a compounding interaction between
 * fire proximity and route loss (a threatened single exit is disproportionately
 * dangerous). This rule labels training data only; the deployed model is the
 * logistic regression trained on these labels, not this rule.
 */
export function expertLabelScore(features) {
  const [fire, smoke, vuln, route, pop] = features;
  let u =
    0.34 * fire +
    0.24 * smoke +
    0.18 * vuln +
    0.16 * route +
    0.08 * pop +
    0.15 * fire * route; // compounding interaction: fire near a lost exit
  return Math.max(0, Math.min(1, u));
}

// Quantiles of the generated urgency-score distribution used as class
// boundaries, yielding balanced classes (10/20/25/25/20 percent).
export const LABEL_QUANTILES = [0.10, 0.30, 0.55, 0.80];

/**
 * Map a continuous urgency score to a priority class using the given
 * thresholds (4 ascending cut points for 5 classes).
 */
export function scoreToClass(u, thresholds) {
  if (u < thresholds[0]) return 'LOW';
  if (u < thresholds[1]) return 'MODERATE';
  if (u < thresholds[2]) return 'ELEVATED';
  if (u < thresholds[3]) return 'HIGH';
  return 'IMMEDIATE';
}

/**
 * Generate the labeled synthetic dataset deterministically.
 * Labels are assigned by thresholding the expert-rule urgency score at fixed
 * quantiles of the generated score distribution (balanced classes).
 * Returns { samples: [{ features: [5], label: classIndex, urgency }], thresholds }.
 */
export function generateSyntheticDataset(count = TRAINING_CONFIG.datasetSize, seed = TRAINING_CONFIG.seed) {
  const rng = createPRNG(seed);
  const raw = [];
  for (let i = 0; i < count; i++) {
    // Fire proximity: mixture of near-fire, far-fire, and uniform cases
    const mixture = rng();
    let fire;
    if (mixture < 0.3) fire = 0.6 + 0.4 * rng();
    else if (mixture < 0.6) fire = 0.4 * rng();
    else fire = rng();

    // Smoke severity: partially correlated with fire proximity plus independent variation
    const smoke = Math.max(0, Math.min(1, 0.6 * fire + 0.5 * rng()));

    const vuln = ZONE_VULNERABILITY_VALUES[Math.floor(rng() * ZONE_VULNERABILITY_VALUES.length)];
    const route = pickWeighted(rng, ROUTE_RISK_VALUES, ROUTE_RISK_WEIGHTS);
    const pop = rng();

    const features = [fire, smoke, vuln, route, pop];
    const noise = (rng() - 0.5) * TRAINING_CONFIG.labelNoise;
    const u = Math.max(0, Math.min(1, expertLabelScore(features) + noise));
    raw.push({ features, urgency: u });
  }

  // Deterministic quantile thresholds over the generated urgency scores
  const sorted = raw.map(r => r.urgency).sort((a, b) => a - b);
  const thresholds = LABEL_QUANTILES.map(q =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
  );

  const samples = raw.map(r => ({
    features: r.features,
    urgency: r.urgency,
    label: PRIORITY_CLASSES.indexOf(scoreToClass(r.urgency, thresholds)),
  }));
  return { samples, thresholds };
}

// ---------------------------------------------------------------------------
// Train / held-out split (deterministic shuffle with seeded PRNG)
// ---------------------------------------------------------------------------

export function trainTestSplit(samples, trainFraction = TRAINING_CONFIG.trainFraction, seed = TRAINING_CONFIG.seed + 1) {
  const idx = samples.map((_, i) => i);
  const rng = createPRNG(seed);
  // Fisher-Yates shuffle
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const trainSize = Math.round(samples.length * trainFraction);
  const trainIdx = idx.slice(0, trainSize);
  const testIdx = idx.slice(trainSize);
  return {
    train: trainIdx.map(i => samples[i]),
    test: testIdx.map(i => samples[i]),
  };
}

// ---------------------------------------------------------------------------
// Multinomial logistic regression (softmax) trained by full-batch
// gradient descent with L2 regularization. Weights init to zero (convex
// objective, deterministic). Input features are already normalized 0-1.
// ---------------------------------------------------------------------------

function softmaxRow(logits) {
  let max = -Infinity;
  for (const v of logits) if (v > max) max = v;
  let sum = 0;
  const exps = logits.map(v => {
    const e = Math.exp(v - max);
    sum += e;
    return e;
  });
  return exps.map(e => e / sum);
}

/**
 * Train the model. Returns a model object with weights, biases, metrics,
 * and learned feature importances.
 */
export function trainEvacuationUrgencyModel(config = TRAINING_CONFIG) {
  const { samples, thresholds } = generateSyntheticDataset(config.datasetSize, config.seed);
  const { train, test } = trainTestSplit(samples, config.trainFraction, config.seed + 1);

  const numFeatures = FEATURE_NAMES.length;
  const numClasses = PRIORITY_CLASSES.length;
  const numParams = numFeatures + 1; // + bias

  // Flat training matrix (rows: samples, cols: features + bias input)
  const n = train.length;
  const X = new Float64Array(n * numParams);
  const Y = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    for (let p = 0; p < numFeatures; p++) X[i * numParams + p] = train[i].features[p];
    X[i * numParams + numFeatures] = 1; // bias input
    Y[i] = train[i].label;
  }

  // weights[class * numParams + param], init zero (convex objective)
  const W = new Float64Array(numClasses * numParams);
  const grad = new Float64Array(numClasses * numParams);
  const logits = new Float64Array(numClasses);
  const probs = new Float64Array(numClasses);

  const lr = config.learningRate;
  const lambda = config.l2Lambda;

  for (let epoch = 0; epoch < config.epochs; epoch++) {
    grad.fill(0);

    for (let i = 0; i < n; i++) {
      const row = i * numParams;
      // Logits
      let maxLogit = -Infinity;
      for (let c = 0; c < numClasses; c++) {
        let z = 0;
        const wBase = c * numParams;
        for (let p = 0; p < numParams; p++) z += W[wBase + p] * X[row + p];
        logits[c] = z;
        if (z > maxLogit) maxLogit = z;
      }
      // Softmax
      let sum = 0;
      for (let c = 0; c < numClasses; c++) {
        const e = Math.exp(logits[c] - maxLogit);
        probs[c] = e;
        sum += e;
      }
      const invSum = 1 / sum;
      // Gradient accumulation
      const trueClass = Y[i];
      for (let c = 0; c < numClasses; c++) {
        const error = probs[c] * invSum - (c === trueClass ? 1 : 0);
        const gBase = c * numParams;
        for (let p = 0; p < numParams; p++) {
          grad[gBase + p] += error * X[row + p];
        }
      }
    }

    // Update with averaged gradient + L2 (bias column not regularized)
    const invN = 1 / n;
    for (let c = 0; c < numClasses; c++) {
      const base = c * numParams;
      for (let p = 0; p < numParams; p++) {
        const regGrad = p < numFeatures ? lambda * W[base + p] : 0;
        W[base + p] -= lr * (grad[base + p] * invN + regGrad);
      }
    }
  }

  const weights = [];
  const biases = [];
  for (let c = 0; c < numClasses; c++) {
    const row = Array.from(W.slice(c * numParams, c * numParams + numFeatures));
    weights.push(row);
    biases.push(W[c * numParams + numFeatures]);
  }

  const model = {
    modelType: 'multinomial logistic regression (softmax)',
    featureNames: FEATURE_NAMES,
    classes: PRIORITY_CLASSES,
    weights,
    biases,
    config: { ...config },
    labelThresholds: thresholds,
    trainSize: train.length,
    testSize: test.length,
  };

  model.metrics = evaluateModel(model, test);
  model.trainMetrics = evaluateModel(model, train);
  model.importances = computeFeatureImportances(model);
  return model;
}

// ---------------------------------------------------------------------------
// Inference
// ---------------------------------------------------------------------------

/**
 * Predict class probabilities for a feature vector (array of 5 normalized
 * values in FEATURE_NAMES order).
 */
export function predictProbabilities(model, features) {
  const logits = model.classes.map((_, c) => {
    let z = model.biases[c];
    for (let i = 0; i < model.featureNames.length; i++) {
      z += model.weights[c][i] * features[i];
    }
    return z;
  });
  const probs = softmaxRow(logits);
  const probabilities = {};
  let bestClass = model.classes[0];
  let bestProb = -1;
  model.classes.forEach((cls, c) => {
    probabilities[cls] = probs[c];
    if (probs[c] > bestProb) {
      bestProb = probs[c];
      bestClass = cls;
    }
  });
  return { probabilities, predictedClass: bestClass };
}

/**
 * Map class probabilities to a continuous 0-100 urgency score using class
 * score midpoints, plus the predicted class.
 */
export function probabilitiesToScore(probabilities) {
  let score = 0;
  for (const cls of PRIORITY_CLASSES) {
    score += (probabilities[cls] || 0) * CLASS_SCORE_MIDPOINTS[cls];
  }
  return Math.round(score * 100);
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export function evaluateModel(model, samples) {
  let correct = 0;
  const perClass = model.classes.map(() => ({ tp: 0, fp: 0, fn: 0, support: 0 }));

  for (const sample of samples) {
    const { predictedClass } = predictProbabilities(model, sample.features);
    const predIdx = model.classes.indexOf(predictedClass);
    const trueIdx = sample.label;
    perClass[trueIdx].support++;
    if (predIdx === trueIdx) {
      correct++;
      perClass[trueIdx].tp++;
    } else {
      perClass[predIdx].fp++;
      perClass[trueIdx].fn++;
    }
  }

  const accuracy = samples.length > 0 ? correct / samples.length : 0;

  // Macro F1
  let f1Sum = 0;
  let counted = 0;
  const perClassF1 = {};
  model.classes.forEach((cls, c) => {
    const { tp, fp, fn, support } = perClass[c];
    if (support === 0) return;
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    perClassF1[cls] = f1;
    f1Sum += f1;
    counted++;
  });
  const macroF1 = counted > 0 ? f1Sum / counted : 0;

  return {
    accuracy,
    macroF1,
    perClassF1,
    sampleCount: samples.length,
    classSupport: Object.fromEntries(model.classes.map((cls, c) => [cls, perClass[c].support])),
  };
}

// ---------------------------------------------------------------------------
// Learned feature importances
// Mean absolute weight per feature across classes, normalized to sum to 1.
// ---------------------------------------------------------------------------

export function computeFeatureImportances(model) {
  const raw = model.featureNames.map((_, i) => {
    let sum = 0;
    for (let c = 0; c < model.classes.length; c++) {
      sum += Math.abs(model.weights[c][i]);
    }
    return sum / model.classes.length;
  });
  const total = raw.reduce((s, v) => s + v, 0);
  const importances = {};
  model.featureNames.forEach((name, i) => {
    importances[name] = total > 0 ? raw[i] / total : 1 / model.featureNames.length;
  });
  return importances;
}

// ---------------------------------------------------------------------------
// Model card: honest documentation of training data and limitations
// ---------------------------------------------------------------------------

export const MODEL_CARD = {
  name: 'Evacuation Urgency Classifier',
  type: 'Multinomial logistic regression (softmax), 5 priority classes',
  training: 'Trained on-device at load time via seeded full-batch gradient descent (fixed seed, deterministic weights)',
  trainingData: 'Synthetic labeled dataset of 2,000 synthetic wildfire evacuation scenarios generated from plausible feature distributions; labels assigned by a documented expert-rule heuristic with small seeded noise, thresholded at fixed quantiles for balanced classes',
  split: '70% train / 30% held-out test (deterministic seeded shuffle)',
  limitations: [
    'Trained on synthetic data, not real wildfire evacuation records; real-world accuracy is unknown and likely lower.',
    'The labeling heuristic encodes its own assumptions; the model learns to approximate that heuristic, not ground truth.',
    'False negatives (under-predicting urgency) are the dangerous failure mode for evacuation decision-making.',
    'Synthetic training data may under-represent rare but critical combinations of fire behavior and road topology.',
    'Output must never replace official evacuation orders; a human decision-maker must remain in the loop.',
  ],
};

// ---------------------------------------------------------------------------
// Default trained model (trained once at module load, deterministic)
// ---------------------------------------------------------------------------

let defaultModel = null;

export function getDefaultModel() {
  if (!defaultModel) {
    defaultModel = trainEvacuationUrgencyModel();
  }
  return defaultModel;
}
