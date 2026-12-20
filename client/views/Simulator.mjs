// Simulator.mjs — Policy Simulator restructured into ONE view with an internal
// Segmented sub-navigation: "Simulate" (lever sliders, presets, KPIs incl.
// economic loss, time-series + cost-breakdown charts with baseline overlay),
// "Scenario Analysis" (the parametric Monte-Carlo sweep dashboard), and
// "Insights & Methodology" (per-scenario insight cards + plain-language
// methodology + a numbered sources list with DOI links).
import { html, useContext, useState, useEffect, useMemo, useFetch, AppCtx, api, fmt, safetyColor, safetyBand, cx } from "../lib/core.mjs";
import { Card, Stat, Lever, Plot, Loader, Badge, Segmented, ErrorBox } from "../lib/shared.mjs";
import { ScenarioAnalysis } from "./ScenarioAnalysis.mjs";

const COLORS = { primary: "#0284c7", baseline: "#64748b", a: "#d97706", b: "#6366f1", c: "#16a34a", d: "#e11d48" };

// integrate a per-day series to a season total (trapezoid on the time grid)
function integrate(t, y) {
  let s = 0;
  for (let i = 1; i < t.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]);
  return s;
}
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const last = (a) => a[a.length - 1];
const money = (x, d = 1) => "$" + fmt(x, d) + "M";

// map server category -> insight-card modifier class (good/info/critical/neutral/warn)
function catClass(c) {
  if (c === "good" || c === "info" || c === "critical" || c === "neutral" || c === "warn") return c;
  return "neutral";
}

const SUB_TABS = [
  { value: "simulate", label: "Simulate" },
  { value: "scenarios", label: "Scenario Analysis" },
  { value: "insights", label: "Insights & Methodology" },
];

export function Simulator() {
  const ctx = useContext(AppCtx);
  const { model, scenario, setScenario, setLever, result, running, error, run } = ctx;

  // ----- ALL hooks declared unconditionally up-front (no hooks inside sub-tab branches) -----
  const [tab, setTab] = useState("simulate");
  const [presets, setPresets] = useState([]);
  const [engine, setEngine] = useState("auto");
  const [horizon, setHorizon] = useState(model.time.stop);
  const [baseline, setBaseline] = useState(null);
  const [compare, setCompare] = useState(true);
  const [plotVar, setPlotVar] = useState("hazard_index");

  // data for the Insights & Methodology sub-tab
  const insightsState = useFetch("/scenario-insights");
  const citationsState = useFetch("/citations");

  useEffect(() => { api("/scenarios").then(setPresets).catch(() => {}); }, []);
  // a fixed baseline (default levers) for comparison overlays
  useEffect(() => { api("/simulate", { scenario: {}, time: { stop: horizon } }).then(setBaseline).catch(() => {}); }, [horizon]);

  const levers = useMemo(() => (model.params || []).filter((p) => p.lever), [model]);
  const groups = useMemo(() => {
    const g = {};
    for (const l of levers) (g[l.group] ||= []).push(l);
    return g;
  }, [levers]);
  // group scenario presets by .group (e.g. Reference / Stress / Policy / Economic)
  const presetGroups = useMemo(() => {
    const g = {};
    for (const p of presets) (g[p.group || "Other"] ||= []).push(p);
    return g;
  }, [presets]);

  const series = result?.series;
  const kpis = useMemo(() => {
    if (!series) return null;
    const t = result.t;
    return {
      safetyMean: mean(series.safety_level),
      safetyMin: Math.min(...series.safety_level),
      accidentsTotal: integrate(t, series.accidents),
      fatalities: last(series.cumulative_fatalities),
      crashCost: integrate(t, series.crash_cost),
      maxSnow: Math.max(...series.snow_on_road),
      minFriction: Math.min(...series.friction_mu),
      saltMin: Math.min(...series.salt_inventory),
      speedRetention: series.speed_retention ? mean(series.speed_retention) : null,
      economicLoss: series.economic_loss ? integrate(t, series.economic_loss) : null,
      mobilityLoss: series.mobility_loss ? integrate(t, series.mobility_loss) : null,
    };
  }, [result]);

  const baseKpis = useMemo(() => {
    if (!baseline?.series) return null;
    const t = baseline.t, s = baseline.series;
    return {
      safetyMean: mean(s.safety_level),
      accidentsTotal: integrate(t, s.accidents),
      fatalities: last(s.cumulative_fatalities),
      economicLoss: s.economic_loss ? integrate(t, s.economic_loss) : null,
    };
  }, [baseline]);

  // economic loss avoided vs baseline (positive = scenario is cheaper than baseline)
  const lossAvoided = useMemo(() => {
    if (kpis?.economicLoss == null || baseKpis?.economicLoss == null) return null;
    return baseKpis.economicLoss - kpis.economicLoss;
  }, [kpis, baseKpis]);

  const allVars = useMemo(() => (model ? [...model.stocks, ...model.auxiliaries, ...model.flows] : []), [model]);

  // ----- event handlers (not hooks) -----
  const doRun = () => run(scenario, { engine, time: { stop: horizon } });
  const applyPreset = (p) => { setScenario(p.scenario); run(p.scenario, { engine, time: { stop: horizon } }); };
  const reset = () => { setScenario({}); run({}, { engine, time: { stop: horizon } }); };

  function lineTraces(varId, label, color) {
    const tr = [{ x: result.t, y: series[varId], name: label, mode: "lines", line: { color, width: 2.5 } }];
    if (compare && baseline && baseline.series[varId] && JSON.stringify(scenario) !== "{}")
      tr.push({ x: baseline.t, y: baseline.series[varId], name: "baseline", mode: "lines", line: { color: COLORS.baseline, width: 1.6, dash: "dot" } });
    return tr;
  }
  const axis = (title) => ({ xaxis: { title: "day", gridcolor: "rgba(15,23,42,0.08)" }, yaxis: { title, gridcolor: "rgba(15,23,42,0.08)" } });

  // ----- render: header sub-nav, then switch the body by active sub-tab -----
  return html`<div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
    <div style=${{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <${Segmented} value=${tab} onChange=${setTab} options=${SUB_TABS} />
    </div>

    ${tab === "simulate" && simulateBody()}
    ${tab === "scenarios" && html`<${ScenarioAnalysis} />`}
    ${tab === "insights" && insightsBody()}
  </div>`;

  // ===================== SIMULATE sub-tab =====================
  function simulateBody() {
    return html`<div class="grid sidebar">
      <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
        <${Card} title="Quick scenarios" subtitle="One-click policy packages — try one to see what changes">
          ${Object.entries(presetGroups).map(([g, items]) => html`<div key=${g}>
            <div class="lever-group-title">${g}</div>
            <div class="btn-row">
              ${items.map((p) => html`<button key=${p.id} class="btn secondary" title=${p.description} onClick=${() => applyPreset(p)}>${p.label}</button>`)}
            </div>
          </div>`)}
        <//>
        <${Card} title="Policy dials" subtitle="Slide a dial, then press Run to see the effect" right=${html`<button class="btn ghost" onClick=${reset}>Reset</button>`}>
          ${Object.entries(groups).map(([g, items]) => html`<div key=${g}>
            <div class="lever-group-title">${g}</div>
            ${items.map((l) => html`<${Lever} key=${l.id} def=${l} value=${scenario[l.id]} onChange=${setLever} />`)}
          </div>`)}
          <div class="lever-group-title">Run settings</div>
          <label class="lever"><div class="lever-top"><span class="lever-label">Season length (horizon)</span><span class="lever-val">${horizon} <span class="lever-unit">days</span></span></div>
            <input type="range" min="30" max="365" step="5" value=${horizon} onInput=${(e) => setHorizon(parseInt(e.target.value))} /></label>
          <div style=${{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
            <${Segmented} value=${engine} onChange=${setEngine} options=${[{ value: "auto", label: "Auto" }, { value: "cpp", label: "C++" }, { value: "js", label: "JS" }]} />
            <label class="tiny muted" style=${{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked=${compare} onChange=${(e) => setCompare(e.target.checked)} /> compare vs baseline</label>
          </div>
          <button class="btn" style=${{ width: "100%", marginTop: 12 }} disabled=${running} onClick=${doRun}>${running ? "Running…" : "▶ Run simulation"}</button>
          ${error && html`<p class="tiny" style=${{ color: "#9f1239" }}>${error}</p>`}
        <//>
      </div>

      <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div class="callout"><span class="ico">💡</span><p>This is a what-if playground for winter road policy. Slide the dials on the left (like how much salt to spread or how fast to plough), press <strong>Run</strong>, and watch how safety, accidents and costs change across the season — the dotted line shows the baseline-season run for comparison.</p></div>
        ${!result ? html`<${Card}><${Loader} label="Running baseline…" /><//>` : html`
          <${Card} title="Season outcomes" subtitle=${`Engine: ${result.engine.toUpperCase()} · ${result.t.length} steps · season ${horizon} days`}>
            <div class="stat-row">
              <${Stat} label="Mean safety level" value=${fmt(kpis.safetyMean, 0)} unit=${`/100 · ${safetyBand(kpis.safetyMean)}`} color=${safetyColor(kpis.safetyMean)}
                hint=${baseKpis ? `baseline ${fmt(baseKpis.safetyMean, 0)}` : ""} />
              <${Stat} label="Lowest safety" value=${fmt(kpis.safetyMin, 0)} unit=${`/100 · ${safetyBand(kpis.safetyMin)}`} color=${safetyColor(kpis.safetyMin)} />
              ${kpis.speedRetention != null && html`<${Stat} label="Traffic resilience" value=${fmt(kpis.speedRetention, 0)} unit="% of normal speed kept" color=${safetyColor(kpis.speedRetention)} />`}
              <${Stat} label="Total accidents" value=${fmt(kpis.accidentsTotal, 0)} unit="season" color=${COLORS.a}
                hint=${baseKpis ? `baseline ${fmt(baseKpis.accidentsTotal, 0)}` : ""} />
              <${Stat} label="Fatalities" value=${fmt(kpis.fatalities, 1)} unit="persons" color=${COLORS.d}
                hint=${baseKpis ? `baseline ${fmt(baseKpis.fatalities, 1)}` : ""} />
              <${Stat} label="Crash cost" value=${fmt(kpis.crashCost, 1)} unit="M USD" color=${COLORS.b} />
              <${Stat} label="Min friction μ" value=${fmt(kpis.minFriction, 2)} unit="grip (0–1)" color=${COLORS.c} />
              ${kpis.economicLoss != null && html`<${Stat} label="Season economic loss" value=${`$${fmt(kpis.economicLoss, 1)}M`} unit="total monetary loss" color=${COLORS.d}
                hint=${baseKpis?.economicLoss != null ? `baseline $${fmt(baseKpis.economicLoss, 1)}M` : ""} />`}
              ${kpis.mobilityLoss != null && html`<${Stat} label="Lost-mobility cost" value=${`$${fmt(kpis.mobilityLoss, 1)}M`} unit="of cancelled trips" color=${COLORS.a} />`}
            </div>
          <//>

          <div class="grid cols-2">
            <${Card} title="Safety level" subtitle=${`0–100; bands: ≥75 safe · 50–75 caution · 25–50 hazardous · ${"< 25"} critical`}>
              <div style=${{ height: 260 }}><${Plot}
                data=${lineTraces("safety_level", "scenario", COLORS.primary)}
                layout=${{ ...axis("safety"), yaxis: { title: "safety", range: [0, 100], gridcolor: "rgba(15,23,42,0.08)" },
                  shapes: [band(0, 25, "#e11d48"), band(25, 50, "#d97706"), band(50, 75, "#a3e635"), band(75, 100, "#16a34a")] }} /></div>
            <//>
            ${series.speed_retention && html`<${Card} title="Traffic resilience" subtitle="Share of normal driving speed kept (100% = traffic flows freely)">
              <div style=${{ height: 260 }}><${Plot}
                data=${lineTraces("speed_retention", "scenario", COLORS.b)}
                layout=${{ ...axis("% of normal speed"), yaxis: { title: "% of normal speed", range: [0, 100], gridcolor: "rgba(15,23,42,0.08)" } }} /></div>
            <//>`}
            <${Card} title="Accidents per day">
              <div style=${{ height: 260 }}><${Plot} data=${lineTraces("accidents", "scenario", COLORS.a)} layout=${axis("crashes/day")} /></div>
            <//>
            <${Card} title="Road surface — snow & black-ice (slippery hidden ice)">
              <div style=${{ height: 260 }}><${Plot}
                data=${[
                  { x: result.t, y: series.snow_on_road, name: "snow (cm)", mode: "lines", line: { color: "#0284c7", width: 2 } },
                  { x: result.t, y: series.black_ice_mass, name: "black ice (g/m²)", yaxis: "y2", mode: "lines", line: { color: "#6366f1", width: 2 } },
                ]}
                layout=${{ xaxis: { title: "day", gridcolor: "rgba(15,23,42,0.08)" }, yaxis: { title: "snow cm", gridcolor: "rgba(15,23,42,0.08)" }, yaxis2: { title: "ice g/m²", overlaying: "y", side: "right", showgrid: false } }} /></div>
            <//>
            <${Card} title="Prevention — de-icer stock & road grip">
              <div style=${{ height: 260 }}><${Plot}
                data=${[
                  { x: result.t, y: series.salt_inventory, name: "salt (t)", mode: "lines", line: { color: "#16a34a", width: 2 } },
                  { x: result.t, y: series.friction_mu, name: "friction μ (grip)", yaxis: "y2", mode: "lines", line: { color: "#d97706", width: 2 } },
                ]}
                layout=${{ xaxis: { title: "day", gridcolor: "rgba(15,23,42,0.08)" }, yaxis: { title: "salt t", gridcolor: "rgba(15,23,42,0.08)" }, yaxis2: { title: "μ", overlaying: "y", side: "right", range: [0, 0.8], showgrid: false } }} /></div>
            <//>
          </div>

          ${series.economic_loss && html`<div class="callout"><span class="ico">💰</span><p>Prevention spending pays for itself: ${lossAvoided != null && lossAvoided > 0
            ? html`this scenario avoids <strong>$${fmt(lossAvoided, 1)}M</strong> of season economic loss versus the baseline-season run — money saved on crashes, congestion and lost mobility that dwarfs the cost of salt and ploughing.`
            : html`each dollar of de-icing and ploughing buys down crash, congestion and lost-mobility costs — compare a prevention scenario against the baseline to see the loss avoided.`}</p></div>`}

          ${series.economic_loss && html`<${Card} title="Economic loss over time" subtitle="Total monetary loss per day ($M/day) — crashes, congestion, lost mobility and climate damage combined">
            <div style=${{ height: 280 }}><${Plot} data=${lineTraces("economic_loss", "scenario", COLORS.d)} layout=${axis("$M / day")} /></div>
          <//>`}

          ${series.economic_loss && html`<${Card} title="Cost breakdown over time" subtitle="What drives the monetary loss — stacked by category ($M/day)">
            <div style=${{ height: 300 }}><${Plot}
              data=${[
                { x: result.t, y: series.crash_cost, name: "crashes", stackgroup: "cost", mode: "lines", line: { width: 0.5, color: COLORS.d }, fillcolor: "rgba(225,29,72,0.55)" },
                { x: result.t, y: series.congestion_cost, name: "congestion", stackgroup: "cost", mode: "lines", line: { width: 0.5, color: COLORS.a }, fillcolor: "rgba(217,119,6,0.55)" },
                { x: result.t, y: series.mobility_loss, name: "lost mobility", stackgroup: "cost", mode: "lines", line: { width: 0.5, color: COLORS.b }, fillcolor: "rgba(99,102,241,0.55)" },
                { x: result.t, y: series.climate_economic_damage, name: "climate damage", stackgroup: "cost", mode: "lines", line: { width: 0.5, color: COLORS.c }, fillcolor: "rgba(22,163,74,0.55)" },
              ].filter((tr) => tr.y)}
              layout=${axis("$M / day")} /></div>
          <//>`}

          <${Card} title="Explore any variable" subtitle="Pick any quantity in the model and plot it over the season"
            right=${html`<select value=${plotVar} onChange=${(e) => setPlotVar(e.target.value)}>
              ${allVars.map((v) => html`<option key=${v.id} value=${v.id}>${v.label} (${v.unit || "-"})</option>`)}</select>`}>
            <div style=${{ height: 280 }}><${Plot} data=${lineTraces(plotVar, allVars.find((v) => v.id === plotVar)?.label || plotVar, COLORS.primary)}
              layout=${axis(allVars.find((v) => v.id === plotVar)?.unit || "")} /></div>
          <//>
        `}
      </div>
    </div>`;
  }

  // ===================== INSIGHTS & METHODOLOGY sub-tab =====================
  function insightsBody() {
    const insights = Array.isArray(insightsState.data) ? insightsState.data : [];
    const cit = citationsState.data;
    const refs = Array.isArray(cit?.references) ? cit.references : [];
    const dataCredit = cit?.data || null;

    return html`<div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div class="callout"><span class="ico">📋</span><p>How the model reasons, what each pre-built scenario tells us, and where every number comes from. Read this alongside the <strong>Simulate</strong> and <strong>Scenario Analysis</strong> tabs to ground the dials in the underlying System Dynamics model and dataset.</p></div>

      <div class="grid cols-2">
        <!-- (a) per-scenario insight cards, colour-coded by category -->
        <${Card} title="Scenario insights" subtitle="Pre-built policy packages, colour-coded by monetary exposure">
          ${insightsState.loading && html`<${Loader} label="Loading scenario insights…" />`}
          ${insightsState.error && html`<${ErrorBox} error=${insightsState.error} />`}
          ${insights.map((sc) => {
            const m = sc.metrics || {};
            return html`<div key=${sc.id} class=${cx("insight-card", catClass(sc.category))}>
              <h4>${sc.label}${sc.group ? html` <span class="tiny muted">· ${sc.group}</span>` : ""}</h4>
              <p>${sc.insight}</p>
              <div style=${{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                ${m.economicLoss != null && html`<${Badge} color=${COLORS.d} title="season economic loss">${money(m.economicLoss)} loss<//>`}
                ${m.fatalities != null && html`<${Badge} color=${COLORS.baseline} title="cumulative fatalities">${fmt(m.fatalities, 1)} fatalities<//>`}
                ${m.meanSafety != null && html`<${Badge} color=${safetyColor(m.meanSafety)} title="mean safety level">safety ${fmt(m.meanSafety, 0)}/100<//>`}
              </div>
            </div>`;
          })}
          ${!insightsState.loading && !insightsState.error && insights.length === 0 && html`<p class="tiny muted">No scenario insights available.</p>`}
        <//>

        <!-- (b) plain-language methodology -->
        <${Card} title="Methodology" subtitle="How SnowFlow turns winter weather and policy into safety and money">
          <div class="insight-card info">
            <h4>System Dynamics model</h4>
            <p>A stock-and-flow System Dynamics model couples climate and weather, road-surface state (snow, black-ice, friction), traffic exposure, accident risk, prevention logistics (salt &amp; ploughing) and the resulting economic consequences through feedback loops — so a single dial ripples through the whole season.</p>
          </div>
          <div class="insight-card neutral">
            <h4>How risk is measured</h4>
            <p>The headline traffic-disruption signal is the <strong>3-hour speed difference</strong> (snow-time minus normal speed), reported as a 0–100 Traffic-Resilience index. Higher means less snow-induced slowdown.</p>
          </div>
          <div class="insight-card good">
            <h4>Calibration</h4>
            <p>Speed-loss and accident-risk auxiliaries are calibrated on the updated expressway dataset by ordinary least squares (<strong>R² = 0.44</strong>), complemented by a ridge forecaster (the deployed default, <strong>R² = 0.34</strong> under leave-one-storm-out). Treat the coefficients as calibrated priors.</p>
          </div>
          <div class="insight-card warn">
            <h4>Economic loss</h4>
            <p>Season economic loss sums four categories: <strong>crash cost + congestion cost + lost-mobility cost + climate damage</strong>. This is the avoidable monetary loss that prevention spending buys down.</p>
          </div>
          <div class="insight-card info">
            <h4>Engines &amp; validation</h4>
            <p>The same model runs in a fast JavaScript engine and a C++ engine, and is cross-checked against <strong>PySD</strong> as an independent reference to keep all engines in agreement.</p>
          </div>
        <//>
      </div>

      <!-- (c) sources: numbered references with DOI links + dataset credit -->
      <${Card} title="Sources" subtitle="Peer-reviewed literature and the dataset behind the calibration">
        ${citationsState.loading && html`<${Loader} label="Loading sources…" />`}
        ${citationsState.error && html`<${ErrorBox} error=${citationsState.error} />`}
        ${dataCredit && html`<div class="insight-card neutral" style=${{ marginBottom: 14 }}>
          <h4>Dataset</h4>
          <p><strong>${dataCredit.name}</strong>${dataCredit.file ? html` — <code>${dataCredit.file}</code>` : ""}${dataCredit.n != null ? html` · n = ${dataCredit.n}` : ""}${dataCredit.fit?.r2 != null ? html` · OLS R² = ${dataCredit.fit.r2}` : ""}</p>
          ${dataCredit.note && html`<p class="tiny muted" style=${{ marginTop: 6 }}>${dataCredit.note}</p>`}
        </div>`}
        ${refs.length > 0 && html`<ol style=${{ margin: 0, paddingLeft: 22 }}>
          ${refs.map((r, i) => html`<li key=${r.key || i} class="source-row" style=${{ display: "list-item", borderBottom: "1px solid var(--line)" }}>
            <div>
              <div>${r.authors} (${r.year}). <strong>${r.title}</strong>.${r.venue ? html` <em>${r.venue}</em>.` : ""}</div>
              ${(r.doi || r.url) && html`<div class="tiny">${r.doi ? html`DOI: <a href=${r.url || ("https://doi.org/" + r.doi)} target="_blank" rel="noreferrer">${r.doi}</a>` : html`<a href=${r.url} target="_blank" rel="noreferrer">link</a>`}</div>`}
            </div>
          </li>`)}
        </ol>`}
        ${!citationsState.loading && !citationsState.error && refs.length === 0 && html`<p class="tiny muted">No references available.</p>`}
      <//>
    </div>`;
  }
}

function band(y0, y1, color) {
  return { type: "rect", xref: "paper", x0: 0, x1: 1, y0, y1, fillcolor: color, opacity: 0.06, line: { width: 0 }, layer: "below" };
}