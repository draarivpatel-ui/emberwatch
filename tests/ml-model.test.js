/**
 * EmberWatch Test Suite - Physics-Coupled Evacuation Urgency ML Model
 * Deterministic unit tests for the on-device trained 2-layer MLP with
 * 5-member bootstrap ensemble (engine/ml-model.js).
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
  scoreToClass,
  FEATURE_NAMES,
  PRIORITY_CLASSES,
  TRAINING_CONFIG,
  MODEL_CARD,
} from '../engine/ml-model.js';

// ---------------------------------------------------------------------------
// Synthetic Dataset Generation (Physics-Coupled Ground Truth)
// ---------------------------------------------------------------------------

describe('Synthetic Dataset - Physics-Coupled Ground Truth', () => {
  test('generates the configured number of samples deterministically', () => {
    const d1 = generateSyntheticDataset(200, 123);
    const d2 = generateSyntheticDataset(200, 123);
    assert.equal(d1.samples.length, 200);
    assert.deepEqual(d1.samples, d2.samples);
  });

  test('different seeds produce different datasets', () => {
    const d1 = generateSyntheticDataset(100, 1);
    const d2 = generateSyntheticDataset(100, 2);
    assert.notDeepEqual(d1.samples, d2.samples);
  });

  test('all feature values are normalized to [0, 1]', () => {
    const { samples } = generateSyntheticDataset(200, 7);
    for (const s of samples) {
      assert.equal(s.features.length, 5);
      for (const v of s.features) {
        assert.ok(v >= 0 && v <= 1, `feature value ${v} out of [0,1]`);
      }
    }
  });

  test('labels cover all 4 priority classes', () => {
    const { samples } = generateSyntheticDataset(850, TRAINING_CONFIG.seed);
    const counts = new Array(4).fill(0);
    for (const s of samples) counts[s.label]++;
    for (let c = 0; c < 4; c++) {
      assert.ok(counts[c] > 0, `class ${PRIORITY_CLASSES[c]} has no samples`);
    }
  });

  test('urgency scores are in [0, 1]', () => {
    const { samples } = generateSyntheticDataset(200, 42);
    for (const s of samples) {
      assert.ok(s.urgency >= 0 && s.urgency <= 1, `urgency ${s.urgency} out of [0,1]`);
    }
  });

  test('scoreToClass thresholds map to the correct classes', () => {
    assert.equal(scoreToClass(0.1), 'MONITOR');
    assert.equal(scoreToClass(0.3), 'PREPARE');
    assert.equal(scoreToClass(0.5), 'EVACUATE');
    assert.equal(scoreToClass(0.8), 'IMMEDIATE');
  });

  test('ground truth is nonlinear: same fireProximity can yield different labels', () => {
    // Physics coupling means fire proximity alone does not determine the label.
    // Samples with similar fireProximity but different smoke/route/vuln can
    // receive different ground-truth labels.
    const { samples } = generateSyntheticDataset(850, TRAINING_CONFIG.seed);
    const byFireProx = {};
    for (const s of samples) {
      const bucket = Math.round(s.features[0] * 10) / 10;
      if (!byFireProx[bucket]) byFireProx[bucket] = new Set();
      byFireProx[bucket].add(s.label);
    }
    // At least one fire-proximity bucket should have multiple distinct labels,
    // proving the label is not a pure function of fire proximity alone.
    let hasMultiple = false;
    for (const labels of Object.values(byFireProx)) {
      if (labels.size > 1) { hasMultiple = true; break; }
    }
    assert.ok(hasMultiple, 'ground truth should not be a pure function of fireProximity');
  });
});

// ---------------------------------------------------------------------------
// Train / Held-out Split
// ---------------------------------------------------------------------------

describe('Train Test Split', () => {
  test('600/250 split sizes are exact', () => {
    const { samples } = generateSyntheticDataset(850, 42);
    const { train, test } = trainTestSplit(samples, 600, 43);
    assert.equal(train.length, 600);
    assert.equal(test.length, 250);
  });

  test('split is deterministic for the same seed', () => {
    const { samples } = generateSyntheticDataset(500, 42);
    const s1 = trainTestSplit(samples, 350, 99);
    const s2 = trainTestSplit(samples, 350, 99);
    assert.deepEqual(s1.train, s2.train);
    assert.deepEqual(s1.test, s2.test);
  });

  test('train and test sets are disjoint and cover all samples', () => {
    const { samples } = generateSyntheticDataset(500, 42);
    const { train, test } = trainTestSplit(samples, 350, 43);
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
  test('training is deterministic: same config produces identical results', () => {
    const m1 = trainEvacuationUrgencyModel();
    const m2 = trainEvacuationUrgencyModel();
    assert.deepEqual(m1.metrics, m2.metrics);
    assert.deepEqual(m1.importances, m2.importances);
  });

  test('default model is a singleton', () => {
    const m1 = getDefaultModel();
    const m2 = getDefaultModel();
    assert.equal(m1, m2);
  });

  test('model has 5 ensemble members', () => {
    const model = getDefaultModel();
    assert.equal(model.ensemble.length, TRAINING_CONFIG.ensembleSize);
    assert.equal(model.ensemble.length, 5);
  });

  test('each ensemble member has correct MLP architecture', () => {
    const model = getDefaultModel();
    for (const params of model.ensemble) {
      assert.equal(params.W1.length, TRAINING_CONFIG.hiddenSize);
      assert.equal(params.W1[0].length, FEATURE_NAMES.length);
      assert.equal(params.W2.length, PRIORITY_CLASSES.length);
      assert.equal(params.W2[0].length, TRAINING_CONFIG.hiddenSize);
    }
  });

  test('train size and test size reflect the 600/250 split', () => {
    const model = getDefaultModel();
    assert.equal(model.trainSize, TRAINING_CONFIG.trainSize);
    assert.equal(model.testSize, TRAINING_CONFIG.testSize);
  });

  test('every class has held-out support', () => {
    const model = getDefaultModel();
    for (const cls of PRIORITY_CLASSES) {
      assert.ok(model.metrics.classSupport[cls] > 0, `no test support for ${cls}`);
    }
  });
});

// ---------------------------------------------------------------------------
// Baseline Comparison (model must genuinely outperform both baselines)
// ---------------------------------------------------------------------------

describe('Baseline Comparison', () => {
  test('model beats majority-class baseline on accuracy', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.accuracy > model.baselines.majority.accuracy,
      `ML accuracy ${model.metrics.accuracy} should beat majority ${model.baselines.majority.accuracy}`);
    assert.ok(model.beatsMajority.accuracy, 'beatsMajority.accuracy should be true');
  });

  test('model beats majority-class baseline on macro F1', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.macroF1 > model.baselines.majority.macroF1,
      `ML macroF1 ${model.metrics.macroF1} should beat majority ${model.baselines.majority.macroF1}`);
    assert.ok(model.beatsMajority.macroF1, 'beatsMajority.macroF1 should be true');
  });

  test('model beats majority-class baseline on Brier score (lower is better)', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.brierScore < model.baselines.majority.brierScore,
      `ML Brier ${model.metrics.brierScore} should beat majority ${model.baselines.majority.brierScore}`);
    assert.ok(model.beatsMajority.brierScore, 'beatsMajority.brierScore should be true');
  });

  test('model beats linear distance-only rule on accuracy', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.accuracy > model.baselines.linearRule.accuracy,
      `ML accuracy ${model.metrics.accuracy} should beat linear rule ${model.baselines.linearRule.accuracy}`);
    assert.ok(model.beatsLinearRule.accuracy, 'beatsLinearRule.accuracy should be true');
  });

  test('model beats linear distance-only rule on macro F1', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.macroF1 > model.baselines.linearRule.macroF1,
      `ML macroF1 ${model.metrics.macroF1} should beat linear rule ${model.baselines.linearRule.macroF1}`);
    assert.ok(model.beatsLinearRule.macroF1, 'beatsLinearRule.macroF1 should be true');
  });

  test('model beats linear distance-only rule on Brier score (lower is better)', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.brierScore < model.baselines.linearRule.brierScore,
      `ML Brier ${model.metrics.brierScore} should beat linear rule ${model.baselines.linearRule.brierScore}`);
    assert.ok(model.beatsLinearRule.brierScore, 'beatsLinearRule.brierScore should be true');
  });

  test('held-out accuracy is well above chance (4 classes = 25%)', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.accuracy >= 0.50,
      `held-out accuracy ${model.metrics.accuracy} should be >= 0.50`);
  });

  test('held-out macro F1 is reasonably high across all classes', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.macroF1 >= 0.45,
      `held-out macro F1 ${model.metrics.macroF1} should be >= 0.45`);
  });
});

// ---------------------------------------------------------------------------
// Calibration (Brier Score and Reliability Bins)
// ---------------------------------------------------------------------------

describe('Calibration', () => {
  test('Brier score is in valid range [0, 2] for 4-class problem', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.brierScore >= 0 && model.metrics.brierScore <= 2,
      `Brier score ${model.metrics.brierScore} out of range`);
  });

  test('Brier score is lower than majority baseline (better calibration)', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.brierScore < model.baselines.majority.brierScore);
  });

  test('reliability bins are computed', () => {
    const model = getDefaultModel();
    assert.ok(Array.isArray(model.metrics.reliabilityBins));
    assert.equal(model.metrics.reliabilityBins.length, 5);
    for (const bin of model.metrics.reliabilityBins) {
      assert.ok(typeof bin.count === 'number');
      assert.ok(typeof bin.avgConfidence === 'number');
      assert.ok(typeof bin.accuracy === 'number');
    }
  });

  test('expected calibration error is in valid range [0, 1]', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.expectedCalibrationError >= 0 && model.metrics.expectedCalibrationError <= 1,
      `ECE ${model.metrics.expectedCalibrationError} out of range`);
  });

  test('ECE is reasonably low (below 0.15)', () => {
    const model = getDefaultModel();
    assert.ok(model.metrics.expectedCalibrationError < 0.15,
      `ECE ${model.metrics.expectedCalibrationError} should be < 0.15`);
  });
});

// ---------------------------------------------------------------------------
// Inference and Uncertainty Quantification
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
    assert.ok(probabilities.IMMEDIATE > 0.5, `P(IMMEDIATE) = ${probabilities.IMMEDIATE}`);
  });

  test('mild inputs predict MONITOR or PREPARE', () => {
    const model = getDefaultModel();
    const { probabilities } = predictProbabilities(model, [0, 0.07, 0.3, 0.1, 0.1]);
    const lowProb = probabilities.MONITOR + probabilities.PREPARE;
    assert.ok(lowProb > 0.5, `P(MONITOR or PREPARE) = ${lowProb}`);
  });

  test('inference is deterministic', () => {
    const model = getDefaultModel();
    const r1 = predictProbabilities(model, [0.3, 0.6, 0.8, 0.4, 0.5]);
    const r2 = predictProbabilities(model, [0.3, 0.6, 0.8, 0.4, 0.5]);
    assert.deepEqual(r1, r2);
  });

  test('probabilitiesToScore maps to 0-100 using class midpoints', () => {
    const pureImmediate = { MONITOR: 0, PREPARE: 0, EVACUATE: 0, IMMEDIATE: 1 };
    const pureMonitor = { MONITOR: 1, PREPARE: 0, EVACUATE: 0, IMMEDIATE: 0 };
    assert.equal(probabilitiesToScore(pureImmediate), 88); // round(87.5)
    assert.equal(probabilitiesToScore(pureMonitor), 13); // round(12.5)
    const s = probabilitiesToScore({ MONITOR: 0.25, PREPARE: 0.25, EVACUATE: 0.25, IMMEDIATE: 0.25 });
    assert.ok(s >= 0 && s <= 100);
  });

  test('uncertainty quantification returns min/max/std and 95% CI', () => {
    const model = getDefaultModel();
    const { uncertainty } = predictProbabilities(model, [0.5, 0.5, 0.5, 0.5, 0.5]);
    assert.ok(typeof uncertainty.min === 'number');
    assert.ok(typeof uncertainty.max === 'number');
    assert.ok(typeof uncertainty.std === 'number');
    assert.ok(typeof uncertainty.ci95Low === 'number');
    assert.ok(typeof uncertainty.ci95High === 'number');
    assert.ok(uncertainty.min <= uncertainty.max);
    assert.ok(uncertainty.std >= 0);
    assert.ok(uncertainty.ci95Low <= uncertainty.ci95High);
    assert.ok(uncertainty.ci95Low >= 0 && uncertainty.ci95High <= 1);
  });

  test('ensemble uncertainty is near zero for extreme confident predictions', () => {
    const model = getDefaultModel();
    const { uncertainty } = predictProbabilities(model, [0.99, 1.0, 0.95, 1.0, 1.0]);
    assert.ok(uncertainty.std < 0.1, `std ${uncertainty.std} should be small for extreme inputs`);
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
  test('evaluateModel returns accuracy, macro F1, Brier, and calibration', () => {
    const model = getDefaultModel();
    const { samples } = generateSyntheticDataset(200, 555);
    const metrics = evaluateModel(model, samples);
    assert.ok(metrics.accuracy >= 0 && metrics.accuracy <= 1);
    assert.ok(metrics.macroF1 >= 0 && metrics.macroF1 <= 1);
    assert.ok(metrics.brierScore >= 0);
    assert.ok(typeof metrics.expectedCalibrationError === 'number');
    assert.equal(metrics.sampleCount, 200);
  });
});

// ---------------------------------------------------------------------------
// Model Card (honest documentation)
// ---------------------------------------------------------------------------

describe('Model Card', () => {
  test('documents training data as synthetic', () => {
    assert.ok(MODEL_CARD.trainingData.toLowerCase().includes('synthetic'));
  });

  test('documents the train/test split', () => {
    assert.ok(MODEL_CARD.split.includes('600'));
    assert.ok(MODEL_CARD.split.includes('250'));
  });

  test('documents physics-coupled ground truth', () => {
    const joined = (MODEL_CARD.trainingData + ' ' + MODEL_CARD.type).toLowerCase();
    assert.ok(joined.includes('physics') || joined.includes('rothermel'),
      'should mention physics-coupled ground truth');
  });

  test('lists explicit limitations including false negatives and human-in-the-loop', () => {
    assert.ok(MODEL_CARD.limitations.length >= 4);
    const joined = MODEL_CARD.limitations.join(' ').toLowerCase();
    assert.ok(joined.includes('false negative'), 'should mention false-negative risk');
    assert.ok(joined.includes('synthetic'), 'should mention synthetic-data limits');
    assert.ok(joined.includes('human'), 'should mention human-in-the-loop');
    assert.ok(joined.includes('official evacuation orders'), 'should defer to official orders');
  });

  test('model type documents MLP and ensemble', () => {
    const type = MODEL_CARD.type.toLowerCase();
    assert.ok(type.includes('mlp') || type.includes('neural'), 'should mention MLP/neural');
    assert.ok(type.includes('ensemble') || type.includes('bootstrap'), 'should mention ensemble');
  });
});
