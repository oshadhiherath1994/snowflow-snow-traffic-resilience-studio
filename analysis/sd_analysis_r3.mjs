// Revision-3 SD analysis. Extends revision_analysis/sd_analysis.mjs:
//  - 2024-USD re-denominated ledger (model24.mjs), NHTSA-revised net-of-congestion costs
//  - Monte-Carlo uncertainty now samples ALL literature-informed/assumed scalars
//    (18 sampled quantities incl. the exposure scale, rho, and the crash-cost
//    components with their dependence on the fatal share) with explicit,
//    per-parameter ranges
//  - agency operating cost (salt + treatment) -> net benefit + break-even
//  - austerity decomposition (capacity-only vs budget-only cuts)
//  - exposure-normalised crash and fatality rates (per Mveh-km)
//  - valuation-convention table (2024 resource cost / US DOT VSL / Japan Cabinet Office)
//  - PRCC + Spearman + per-input monotonicity check; PRCC bootstrap + convergence
import { readFileSync, writeFileSync } from "node:fs";
import { buildModel24, composeCrashCost } from "./model24.mjs";

import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("..", import.meta.url)).replace(/[\/]$/, "");
const { simulate } = await import("file://" + REPO + "/engine/js/simulate.mjs");
const MODEL = buildModel24(REPO);

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const trapz = (t, y) => { let s = 0; for (let i = 1; i < t.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]); return s; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

function season(scn, withSeries = false) {
  const r = simulate(MODEL, scn);
  const s = r.series, t = r.t;
  const vkt = trapz(t, s.effective_exposure.map((e, i) => (scn.vkt_scale ?? 5) * e * (1 - s.road_closure_fraction[i])));
  const saltT = trapz(t, s.salt_consumption);
  const laneKm = trapz(t, s.salting_plowing_rate) * 24; // lane-km/h * days -> lane-km
  const out = {
    loss: trapz(t, s.economic_loss),
    crashes: trapz(t, s.accidents),
    fatalities: s.cumulative_fatalities.at(-1),
    meanSafety: mean(s.safety_level),
    minSafety: Math.min(...s.safety_level),
    meanRetention: mean(s.speed_retention),
    delayLoss: trapz(t, s.mobility_loss),
    congLoss: trapz(t, s.congestion_cost),
    crashLoss: trapz(t, s.crash_cost),
    vkt, saltTonnes: saltT, laneKm,
    crashPerMvkm: trapz(t, s.accidents) / vkt,
    fatalPer100Mvkm: 100 * s.cumulative_fatalities.at(-1) / vkt,
    saltEnd: s.salt_inventory.at(-1),
  };
  if (withSeries) out.series = { t, safety: s.safety_level, retention: s.speed_retention, salt: s.salt_inventory, loss_rate: s.economic_loss };
  return out;
}

const LEVERS = MODEL.params.filter((p) => p.lever);
console.error("levers:", LEVERS.map((p) => p.id).join(", "));

// ---------- 1) LHS N=1024 over the 10 inputs: PRCC + Spearman + monotonicity ----------
const N = 1024, K = LEVERS.length;
const r1 = rng(12345);
const U = Array.from({ length: K }, () => {
  const idx = Array.from({ length: N }, (_, i) => i);
  for (let i = N - 1; i > 0; i--) { const j = Math.floor(r1() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  return idx.map((p) => (p + r1()) / N);
});
const Xs = Array.from({ length: N }, (_, i) => LEVERS.map((p, k) => p.min + U[k][i] * (p.max - p.min)));
const Ys = [];
for (let i = 0; i < N; i++) {
  const scn = {}; LEVERS.forEach((p, k) => (scn[p.id] = Xs[i][k]));
  Ys.push(season(scn).loss);
  if (i % 200 === 0) console.error("LHS", i);
}

const ranks = (a) => { const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]); const r = new Array(a.length); idx.forEach(([, i], j) => (r[i] = j + 1)); return r; };

function prcc(Xcols, Yv) {
  const n = Yv.length, k = Xcols.length;
  const RX = Xcols.map(ranks), RY = ranks(Yv);
  const std = (a) => { const m = mean(a), s = Math.sqrt(mean(a.map((x) => (x - m) ** 2))); return a.map((x) => (x - m) / s); };
  const ZX = RX.map(std), ZY = std(RY);
  const out = [];
  for (let j = 0; j < k; j++) {
    const others = ZX.filter((_, t) => t !== j);
    const resid = (target) => {
      const m = others.length;
      if (m === 0) return target.slice();
      const G = Array.from({ length: m }, () => new Array(m).fill(0));
      const b = new Array(m).fill(0);
      for (let a = 0; a < m; a++) {
        for (let c = a; c < m; c++) { let s = 0; for (let i = 0; i < n; i++) s += others[a][i] * others[c][i]; G[a][c] = G[c][a] = s; }
        let s = 0; for (let i = 0; i < n; i++) s += others[a][i] * target[i]; b[a] = s;
      }
      for (let a = 0; a < m; a++) {
        let piv = a; for (let c = a + 1; c < m; c++) if (Math.abs(G[c][a]) > Math.abs(G[piv][a])) piv = c;
        [G[a], G[piv]] = [G[piv], G[a]]; [b[a], b[piv]] = [b[piv], b[a]];
        for (let c = a + 1; c < m; c++) { const f = G[c][a] / G[a][a]; for (let d = a; d < m; d++) G[c][d] -= f * G[a][d]; b[c] -= f * b[a]; }
      }
      const w = new Array(m).fill(0);
      for (let a = m - 1; a >= 0; a--) { let s = b[a]; for (let d = a + 1; d < m; d++) s -= G[a][d] * w[d]; w[a] = s / G[a][a]; }
      return target.map((v, i) => { let p2 = 0; for (let a = 0; a < m; a++) p2 += w[a] * others[a][i]; return v - p2; });
    };
    const ex = resid(ZX[j]), ey = resid(ZY);
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { sxy += ex[i] * ey[i]; sxx += ex[i] ** 2; syy += ey[i] ** 2; }
    out.push(sxy / Math.sqrt(sxx * syy));
  }
  return out;
}

const Xcols = Array.from({ length: K }, (_, k) => Xs.map((row) => row[k]));
const prccFull = prcc(Xcols, Ys);

// Spearman (marginal rank correlation) + decile-profile monotonicity check
const spear = Xcols.map((col) => {
  const rx = ranks(col), ry = ranks(Ys);
  const mx = mean(rx), my = mean(ry);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < N; i++) { sxy += (rx[i] - mx) * (ry[i] - my); sxx += (rx[i] - mx) ** 2; syy += (ry[i] - my) ** 2; }
  return sxy / Math.sqrt(sxx * syy);
});
const monotonicity = LEVERS.map((p, k) => {
  const col = Xcols[k];
  const nb = 10, msz = N / nb;
  const order = col.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]).map(([, i]) => i);
  const binMeans = [];
  for (let b = 0; b < nb; b++) binMeans.push(mean(order.slice(b * msz, (b + 1) * msz).map((i) => Ys[i])));
  let flips = 0;
  const span = Math.max(...binMeans) - Math.min(...binMeans);
  for (let b = 2; b < nb; b++) {
    const d1 = binMeans[b - 1] - binMeans[b - 2], d2 = binMeans[b] - binMeans[b - 1];
    if (d1 * d2 < 0 && Math.abs(d2) > 0.05 * span) flips++;
  }
  return { id: p.id, decileMeans: binMeans.map((v) => +v.toFixed(2)), signFlips: flips, span: +span.toFixed(2) };
});

// bootstrap CIs + rank stability
const r2 = rng(777);
const B = 1000, bs = Array.from({ length: K }, () => []);
const rankWins = Array.from({ length: K }, () => new Array(K).fill(0));
for (let b = 0; b < B; b++) {
  const idx = Array.from({ length: N }, () => Math.floor(r2() * N));
  const xc = Xcols.map((col) => idx.map((i) => col[i]));
  const yv = idx.map((i) => Ys[i]);
  const p = prcc(xc, yv);
  p.forEach((v, k) => bs[k].push(v));
  const order = p.map((v, k) => [Math.abs(v), k]).sort((a, c) => c[0] - a[0]);
  order.forEach(([, k], pos) => rankWins[k][pos]++);
  if (b % 200 === 0) console.error("boot", b);
}
const prccOut = LEVERS.map((p, k) => ({
  id: p.id, prcc: +prccFull[k].toFixed(3), spearman: +spear[k].toFixed(3),
  ci: [+q(bs[k], 0.025).toFixed(3), +q(bs[k], 0.975).toFixed(3)],
  modalRankShare: +(Math.max(...rankWins[k]) / B).toFixed(2),
  modalRank: rankWins[k].indexOf(Math.max(...rankWins[k])) + 1,
}));
const conv = {};
for (const n of [128, 256, 512, 1024]) {
  const p = prcc(Xcols.map((c) => c.slice(0, n)), Ys.slice(0, n));
  conv[n] = Object.fromEntries(LEVERS.map((pp, k) => [pp.id, +p[k].toFixed(3)]));
}
const lossQ = { min: +q(Ys, 0).toFixed(1), p5: +q(Ys, 0.05).toFixed(1), median: +q(Ys, 0.5).toFixed(1), p95: +q(Ys, 0.95).toFixed(1), max: +q(Ys, 1).toFixed(1) };
const idxCap = LEVERS.findIndex((p) => p.id === "salting_plowing_capacity");
const idxBud = LEVERS.findIndex((p) => p.id === "winter_maintenance_budget_share");
const idxStorm = LEVERS.findIndex((p) => p.id === "storm_intensity");
const sel = Xs.map((row, i) => ({ b: row[idxBud], y: Ys[i], c: row[idxCap], s: row[idxStorm] })).filter((d) => d.c > 60 && d.s > 1.5);
const pear = (xa, ya) => { const mx = mean(xa), my = mean(ya); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < xa.length; i++) { sxy += (xa[i] - mx) * (ya[i] - my); sxx += (xa[i] - mx) ** 2; syy += (ya[i] - my) ** 2; } return sxy / Math.sqrt(sxx * syy); };
const condBudget = { n: sel.length, pearson: +pear(sel.map((d) => d.b), sel.map((d) => d.y)).toFixed(3) };

// ---------- 2) Monte-Carlo uncertainty: ALL assumed/literature scalars ----------
const POSTURES = {
  "No prevention": { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 0, warning_policy_gain: 0, closure_policy_gain: 0, speed_limit_policy: 90 },
  "Intermediate": { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 50, warning_policy_gain: 0.7, closure_policy_gain: 0.4, speed_limit_policy: 60, snow_fence_clearance: 3, winter_equip_subsidy: 0.5 },
  "Full prevention": { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 80, warning_policy_gain: 1, closure_policy_gain: 1, speed_limit_policy: 50, snow_fence_clearance: 5, winter_equip_subsidy: 1 },
};

// Explicit per-parameter uniform ranges (Table "MC ranges" in the manuscript)
const RANGES = {
  phi: [0.01, 0.07], rho: [1.0, 1.2], cF: [1.6, 2.4], cIC: [0.05, 0.11], cPC: [0.007, 0.013], sI: [0.24, 0.34],
  normal_crash_rate: [0.10, 0.50], Sr: [1.30, 1.80], vkt_scale: [3.5, 6.5],
  transport_safety_gdp_share: [0.01, 0.03], infra_budget_share: [0.2, 0.6],
  cold_amplitude: [3, 7], base_wind: [2.2, 3.4], curve_radius: [250, 600],
  t1: [0.2, 0.4], t2: [0.1, 0.2],
  salt_price: [70, 150],    // USD/tonne (2024)
  op_cost_lanekm: [3, 8],   // USD per treated lane-km (fuel+labour+equipment)
};
const NMC = 500, r4 = rng(99);
const u = (lo, hi) => lo + (hi - lo) * r4();
const mcDraws = Array.from({ length: NMC }, () => {
  const d = {};
  for (const [k, [lo, hi]] of Object.entries(RANGES)) d[k] = u(lo, hi);
  return d;
});

const perDraw = {}, mc = {};
for (const [name, scnBase] of Object.entries(POSTURES)) {
  const acc = { loss: [], crashes: [], fatalities: [], meanSafety: [], opex: [], crashPerMvkm: [], vkt: [] };
  for (let i = 0; i < NMC; i++) {
    const d = mcDraws[i];
    const scn = { ...scnBase };
    scn.avg_cost_per_crash = composeCrashCost(d.phi, d.rho, d.cF, d.cIC, d.cPC, d.sI);
    scn.fatality_share = d.phi;
    scn.rho_fatal = d.rho;
    for (const k of ["normal_crash_rate", "Sr", "vkt_scale", "transport_safety_gdp_share", "infra_budget_share", "cold_amplitude", "base_wind", "curve_radius", "t1", "t2"]) scn[k] = d[k];
    const m = season(scn);
    const opex = (m.saltTonnes * d.salt_price + m.laneKm * d.op_cost_lanekm) / 1e6; // M USD
    acc.loss.push(m.loss); acc.crashes.push(m.crashes); acc.fatalities.push(m.fatalities);
    acc.meanSafety.push(m.meanSafety); acc.opex.push(opex); acc.crashPerMvkm.push(m.crashPerMvkm); acc.vkt.push(m.vkt);
  }
  perDraw[name] = acc;
  mc[name] = Object.fromEntries(Object.entries(acc).map(([k, a]) => [k, {
    median: +q(a, 0.5).toFixed(k === "fatalities" || k === "opex" || k === "crashPerMvkm" ? 2 : 1),
    p5: +q(a, 0.05).toFixed(k === "fatalities" || k === "opex" || k === "crashPerMvkm" ? 2 : 1),
    p95: +q(a, 0.95).toFixed(k === "fatalities" || k === "opex" || k === "crashPerMvkm" ? 2 : 1) }]));
  console.error("MC done", name);
}
// paired differences within draws
const diff = {}, rankStable = { preserved: 0 };
for (const k of ["loss", "crashes", "fatalities"]) {
  for (const pair of [["No prevention", "Full prevention"], ["No prevention", "Intermediate"], ["Intermediate", "Full prevention"]]) {
    const d = perDraw[pair[0]][k].map((v, i) => v - perDraw[pair[1]][k][i]);
    diff[`${k}: ${pair[0]} - ${pair[1]}`] = { median: +q(d, 0.5).toFixed(2), p5: +q(d, 0.05).toFixed(2), p95: +q(d, 0.95).toFixed(2) };
  }
}
// net benefit & break-even (full vs none): gross - delta opex, within draws
const net = [], be = [];
for (let i = 0; i < NMC; i++) {
  const gross = perDraw["No prevention"].loss[i] - perDraw["Full prevention"].loss[i];
  const dop = perDraw["Full prevention"].opex[i] - perDraw["No prevention"].opex[i];
  net.push(gross - dop); be.push(gross);
}
const netBenefit = { gross: { median: +q(be, 0.5).toFixed(1), p5: +q(be, 0.05).toFixed(1), p95: +q(be, 0.95).toFixed(1) },
  deltaOpex: { median: +q(perDraw["Full prevention"].opex.map((v, i) => v - perDraw["No prevention"].opex[i]), 0.5).toFixed(2) },
  net: { median: +q(net, 0.5).toFixed(1), p5: +q(net, 0.05).toFixed(1), p95: +q(net, 0.95).toFixed(1) } };
// incremental: full vs intermediate
const netInc = [], dLossInc = [];
for (let i = 0; i < NMC; i++) {
  const g = perDraw["Intermediate"].loss[i] - perDraw["Full prevention"].loss[i];
  const dop = perDraw["Full prevention"].opex[i] - perDraw["Intermediate"].opex[i];
  dLossInc.push(g); netInc.push(g - dop);
}
netBenefit.incremental = { gross: { median: +q(dLossInc, 0.5).toFixed(2), p5: +q(dLossInc, 0.05).toFixed(2), p95: +q(dLossInc, 0.95).toFixed(2) },
  net: { median: +q(netInc, 0.5).toFixed(2), p5: +q(netInc, 0.05).toFixed(2), p95: +q(netInc, 0.95).toFixed(2) },
  deltaOpex: { median: +q(perDraw["Full prevention"].opex.map((v, i) => v - perDraw["Intermediate"].opex[i]), 0.5).toFixed(2) } };
// posture-ordering stability across draws (loss)
let ok = 0;
for (let i = 0; i < NMC; i++) {
  if (perDraw["No prevention"].loss[i] > perDraw["Intermediate"].loss[i] && perDraw["Intermediate"].loss[i] > perDraw["Full prevention"].loss[i]) ok++;
}
rankStable.preserved = ok / NMC;

// ---------- 3) deterministic points, decomposition, conventions ----------
const points = Object.fromEntries(Object.entries(POSTURES).map(([n, s]) => [n, season(s)]));

const DECOMP = {
  "baseline": {},
  "austerity (preset: capacity 10 + budget 5% + storm 1.7x)": { winter_maintenance_budget_share: 0.05, winter_equip_subsidy: 0, salting_plowing_capacity: 10, storm_intensity: 1.7, base_temperature: -3 },
  "capacity-only cut (10 lane-km/h, same storm)": { salting_plowing_capacity: 10, winter_equip_subsidy: 0, storm_intensity: 1.7, base_temperature: -3 },
  "matched-weather control (storm 1.7x, -3C, all defaults)": { storm_intensity: 1.7, base_temperature: -3 },
  "budget-only cut (5%, same storm)": { winter_maintenance_budget_share: 0.05, winter_equip_subsidy: 0, storm_intensity: 1.7, base_temperature: -3 },
  "budget-only cut, long harsh season (storm 2.2x, capacity 80)": { winter_maintenance_budget_share: 0.05, salting_plowing_capacity: 80, storm_intensity: 2.2, base_temperature: -4 },
  "same but budget 40% (control)": { winter_maintenance_budget_share: 0.4, salting_plowing_capacity: 80, storm_intensity: 2.2, base_temperature: -4 },
  "max prevention (storm 1.7x)": { salting_plowing_capacity: 100, warning_policy_gain: 1, closure_policy_gain: 1, snow_fence_clearance: 5, winter_equip_subsidy: 1, winter_maintenance_budget_share: 1, storm_intensity: 1.7, base_temperature: -3 },
};
const decomp = Object.fromEntries(Object.entries(DECOMP).map(([n, s]) => {
  const m = season(s);
  return [n, Object.fromEntries(Object.entries(m).filter(([k]) => k !== "series").map(([k, v]) => [k, +(+v).toFixed(3)]))];
}));

// valuation conventions (fatality unit cost swapped; congestion/mobility stay resource-based)
const CONV = {
  "resource 2024 (primary)": composeCrashCost(0.04, 1.1, 2.00, 0.077, 0.010, 0.29),
  "US DOT VSL 2024 (13.7 M USD)": composeCrashCost(0.04, 1.1, 13.7, 0.077, 0.010, 0.29),
  "Japan Cabinet Office (~1.5 M USD)": composeCrashCost(0.04, 1.1, 1.5, 0.077, 0.010, 0.29),
};
const conventions = {};
for (const [cname, cc] of Object.entries(CONV)) {
  conventions[cname] = { avg_cost_per_crash: +cc.toFixed(3) };
  for (const [pname, scn] of Object.entries(POSTURES)) {
    const m = season({ ...scn, avg_cost_per_crash: cc });
    conventions[cname][pname] = +m.loss.toFixed(1);
  }
  conventions[cname]["avoided (none - full)"] = +(conventions[cname]["No prevention"] - conventions[cname]["Full prevention"]).toFixed(1);
}

// ---------- 4) scenario series for the vector figure ----------
const PACKAGES = {
  baseline: {},
  severe_prevention: { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 80, warning_policy_gain: 1, closure_policy_gain: 1, speed_limit_policy: 50, snow_fence_clearance: 5, winter_equip_subsidy: 1 },
  budget_cut: { winter_maintenance_budget_share: 0.05, winter_equip_subsidy: 0, salting_plowing_capacity: 10, storm_intensity: 1.7, base_temperature: -3 },
  max_prevention: { salting_plowing_capacity: 100, warning_policy_gain: 1, closure_policy_gain: 1, snow_fence_clearance: 5, winter_equip_subsidy: 1, winter_maintenance_budget_share: 1, storm_intensity: 1.7, base_temperature: -3 },
};
const seriesOut = {};
for (const [n, s] of Object.entries(PACKAGES)) {
  const m = season(s, true);
  seriesOut[n] = { t: m.series.t, safety: m.series.safety };
}

writeFileSync("sd_results_r3.json", JSON.stringify({
  cpiNote: "all monetary outputs in M USD (2024)",
  prcc: prccOut, monotonicity, prccConvergence: conv, lossQuantiles: lossQ, condBudget,
  mcRanges: RANGES, table3MC: mc, table3Diff: diff, orderPreserved: rankStable.preserved,
  netBenefit, table3Points: Object.fromEntries(Object.entries(points).map(([n, m]) => [n, Object.fromEntries(Object.entries(m).map(([k, v]) => [k, +(+v).toFixed(3)]))])),
  decomp, conventions,
}, null, 1));
writeFileSync("scenario_series_r3.json", JSON.stringify(seriesOut));
console.error("ALL DONE");
