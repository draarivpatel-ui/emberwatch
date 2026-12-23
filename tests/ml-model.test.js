/**
 * EmberWatch Test Suite - Evacuation Urgency ML Model
 * Deterministic unit tests for the on-device trained multinomial logistic
 * regression classifier (engine/ml-model.js).
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  trainEvacuationUrgencyModel,
  getDefaultModel,
  generateSyntheticDataset,
  trainTestSplit,
  predictProbabilities,
  probabilitiesToScore,
  evaluateModel,
  computeFeatureImportances,
  expertLabelScore,
  scoreToClass,
  FEATURE_NAMES,
  PRIORITY_CLASSES,
  TRAINING_CONFIG,
  MODEL_CARD,
} from '../engine/ml-model.js';

// ---------------------------------------------------------------------------
// Synthetic Dataset Generation
// ---------------------------------------------------------------------------

describe('Synthetic Dataset', () => {
  test('generates the configured number of samples deterministically', () => {
    const d1 = generateSyntheticDataset(500, 123);
    const d2 = generateSyntheticDataset(500, 123);
    assert.equal(d1.samples.length, 500);
    assert.deepEqual(d1.samples, d2.samples);
    assert.deepEqual(d1.thresholds, d2.thresholds);
  });

  test('different seeds produce different datasets', () => {
    const d1 = generateSyntheticDataset(100, 1);
    const d2 = generateSyntheticDataset(100, 2);
    assert.notDeepEqual(d1.samples, d2.samples);
  });

  test('all feature values are normalized to [0, 1]', () => {
    const { samples } = generateSyntheticDataset(500, 7);
    for (const s of samples) {
      assert.equal(s.features.length, 5);
      for (const v of s.features) {
        assert.ok(v >= 0 && v <= 1, `feature value ${v} out of [0,1]`);
      }
    }
  });

  test('labels cover all 5 priority classes (balanced via quantile thresholds)', () => {
    const { samples, thresholds } = generateSyntheticDataset(2000, TRAINING_CONFIG.seed);
    assert.equal(thresholds.length, 4);
    const counts = new Array(5).fill(0);
    for (const s of samples) counts[s.label]++;
    for (let c = 0; c < 5; c++) {
      assert.ok(counts[c] > 0, `class ${PRIORITY_CLASSES[c]} has no samples`);
      // Quantile labeling guarantees roughly 10/20/25/25/20 percent
      assert.ok(counts[c] / samples.length > 0.05,
        `class ${PRIORITY_CLASSES[c]} under-represented: ${counts[c]}`);
    }
  });

  test('expert labeling rule is monotonic in every feature', () => {
    const base = [0.5, 0.5, 0.5, 0.5, 0.5];
    for (let i = 0; i < 5; i++) {
      let prev = -1;
      for (let v = 0; v <= 1.0001; v += 0.1) {
        const f = [...base];
        f[i] = v;
        const u = expertLabelScore(f);
        assert.ok(u >= prev, `label score not monotonic in feature ${i} at ${v}`);
        prev = u;
      }
    }
  });

  test('scoreToClass thresholds map to the correct classes', () => {
    const t = [0.2, 0.4, 0.6, 0.8];
    assert.equal(scoreToClass(0.1, t), 'LOW');
    assert.equal(scoreToClass(0.3, t), 'MODERATE');
    assert.equal(scoreToClass(0.5, t), 'ELEVATED');
    assert.equal(scoreToClass(0.7, t), 'HIGH');
    assert.equal(scoreToClass(0.9, t), 'IMMEDIATE');
  });
});

// ---------------------------------------------------------------------------
// Train / Held-out Split
// ---------------------------------------------------------------------------

describe('Train Test Split', () => {
  test('70/30 split sizes are exact', () => {
    const { samples } = generateSyntheticDataset(1000, 42);
    const { train, test } = trainTestSplit(samples, 0.7, 43);
    assert.equal(train.length, 700);
    assert.equal(test.length, 300);
  });

  test('split is deterministic for the same seed', () => {
    const { samples } = generateSyntheticDataset(500, 42);
    const s1 = trainTestSplit(samples, 0.7, 99);
    const s2 = trainTestSplit(samples, 0.7, 99);
    assert.deepEqual(s1.train, s2.train);
    assert.deepEqual(s1.test, s2.test);
  });

  test('train and test sets are disjoint and cover all samples', () => {
    const { samples } = generateSyntheticDataset(500, 42);
    const { train, test } = trainTestSplit(samples, 0.7, 43);
    assert.equal(train.length + test.length, samples.length);
    const trainSet = new Set(train.map(s => s.features.join(',')));
    for (const s of test) {
      assert.ok(!trainSet.has(s.features.join(',')), 'test sample leaked into train');
    }
  });
});

// ---------------------------------------------------------------------------
// Model Training
// ---------------------------------------------------------------------------

describe('Model Training', () => {
  test('training is deterministic: same config produces identical weights', () => {
    const m1 = trainEvacuationUrgencyModel();
    const m2 = trainEvacuationUrgencyModel();
    assert.deepEqual(m1.weights, m2.weights);
    assert.deepEqual(m1.biases, m2.biases);
    assert.deepEqual(m1.metrics, m2.metrics);
  });

  test('default model is a singleton', () => {
    const m1 = getDefaultModel();
    const m2 = getDefaultModel();
    assert.equal(m1, m2);
  });

  test('model has weights for 5 classes x 5 features plus biases', () => {
    const model = getDefaultModel();
    assert.equal(model.weights.length, 5);
    for (const row of model.weights) {
      assert.equal(row.length, 5);
    }
    assert.equal(model.biases.length, 5);
  });

  test('held-out accuracy is well above chance (5 classes = 20%)', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.accuracy >= 0.70,
      `held-out accuracy ${model.metrics.accuracy} should be >= 0.70`);
  });

  test('held-out macro F1 is reasonably high across all classes', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.macroF1 >= 0.65,
      `held-out macro F1 ${model.metrics.macroF1} should be >= 0.65`);
  });

  test('every class has held-out support (no missing classes in test set)', () => {
    const model = getDefaultModel();
    for (const cls of PRIORITY_CLASSES) {
      assert.ok(model.metrics.classSupport[cls] > 0, `no test support for ${cls}`);
    }
  });

  test('train size and test size reflect the 70/30 split', () => {
    const model = getDefaultModel();
    assert.equal(model.trainSize, Math.round(TRAINING_CONFIG.datasetSize * 0.7));
    assert.equal(model.testSize, TRAINING_CONFIG.datasetSize - model.trainSize);
  });
});

// ---------------------------------------------------------------------------
// Inference
// ---------------------------------------------------------------------------

describe('Model Inference', () => {
  test('probabilities sum to 1 and are non-negative', () => {
    const model = getDefaultModel();
    const { probabilities } = predictProbabilities(model, [0.5, 0.5, 0.5, 0.5, 0.5]);
    let sum = 0;
    for (const cls of PRIORITY_CLASSES) {
      assert.ok(probabilities[cls] >= 0);
      sum += probabilities[cls];
    }
    assert.ok(Math.abs(sum - 1) < 1e-9, `probabilities sum to ${sum}`);
  });

  test('predicted class is the argmax probability', () => {
    const model = getDefaultModel();
    const { probabilities, predictedClass } = predictProbabilities(model, [0.9, 0.8, 0.9, 1.0, 0.9]);
    let best = PRIORITY_CLASSES[0];
    for (const cls of PRIORITY_CLASSES) {
      if (probabilities[cls] > probabilities[best]) best = cls;
    }
    assert.equal(predictedClass, best);
  });

  test('extreme risk inputs predict IMMEDIATE with high probability', () => {
    const model = getDefaultModel();
    const { probabilities, predictedClass } = predictProbabilities(model, [0.99, 1.0, 0.95, 1.0, 1.0]);
    assert.equal(predictedClass, 'IMMEDIATE');
    assert.ok(probabilities.IMMEDIATE > 0.8, `P(IMMEDIATE) = ${probabilities.IMMEDIATE}`);
  });

  test('mild inputs predict LOW or MODERATE', () => {
    const model = getDefaultModel();
    const { probabilities } = predictProbabilities(model, [0, 0.07, 0.3, 0.1, 0.1]);
    const lowProb = probabilities.LOW + probabilities.MODERATE;
    assert.ok(lowProb > 0.7, `P(LOW or MODERATE) = ${lowProb}`);
  });

  test('inference is deterministic', () => {
    const model = getDefaultModel();
    const r1 = predictProbabilities(model, [0.3, 0.6, 0.8, 0.4, 0.5]);
    const r2 = predictProbabilities(model, [0.3, 0.6, 0.8, 0.4, 0.5]);
    assert.deepEqual(r1, r2);
  });

  test('probabilitiesToScore maps to 0-100 using class midpoints', () => {
    const pureImmediate = { LOW: 0, MODERATE: 0, ELEVATED: 0, HIGH: 0, IMMEDIATE: 1 };
    const pureLow = { LOW: 1, MODERATE: 0, ELEVATED: 0, HIGH: 0, IMMEDIATE: 0 };
    assert.equal(probabilitiesToScore(pureImmediate), 85);
    assert.equal(probabilitiesToScore(pureLow), 8); // round(7.5)
    const s = probabilitiesToScore({ LOW: 0.2, MODERATE: 0.2, ELEVATED: 0.2, HIGH: 0.2, IMMEDIATE: 0.2 });
    assert.ok(s >= 0 && s <= 100);
  });

  test('expected score increases monotonically with fire proximity', () => {
    const model = getDefaultModel();
    const base = [0.5, 0.33, 0.8, 0.7, 0.7];
    let prev = -1;
    for (let d = 0; d <= 1.0001; d += 0.1) {
      const f = [...base];
      f[0] = d;
      const { probabilities } = predictProbabilities(model, f);
      const s = probabilitiesToScore(probabilities);
      assert.ok(s >= prev, `score not monotonic in fire proximity at ${d}: ${s} < ${prev}`);
      prev = s;
    }
  });
});

// ---------------------------------------------------------------------------
// Feature Importances
// ---------------------------------------------------------------------------

describe('Feature Importances', () => {
  test('importances cover all 5 features, are positive, and sum to 1', () => {
    const model = getDefaultModel();
    const imp = model.importances;
    let sum = 0;
    for (const name of FEATURE_NAMES) {
      assert.ok(typeof imp[name] === 'number', `missing importance for ${name}`);
      assert.ok(imp[name] > 0, `importance for ${name} should be positive`);
      sum += imp[name];
    }
    assert.ok(Math.abs(sum - 1) < 1e-9, `importances sum to ${sum}`);
  });

  test('fire proximity has the highest learned importance', () => {
    const model = getDefaultModel();
    const fire = model.importances.fireProximity;
    for (const name of FEATURE_NAMES) {
      if (name !== 'fireProximity') {
        assert.ok(fire >= model.importances[name],
          `fireProximity (${fire}) should be >= ${name} (${model.importances[name]})`);
      }
    }
  });

  test('computeFeatureImportances is deterministic', () => {
    const model = getDefaultModel();
    const i1 = computeFeatureImportances(model);
    const i2 = computeFeatureImportances(model);
    assert.deepEqual(i1, i2);
  });
});

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

describe('Model Evaluation', () => {
  test('evaluateModel returns accuracy, macro F1, and per-class F1', () => {
    const model = getDefaultModel();
    const { samples } = generateSyntheticDataset(300, 555);
    const metrics = evaluateModel(model, samples);
    assert.ok(metrics.accuracy >= 0 && metrics.accuracy <= 1);
    assert.ok(metrics.macroF1 >= 0 && metrics.macroF1 <= 1);
    assert.equal(metrics.sampleCount, 300);
    for (const cls of PRIORITY_CLASSES) {
      assert.ok(typeof metrics.perClassF1[cls] === 'number' || metrics.classSupport[cls] === 0);
    }
  });

  test('perfect predictions give accuracy 1', () => {
    const model = getDefaultModel();
    // Construct samples the model definitely gets right: extreme and mild
    const samples = [
      { features: [0.99, 1.0, 0.95, 1.0, 1.0], label: PRIORITY_CLASSES.indexOf('IMMEDIATE') },
      { features: [0, 0.07, 0.3, 0.1, 0.1], label: PRIORITY_CLASSES.indexOf('LOW') },
    ];
    const metrics = evaluateModel(model, samples);
    assert.equal(metrics.accuracy, 1);
  });
});

// ---------------------------------------------------------------------------
// Model Card (honest documentation)
// ---------------------------------------------------------------------------

describe('Model Card', () => {
  test('documents training data as synthetic', () => {
    assert.ok(MODEL_CARD.trainingData.toLowerCase().includes('synthetic'));
  });

  test('documents the 70/30 split', () => {
    assert.ok(MODEL_CARD.split.includes('70'));
    assert.ok(MODEL_CARD.split.includes('30'));
  });

  test('lists explicit limitations including false negatives and human-in-the-loop', () => {
    assert.ok(MODEL_CARD.limitations.length >= 4);
    const joined = MODEL_CARD.limitations.join(' ').toLowerCase();
    assert.ok(joined.includes('false negative'), 'should mention false-negative risk');
    assert.ok(joined.includes('synthetic'), 'should mention synthetic-data limits');
    assert.ok(joined.includes('human'), 'should mention human-in-the-loop');
    assert.ok(joined.includes('official evacuation orders'), 'should defer to official orders');
  });

  test('model type is documented', () => {
    assert.ok(MODEL_CARD.type.toLowerCase().includes('logistic'));
  });
});
