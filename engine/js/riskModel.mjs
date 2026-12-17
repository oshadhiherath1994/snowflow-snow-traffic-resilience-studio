// riskModel.mjs — evaluate the exported forecaster models in pure JS.
// "Risk" here is the dataset target: the 3-hour speed difference (snow − normal, km/h).
// More negative = a bigger snow-induced slowdown = higher risk.
//
// v3: two models ship side by side.
//  - ridge-model.json  : L2-regularised linear model on standardised features.
//    DEFAULT since v3 — best leave-one-storm-out transfer accuracy in the
//    revision-3 audit (pooled R2 0.34, MAE 4.1 km/h).
//  - risk-model.json   : gradient-boosted ensemble (200 depth-3 trees, lr 0.05).
//    Best in-distribution fit (shuffled-5-fold R2 0.45); selectable in the UI.
// The GBM traversal reproduces scikit-learn's prediction exactly (< 1e-6 at
// export time); the ridge evaluation is an exact dot product.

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

// Predict from a full feature vector with a ridge (standardised linear) model.
export function predictRidge(model, x) {
  let p = model.intercept;
  model.features.forEach((f, i) => {
    p += model.coef[f] * ((x[i] - model.mean[f]) / model.std[f]);
  });
  return p;
}

// Dispatch on the serialized model's kind.
export function predictModel(model, x) {
  return model.kind === "ridge" ? predictRidge(model, x) : predictGBM(model, x);
}

// Build the feature vector from a {featureName: value} dict, filling gaps with dataset means.
export function buildVector(model, named) {
  const meta = model.featureMeta || null;
  return model.features.map((f) => {
    if (named[f] !== undefined && named[f] !== null) return named[f];
    return meta ? meta[f].mean : model.mean[f];
  });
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
