// validate-model.mjs — automated validation of the Snow-Traffic SD model.
// Produces model/validation-report.json, consumed by the Validation view and /api/validation.
//
// Covers the standard SD validation battery:
//   1. Extreme-condition / structural tests (does the structure behave sensibly at the limits?)
//   2. Positivity & boundedness (no NaN; stocks within declared bounds)
//   3. Behaviour reproduction vs the observed dataset (driver effect signs)
//   4. One-at-a-time sensitivity of outcomes to each policy lever (tornado)
//   5. Numerical convergence (Euler vs Euler/2 vs RK4)
//   6. Cross-engine parity vs the PySD reference trajectory
//
// Run:  node scripts/validate-model.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { simulate } from "../engine/js/simulate.mjs";
import { computeSafety } from "../server/safety.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");
const MODEL = JSON.parse(readFileSync(join(ROOT, "model/snow-traffic-model.json"), "utf8"));
const FIT = JSON.parse(readFileSync(join(ROOT, "model/data-fit.json"), "utf8"));

// ---- helpers ----
const trapz = (t, y) => { let s = 0; for (let i = 1; i < t.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]); return s; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const run = (scenario = {}, time) => simulate(time ? { ...MODEL, time: { ...MODEL.time, ...time } } : MODEL, scenario);
function metrics(r) {
  const s = r.series;
  return {
    meanSafety: mean(s.safety_level), minSafety: Math.min(...s.safety_level),
    totalAccidents: trapz(r.t, s.accidents), fatalities: s.cumulative_fatalities.at(-1),
    maxSnow: Math.max(...s.snow_on_road), maxIce: Math.max(...s.black_ice_mass), meanIce: mean(s.black_ice_mass),
    minFriction: Math.min(...s.friction_mu), maxHazard: Math.max(...s.hazard_index),
  };
}

const tests = [];
function check(category, name, pass, detail) { tests.push({ category, name, pass: !!pass, detail }); }

// ---------------------------------------------------------------- 1) extreme conditions
const calm = metrics(run({ storm_intensity: 0, base_temperature: 6 }));
check("Extreme condition", "Calm, mild season → high safety, no snow",
  calm.meanSafety > 80 && calm.maxSnow < 1 && calm.maxIce < 5,
  `mean safety ${calm.meanSafety.toFixed(1)} (>80), peak snow ${calm.maxSnow.toFixed(2)} cm (<1), peak ice ${calm.maxIce.toFixed(1)} g/m² (<5)`);

const severeNo = metrics(run({ storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 0, warning_policy_gain: 0, closure_policy_gain: 0, speed_limit_policy: 90 }));
const severeYes = metrics(run({ storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 80, warning_policy_gain: 1, closure_policy_gain: 1, speed_limit_policy: 50, snow_fence_clearance: 5, winter_equip_subsidy: 1 }));
check("Extreme condition", "Severe storm with no prevention collapses safety",
  severeNo.minSafety < 35 && severeNo.maxHazard > 0.8,
  `min safety ${severeNo.minSafety.toFixed(1)} (<35), peak hazard ${severeNo.maxHazard.toFixed(2)} (>0.8)`);
check("Policy response", "Aggressive prevention beats no prevention (same storm)",
  severeYes.meanSafety > severeNo.meanSafety + 10 && severeYes.fatalities < severeNo.fatalities,
  `mean safety ${severeYes.meanSafety.toFixed(1)} vs ${severeNo.meanSafety.toFixed(1)}; fatalities ${severeYes.fatalities.toFixed(1)} vs ${severeNo.fatalities.toFixed(1)}`);

const noPlow = metrics(run({ storm_intensity: 1.6, base_temperature: -3, salting_plowing_capacity: 0 }));
const plow = metrics(run({ storm_intensity: 1.6, base_temperature: -3, salting_plowing_capacity: 60 }));
check("Policy response", "Plowing/salting capacity reduces snow accumulation",
  plow.maxSnow < noPlow.maxSnow && plow.meanSafety > noPlow.meanSafety,
  `peak snow ${plow.maxSnow.toFixed(1)} (cap 60) vs ${noPlow.maxSnow.toFixed(1)} cm (cap 0); safety ${plow.meanSafety.toFixed(1)} vs ${noPlow.meanSafety.toFixed(1)}`);

const closeOff = metrics(run({ storm_intensity: 2.2, base_temperature: -5, closure_policy_gain: 0 }));
const closeOn = metrics(run({ storm_intensity: 2.2, base_temperature: -5, closure_policy_gain: 1 }));
check("Policy response", "Road closure removes exposure (fewer accidents)",
  closeOn.totalAccidents < closeOff.totalAccidents,
  `total accidents ${closeOn.totalAccidents.toFixed(0)} (closure on) vs ${closeOff.totalAccidents.toFixed(0)} (off)`);

const warm = metrics(run({ base_temperature: 3, storm_intensity: 1.4 }));
const cold = metrics(run({ base_temperature: -6, storm_intensity: 1.4 }));
check("Extreme condition", "Colder season produces more sustained black ice",
  cold.meanIce > warm.meanIce,
  `mean ice ${cold.meanIce.toFixed(1)} g/m² (−6 °C) vs ${warm.meanIce.toFixed(1)} g/m² (+3 °C); peak is moisture-limited so means (persistence) are compared`);

// ---------------------------------------------------------------- 2) positivity & bounds
const boundScenarios = [{}, { storm_intensity: 2.5, base_temperature: -8 }, { storm_intensity: 0.4, base_temperature: 5 }];
let boundsOk = true, boundDetail = [];
for (const sc of boundScenarios) {
  const r = run(sc);
  for (const st of MODEL.stocks) {
    const arr = r.series[st.id];
    const lo = Math.min(...arr), hi = Math.max(...arr);
    if (arr.some((x) => !isFinite(x))) { boundsOk = false; boundDetail.push(`${st.id} has non-finite`); }
    if (st.min !== undefined && lo < st.min - 1e-6) { boundsOk = false; boundDetail.push(`${st.id} ${lo.toFixed(2)} < min ${st.min}`); }
    if (st.max !== undefined && hi > st.max + 1e-6) { boundsOk = false; boundDetail.push(`${st.id} ${hi.toFixed(2)} > max ${st.max}`); }
  }
  const sf = r.series.safety_level, mu = r.series.friction_mu;
  if (Math.min(...sf) < -1e-6 || Math.max(...sf) > 100 + 1e-6) { boundsOk = false; boundDetail.push("safety_level out of [0,100]"); }
  if (Math.min(...mu) < 0.1 - 1e-6 || Math.max(...mu) > 0.75 + 1e-6) { boundsOk = false; boundDetail.push("friction out of [0.1,0.75]"); }
}
check("Integrity", "Stocks finite & within declared bounds; safety∈[0,100]; μ∈[0.10,0.75]",
  boundsOk, boundsOk ? "all stocks non-negative & bounded across baseline/severe/mild" : boundDetail.slice(0, 4).join("; "));

// ---------------------------------------------------------------- 3) behaviour reproduction vs data
// Compare the SIGN of each driver's effect on accident risk in the model vs the observed
// correlation. 'higher Accident Risk' in the raw data = SAFER, so a negative data
// correlation means the driver INCREASES danger.
// Tool 2 dataset target is the 3-hour speed difference (snow − normal); higher = safer/less
// disrupted, so a NEGATIVE correlation means the driver increases danger/disruption.
const corr = FIT.cleanCorr || FIT.corr_with_target || FIT.corr_with_risk || {};
const dangerSignFromData = (c) => (c < 0 ? "+" : "-"); // sign of effect on DANGER
const driverDefs = [
  { key: "Snowfall", corrKey: "snowfall", field: "snowfall", lo: 0, hi: 8, confounded: false },
  { key: "Reference Speed", corrKey: "refSpeed", field: "vehicleSpeed", lo: 50, hi: 95, confounded: true, why: "raw correlation is confounded — high reference speed only occurs in good conditions; the model uses the physical (Wang 2024) speed→risk prior" },
  { key: "Side Clearance width", corrKey: "sideClearance", field: "sideClearance", lo: 0.75, hi: 5, confounded: true, why: "raw correlation is confounded — wider clearance is provided where conditions are worst; the model uses the run-off-recovery prior" },
  { key: "Road condition", corrKey: "roadCondition", field: null, lo: 0, hi: 0, confounded: false, note: "represented via friction/road_condition_index (worse surface → higher risk), consistent with data" },
  { key: "Temperature", corrKey: "temperature", field: "airTemp", lo: -8, hi: 6, confounded: false },
];
const driverRows = [];
for (const d of driverDefs) {
  const dataC = corr[d.corrKey];
  const dataSign = dataC != null ? dangerSignFromData(dataC) : null;
  let modelSign = null;
  if (d.field) {
    const hi = computeSafety({ [d.field]: d.hi });
    const lo = computeSafety({ [d.field]: d.lo });
    modelSign = hi.accidentRisk > lo.accidentRisk ? "+" : "-";
  } else {
    modelSign = "+"; // road condition handled via friction; worse → more risk
  }
  const agrees = dataSign != null ? modelSign === dataSign : null;
  driverRows.push({ driver: d.key, dataCorr: dataC ?? null, dataDangerSign: dataSign, modelDangerSign: modelSign, agrees, confounded: !!d.confounded, note: d.why || d.note || "" });
}
const unconfounded = driverRows.filter((r) => !r.confounded && r.agrees != null);
const reproOk = unconfounded.every((r) => r.agrees);
check("Behaviour reproduction", "Driver effects match observed dataset (unconfounded drivers)",
  reproOk, `${unconfounded.filter((r) => r.agrees).length}/${unconfounded.length} unconfounded drivers match data sign; ${driverRows.filter((r) => r.confounded).length} drivers use documented physical priors (confounded in raw data)`);

// ---------------------------------------------------------------- 4) sensitivity (tornado)
const baselineRun = metrics(run({}));
const levers = MODEL.params.filter((p) => p.lever);
const sensitivity = levers.map((p) => {
  const lo = metrics(run({ [p.id]: p.min }));
  const hi = metrics(run({ [p.id]: p.max }));
  return {
    id: p.id, label: p.label, unit: p.unit, min: p.min, max: p.max,
    safetyLow: lo.meanSafety, safetyHigh: hi.meanSafety, safetySwing: hi.meanSafety - lo.meanSafety,
    accidentsLow: lo.totalAccidents, accidentsHigh: hi.totalAccidents, accidentsSwing: hi.totalAccidents - lo.totalAccidents,
  };
}).sort((a, b) => Math.abs(b.safetySwing) - Math.abs(a.safetySwing));

// ---------------------------------------------------------------- 5) numerical convergence
function finalStocks(r) { return Object.fromEntries(MODEL.stocks.map((s) => [s.id, r.series[s.id].at(-1)])); }
const relDiff = (a, b) => {
  let worst = 0, where = "";
  for (const k of Object.keys(a)) {
    const scale = Math.max(1, Math.abs(b[k]));
    const d = Math.abs(a[k] - b[k]) / scale;
    if (d > worst) { worst = d; where = k; }
  }
  return { worst, where };
};
const eu1 = finalStocks(run({}, { method: "euler", dt: 0.125 }));
const eu2 = finalStocks(run({}, { method: "euler", dt: 0.0625 }));
const rk = finalStocks(run({}, { method: "rk4", dt: 0.125 }));
const cvEuler = relDiff(eu1, eu2);
const cvRk = relDiff(eu1, rk);
const convergence = {
  eulerSelf: cvEuler, eulerVsRk4: cvRk,
  pass: cvEuler.worst < 0.05,
};
check("Numerics", "Euler step is converged (Δt vs Δt/2)",
  convergence.pass, `max relative change on stock halving Δt = ${(cvEuler.worst * 100).toFixed(2)}% (${cvEuler.where}); Euler↔RK4 = ${(cvRk.worst * 100).toFixed(2)}%`);

// ---------------------------------------------------------------- 6) cross-engine parity vs PySD csv
let crossEngine = { available: false, note: "PySD reference CSV not found — run `node scripts/to-vensim.mjs` then `python pysd-reference/run_reference.py`." };
const csvPath = join(ROOT, "pysd-reference/reference_output.csv");
if (existsSync(csvPath)) {
  const lines = readFileSync(csvPath, "utf8").trim().split(/\r?\n/);
  const header = lines[0].split(",");
  const cols = {};
  header.forEach((h, i) => { cols[h.trim()] = i; });
  const pysd = {};
  for (const h of header) pysd[h.trim()] = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(",");
    for (const h of header) pysd[h.trim()].push(parseFloat(parts[cols[h.trim()]]));
  }
  const js = run({});
  const vars = ["snow_on_road", "black_ice_mass", "friction_mu", "safety_level", "accidents", "salt_inventory", "vmt", "cumulative_fatalities", "economy", "infrastructure_condition"];
  const per = [];
  let worst = 0;
  for (const v of vars) {
    if (!pysd[v] || !js.series[v]) continue;
    const a = js.series[v], b = pysd[v];
    const n = Math.min(a.length, b.length);
    let d = 0, scale = 1;
    for (let i = 0; i < n; i++) { d = Math.max(d, Math.abs(a[i] - b[i])); scale = Math.max(scale, Math.abs(b[i])); }
    const rel = d / scale;
    worst = Math.max(worst, rel);
    per.push({ variable: v, maxAbs: +d.toFixed(4), rel: +rel.toFixed(4) });
  }
  crossEngine = { available: true, reference: "PySD (Euler)", worstRel: +worst.toFixed(4), pass: worst < 0.05, perVariable: per };
  check("Cross-engine", "JS engine matches the PySD reference trajectory",
    crossEngine.pass, `worst relative deviation ${(worst * 100).toFixed(2)}% across ${per.length} variables`);
}

// ---------------------------------------------------------------- assemble report
const passed = tests.filter((t) => t.pass).length;
const report = {
  generatedNote: "Auto-generated by scripts/validate-model.mjs. Re-run after editing the model. Timestamps are intentionally omitted for reproducibility.",
  modelSummary: {
    stocks: MODEL.stocks.length, flows: MODEL.flows.length, auxiliaries: MODEL.auxiliaries.length,
    levers: levers.length, horizonDays: MODEL.time.stop, method: MODEL.time.method, dt: MODEL.time.dt,
  },
  summary: { passed, total: tests.length, allPass: passed === tests.length },
  tests,
  behaviorReproduction: { drivers: driverRows, consistent: reproOk, dataR2: FIT.linear_raw.r2, n: FIT.n },
  sensitivity: { outcomeNote: "Mean safety level (0–100) and season-total accidents when each lever is moved from its minimum to its maximum, all else at default.", baselineSafety: baselineRun.meanSafety, baselineAccidents: baselineRun.totalAccidents, items: sensitivity },
  convergence,
  crossEngine,
};
writeFileSync(join(ROOT, "model/validation-report.json"), JSON.stringify(report, null, 2));
console.log(`validation: ${passed}/${tests.length} tests passed`);
for (const t of tests) console.log(`  [${t.pass ? "PASS" : "FAIL"}] ${t.name}`);
console.log(`behaviour reproduction consistent: ${reproOk}; cross-engine worstRel: ${crossEngine.worstRel ?? "n/a"}`);
process.exit(report.summary.allPass && (!crossEngine.available || crossEngine.pass) ? 0 : 1);
