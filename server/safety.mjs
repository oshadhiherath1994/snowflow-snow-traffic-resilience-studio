// safety.mjs — static "safety level" response-surface calculator for the
// interactive 3D safety tool. It reproduces the model's safety chain
// (friction -> road condition + Du-2026 car-following safety degree -> 0-100
// Safety Level) as a pure function, so the tool can sweep any two indicators
// over a grid without running the full ODE.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeLookup } from "../engine/js/expr.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const MODEL = JSON.parse(readFileSync(join(here, "..", "model/snow-traffic-model.json"), "utf8"));
const muSnow = makeLookup(MODEL.lookups.mu_snow.x, MODEL.lookups.mu_snow.y);
const muIce = makeLookup(MODEL.lookups.mu_ice_factor.x, MODEL.lookups.mu_ice_factor.y);

const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
const logistic = (x) => 1 / (1 + Math.exp(-x));

const T1 = 0.3, T2 = 0.15, SR = 1.56;

// Baseline operating point (dataset-representative); any field can be overridden.
// snowOnRoad / blackIce default to null: when not pinned (directly or as an axis),
// they are derived from snowfall + air temperature as a quasi-steady road state, so
// the snowfall axis correctly drives friction -> safety (mirrors the ODE coupling).
export const BASELINE = {
  snowfall: 2,        // mm/24h
  vehicleSpeed: 70,   // km/h
  snowOnRoad: null,   // cm (null => derive from snowfall)
  blackIce: null,     // g/m2 (null => derive from airTemp & snowfall)
  sideClearance: 1.75,// m
  airTemp: -2,        // C
  congestion: 0.25,   // index
  mu: null,           // optional direct friction override
  ttc: null,          // optional TTC override (s)
  ttse: null,         // optional TTSe override (s)
};

// Compute the full safety chain for one operating point.
export function computeSafety(opts = {}) {
  const p = { ...BASELINE, ...opts };
  const snowOnRoad = p.snowOnRoad != null ? p.snowOnRoad : 0.8 * p.snowfall;
  const blackIce = p.blackIce != null ? p.blackIce : clamp(Math.max(0, -p.airTemp) * 8 + p.snowfall * 2, 0, 150);
  const mu = p.mu != null ? clamp(p.mu, 0.1, 0.75)
    : clamp(muSnow(snowOnRoad) * muIce(blackIce), 0.1, 0.75);

  const roadConditionIndex = clamp(((mu - 0.1) / 0.65) * clamp(1 - snowOnRoad / 30, 0, 1), 0, 1);
  const timeHeadway = clamp(2.0 * (1 - 0.6 * p.congestion), 0.6, 3.0);
  const vMs = p.vehicleSpeed / 3.6;
  const ttse = p.ttse != null ? p.ttse : vMs / (mu * 9.81);
  const ttsf = ttse + 0.5 * (T1 + T2);
  const ttc = p.ttc != null ? p.ttc : clamp(timeHeadway * (0.4 + mu), 0.3, 5);
  const des = clamp(mu * 9.81, 1, 8);

  const riskDu = (T1 + T2) / timeHeadway + (ttse + ttsf) / (2 * SR * ttc * 8) + 1 / des;
  const rco = logistic(2.86 - 1.42 * riskDu);
  const safetyLevel = 100 * clamp(0.6 * rco + 0.4 * roadConditionIndex, 0, 1);

  const riskBase = clamp(
    0.10
    + 0.50 * clamp(p.snowfall / 10, 0, 1.2)
    + 0.30 * clamp((p.vehicleSpeed - 40) / 45, 0, 1)
    + 0.18 * clamp((p.congestion - 0.1) / 0.6, 0, 1)
    - 0.22 * clamp((p.sideClearance - 0.75) / 4.25, 0, 1)
    - 0.25 * roadConditionIndex
    - 0.12 * clamp((p.airTemp + 5) / 12, 0, 1),
    0, 1.5);
  const accidentRisk = riskBase * (1.5 - rco);
  // an empirical 0-100 safety that responds to all dataset drivers (incl. snowfall)
  const empiricalSafety = 100 * clamp(1 - accidentRisk / 1.5, 0, 1);

  return { mu, snowOnRoad, blackIce, roadConditionIndex, timeHeadway, ttc, ttse, des, riskDu, rco, safetyLevel, accidentRisk, empiricalSafety };
}

// Indicators a surface axis can sweep.
export const AXES = {
  snowfall: { label: "Snowfall", unit: "mm/24h", min: 0, max: 10, field: "snowfall" },
  vehicleSpeed: { label: "Vehicle speed", unit: "km/h", min: 20, max: 100, field: "vehicleSpeed" },
  snowOnRoad: { label: "Snow on road", unit: "cm", min: 0, max: 30, field: "snowOnRoad" },
  blackIce: { label: "Black-ice mass", unit: "g/m2", min: 0, max: 200, field: "blackIce" },
  sideClearance: { label: "Side clearance", unit: "m", min: 0.75, max: 5, field: "sideClearance" },
  airTemp: { label: "Air temperature", unit: "C", min: -12, max: 6, field: "airTemp" },
  congestion: { label: "Traffic congestion", unit: "index", min: 0.03, max: 1.08, field: "congestion" },
  mu: { label: "Road friction (mu)", unit: "-", min: 0.1, max: 0.75, field: "mu" },
  ttc: { label: "Time-to-collision (TTC)", unit: "s", min: 0.3, max: 5, field: "ttc" },
  ttse: { label: "Emergency stop time (TTSe)", unit: "s", min: 0.5, max: 12, field: "ttse" },
};

export const METRICS = {
  safetyLevel: { label: "Safety level (physics)", unit: "0-100", range: [0, 100] },
  empiricalSafety: { label: "Safety level (data-driven)", unit: "0-100", range: [0, 100] },
  rco: { label: "Car-following safety degree (Rco)", unit: "0-1", range: [0, 1] },
  accidentRisk: { label: "Accident risk", unit: "-", range: [0, 1.5] },
};

// Presets matching the project's Fig.7 surfaces + the dataset's strongest drivers.
export const PRESETS = [
  { id: "snowfall_speed", label: "Snowfall × Vehicle speed → Safety level", axisX: "snowfall", axisY: "vehicleSpeed", metric: "safetyLevel" },
  { id: "friction_speed", label: "Friction μ × Vehicle speed → Safety degree", axisX: "mu", axisY: "vehicleSpeed", metric: "rco" },
  { id: "ttc_ttse", label: "TTC × TTSe → Safety degree (Du Fig.7)", axisX: "ttc", axisY: "ttse", metric: "rco" },
  { id: "snow_ice", label: "Snow depth × Black-ice → Safety level", axisX: "snowOnRoad", axisY: "blackIce", metric: "safetyLevel" },
];

// Build a z-grid for the surface plot.
export function buildSurface({ axisX = "snowfall", axisY = "vehicleSpeed", metric = "safetyLevel", fixed = {}, n = 40 } = {}) {
  const ax = AXES[axisX], ay = AXES[axisY];
  if (!ax || !ay) throw new Error("unknown axis");
  if (!METRICS[metric]) throw new Error("unknown metric");
  const xs = [], ys = [];
  for (let i = 0; i < n; i++) xs.push(+(ax.min + (ax.max - ax.min) * i / (n - 1)).toFixed(4));
  for (let j = 0; j < n; j++) ys.push(+(ay.min + (ay.max - ay.min) * j / (n - 1)).toFixed(4));
  const z = [];
  for (let j = 0; j < n; j++) {
    const row = [];
    for (let i = 0; i < n; i++) {
      const pt = computeSafety({ ...fixed, [ax.field]: xs[i], [ay.field]: ys[j] });
      row.push(+pt[metric].toFixed(4));
    }
    z.push(row);
  }
  return {
    axisX: { id: axisX, ...ax }, axisY: { id: axisY, ...ay },
    metric: { id: metric, ...METRICS[metric] },
    x: xs, y: ys, z, fixed: { ...BASELINE, ...fixed },
  };
}
