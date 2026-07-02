// risk.mjs — server wrapper around the data-driven RISK model (3-hour speed difference).
// Maps a small set of friendly inputs (incl. time of day) onto the model's 31 features,
// predicts the speed difference, and explains the prediction by per-input contribution.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { predictGBM, buildVector, riskIndex, riskBand } from "../engine/js/riskModel.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const MODEL = JSON.parse(readFileSync(join(here, "..", "model/risk-model.json"), "utf8"));
const meta = (f) => MODEL.featureMeta[f];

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

function predictRaw(inp) {
  return predictGBM(MODEL, buildVector(MODEL, named(inp)));
}

// Baseline = calm/clear conditions, same time of day, for contribution attribution.
function baselineFor(inp) {
  return { ...DEFAULTS, hour: num(inp.hour, 12), refSpeed: num(inp.refSpeed, 80) };
}

export function predict(inp = {}) {
  const speedDiff = predictRaw(inp);
  const idx = riskIndex(speedDiff);
  // per-input contribution: effect of moving each field from its calm baseline to the input
  const base = baselineFor(inp);
  const contributions = FIELDS.filter((f) => f.key !== "refSpeed").map((f) => {
    const withField = { ...base, [f.key]: inp[f.key] ?? base[f.key] };
    const delta = predictRaw(withField) - predictRaw(base);
    return { key: f.key, label: f.label, delta: round(delta, 2) };
  }).filter((c) => Math.abs(c.delta) > 0.05).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  // 3-hour build-up: risk as the snowfall forecast ramps toward the +3h value
  const horizon = [0, 1, 2, 3].map((h) => {
    const sfNow = num(inp.snowfallNow, 0), sf3 = num(inp.snowfall3h, sfNow);
    const sf = sfNow + (sf3 - sfNow) * (h / 3);
    const sd = predictRaw({ ...inp, snowfallNow: sf, snowfall3h: sf });
    return { hour: h, speedDiff: round(sd, 2), riskIndex: round(riskIndex(sd), 1) };
  });

  return { speedDiff: round(speedDiff, 2), riskIndex: round(idx, 1), band: riskBand(idx), contributions, horizon };
}

// Aggregate raw feature importances into friendly groups.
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
  for (const { f, v } of MODEL.importance) agg[map(f)] = (agg[map(f)] || 0) + v;
  return Object.entries(agg).map(([k, v]) => ({ group: k, importance: round(v, 4) })).sort((a, b) => b.importance - a.importance);
}

export function riskMeta() {
  return {
    target: MODEL.target, note: MODEL.note,
    fields: FIELDS, defaults: DEFAULTS,
    metrics: MODEL.metrics,
    importance: groupedImportance(),
    hourlyPattern: MODEL.hourlyPattern,
    predObs: MODEL.predObs,
    nTrees: MODEL.nTrees,
  };
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
