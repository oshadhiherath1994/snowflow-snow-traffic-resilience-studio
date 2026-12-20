// risk.mjs — server wrapper around the data-driven RISK forecasters (3-hour speed difference).
// v3: serves TWO models side by side. `ridge` (transfer-robust, best
// leave-one-storm-out accuracy) is the default; `gbm` (gradient-boosted,
// best in-distribution fit) is selectable per request via {model: "gbm"}.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { predictModel, buildVector, riskIndex, riskBand } from "../engine/js/riskModel.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const GBM = JSON.parse(readFileSync(join(here, "..", "model/risk-model.json"), "utf8"));
const RIDGE = JSON.parse(readFileSync(join(here, "..", "model/ridge-model.json"), "utf8"));
const MODELS = { gbm: GBM, ridge: RIDGE };
const meta = (f) => GBM.featureMeta[f];

// Calibrated 5th-95th percentile leave-one-storm-out residual bands of the deployed
// ridge model, per road-surface mode (analysis/ridge_diag.json; reported in the paper).
// The risk view presents every prediction with the band for its road-surface mode.
const RESID_BANDS = {
  bare:     { mode: "no snow flag", p5: -6.4,  p95: 5.7 },
  dry_snow: { mode: "dry snow",     p5: -17.6, p95: 7.9 },
  wet_snow: { mode: "wet snow",     p5: -17.8, p95: 7.8 },
  packed:   { mode: "compacted",    p5: -14.0, p95: 10.5 },
  ice:      { mode: "frozen",       p5: -9.7,  p95: 4.6 },
};

// Friendly, user-facing inputs surfaced in the Risk Forecaster.
export const FIELDS = [
  { key: "snowfallNow", label: "Snowfall now", unit: "mm/h", min: 0, max: 9, step: 0.1, default: 0 },
  { key: "snowfall3h", label: "Snowfall forecast (+3h)", unit: "mm/h", min: 0, max: 9, step: 0.1, default: 0 },
  { key: "temperature", label: "Temperature", unit: "°C", min: -12, max: 12, step: 0.5, default: 0 },
  { key: "wind", label: "Wind speed", unit: "m/s", min: 0, max: 11, step: 0.2, default: 2.8 },
  { key: "congestion", label: "Congestion", unit: "index", min: 0.03, max: 1.08, step: 0.01, default: 0.25 },
  { key: "sideClearance", label: "Side clearance width", unit: "0–3", min: 0, max: 3, step: 1, default: 2 },
  { key: "roadCondition", label: "Road condition", unit: "1–15", min: 1, max: 15, step: 1, default: 2 },
  { key: "refSpeed", label: "Reference (free-flow) speed", unit: "km/h", min: 25, max: 98, step: 1, default: 80 },
  { key: "hour", label: "Hour of day", unit: "0–23", min: 0, max: 23, step: 1, default: 8 },
  { key: "surface", label: "Road surface", options: ["bare", "dry_snow", "wet_snow", "packed", "ice"], default: "bare" },
];
const DEFAULTS = Object.fromEntries(FIELDS.map((f) => [f.key, f.default]));

function named(inp) {
  const n = {};
  const sf = num(inp.snowfallNow, 0), sf3 = num(inp.snowfall3h, sf);
  n["Snowfall (predicted base time)"] = sf;
  n["Snowfall (after 1 hour)"] = sf + (sf3 - sf) / 3;
  n["Snowfall (after 2 hour)"] = sf + 2 * (sf3 - sf) / 3;
  n["Snowfall (after 3 hour)"] = sf3;
  const t = num(inp.temperature, meta("Temperature (predicted base time)").mean);
  ["Temperature (predicted base time)", "Temperature (after 1 hour)", "Temperature (after 2 hour)", "Temperature (after 3 hours)"].forEach((k) => (n[k] = t));
  const w = num(inp.wind, meta("Wind speed (predicted base time)").mean);
  ["Wind speed (predicted base time)", "Wind speed (after 1 hour)", "Wind speed (after 2 hour)", "Wind speed (after 3 hour)"].forEach((k) => (n[k] = w));
  const c = num(inp.congestion, meta("Time Congestion (Predicted Base Time)").mean);
  ["Time Congestion (Predicted Base Time)", "Time Congestion (after 1 hour)", "Time Congestion (after 2 hour)", "Time Congestion (after 3 hour)"].forEach((k) => (n[k] = c));
  const surf = inp.surface || "bare";
  n["Wet snow_FLG"] = surf === "wet_snow" ? 1 : 0;
  n["Dry snow_FLG"] = surf === "dry_snow" ? 1 : 0;
  n["Freeze_FLG"] = surf === "ice" ? 1 : 0;
  n["Pressure Snow_FLG"] = surf === "packed" ? 1 : 0;
  n["Side clearance width"] = num(inp.sideClearance, meta("Side clearance width").mean);
  n["road condition"] = num(inp.roadCondition, meta("road condition").mean);
  n["Speed (predicted reference time)"] = num(inp.refSpeed, meta("Speed (predicted reference time)").mean);
  const hr = num(inp.hour, 12);
  n["hour"] = hr; n["hour_sin"] = Math.sin(2 * Math.PI * hr / 24); n["hour_cos"] = Math.cos(2 * Math.PI * hr / 24);
  return n;
}
const num = (v, d) => (v === undefined || v === null || Number.isNaN(+v) ? d : +v);

function pick(inp) {
  return MODELS[inp && inp.model === "gbm" ? "gbm" : "ridge"];
}
function predictRaw(inp, mdl) {
  const m = mdl || pick(inp);
  return predictModel(m, buildVector(m, named(inp)));
}

// Baseline = calm/clear conditions, same time of day, for contribution attribution.
function baselineFor(inp) {
  return { ...DEFAULTS, hour: num(inp.hour, 12), refSpeed: num(inp.refSpeed, 80) };
}

export function predict(inp = {}) {
  const mdl = pick(inp);
  const speedDiff = predictRaw(inp, mdl);
  const idx = riskIndex(speedDiff);
  const base = baselineFor(inp);
  const contributions = FIELDS.filter((f) => f.key !== "refSpeed").map((f) => {
    const withField = { ...base, [f.key]: inp[f.key] ?? base[f.key] };
    const delta = predictRaw(withField, mdl) - predictRaw(base, mdl);
    return { key: f.key, label: f.label, delta: round(delta, 2) };
  }).filter((c) => Math.abs(c.delta) > 0.05).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  const horizon = [0, 1, 2, 3].map((h) => {
    const sfNow = num(inp.snowfallNow, 0), sf3 = num(inp.snowfall3h, sfNow);
    const sf = sfNow + (sf3 - sfNow) * (h / 3);
    const sd = predictRaw({ ...inp, snowfallNow: sf, snowfall3h: sf }, mdl);
    return { hour: h, speedDiff: round(sd, 2), riskIndex: round(riskIndex(sd), 1) };
  });

  const rb = RESID_BANDS[inp.surface] || RESID_BANDS.bare;
  const residBand = { mode: rb.mode, p5: rb.p5, p95: rb.p95, lo: round(speedDiff + rb.p5, 1), hi: round(speedDiff + rb.p95, 1) };

  return { model: mdl.kind, speedDiff: round(speedDiff, 2), riskIndex: round(idx, 1), band: riskBand(idx), residBand, contributions, horizon };
}

// Aggregate raw feature importances into friendly groups (GBM only).
function groupedImportance() {
  const map = (f) => {
    if (f.startsWith("Snowfall")) return "Snowfall";
    if (f.startsWith("Temperature")) return "Temperature";
    if (f.startsWith("Wind")) return "Wind speed";
    if (f.startsWith("Time Congestion")) return "Congestion";
    if (f.endsWith("_FLG")) return "Road surface";
    if (f.startsWith("hour")) return "Time of day";
    if (f === "Speed (predicted reference time)") return "Reference speed";
    if (f === "Side clearance width" || f === "Width of side margin") return "Side clearance";
    if (f === "road condition") return "Road condition";
    return f;
  };
  const agg = {};
  for (const { f, v } of GBM.importance) agg[map(f)] = (agg[map(f)] || 0) + v;
  return Object.entries(agg).map(([k, v]) => ({ group: k, importance: round(v, 4) })).sort((a, b) => b.importance - a.importance);
}

export function riskMeta() {
  return {
    target: GBM.target, note: GBM.note,
    fields: FIELDS, defaults: { ...DEFAULTS, model: "ridge" },
    // honest accuracy for both deployed models: shuffled-5-fold (in-distribution)
    // and leave-one-storm-out (transfer to an unseen storm)
    metrics: { ...GBM.metrics, gbm: { shuffled5_R2: 0.45, loso_R2: 0.21, loso_MAE: 4.5 }, ridge: RIDGE.metrics },
    // Both forecasters with their audited R2/MAE under shuffled 5-fold (in-distribution)
    // and leave-one-storm-out (transfer), matching the paper's cross-validation audit.
    models: [
      { id: "ridge", label: "Ridge (regularised linear)", deployed: true,
        shuffled5_R2: RIDGE.metrics.shuffled5_R2, shuffled5_MAE: 3.9,
        loso_R2: RIDGE.metrics.loso_pooled_R2, loso_MAE: RIDGE.metrics.loso_pooled_MAE },
      { id: "gbm", label: "Gradient boosting (200 depth-3 trees)", deployed: false,
        shuffled5_R2: 0.45, shuffled5_MAE: 3.8, loso_R2: 0.21, loso_MAE: 4.5 },
    ],
    importance: groupedImportance(),
    hourlyPattern: GBM.hourlyPattern,
    predObs: GBM.predObs,
    nTrees: GBM.nTrees,
  };
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
