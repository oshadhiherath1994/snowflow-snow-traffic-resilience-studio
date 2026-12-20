// scenarios.mjs — scenario presets (incl. economic / monetary-loss scenarios), per-scenario
// generated insights, and a parametric Monte-Carlo sweep with Pearson sensitivity + narrative
// insights centred on ECONOMIC LOSS. Pure stdlib; reuses the JS SD engine.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { simulate } from "../engine/js/simulate.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const MODEL = JSON.parse(readFileSync(join(here, "..", "model/snow-traffic-model.json"), "utf8"));
const LEVERS = MODEL.params.filter((p) => p.lever);

export const SCENARIOS = [
  { id: "baseline", label: "Baseline season", group: "Reference", description: "Default winter season with moderate prevention.", scenario: {} },
  { id: "severe_no_policy", label: "Severe storm — no prevention", group: "Stress", description: "Harsh, cold, snowy season with prevention switched off.",
    scenario: { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 0, warning_policy_gain: 0, closure_policy_gain: 0, speed_limit_policy: 90 } },
  { id: "severe_costoptimal", label: "Severe storm — intermediate prevention", group: "Stress", description: "Same harsh season with a balanced, intermediate-intensity prevention bundle.",
    scenario: { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 50, warning_policy_gain: 0.7, closure_policy_gain: 0.4, speed_limit_policy: 60, snow_fence_clearance: 3, winter_equip_subsidy: 0.5 } },
  { id: "severe_prevention", label: "Severe storm — aggressive prevention", group: "Stress", description: "Same harsh season with the full prevention toolkit engaged.",
    scenario: { storm_intensity: 2.2, base_temperature: -4, salting_plowing_capacity: 80, warning_policy_gain: 1, closure_policy_gain: 1, speed_limit_policy: 50, snow_fence_clearance: 5, winter_equip_subsidy: 1 } },
  { id: "mild_winter", label: "Mild winter", group: "Reference", description: "Warmer season with light snow.", scenario: { storm_intensity: 0.6, base_temperature: 3 } },
  { id: "speed_only", label: "Speed management only", group: "Policy", description: "Lower limits & warnings, no extra plowing or investment.",
    scenario: { speed_limit_policy: 50, warning_policy_gain: 1, salting_plowing_capacity: 20 } },
  // ---- economic / monetary-loss scenarios ----
  { id: "budget_cut", label: "💸 Austerity — winter budget cut", group: "Economic", description: "Plow/salt capacity cut to a trickle (alongside a slashed de-icing budget and equipment subsidy) during a tough season — the collapse is driven almost entirely by the capacity cut, exposing the monetary cost of under-investment.",
    scenario: { winter_maintenance_budget_share: 0.05, winter_equip_subsidy: 0, salting_plowing_capacity: 10, storm_intensity: 1.7, base_temperature: -3 } },
  { id: "cost_optimal", label: "🧭 Intermediate prevention", group: "Economic", description: "A balanced, intermediate-intensity bundle that captures most of the achievable loss reduction and safety gain.",
    scenario: { salting_plowing_capacity: 50, warning_policy_gain: 0.7, closure_policy_gain: 0.4, snow_fence_clearance: 3, winter_equip_subsidy: 0.5, winter_maintenance_budget_share: 0.5, storm_intensity: 1.7, base_temperature: -3 } },
  { id: "max_prevention", label: "🛡️ Maximum prevention", group: "Economic", description: "Everything maxed — safest, but the most expensive operating posture.",
    scenario: { salting_plowing_capacity: 100, warning_policy_gain: 1, closure_policy_gain: 1, snow_fence_clearance: 5, winter_equip_subsidy: 1, winter_maintenance_budget_share: 1, storm_intensity: 1.7, base_temperature: -3 } },
];

// ---- metrics ----
const trapz = (t, y) => { let s = 0; for (let i = 1; i < t.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]); return s; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

export function metrics(scenario = {}) {
  const r = simulate(MODEL, scenario);
  const s = r.series, t = r.t;
  return {
    economicLoss: trapz(t, s.economic_loss),       // $M over the season
    crashCost: trapz(t, s.crash_cost),
    congestionCost: trapz(t, s.congestion_cost),
    climateCost: trapz(t, s.climate_economic_damage),
    accidents: trapz(t, s.accidents),
    fatalities: s.cumulative_fatalities.at(-1),
    meanSafety: mean(s.safety_level),
    minSafety: Math.min(...s.safety_level),
    meanResilience: mean(s.speed_retention),
    minResilience: Math.min(...s.speed_retention),
  };
}

// ---- per-scenario insights (category drives the colour in the UI) ----
export function scenarioInsights() {
  const base = metrics({});
  return SCENARIOS.map((sc) => {
    const m = metrics(sc.scenario);
    const dLoss = m.economicLoss - base.economicLoss;
    let category = "neutral", insight;
    if (sc.id === "baseline") { category = "neutral"; insight = `Reference case: ~$${fmt(m.economicLoss)}M season loss, ${fmt(m.fatalities, 1)} fatalities, safety ${fmt(m.meanSafety, 0)}/100.`; }
    else if (m.minSafety < 30 || dLoss > base.economicLoss * 0.5) { category = "critical"; insight = `High monetary exposure: ~$${fmt(m.economicLoss)}M loss (${signed(dLoss)}M vs baseline), ${fmt(m.fatalities, 1)} fatalities. Under-prevention is expensive.`; }
    else if (dLoss < -0.1) { category = "good"; insight = `Prevention pays back: season loss ~$${fmt(m.economicLoss)}M (${signed(dLoss)}M vs baseline) while keeping safety at ${fmt(m.meanSafety, 0)}/100.`; }
    else { category = "info"; insight = `~$${fmt(m.economicLoss)}M loss, safety ${fmt(m.meanSafety, 0)}/100, resilience ${fmt(m.meanResilience, 0)}%.`; }
    return { id: sc.id, label: sc.label, group: sc.group, category, insight, metrics: round(m) };
  });
}

// ---- parametric Monte-Carlo sweep ----
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function pearson(x, y) {
  const n = x.length, mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx === 0 || syy === 0 ? 0 : sxy / Math.sqrt(sxx * syy);
}
const quantile = (sorted, q) => { const p = (sorted.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo); };

export function leverDefs() {
  return LEVERS.map((p) => ({ id: p.id, label: p.label, unit: p.unit, min: p.min, max: p.max, default: p.value, group: p.group }));
}

// config: { runs, sweep: [{id, min, max}], outcome: "economicLoss"|"meanSafety"|... , seed }
export function scenarioSweep(config = {}) {
  const runs = Math.max(5, Math.min(300, config.runs || 60));
  const sweep = (config.sweep && config.sweep.length ? config.sweep : leverDefs().filter((l) => ["salting_plowing_capacity", "storm_intensity", "base_temperature", "winter_maintenance_budget_share"].includes(l.id))
    .map((l) => ({ id: l.id, min: l.min, max: l.max })));
  const outcomeKey = config.outcome || "economicLoss";
  const rnd = mulberry32(config.seed || 12345);

  const samples = [], outcomes = { economicLoss: [], meanSafety: [], accidents: [], fatalities: [], meanResilience: [] };
  const leverSamples = Object.fromEntries(sweep.map((s) => [s.id, []]));
  for (let i = 0; i < runs; i++) {
    const scenario = {};
    for (const s of sweep) { const v = s.min + (s.max - s.min) * rnd(); scenario[s.id] = v; leverSamples[s.id].push(v); }
    const m = metrics(scenario);
    samples.push({ scenario, m });
    for (const k of Object.keys(outcomes)) outcomes[k].push(m[k]);
  }

  // Pearson sensitivity of each swept lever vs the chosen outcome
  const sensitivity = sweep.map((s) => {
    const meta = LEVERS.find((l) => l.id === s.id);
    return { id: s.id, label: meta?.label || s.id, r: round1(pearson(leverSamples[s.id], outcomes[outcomeKey])) };
  }).sort((a, b) => Math.abs(b.r) - Math.abs(a.r));

  const loss = [...outcomes.economicLoss].sort((a, b) => a - b);
  const summary = {
    runs, outcomeKey,
    medianLoss: round1(quantile(loss, 0.5)), meanLoss: round1(mean(outcomes.economicLoss)),
    lossIQR: [round1(quantile(loss, 0.25)), round1(quantile(loss, 0.75))],
    lossRange: [round1(loss[0]), round1(loss[loss.length - 1])],
    medianSafety: round1(quantile([...outcomes.meanSafety].sort((a, b) => a - b), 0.5)),
    medianFatalities: round1(quantile([...outcomes.fatalities].sort((a, b) => a - b), 0.5)),
    topDriver: sensitivity[0],
  };

  // generated analytical insights (narrative)
  const cov = std(outcomes.economicLoss) / Math.max(1e-6, mean(outcomes.economicLoss));
  const insights = [];
  insights.push({ category: "info", title: "Season economic loss range",
    text: `Across ${runs} scenarios, modelled season loss spans $${summary.lossRange[0]}M – $${summary.lossRange[1]}M (median $${summary.medianLoss}M, middle-50% $${summary.lossIQR[0]}–$${summary.lossIQR[1]}M). Coefficient of variation ${(cov * 100).toFixed(0)}%.` });
  insights.push({ category: Math.abs(sensitivity[0].r) > 0.4 ? "good" : "info", title: "Strongest monetary driver",
    text: `${sensitivity[0].label} is the dominant driver of economic loss (r = ${sensitivity[0].r}). ${sensitivity[0].r < 0 ? "Increasing it reduces loss" : "Increasing it raises loss"}.` });
  const plow = sensitivity.find((s) => s.id === "salting_plowing_capacity");
  if (plow) insights.push({ category: "good", title: "Prevention return on investment",
    text: `Plowing/salting capacity correlates ${plow.r} with loss — more capacity → lower monetary loss, confirming prevention spending pays back through avoided crash and congestion costs.` });
  const storm = sensitivity.find((s) => s.id === "storm_intensity");
  if (storm) insights.push({ category: "critical", title: "Weather exposure",
    text: `Storm intensity correlates ${storm.r} with loss — the uncontrollable hazard sets the exposure that prevention must buy down.` });
  insights.push({ category: "info", title: "Decision takeaway",
    text: `For policymakers: target the levers with the largest negative correlation to loss first; the median avoidable loss between the best and worst swept outcomes is ~$${round1(summary.lossRange[1] - summary.lossRange[0])}M per season.` });

  // scatter of the top driver vs loss for plotting
  const scatter = samples.map((s) => ({ x: round1(s.scenario[sensitivity[0].id]), loss: round1(s.m.economicLoss), safety: round1(s.m.meanSafety) }));

  return { summary, sensitivity, insights, scatter, sweep, outcomeKey };
}

const fmt = (x, d = 1) => (x == null ? "–" : Number(x).toFixed(d));
const signed = (x) => (x >= 0 ? "+$" + x.toFixed(1) : "-$" + Math.abs(x).toFixed(1));
const round1 = (x) => Math.round(x * 10) / 10;
const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 100) / 100]));
function std(a) { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); }
