// DataExplorer.mjs — empirical dataset diagnostics: how strongly each condition
// relates to traffic resilience, standardized OLS driver coefficients, and an
// interactive scatter explorer. These statistics anchor the model's speed-difference
// (traffic-resilience) auxiliary. Higher resilience = less slowdown in snow.
import { html, useState, useMemo, useFetch, fmt, SAFETY_COLORSCALE, cx } from "../lib/core.mjs";
import { Card, Stat, Plot, Loader, ErrorBox, Empty } from "../lib/shared.mjs";

const POS = "#0284c7"; // positive association
const NEG = "#e11d48"; // negative association
const AXIS = { gridcolor: "rgba(15,23,42,0.08)", zerolinecolor: "rgba(15,23,42,0.20)" };

// Friendly labels for the surface-condition breakdown.
const SURFACE_LABELS = {
  bare: "Bare",
  dry_snow: "Dry snow",
  wet_snow: "Wet snow",
  packed: "Compacted snow",
  ice: "Ice",
};

export function DataExplorer() {
  const ds = useFetch("/dataset");
  const fit = useFetch("/data-fit");

  const loading = ds.loading || fit.loading;
  const error = ds.error || fit.error;

  // X axis selection for the scatter explorer; Y defaults to resilience.
  const [xKey, setXKey] = useState("snowHeight");
  const [yKey, setYKey] = useState("resilience");

  const data = ds.data;
  const f = fit.data;

  const columns = data?.columns || [];
  const records = data?.records || [];

  const colLabel = (key) => columns.find((c) => c.key === key)?.label || key;
  const colUnit = (key) => columns.find((c) => c.key === key)?.unit || "";

  // (1) |correlation with traffic resilience| per driver, sorted desc, coloured by sign.
  // cleanCorr maps clean column keys -> r; render with the friendly column labels.
  const corrTrace = useMemo(() => {
    const src = data?.corrWithTarget || f?.cleanCorr || {};
    const rows = Object.entries(src)
      .map(([k, v]) => ({ k, label: colLabel(k), v: Number(v) }))
      .filter((r) => isFinite(r.v))
      .sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
    return rows;
    // eslint-disable-next-line
  }, [data, f, columns]);

  // (2) standardized OLS betas (exclude const), sorted by magnitude.
  const betaRows = useMemo(() => {
    const betas = f?.ols_standardized?.betas || {};
    return Object.entries(betas)
      .filter(([k]) => k && k.toLowerCase() !== "const")
      .map(([k, o]) => ({ k, beta: Number(o?.beta), p: Number(o?.p) }))
      .filter((r) => isFinite(r.beta))
      .sort((a, b) => Math.abs(b.beta) - Math.abs(a.beta));
  }, [f]);

  const r2 = f?.ols_standardized?.r2 ?? f?.r2;
  const topDrivers = f?.top_drivers;

  // Surface-condition breakdown (counts of road-surface states in the sample).
  const surfaceRows = useMemo(() => {
    const sc = data?.surfaceCounts || {};
    return Object.entries(sc)
      .map(([k, v]) => ({ k, label: SURFACE_LABELS[k] || k, n: Number(v) }))
      .filter((r) => isFinite(r.n));
  }, [data]);

  // (3) interactive scatter — markers coloured by resilience on SAFETY_COLORSCALE.
  const scatter = useMemo(() => {
    if (!records.length) return null;
    const x = records.map((r) => r[xKey]);
    const y = records.map((r) => r[yKey]);
    const c = records.map((r) => r.resilience);
    return [{
      x, y, mode: "markers", type: "scattergl",
      marker: {
        size: 6, opacity: 0.72,
        color: c, colorscale: SAFETY_COLORSCALE, showscale: true, cmin: 0, cmax: 100,
        colorbar: { title: { text: "Resilience", side: "right" }, thickness: 12, len: 0.85, outlinewidth: 0 },
        line: { width: 0 },
      },
      hovertemplate: `${colLabel(xKey)}: %{x}<br>${colLabel(yKey)}: %{y}<br>resilience: %{marker.color:.0f}<extra></extra>`,
    }];
    // eslint-disable-next-line
  }, [records, xKey, yKey, columns]);

  if (loading) return html`<${Card} title="Data Explorer"><${Loader} label="Loading dataset & empirical fit…" /><//>`;
  if (error) return html`<${Card} title="Data Explorer"><${ErrorBox} error=${error} /><//>`;
  if (!data || !f) return html`<${Card} title="Data Explorer"><${Empty}>No dataset available.<//><//>`;

  const corrColors = corrTrace.map((r) => (r.v >= 0 ? POS : NEG));
  const betaColors = betaRows.map((r) => (r.beta >= 0 ? POS : NEG));
  const maxSurface = Math.max(1, ...surfaceRows.map((r) => r.n));

  return html`<div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
    <div class="callout"><span class="ico">💡</span><p>This page shows what the real-world data say about
      winter driving. Each chart links snow and weather conditions to <strong>traffic resilience</strong> — how
      well traffic keeps its normal speed in snow (higher = less slowdown). Skim the bars to see which conditions
      matter most, then use the scatter plot at the bottom to explore any two measurements yourself.</p></div>

    <${Card} title="What the data tell us"
      subtitle="Observed links between road/weather conditions and the 3-hour speed difference (our measure of traffic resilience)">
      <div class="stat-row">
        <${Stat} label="Observations" value=${fmt(data.n_total, 0)} unit="rows"
          hint=${`${fmt(data.n_sample, 0)} plotted in the explorer`} />
        <${Stat} label="Model fit (R²)" value=${fmt(r2, 2)} unit="of variation explained" color=${POS}
          hint="how much of the speed difference the drivers jointly explain (≈ 0.44)" />
        <${Stat} label="Strongest driver" value=${topDrivers?.[0] || "–"} color="#d97706"
          hint="condition most associated with the speed difference" />
        <${Stat} label="2nd driver" value=${topDrivers?.[1] || "–"} color="#6366f1" />
      </div>
    <//>

    <div class="grid cols-2">
      <${Card} title="How strongly each condition relates to resilience"
        subtitle="|correlation| per driver, sorted · blue = moves with resilience, rose = moves against it">
        ${corrTrace.length ? html`<div style=${{ height: 320 }}><${Plot}
          data=${[{
            type: "bar", orientation: "h",
            x: corrTrace.map((r) => Math.abs(r.v)),
            y: corrTrace.map((r) => r.label),
            marker: { color: corrColors },
            customdata: corrTrace.map((r) => r.v),
            hovertemplate: "%{y}<br>r = %{customdata:.3f}<extra></extra>",
          }]}
          layout=${{
            margin: { l: 150, r: 18, t: 10, b: 40 },
            xaxis: { title: "strength of relationship |r|", range: [0, 1], ...AXIS },
            yaxis: { automargin: true, autorange: "reversed", ...AXIS },
          }} /></div>` : html`<${Empty}>No correlations.<//>`}
      <//>

      <${Card} title="Driver strength after accounting for overlap"
        subtitle=${`Standardized OLS coefficients (β) · direction & weight · R² ≈ ${fmt(r2, 2)}`}>
        ${betaRows.length ? html`<div style=${{ height: 320 }}><${Plot}
          data=${[{
            type: "bar", orientation: "h",
            x: betaRows.map((r) => r.beta),
            y: betaRows.map((r) => r.k),
            marker: { color: betaColors },
            customdata: betaRows.map((r) => r.p),
            hovertemplate: "%{y}<br>β = %{x:.3f}<br>p = %{customdata:.3g}<extra></extra>",
          }]}
          layout=${{
            margin: { l: 150, r: 18, t: 10, b: 40 },
            xaxis: { title: "standardized β", ...AXIS },
            yaxis: { automargin: true, autorange: "reversed", ...AXIS },
            annotations: [{
              xref: "paper", yref: "paper", x: 0.98, y: 0.04, xanchor: "right",
              text: `R² = ${fmt(r2, 2)}`, showarrow: false,
              font: { color: "#15233b", size: 12 },
              bgcolor: "rgba(255,255,255,0.88)", bordercolor: "rgba(15,23,42,0.12)", borderwidth: 1, borderpad: 4,
            }],
          }} /></div>` : html`<${Empty}>No OLS coefficients.<//>`}
      <//>
    </div>

    ${surfaceRows.length ? html`<${Card} title="Road-surface conditions in the sample"
      subtitle="How many observations fell on each surface state (bare → ice)">
      <div style=${{ height: 220 }}><${Plot}
        data=${[{
          type: "bar",
          x: surfaceRows.map((r) => r.label),
          y: surfaceRows.map((r) => r.n),
          marker: { color: surfaceRows.map((r) => `rgba(2,132,199,${0.35 + 0.55 * (r.n / maxSurface)})`) },
          hovertemplate: "%{x}<br>%{y} observations<extra></extra>",
        }]}
        layout=${{
          margin: { l: 56, r: 18, t: 10, b: 40 },
          xaxis: { ...AXIS },
          yaxis: { title: "observations", ...AXIS },
        }} /></div>
    <//>` : null}

    <${Card} title="Explore it yourself"
      subtitle="Each dot is one observation · colour = traffic resilience (rose → green, higher is better)"
      right=${html`<div style=${{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <label class="tiny muted" style=${{ display: "flex", gap: 6, alignItems: "center" }}>X
          <select value=${xKey} onChange=${(e) => setXKey(e.target.value)}>
            ${columns.map((c) => html`<option key=${c.key} value=${c.key}>${c.label}${c.unit ? ` (${c.unit})` : ""}</option>`)}
          </select></label>
        <label class="tiny muted" style=${{ display: "flex", gap: 6, alignItems: "center" }}>Y
          <select value=${yKey} onChange=${(e) => setYKey(e.target.value)}>
            ${columns.map((c) => html`<option key=${c.key} value=${c.key}>${c.label}${c.unit ? ` (${c.unit})` : ""}</option>`)}
          </select></label>
      </div>`}>
      ${scatter ? html`<div style=${{ height: 380 }}><${Plot}
        data=${scatter}
        layout=${{
          margin: { l: 64, r: 18, t: 10, b: 48 },
          xaxis: { title: `${colLabel(xKey)}${colUnit(xKey) ? ` (${colUnit(xKey)})` : ""}`, ...AXIS },
          yaxis: { title: `${colLabel(yKey)}${colUnit(yKey) ? ` (${colUnit(yKey)})` : ""}`, ...AXIS },
        }} /></div>` : html`<${Empty}>No records to plot.<//>`}
    <//>

    <${Card} title="Source & why this matters">
      <p class="prose">Data: <code>data/data.csv</code> — ${fmt(data.n_total, 0)} winter-road observations.
        The target here is the <strong>3-hour speed difference</strong> — how much traffic slows compared with
        normal conditions. We express it as <em>traffic resilience</em> (0–100), where
        <strong>higher means less slowdown</strong> (more resilient traffic).
        ${data.outcomeNote ? html` ${data.outcomeNote}` : null}</p>
      <p class="prose">An empirical fit (standardized OLS, R² ≈ ${fmt(r2, 2)}) explains a little under half of the
        variation in the speed difference and ranks the conditions that matter most${topDrivers?.length
          ? html`, led by <strong>${topDrivers.slice(0, 3).join(" › ")}</strong>` : null}.
        These observed relationships anchor the speed-difference (traffic-resilience) auxiliary in the model.
        Because some conditions overlap in the raw data, the model blends these signals with literature-based
        physical priors — the <strong>Validation</strong> tab cross-checks each driver's modelled effect against
        these data signs.</p>
    <//>
  </div>`;
}
