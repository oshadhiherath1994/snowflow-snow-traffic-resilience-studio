// Validation.mjs — the model-validation dashboard: structural/extreme-condition
// tests, data behaviour-reproduction, policy-lever sensitivity (tornado), numerical
// convergence, and cross-engine parity against PySD.
import { html, useFetch, fmt, cx } from "../lib/core.mjs";
import { Card, Stat, Badge, Plot, Loader, ErrorBox, Empty } from "../lib/shared.mjs";

const PASS = "#16a34a", FAIL = "#e11d48", POS = "#0284c7", NEG = "#e11d48";
const pf = (b) => html`<${Badge} color=${b ? PASS : FAIL}>${b ? "PASS" : "FAIL"}<//>`;

export function Validation() {
  const { data, error, loading } = useFetch("/validation");
  if (loading) return html`<${Card} title="Validation"><${Loader} label="Loading validation report…" /><//>`;
  if (error) return html`<${Card} title="Validation"><${ErrorBox} error=${error} /><//>
    <p class="sub">Generate it with <code>npm run validate</code> (writes model/validation-report.json).</p>`;
  if (!data) return null;

  const { summary, tests, sensitivity, behaviorReproduction: repro, convergence, crossEngine, modelSummary } = data;

  // group tests by category
  const byCat = {};
  for (const t of tests) (byCat[t.category] ||= []).push(t);

  // tornado: sort by |safetySwing|
  const tor = [...sensitivity.items].sort((a, b) => Math.abs(a.safetySwing) - Math.abs(b.safetySwing));
  const tornado = [{
    type: "bar", orientation: "h",
    y: tor.map((s) => s.label), x: tor.map((s) => s.safetySwing),
    marker: { color: tor.map((s) => (s.safetySwing >= 0 ? POS : NEG)) },
    hovertext: tor.map((s) => `${s.label}: ${s.min}→${s.max} ${s.unit || ""}<br>mean safety ${fmt(s.safetyLow, 1)}→${fmt(s.safetyHigh, 1)}<br>accidents ${fmt(s.accidentsLow, 0)}→${fmt(s.accidentsHigh, 0)}`),
    hoverinfo: "text",
  }];

  return html`<div class="view">
    <div class="callout"><span class="ico">💡</span><p>This page is a health check for the model: it confirms the simulation behaves sensibly (e.g. more snow should mean more danger), reproduces real-world data trends, and gives the same answers as the independent PySD tool. Green PASS badges mean that check looks good.</p></div>

    <${Card} title="Validation summary"
      subtitle="A standard set of trust checks — structure, data, sensitivity, numerical accuracy, and a second independent simulation engine"
      right=${pf(summary.allPass && (!crossEngine.available || crossEngine.pass))}>
      <div class="stat-row">
        <${Stat} label="Structural / behaviour tests" value=${`${summary.passed}/${summary.total}`} color=${summary.allPass ? PASS : FAIL} />
        <${Stat} label="Data reproduction" value=${repro.consistent ? "Consistent" : "Review"} color=${repro.consistent ? PASS : FAIL}
          hint=${`unconfounded drivers match observed signs; dataset R²=${repro.dataR2.toFixed(2)}, n=${repro.n}`} />
        <${Stat} label="Numerical convergence" value=${`${(convergence.eulerSelf.worst * 100).toFixed(2)}%`} unit="Δt→Δt/2" color=${convergence.pass ? PASS : FAIL} />
        ${crossEngine.available && html`<${Stat} label="PySD parity" value=${`${(crossEngine.worstRel * 100).toFixed(1)}%`} unit="worst dev." color=${crossEngine.pass ? PASS : FAIL}
          hint="max relative deviation vs the PySD reference trajectory" />`}
        <${Stat} label="Model size" value=${`${modelSummary.stocks}·${modelSummary.flows}·${modelSummary.auxiliaries}`} unit="stk·flw·aux"
          hint=${`${modelSummary.levers} levers · ${modelSummary.method} Δt=${modelSummary.dt} · ${modelSummary.horizonDays} d`} />
      </div>
    <//>

    <div class="grid cols-2">
      <${Card} title="Structural & extreme-condition tests" subtitle="Does the model still behave sensibly when pushed to its limits?">
        <table class="data">
          <thead><tr><th>Test</th><th>Result</th></tr></thead>
          <tbody>
            ${Object.entries(byCat).map(([cat, list]) => html`
              <tr key=${cat}><td colspan="2" class="muted tiny" style=${{ paddingTop: 10 }}>${cat.toUpperCase()}</td></tr>
              ${list.map((t, i) => html`<tr key=${cat + i}>
                <td><div>${t.name}</div><div class="tiny muted">${t.detail}</div></td>
                <td style=${{ whiteSpace: "nowrap" }}>${pf(t.pass)}</td>
              </tr>`)}
            `)}
          </tbody>
        </table>
      <//>

      <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
        <${Card} title="Policy-lever sensitivity (tornado)" subtitle="Which levers matter most: change in average safety as each one moves from its lowest to highest setting (everything else left at default)">
          <div style=${{ height: 300 }}><${Plot}
            data=${tornado}
            layout=${{ margin: { l: 180, r: 16, t: 8, b: 36 }, xaxis: { title: "Δ mean safety level (points)", gridcolor: "rgba(15,23,42,0.08)", zerolinecolor: "rgba(15,23,42,0.20)" }, yaxis: { automargin: true } }} /></div>
          <p class="tiny muted">Baseline mean safety ${fmt(sensitivity.baselineSafety, 1)}/100 · baseline season accidents ${fmt(sensitivity.baselineAccidents, 0)}.</p>
        <//>

        <${Card} title="Numerical convergence" subtitle="The maths is stable and doesn't depend on the time-step size">
          <div class="stat-row">
            <${Stat} label="Euler Δt vs Δt/2" value=${`${(convergence.eulerSelf.worst * 100).toFixed(2)}%`} unit="max stock Δ" color=${PASS} hint=${`largest on ${convergence.eulerSelf.where}`} />
            <${Stat} label="Euler vs RK4" value=${`${(convergence.eulerVsRk4.worst * 100).toFixed(2)}%`} unit="max stock Δ" hint=${`largest on ${convergence.eulerVsRk4.where}`} />
          </div>
          <p class="tiny muted">Small deviations on halving the time step (and switching to 4th-order RK4) indicate the Euler solution is numerically converged.</p>
        <//>
      </div>
    </div>

    <${Card} title="Behaviour reproduction vs observed data"
      subtitle=${`Does each factor push danger the same way in the model as it does in the real project data? (n=${repro.n}, R²=${repro.dataR2.toFixed(2)})`}>
      <table class="data">
        <thead><tr><th>Driver</th><th>Data corr. (on safety margin)</th><th>Data → danger</th><th>Model → danger</th><th>Match</th><th>Note</th></tr></thead>
        <tbody>
          ${repro.drivers.map((d, i) => html`<tr key=${i}>
            <td><strong>${d.driver}</strong></td>
            <td class="muted">${d.dataCorr == null ? "–" : fmt(d.dataCorr, 2)}</td>
            <td>${signBadge(d.dataDangerSign)}</td>
            <td>${signBadge(d.modelDangerSign)}</td>
            <td>${d.agrees == null ? html`<span class="muted">n/a</span>` : d.confounded ? html`<${Badge} color="#d97706">confounded<//>` : pf(d.agrees)}</td>
            <td class="tiny muted">${d.note}</td>
          </tr>`)}
        </tbody>
      </table>
      <p class="tiny muted" style=${{ marginTop: 8 }}>In the raw data, ‘Accident Risk’ is a signed margin where <em>higher = safer</em>, so a negative correlation means the driver raises danger.
      Two drivers (vehicle speed, side clearance) are <strong>confounded</strong> in the observations — they only take extreme values in atypical conditions — so the model uses literature-based physical priors there (Wang 2024; run-off recovery), a deliberate "data + literature" choice.</p>
    <//>

    ${crossEngine.available && html`<${Card} title="Cross-engine parity vs PySD"
      subtitle=${`Run the same model in our JS engine and in PySD: the two agree to within ${(crossEngine.worstRel * 100).toFixed(1)}% (worst-case variable)`}
      right=${pf(crossEngine.pass)}>
      <div style=${{ height: 260 }}><${Plot}
        data=${[{ type: "bar", x: crossEngine.perVariable.map((p) => p.variable), y: crossEngine.perVariable.map((p) => p.rel * 100), marker: { color: "#38bdf8" } }]}
        layout=${{ xaxis: { tickangle: -35, automargin: true }, yaxis: { title: "relative deviation (%)", gridcolor: "rgba(15,23,42,0.08)", zerolinecolor: "rgba(15,23,42,0.20)" } }} /></div>
      <p class="tiny muted">Reference: ${crossEngine.reference}. The model is transpiled to a Vensim file (<code>scripts/to-vensim.mjs</code>) and executed in PySD; agreement across the full trajectory confirms the engines implement identical numerics.</p>
    <//>`}
  </div>`;
}

function signBadge(s) {
  if (!s) return html`<span class="muted">–</span>`;
  return html`<${Badge} color=${s === "+" ? NEG : POS}>${s === "+" ? "↑ raises" : "↓ lowers"}<//>`;
}