// simulate.mjs — a generic System Dynamics solver (Euler / RK4).
//
// Consumes a model definition (see model/snow-traffic-model.json) plus an optional
// scenario of parameter overrides, and returns dense time series for every stock,
// flow and auxiliary. This is the pure-JS reference/fallback engine; engine/cpp
// implements the same numerics in C++ for speed. Both must agree.
import { compile, makeLookup } from "./expr.mjs";

// Build a fast, reusable simulator from a model definition.
export function buildModel(model) {
  const time = { start: 0, stop: 100, dt: 1, method: "rk4", units: "", limitOutflows: false, ...(model.time || {}) };

  // params: id -> default value
  const paramDefaults = {};
  for (const p of model.params || []) paramDefaults[p.id] = p.value;

  // lookups: id -> interpolating function
  const lookups = {};
  for (const [id, tbl] of Object.entries(model.lookups || {})) {
    lookups[id] = makeLookup(tbl.x, tbl.y);
  }

  // Treat flows and auxiliaries uniformly as "computed variables".
  const flows = (model.flows || []).map((f) => ({ ...f, _isFlow: true }));
  const auxes = (model.auxiliaries || []).map((a) => ({ ...a, _isFlow: false }));
  const computed = [...flows, ...auxes].map((v) => ({
    id: v.id,
    isFlow: v._isFlow,
    compiled: compile(v.eq),
  }));
  const computedById = new Map(computed.map((c) => [c.id, c]));

  const stocks = (model.stocks || []).map((s) => ({
    id: s.id,
    init: compile(String(s.init)),
    inflows: s.inflows || [],
    outflows: s.outflows || [],
    min: s.min,
    max: s.max,
  }));
  const stockIds = new Set(stocks.map((s) => s.id));
  const paramIds = new Set(Object.keys(paramDefaults));

  // Topologically order computed variables by their dependency on each other.
  const order = topoSort(computed, computedById, stockIds, paramIds, lookups);

  function run(scenario = {}) {
    const params = { ...paramDefaults, ...scenario };

    // Each step: evaluate computed vars in topo order against current stock state.
    function makeScope(stockVals, t) {
      const cache = new Map();
      const scope = {
        time: t,
        dt: time.dt,
        get(name) {
          if (name === "TIME" || name === "time") return t;
          if (name === "DT" || name === "dt") return time.dt;
          if (name in params) return params[name];
          if (stockVals[name] !== undefined) return stockVals[name];
          if (cache.has(name)) return cache.get(name);
          const cv = computedById.get(name);
          if (cv) {
            const val = cv.compiled.eval(scope);
            cache.set(name, val);
            return val;
          }
          return undefined;
        },
        call(name, args) {
          if (lookups[name]) return lookups[name](args[0]);
          return undefined;
        },
      };
      // Pre-evaluate in dependency order so every cache slot is filled deterministically.
      for (const id of order) {
        if (!cache.has(id)) cache.set(id, computedById.get(id).compiled.eval(scope));
      }
      return { scope, cache };
    }

    // derivative: returns { dStocks: {id: rate}, computedAtState: Map }
    function deriv(stockVals, t) {
      const { cache } = makeScope(stockVals, t);
      const dStocks = {};
      for (const s of stocks) {
        let net = 0;
        for (const f of s.inflows) net += cache.get(f) ?? 0;
        for (const f of s.outflows) net -= cache.get(f) ?? 0;
        dStocks[s.id] = net;
      }
      return { dStocks, cache };
    }

    // Initialize stocks.
    const initScope = {
      time: time.start, dt: time.dt,
      get(name) {
        if (name === "TIME" || name === "time") return time.start;
        if (name in params) return params[name];
        return undefined;
      },
      call(name, args) { return lookups[name] ? lookups[name](args[0]) : undefined; },
    };
    let stockVals = {};
    for (const s of stocks) stockVals[s.id] = clampStock(s, s.init.eval(initScope));

    const nSteps = Math.max(1, Math.round((time.stop - time.start) / time.dt));
    const tSeries = [];
    const series = {};
    const recordIds = [...stocks.map((s) => s.id), ...computed.map((c) => c.id)];
    for (const id of recordIds) series[id] = [];

    const clampAll = (sv) => {
      const out = {};
      for (const s of stocks) out[s.id] = clampStock(s, sv[s.id]);
      return out;
    };

    let t = time.start;
    for (let step = 0; step <= nSteps; step++) {
      // Record current state.
      const { cache } = deriv(stockVals, t);
      tSeries.push(round6(t));
      for (const s of stocks) series[s.id].push(round6(stockVals[s.id]));
      for (const c of computed) series[c.id].push(round6(cache.get(c.id) ?? 0));

      if (step === nSteps) break;

      // Integrate one step.
      if (time.method === "euler") {
        const { dStocks } = deriv(stockVals, t);
        const next = {};
        for (const s of stocks) {
          let x = stockVals[s.id] + time.dt * dStocks[s.id];
          // Optional first-order positivity limiter (time.limitOutflows: true):
          // stop at the declared floor/ceiling instead of overshooting and
          // clipping, so a draining stock cannot step below empty within dt.
          if (time.limitOutflows) {
            if (s.min !== undefined && x < s.min && dStocks[s.id] < 0) x = s.min;
            if (s.max !== undefined && x > s.max && dStocks[s.id] > 0) x = s.max;
          }
          next[s.id] = x;
        }
        stockVals = clampAll(next);
      } else {
        // classic RK4
        const dt = time.dt;
        const k1 = deriv(stockVals, t).dStocks;
        const s2 = addScaled(stockVals, k1, dt / 2);
        const k2 = deriv(s2, t + dt / 2).dStocks;
        const s3 = addScaled(stockVals, k2, dt / 2);
        const k3 = deriv(s3, t + dt / 2).dStocks;
        const s4 = addScaled(stockVals, k3, dt);
        const k4 = deriv(s4, t + dt).dStocks;
        const next = {};
        for (const s of stocks) {
          next[s.id] = stockVals[s.id] + (dt / 6) * (k1[s.id] + 2 * k2[s.id] + 2 * k3[s.id] + k4[s.id]);
        }
        stockVals = clampAll(next);
      }
      t = round6(time.start + (step + 1) * time.dt);
    }

    return {
      name: model.name,
      time: { ...time, n: tSeries.length },
      params,
      t: tSeries,
      series,
      stockIds: stocks.map((s) => s.id),
      flowIds: flows.map((f) => f.id),
      auxIds: auxes.map((a) => a.id),
    };
  }

  return { run, time, paramDefaults, stocks, computed, lookups };
}

function clampStock(s, v) {
  let x = v;
  if (s.min !== undefined && x < s.min) x = s.min;
  if (s.max !== undefined && x > s.max) x = s.max;
  return x;
}

function addScaled(base, d, h) {
  const out = {};
  for (const k of Object.keys(base)) out[k] = base[k] + h * (d[k] ?? 0);
  return out;
}

function round6(x) {
  if (!isFinite(x)) return x;
  return Math.round(x * 1e6) / 1e6;
}

// Topological sort of computed variables by mutual dependency.
function topoSort(computed, computedById, stockIds, paramIds, lookups) {
  const order = [];
  const state = new Map(); // id -> 0 unvisited, 1 visiting, 2 done
  for (const c of computed) state.set(c.id, 0);

  function visit(id, stack) {
    const st = state.get(id);
    if (st === 2) return;
    if (st === 1) {
      throw new Error(`Algebraic loop detected among auxiliaries: ${[...stack, id].join(" -> ")}. ` +
        `Break the loop by routing feedback through a stock.`);
    }
    state.set(id, 1);
    const c = computedById.get(id);
    for (const dep of c.compiled.deps) {
      // leaves: stocks, params, TIME/DT, lookups, builtins — skip
      if (stockIds.has(dep) || paramIds.has(dep)) continue;
      if (dep === "TIME" || dep === "time" || dep === "DT" || dep === "dt") continue;
      if (lookups[dep]) continue;
      if (computedById.has(dep)) visit(dep, [...stack, id]);
      // unknown deps are validated at eval time
    }
    state.set(id, 2);
    order.push(id);
  }
  for (const c of computed) visit(c.id, []);
  return order;
}

// Convenience: build + run in one call.
export function simulate(model, scenario = {}) {
  return buildModel(model).run(scenario);
}
