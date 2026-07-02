// riskModel.mjs — evaluate the exported gradient-boosting RISK model in pure JS.
// "Risk" here is the dataset target: the 3-hour speed difference (snow − normal, km/h).
// More negative = a bigger snow-induced slowdown = higher risk. The traversal below
// reproduces scikit-learn's prediction exactly (verified to < 1e-6 at export time).

// Predict from a full feature vector (order = model.features).
export function predictGBM(model, x) {
  let p = model.init;
  for (const tr of model.trees) {
    let node = 0;
    while (tr.feature[node] !== -2) {
      node = x[tr.feature[node]] <= tr.threshold[node] ? tr.left[node] : tr.right[node];
    }
    p += model.learningRate * tr.value[node];
  }
  return p;
}

// Build the feature vector from a {featureName: value} dict, filling gaps with dataset means.
export function buildVector(model, named) {
  return model.features.map((f) => (named[f] !== undefined && named[f] !== null ? named[f] : model.featureMeta[f].mean));
}

// Map a 0-100 RISK INDEX from the signed speed difference (higher index = more slowdown).
// Calibrated so 0 km/h drop ≈ 0, a 30 km/h drop ≈ 100.
export function riskIndex(speedDiff) {
  return Math.max(0, Math.min(100, (-speedDiff) / 30 * 100));
}

export function riskBand(idx) {
  if (idx < 15) return "Low";
  if (idx < 35) return "Moderate";
  if (idx < 60) return "High";
  return "Severe";
}
