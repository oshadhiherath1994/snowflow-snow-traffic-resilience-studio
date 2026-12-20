// About.mjs — scholarly reference page: model purpose, methodology, parameter
// recommendations, feedback loops, policy levers, safety model, and references.
import { html, useFetch, cx } from "../lib/core.mjs";
import { Card, Badge, Loader, ErrorBox, Empty } from "../lib/shared.mjs";

// Colour-code a loop type badge (reinforcing vs balancing).
function loopColor(type) {
  return /rein|^r$/i.test(type || "") ? "#d97706" : "#0284c7";
}

export function About() {
  const { data, error, loading } = useFetch("/spec");
  const cites = useFetch("/citations");

  if (loading) return html`<${Card} title="About this model"><${Loader} /><//>`;
  if (error) return html`<${Card} title="About this model"><${ErrorBox} error=${error} /><//>`;
  if (!data) return null;

  const sources = data.sources || [];
  const syn = data.synthesis || {};
  const submodels = syn.submodels || [];
  const loops = syn.feedback_loops || [];
  const levers = syn.policy_levers || [];
  const params = syn.parameter_recommendations || [];
  const refs = cites.data?.references || [];
  const provenance = cites.data?.provenance || [];
  const dataSrc = cites.data?.data;
  const refMap = Object.fromEntries(refs.map((r) => [r.key, r]));
  const shortCite = (r) => `${(r.authors || "").split(";")[0].split(",")[0].trim()} ${r.year}`;

  return html`<div class="view">
    <div class="callout">
      <span class="ico">💡</span>
      <p>This page is the "user manual" behind the simulator: it explains, in plain language, what the model
      does, where its numbers come from, and how the safety score is worked out. Skim the cards below — or jump
      to the References at the bottom to see the studies and data it is built on.</p>
    </div>

    <${Card}
      title="Snow-Traffic Disaster Prevention — System Dynamics Model"
      subtitle="A reference dossier: how the model is built, calibrated, and the evidence behind it (Tool 2)">

      <div class="prose">
        <p>${syn.model_purpose || "A System Dynamics model that links winter weather, road-surface condition, traffic exposure, accident risk, snow-clearing logistics, and economic cost into one connected, looping system — so you can explore how a change in one place ripples through the rest."}</p>
        <p class="tiny muted">Tool 2 refreshes the earlier release with an <strong>updated winter-road dataset</strong> and
        re-calibrated relationships (coefficient of determination <strong>R² = 0.44</strong>). Rather than predicting
        the exact crash count on a given day, it is built to compare strategies and stress-test
        <strong>resilience</strong> — how quickly the road network recovers a safe state after a storm. Treat its
        outputs as a strategic <strong>forecast of plausible outcomes</strong> under different policies, not a
        precise day-ahead prediction.</p>
        <p class="tiny muted">All monetary read-outs across the studio — crash cost, economic loss, cost breakdown, and
        avoided-loss figures in the Overview, Policy Simulator, Scenario Analysis and Safety views — are denominated in
        <strong>2024 USD</strong> (NHTSA DOT HS 812 013, 2015 edition, net of the congestion component, CPI-adjusted by the
        factor 1.4386; superseded by the 2019-data edition DOT HS 813 403, which gives a materially identical basis, so the
        deployed value is unchanged).</p>
      </div>

      ${submodels.length > 0 && html`<div class="legend" style=${{ marginTop: 12 }}>
        ${submodels.map((s) => html`<span class="chip" key=${s.name} title=${s.description || ""}>
          <span class="dot" style=${{ background: "#0284c7" }}></span>${s.name}</span>`)}
      </div>`}
    <//>

    <div class="grid cols-2">
      <${Card} title="Methodology" subtitle="How the structure was derived and validated (i.e. how we know it is sensible)">
        <div class="prose tiny">
          <p>The model follows the <strong>System Dynamics</strong> tradition: stocks (things that accumulate),
          flows (rates of change), and feedback loops are specified at the macro scale and rendered as a Causal Loop
          Diagram — a map of what pushes on what. The macro CLD is
          <strong>reconciled with the published literature</strong> (see references) and with the
          <strong>fit of the project dataset</strong>, so that proposed link polarities are not merely
          plausible but consistent with observed winter-crash dynamics.</p>
          <p>Quantitative behaviour is <strong>PySD-grounded</strong>: the continuous-time formulation mirrors a
          PySD reference translation of the equations, which anchors integration semantics, units, and
          steady-state behaviour. The interactive tool runs the same equations through a portable
          <strong>JavaScript</strong> engine (the browser default) and, <strong>when it is compiled on the host</strong>,
          a native <strong>C++</strong> engine used for speed — both cross-checked against the PySD reference; the top
          bar shows which engine is active.</p>
        </div>
      <//>

      <${Card} title="How it was built" subtitle="Implementation stack (the nuts and bolts)">
        <div class="prose tiny">
          <p>The interface is a no-build <strong>React</strong> application rendered with the
          <code>htm</code> tagged-template library and Plotly/D3 for visualisation. The backend is a
          <strong>Node.js</strong> server built on the standard library only (no framework dependencies),
          which serves the model spec, scenario presets, and simulation endpoints.</p>
          <p>Numerical integration runs in a portable <strong>JavaScript</strong> engine by default, with an optional
          compiled <strong>C++ engine</strong> used for speed when available, and the
          <strong>PySD reference</strong> translation used to verify equivalence. The structural parameters
          were fitted against the updated project dataset; the re-calibrated macro relationships achieve a coefficient
          of determination of <strong>R² = 0.44</strong> — a moderate fit appropriate for a strategic,
          policy-oriented model rather than a short-term forecasting tool.</p>
        </div>
      <//>
    </div>

    <${Card} title="Parameter recommendations"
      subtitle="Calibrated defaults with the rationale behind each value (sensible starting numbers)">
      ${params.length === 0 ? html`<${Empty}>No parameter recommendations in the spec.<//>` : html`
      <div class="scroll-y">
        <table class="data">
          <thead><tr><th>Parameter</th><th>Value</th><th>Rationale</th></tr></thead>
          <tbody>
            ${params.map((p, i) => html`<tr key=${p.name || i}>
              <td><strong>${p.name}</strong></td>
              <td class="muted">${String(p.value)}</td>
              <td>${p.rationale}</td>
            </tr>`)}
          </tbody>
        </table>
      </div>`}
    <//>

    <div class="grid cols-2">
      <${Card} title="Feedback loops" subtitle=${`${loops.length} structural loops — the cause-and-effect cycles that drive the system`}>
        ${loops.length === 0 ? html`<${Empty}>No feedback loops listed.<//>` : html`
        <div class="scroll-y" style=${{ display: "flex", flexDirection: "column", gap: 12 }}>
          ${loops.map((l, i) => html`<div key=${l.id || i}>
            <div class="legend" style=${{ marginBottom: 4 }}>
              <${Badge} color=${loopColor(l.type)}>${l.id || `L${i + 1}`} · ${l.type || "loop"}<//>
            </div>
            <p class="prose tiny" style=${{ margin: "2px 0 6px" }}>${l.story}</p>
            ${Array.isArray(l.nodes) && l.nodes.length > 0 && html`<div class="pill-list">
              ${l.nodes.map((n) => html`<${Badge} key=${n}>${n}<//>`)}
            </div>`}
          </div>`)}
        </div>`}
      <//>

      <${Card} title="Policy levers" subtitle=${`${levers.length} intervention controls — the knobs you can turn`}>
        ${levers.length === 0 ? html`<${Empty}>No policy levers listed.<//>` : html`
        <div class="scroll-y" style=${{ display: "flex", flexDirection: "column", gap: 12 }}>
          ${levers.map((lv, i) => html`<div key=${lv.name || i}>
            <div class="legend" style=${{ marginBottom: 4 }}>
              <strong>${lv.name}</strong>
              ${lv.affects && html`<span class="tiny muted">→ ${lv.affects}</span>`}
              ${lv.range && html`<${Badge}>${Array.isArray(lv.range) ? lv.range.join(" – ") : lv.range}<//>`}
            </div>
            <p class="prose tiny" style=${{ margin: 0 }}>${lv.meaning}</p>
          </div>`)}
        </div>`}
      <//>
    </div>

    <${Card} title="Safety level model" subtitle="How the 0–100 safety score is worked out (higher = safer)">
      <div class="prose tiny">
        <p>${syn.safety_level_model || "The safety level is a normalised 0–100 index combining road-surface condition, traffic exposure, and prevention effort, banded as ≥75 safe, 50–75 caution, 25–50 hazardous, and below 25 critical."}</p>
      </div>
      <div class="legend" style=${{ marginTop: 10 }}>
        <span class="chip"><span class="dot" style=${{ background: "#16a34a" }}></span>≥ 75 Safe</span>
        <span class="chip"><span class="dot" style=${{ background: "#84cc16" }}></span>50–75 Caution</span>
        <span class="chip"><span class="dot" style=${{ background: "#d97706" }}></span>25–50 Hazardous</span>
        <span class="chip"><span class="dot" style=${{ background: "#e11d48" }}></span>${"< 25 Critical"}</span>
      </div>
    <//>

    ${dataSrc && html`<${Card} title="Data source" subtitle="The real-world dataset underpinning the accident-risk relationship">
      <div class="prose tiny">
        <p><strong>${dataSrc.name}</strong> — <code>${dataSrc.file}</code>, ${dataSrc.n} winter-road observations.
        Fitted by ${dataSrc.fit?.method} (R² = ${dataSrc.fit?.r2}); strongest risk drivers, in order:
        ${(dataSrc.fit?.driver_order || []).join(" › ")}.</p>
        <p class="muted">${dataSrc.note}</p>
      </div>
    <//>`}

    ${provenance.length > 0 && html`<${Card} title="Model provenance" subtitle="Where each equation, parameter and structure comes from">
      <div class="scroll-y"><table class="data">
        <thead><tr><th>Model element</th><th>Source(s)</th><th>Basis</th></tr></thead>
        <tbody>
          ${provenance.map((p, i) => html`<tr key=${i}>
            <td><strong>${p.label}</strong>${p.value ? html`<div class="tiny muted">${p.value}</div>` : ""}</td>
            <td class="tiny" style=${{ whiteSpace: "nowrap" }}>
              ${(p.refs || []).map((k) => refMap[k]).filter(Boolean).map((r, j) => html`<span key=${j}>${j > 0 ? "; " : ""}<a href=${r.url} target="_blank" rel="noreferrer" title=${r.title}>${shortCite(r)}</a></span>`)}
              ${p.data ? html` <${Badge} color="#16a34a">dataset<//>` : ""}
            </td>
            <td class="tiny muted">${p.note}</td>
          </tr>`)}
        </tbody>
      </table></div>
    <//>`}

    <${Card} title="References" subtitle=${`${refs.length || sources.length} sources informing the structure and calibration`}>
      ${refs.length > 0 ? html`<ol class="prose tiny scroll-y" style=${{ paddingLeft: 22, margin: 0 }}>
        ${refs.map((r) => html`<li key=${r.key} style=${{ marginBottom: 8 }}>
          ${r.authors} (${r.year}). <strong>${r.title}.</strong> <em>${r.venue}.</em>${r.doi ? html` doi:<a href=${r.url} target="_blank" rel="noreferrer">${r.doi}</a>` : ""}
        </li>`)}
      </ol>` : (sources.length === 0 ? html`<${Empty}>No sources listed.<//>` : html`
      <ol class="prose tiny scroll-y" style=${{ paddingLeft: 22, margin: 0 }}>
        ${sources.map((s, i) => html`<li key=${i} style=${{ marginBottom: 6 }}>${s}</li>`)}
      </ol>`)}
    <//>

    ${syn.notes && html`<${Card} title="Notes">
      <div class="prose tiny"><p>${syn.notes}</p></div>
    <//>`}
  </div>`;
}