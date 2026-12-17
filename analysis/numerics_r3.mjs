// Revision-3 numerical-adequacy tests (reviewer R1 "non-smooth RHS / post-step
// clamping", R2-d "report step sizes, trajectory errors, final-output changes,
// frequency and magnitude of clipping").
//
// 1) Reviewer's local test of Eq. (2): Euler undershoot vs continuous solution.
// 2) Instrumented solver: counts post-step clamp events and clipped mass for
//    every stock, Euler and RK4, several scenarios.
// 3) Step-halving ladder dt = 0.5 ... 1/128 day, Euler and RK4, trajectory
//    errors vs a fine reference and changes in final outcomes.
// 4) Positivity-limited variant (outflow scaling so stocks cannot undershoot)
//    compared with the released post-step clamping at the default step.
// 5) Teacup analytic benchmark for the RK4 implementation.
import { writeFileSync } from "node:fs";
import { buildModel24 } from "./model24.mjs";

import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("..", import.meta.url)).replace(/[\/]$/, "");
const { compile, makeLookup } = await import("file://" + REPO + "/engine/js/expr.mjs");
const BASE = buildModel24(REPO);

// ---------- instrumented generic solver (mirrors engine/js/simulate.mjs) ----------
function runInstrumented(model, scenario = {}, opts = {}) {
  const time = { ...model.time, ...(opts.time || {}) };
  const paramDefaults = {}; for (const p of model.params) paramDefaults[p.id] = p.value;
  const params = { ...paramDefaults, ...scenario };
  const lookups = {}; for (const [id, tbl] of Object.entries(model.lookups || {})) lookups[id] = makeLookup(tbl.x, tbl.y);
  const flows = (model.flows || []).map((f) => ({ ...f, _isFlow: true }));
  const auxes = (model.auxiliaries || []).map((a) => ({ ...a, _isFlow: false }));
  const computed = [...flows, ...auxes].map((v) => ({ id: v.id, compiled: compile(v.eq) }));
  const computedById = new Map(computed.map((c) => [c.id, c]));
  const stocks = model.stocks.map((s) => ({ id: s.id, init: compile(String(s.init)), inflows: s.inflows || [], outflows: s.outflows || [], min: s.min, max: s.max }));

  function makeScope(stockVals, t) {
    const cache = new Map();
    const scope = {
      time: t, dt: time.dt,
      get(name) {
        if (name === "TIME" || name === "time") return t;
        if (name === "DT" || name === "dt") return time.dt;
        if (name in params) return params[name];
        if (stockVals[name] !== undefined) return stockVals[name];
        if (cache.has(name)) return cache.get(name);
        const cv = computedById.get(name);
        if (cv) { const val = cv.compiled.eval(scope); cache.set(name, val); return val; }
        return undefined;
      },
      call(name, args) { return lookups[name] ? lookups[name](args[0]) : undefined; },
    };
    for (const c of computed) if (!cache.has(c.id)) cache.set(c.id, c.compiled.eval(scope));
    return cache;
  }
  function deriv(stockVals, t) {
    const cache = makeScope(stockVals, t);
    const d = {};
    for (const s of stocks) {
      let net = 0;
      for (const f of s.inflows) net += cache.get(f) ?? 0;
      for (const f of s.outflows) net -= cache.get(f) ?? 0;
      d[s.id] = net;
    }
    return { d, cache };
  }
  const initScope = { time: time.start, dt: time.dt, get(n) { return n in params ? params[n] : (n === "time" || n === "TIME" ? time.start : undefined); }, call(n, a) { return lookups[n] ? lookups[n](a[0]) : undefined; } };
  let sv = {}; for (const s of stocks) sv[s.id] = Math.min(Math.max(s.init.eval(initScope), s.min ?? -Infinity), s.max ?? Infinity);

  const nSteps = Math.round((time.stop - time.start) / time.dt);
  const series = {}; const record = [...stocks.map((s) => s.id), "economic_loss", "accidents", "salting_plowing_rate", "salt_consumption"];
  for (const id of record) series[id] = [];
  const tS = [];
  const clip = {}; for (const s of stocks) clip[s.id] = { events: 0, mass: 0, maxUndershoot: 0 };

  const addScaled = (b, d, h) => { const o = {}; for (const k of Object.keys(b)) o[k] = b[k] + h * (d[k] ?? 0); return o; };
  let t = time.start;
  for (let step = 0; step <= nSteps; step++) {
    const { cache } = deriv(sv, t);
    tS.push(t);
    for (const s of stocks) series[s.id].push(sv[s.id]);
    for (const id of record) if (!(id in sv)) series[id].push(cache.get(id) ?? 0);
    if (step === nSteps) break;
    let next;
    if (time.method === "euler") {
      const { d } = deriv(sv, t);
      if (opts.limitOutflows) {
        // first-order positivity limiter: scale net outflow so stock cannot undershoot its floor
        next = {};
        for (const s of stocks) {
          let x = sv[s.id] + time.dt * d[s.id];
          if (s.min !== undefined && x < s.min && d[s.id] < 0) x = s.min;
          if (s.max !== undefined && x > s.max && d[s.id] > 0) x = s.max;
          next[s.id] = x;
        }
      } else next = addScaled(sv, d, time.dt);
    } else {
      const dt = time.dt;
      const k1 = deriv(sv, t).d;
      const k2 = deriv(addScaled(sv, k1, dt / 2), t + dt / 2).d;
      const k3 = deriv(addScaled(sv, k2, dt / 2), t + dt / 2).d;
      const k4 = deriv(addScaled(sv, k3, dt), t + dt).d;
      next = {}; for (const s of stocks) next[s.id] = sv[s.id] + (dt / 6) * (k1[s.id] + 2 * k2[s.id] + 2 * k3[s.id] + k4[s.id]);
    }
    for (const s of stocks) {
      let x = next[s.id];
      if (s.min !== undefined && x < s.min) { clip[s.id].events++; clip[s.id].mass += s.min - x; clip[s.id].maxUndershoot = Math.max(clip[s.id].maxUndershoot, s.min - x); x = s.min; }
      if (s.max !== undefined && x > s.max) { clip[s.id].events++; clip[s.id].mass += x - s.max; x = s.max; }
      next[s.id] = x;
    }
    sv = next;
    t = time.start + (step + 1) * time.dt;
  }
  return { t: tS, series, clip, nSteps };
}

const trapz = (t, y) => { let s = 0; for (let i = 1; i < t.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]); return s; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const outcomes = (r) => ({
  loss: trapz(r.t, r.series.economic_loss),
  crashes: trapz(r.t, r.series.accidents),
  fatalities: r.series.cumulative_fatalities.at(-1),
  meanSafety: mean(r.series.safety_level ?? []) || undefined,
});

// safety_level is an aux not recorded above; recompute runs recording it
// (simpler: patch record list) -> re-run with safety in record:
function runFull(scn, timeOpts, limit = false) {
  const r = runInstrumented(BASE, scn, { time: timeOpts, limitOutflows: limit });
  return r;
}

const SCENARIOS = {
  baseline: {},
  severe_full: { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 80, warning_policy_gain: 1, closure_policy_gain: 1, speed_limit_policy: 50, snow_fence_clearance: 5, winter_equip_subsidy: 1 },
  severe_none: { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 0, warning_policy_gain: 0, closure_policy_gain: 0, speed_limit_policy: 90 },
  austerity: { winter_maintenance_budget_share: 0.05, winter_equip_subsidy: 0, salting_plowing_capacity: 10, storm_intensity: 1.7, base_temperature: -3 },
};

// ---------- 1) Reviewer's local Eq-(2) test ----------
// dS/dt = -(0.3*30)*clamp(S/0.5,0,1), S0 = 0.25, dt = 0.125; T=0, no snowfall.
{
  const S0 = 0.25, dt = 0.125, rate = 0.3 * 30;
  const euler = S0 - dt * rate * Math.min(S0 / 0.5, 1);
  const exact = S0 * Math.exp(-rate / 0.5 * dt); // linear regime S<Sc
  const rk4 = (() => {
    const f = (S) => -rate * Math.min(Math.max(S / 0.5, 0), 1);
    const k1 = f(S0), k2 = f(S0 + dt / 2 * k1), k3 = f(S0 + dt / 2 * k2), k4 = f(S0 + dt * k3);
    return S0 + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
  })();
  var localTest = { euler_next: +euler.toFixed(4), exact_next: +exact.toFixed(5), rk4_next: +rk4.toFixed(4), clampedTo: 0 };
}

// ---------- 2+3) step-halving ladder, Euler & RK4, 4 scenarios ----------
const DTs = [0.5, 0.25, 0.125, 0.0625, 0.03125, 0.015625, 0.0078125];
const ladder = {};
for (const [name, scn] of Object.entries(SCENARIOS)) {
  // reference: RK4 at finest step
  const ref = runFull(scn, { method: "rk4", dt: DTs.at(-1) });
  const refOut = outcomes(ref);
  ladder[name] = { reference: { method: "rk4", dt: DTs.at(-1), ...mapRound(refOut) }, rows: [] };
  for (const method of ["euler", "rk4"]) {
    for (const dt of DTs) {
      const r = runFull(scn, { method, dt });
      const o = outcomes(r);
      // trajectory error on snow depth + de-icer stock, sampled on the coarse grid
      const stride = Math.round(dt / DTs.at(-1));
      let maxSnowErr = 0, maxSaltErr = 0;
      for (let i = 0; i < r.t.length; i++) {
        const j = i * stride;
        if (j >= ref.t.length) break;
        maxSnowErr = Math.max(maxSnowErr, Math.abs(r.series.snow_on_road[i] - ref.series.snow_on_road[j]));
        maxSaltErr = Math.max(maxSaltErr, Math.abs(r.series.salt_inventory[i] - ref.series.salt_inventory[j]));
      }
      const clipTotal = Object.values(r.clip).reduce((s, c) => s + c.events, 0);
      const snowClip = r.clip.snow_on_road, iceClip = r.clip.black_ice_mass;
      ladder[name].rows.push({
        method, dt,
        dLossPct: +(100 * (o.loss - refOut.loss) / refOut.loss).toFixed(3),
        dCrashPct: +(100 * (o.crashes - refOut.crashes) / refOut.crashes).toFixed(3),
        dFatalPct: +(100 * (o.fatalities - refOut.fatalities) / refOut.fatalities).toFixed(3),
        maxSnowErr_cm: +maxSnowErr.toFixed(4), maxSaltErr_t: +maxSaltErr.toFixed(3),
        clipEvents: clipTotal, steps: r.nSteps,
        snowClip: { ev: snowClip.events, maxUndershoot_cm: +snowClip.maxUndershoot.toFixed(4), mass_cm: +snowClip.mass.toFixed(4) },
        iceClip: { ev: iceClip.events, maxUndershoot: +iceClip.maxUndershoot.toFixed(3) },
      });
    }
  }
  console.error("ladder done", name);
}
function mapRound(o) { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, +(+v).toFixed(3)])); }

// ---------- 4) positivity limiter vs post-step clamp at default step ----------
const limiterCompare = {};
for (const [name, scn] of Object.entries(SCENARIOS)) {
  const a = runFull(scn, { method: "euler", dt: 0.125 }, false);
  const b = runFull(scn, { method: "euler", dt: 0.125 }, true);
  const oa = outcomes(a), ob = outcomes(b);
  limiterCompare[name] = {
    clamped: mapRound(oa), limited: mapRound(ob),
    dLossPct: +(100 * (ob.loss - oa.loss) / oa.loss).toFixed(4),
    dCrashPct: +(100 * (ob.crashes - oa.crashes) / oa.crashes).toFixed(4),
  };
}

// ---------- 5) teacup RK4 analytic benchmark ----------
{
  // dT/dt = -(T - 21)/10, T0 = 100; exact: 21 + 79*exp(-t/10)
  const dt = 0.125, stop = 30;
  let T = 100; let maxErr = 0;
  const f = (x) => -(x - 21) / 10;
  for (let s = 0; s < stop / dt; s++) {
    const k1 = f(T), k2 = f(T + dt / 2 * k1), k3 = f(T + dt / 2 * k2), k4 = f(T + dt * k3);
    T = T + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
    const exact = 21 + 79 * Math.exp(-(s + 1) * dt / 10);
    maxErr = Math.max(maxErr, Math.abs(T - exact));
  }
  var teacup = { dt, maxAbsErr: maxErr, theoreticalOrder: "O(dt^4) ~ " + (79 * Math.pow(dt / 10, 4)).toExponential(2) };
}

writeFileSync("numerics_r3.json", JSON.stringify({ localTest, ladder, limiterCompare, teacup }, null, 1));
console.error("NUMERICS DONE");
