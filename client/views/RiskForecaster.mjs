// RiskForecaster.mjs — the data-driven RISK forecaster. "Risk" is the dataset's
// target: the 3-hour speed difference (snow − normal, km/h). The deployed default ridge (regularised linear) forecaster, with a selectable gradient-boosting
// model (incl. time-of-day) predicts it from the conditions you set, explains the
// drivers, shows the 3-hour build-up, the daily pattern, and its honest accuracy.
import { html, useState, useEffect, useMemo, useFetch, api, fmt, cx } from "../lib/core.mjs";
import { Card, Stat, Lever, Plot, Segmented, Loader, ErrorBox, Badge, Empty } from "../lib/shared.mjs";

const GRID = { gridcolor: "rgba(15,23,42,0.08)", zerolinecolor: "rgba(15,23,42,0.20)" };
const riskColor = (idx) => (idx < 15 ? "#16a34a" : idx < 35 ? "#65a30d" : idx < 60 ? "#d97706" : "#e11d48");
const SURFACE_LABEL = { bare: "Bare / wet", dry_snow: "Dry snow", wet_snow: "Wet snow", packed: "Packed snow", ice: "Ice" };

export function RiskForecaster() {
  const meta = useFetch("/risk/meta");
  const [inputs, setInputs] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  // initialise inputs from the model defaults once
  useEffect(() => { if (meta.data && !inputs) setInputs({ ...meta.data.defaults }); }, [meta.data]);

  // debounced prediction whenever inputs change
  useEffect(() => {
    if (!inputs) return;
    setBusy(true);
    const id = setTimeout(() => {
      api("/risk/predict", inputs).then((r) => { setResult(r); setBusy(false); }).catch(() => setBusy(false));
    }, 220);
    return () => clearTimeout(id);
  }, [inputs]);

  const set = (k, v) => setInputs((s) => ({ ...s, [k]: v }));

  const importanceTrace = useMemo(() => {
    const imp = meta.data?.importance || [];
    return [{ type: "bar", orientation: "h", x: imp.map((i) => i.importance).reverse(), y: imp.map((i) => i.group).reverse(), marker: { color: "#0284c7" } }];
  }, [meta.data]);

  if (meta.loading) return html`<${Card} title="Risk Forecaster"><${Loader} label="Loading the risk model…" /><//>`;
  if (meta.error) return html`<${Card} title="Risk Forecaster"><${ErrorBox} error=${meta.error} /><//>`;
  if (!inputs) return null;

  const m = meta.data;
  const fields = m.fields;
  const numFields = fields.filter((f) => !f.options);
  const surfaceField = fields.find((f) => f.options);

  const idx = result?.riskIndex ?? 0;
  const rc = riskColor(idx);

  return html`<div class="view">
    <div class="callout"><span class="ico">🔮</span><p><strong>Risk = the 3-hour speed difference</strong> (how much slower than normal traffic will be moving in 3 hours, in km/h — more negative means a bigger snow-induced slow-down). Set the current conditions and forecast on the left; the model predicts the risk on the right, including how it builds over the next 3 hours and what's driving it.</p></div>

    <div class="grid sidebar">
      <${Card} title="Conditions & forecast" subtitle="Adjust, and the forecast updates live">
        <div class="lever-group-title">Road surface</div>
        <${Segmented} value=${inputs.surface} onChange=${(v) => set("surface", v)}
          options=${surfaceField.options.map((o) => ({ value: o, label: SURFACE_LABEL[o] || o }))} />
        <div class="lever-group-title">Weather & traffic</div>
        ${numFields.map((f) => html`<${Lever} key=${f.key}
          def=${{ id: f.key, label: f.label, unit: f.unit, min: f.min, max: f.max, step: f.step }}
          value=${inputs[f.key]} onChange=${set} />`)}
        <p class="tiny muted">The model fills any unset detail with dataset-typical values. Time of day is a real input — winter slow-downs vary across the day.</p>
      <//>

      <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
        <${Card} title="Forecast risk (3 hours ahead)" subtitle=${busy ? "updating…" : "gradient-boosting model (ridge is the deployed default) on the updated dataset"}>
          ${result ? html`<div class="stat-row">
            <${Stat} label="Speed difference (risk)" value=${fmt(result.speedDiff, 1)} unit="km/h vs normal" color=${rc}
              hint="The model's risk: negative = slower than normal. This is the dataset's target variable." />
            <${Stat} label="Risk index" value=${fmt(result.riskIndex, 0)} unit=${`/100 · ${result.band}`} color=${rc} />
            <${Stat} label="Surface" value=${SURFACE_LABEL[inputs.surface] || inputs.surface} />
            <${Stat} label="Time" value=${`${String(inputs.hour).padStart(2, "0")}:00`} hint="hour of day (a model input)" />
          </div>` : html`<${Loader} />`}
        <//>

        <div class="grid cols-2">
          <${Card} title="How the risk builds over 3 hours" subtitle="Predicted speed difference at each step of the forecast horizon">
            ${result ? html`<div style=${{ height: 240 }}><${Plot}
              data=${[{ x: result.horizon.map((h) => "+" + h.hour + "h"), y: result.horizon.map((h) => h.speedDiff), mode: "lines+markers", line: { color: rc, width: 3 }, marker: { size: 8 } }]}
              layout=${{ xaxis: { title: "forecast horizon", ...GRID }, yaxis: { title: "speed difference (km/h)", ...GRID } }} /></div>` : html`<${Empty}>—<//>`}
          <//>
          <${Card} title="What's driving this risk" subtitle="Effect of each condition vs a calm, clear baseline (km/h)">
            ${result && result.contributions.length ? html`<div style=${{ height: 240 }}><${Plot}
              data=${[{ type: "bar", orientation: "h",
                x: result.contributions.map((c) => c.delta).reverse(),
                y: result.contributions.map((c) => c.label).reverse(),
                marker: { color: result.contributions.map((c) => (c.delta < 0 ? "#e11d48" : "#16a34a")).reverse() } }]}
              layout=${{ margin: { l: 150, r: 16, t: 8, b: 36 }, xaxis: { title: "Δ speed difference (km/h)", ...GRID }, yaxis: { automargin: true } }} /></div>`
              : html`<${Empty}>Conditions are close to baseline — little extra risk.<//>`}
          <//>
        </div>

        <div class="grid cols-2">
          <${Card} title="Model quality" subtitle="In-distribution accuracy (shuffled 5-fold cross-validation)">
            <div class="stat-row">
              <${Stat} label="Cross-validated R²" value=${fmt(m.metrics.cvR2, 2)} color="#0284c7" hint=${`gradient boosting, ${m.nTrees} trees`} />
              <${Stat} label="Typical error" value=${`±${fmt(m.metrics.cvMAE, 1)}`} unit="km/h" hint="mean absolute error" />
              <${Stat} label="vs linear model" value=${fmt(m.metrics.linearCvR2, 2)} unit="R²" hint="under leave-one-storm-out the ridge (regularised linear) model is the deployed default and the more accurate forecaster" />
            </div>
            <p class="tiny muted" style=${{ marginTop: 8 }}>Target: ${m.target}. ${m.note}</p>
          <//>
          <${Card} title="What matters most" subtitle="Feature importance — note that time of day carries real signal">
            <div style=${{ height: 230 }}><${Plot} data=${importanceTrace}
              layout=${{ margin: { l: 130, r: 16, t: 8, b: 30 }, xaxis: { title: "importance", ...GRID }, yaxis: { automargin: true } }} /></div>
          <//>
        </div>

        <div class="grid cols-2">
          <${Card} title="Daily pattern" subtitle="Observed average speed difference by hour of day (the time dimension)">
            <div style=${{ height: 240 }}><${Plot}
              data=${[{ type: "bar", x: m.hourlyPattern.map((h) => h.hour), y: m.hourlyPattern.map((h) => h.meanSpeedDiff), marker: { color: m.hourlyPattern.map((h) => riskColor(Math.max(0, -h.meanSpeedDiff / 30 * 100))) } }]}
              layout=${{ xaxis: { title: "hour of day", dtick: 3, ...GRID }, yaxis: { title: "mean speed difference (km/h)", ...GRID } }} /></div>
          <//>
          <${Card} title="Predicted vs observed" subtitle=${`Cross-validated fit · R² = ${fmt(m.metrics.cvR2, 2)}`}>
            <div style=${{ height: 240 }}><${Plot}
              data=${[
                { x: m.predObs.map((p) => p.obs), y: m.predObs.map((p) => p.pred), mode: "markers", type: "scattergl", marker: { size: 5, color: "#0284c7", opacity: 0.5 }, name: "points" },
                { x: [-60, 12], y: [-60, 12], mode: "lines", line: { color: "rgba(15,23,42,0.35)", dash: "dot" }, name: "perfect" },
              ]}
              layout=${{ showlegend: false, xaxis: { title: "observed (km/h)", ...GRID }, yaxis: { title: "predicted (km/h)", ...GRID } }} /></div>
          <//>
        </div>
      </div>
    </div>
  </div>`;
}
