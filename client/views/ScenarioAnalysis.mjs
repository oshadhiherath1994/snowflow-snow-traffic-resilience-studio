// ScenarioAnalysis.mjs — parametric Monte-Carlo sweep dashboard centred on
// ECONOMIC / MONETARY LOSS for decision-makers. LEFT: pick levers to sweep +
// run controls. CENTER: money-first summary, Pearson loss-sensitivity bars,
// top-driver-vs-loss scatter, and generated analytical insights. RIGHT:
// per-scenario colour-coded insight cards.
import { html, useState, useMemo, useFetch, api, fmt, cx } from "../lib/core.mjs";
import { Card, Stat, Badge, Plot, Loader, ErrorBox, Empty } from "../lib/shared.mjs";

// the 4 levers the server sweeps by default
const DEFAULT_SWEEP = ["salting_plowing_capacity", "storm_intensity", "base_temperature", "winter_maintenance_budget_share"];
const COLORS = { sky: "#0284c7", indigo: "#6366f1", green: "#16a34a", amber: "#d97706", rose: "#e11d48", slate: "#64748b" };
const GRID = "rgba(15,23,42,0.08)";
const ZERO = "rgba(15,23,42,0.20)";

const money = (x, d = 1) => "$" + fmt(x, d) + "M";

export function ScenarioAnalysis() {
  const leversState = useFetch("/scenario-levers");
  const insightsState = useFetch("/scenario-insights");

  // sweep selection: { [id]: { on, min, max } }
  const [sel, setSel] = useState(null);
  const [runs, setRuns] = useState(60);
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState(null);

  const levers = leversState.data;

  // initialise selection once levers arrive (default to the 4 server levers)
  const selInit = useMemo(() => {
    if (!Array.isArray(levers)) return null;
    const s = {};
    for (const l of levers) s[l.id] = { on: DEFAULT_SWEEP.includes(l.id), min: l.min, max: l.max };
    return s;
  }, [levers]);

  const cur = sel || selInit || {};

  const setOne = (id, patch) => {
    const base = sel || selInit || {};
    setSel({ ...base, [id]: { ...base[id], ...patch } });
  };

  const chosen = useMemo(() => (Array.isArray(levers) ? levers.filter((l) => cur[l.id]?.on) : []), [levers, cur]);

  async function runSweep() {
    if (!chosen.length) return;
    setRunning(true);
    setRunError(null);
    try {
      const sweep = chosen.map((l) => {
        const c = cur[l.id];
        return { id: l.id, min: Number(c.min), max: Number(c.max) };
      });
      const out = await api("/scenario-sweep", { runs, sweep, outcome: "economicLoss" });
      setResult(out);
    } catch (e) {
      setRunError(e.message || String(e));
    } finally {
      setRunning(false);
    }
  }

  // ---------- derived chart data (defensive about nulls) ----------
  const summary = result?.summary || null;
  const sensitivity = Array.isArray(result?.sensitivity) ? result.sensitivity : [];
  const scatter = Array.isArray(result?.scatter) ? result.scatter : [];
  const sweepInsights = Array.isArray(result?.insights) ? result.insights : [];
  const topDriver = summary?.topDriver || null;

  // sensitivity horizontal bars: green if r<0 (reduces loss), red if r>0 (raises loss)
  const sensTrace = useMemo(() => {
    if (!sensitivity.length) return null;
    const ordered = [...sensitivity].sort((a, b) => Math.abs(a.r) - Math.abs(b.r)); // weakest at bottom for plotly y
    return [{
      type: "bar",
      orientation: "h",
      x: ordered.map((s) => s.r),
      y: ordered.map((s) => s.label),
      marker: { color: ordered.map((s) => (s.r < 0 ? COLORS.green : COLORS.rose)) },
      text: ordered.map((s) => (s.r >= 0 ? "+" : "") + fmt(s.r, 2)),
      textposition: "auto",
      hovertemplate: "%{y}: r = %{x:.2f}<extra></extra>",
    }];
  }, [sensitivity]);

  const scatterTrace = useMemo(() => {
    if (!scatter.length) return null;
    return [{
      type: "scattergl",
      mode: "markers",
      x: scatter.map((p) => p.x),
      y: scatter.map((p) => p.loss),
      marker: {
        size: 9,
        color: scatter.map((p) => p.safety),
        colorscale: [[0, COLORS.rose], [0.5, COLORS.amber], [1, COLORS.green]],
        cmin: 0, cmax: 100,
        colorbar: { title: { text: "safety", side: "right" }, thickness: 12, len: 0.9 },
        line: { color: "rgba(15,23,42,0.18)", width: 1 },
        opacity: 0.85,
      },
      hovertemplate: "driver %{x}<br>loss $%{y}M<br>safety %{marker.color:.0f}<extra></extra>",
    }];
  }, [scatter]);

  // ---------- render ----------
  if (leversState.loading) return html`<${Card}><${Loader} label="Loading scenario levers…" /><//>`;
  if (leversState.error) return html`<${Card}><${ErrorBox} error=${leversState.error} /><//>`;

  return html`<div class="grid sidebar">
    <!-- ============ LEFT: sweep controls ============ -->
    <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
      <${Card} title="Design the sweep" subtitle="Pick which dials to vary, then run many what-if seasons to map avoidable monetary loss">
        <div class="lever-group-title">Levers to sweep</div>
        ${(levers || []).map((l) => {
          const c = cur[l.id] || { on: false, min: l.min, max: l.max };
          return html`<div key=${l.id} class=${cx("lever", !c.on && "lever-off")} style=${{ marginBottom: 10 }}>
            <label style=${{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input type="checkbox" checked=${!!c.on} onChange=${(e) => setOne(l.id, { on: e.target.checked })} />
              <span class="lever-label" title=${l.group || ""}>${l.label}</span>
              <span class="tiny muted" style=${{ marginLeft: "auto" }}>${l.unit || ""}</span>
            </label>
            ${c.on && html`<div style=${{ display: "flex", gap: 8, marginTop: 6, alignItems: "center" }}>
              <label class="tiny muted" style=${{ display: "flex", flexDirection: "column", gap: 2, flex: 1 }}>min
                <input type="number" value=${c.min} step=${(l.max - l.min) / 100 || 1}
                  onInput=${(e) => setOne(l.id, { min: parseFloat(e.target.value) })}
                  style=${{ width: "100%" }} /></label>
              <label class="tiny muted" style=${{ display: "flex", flexDirection: "column", gap: 2, flex: 1 }}>max
                <input type="number" value=${c.max} step=${(l.max - l.min) / 100 || 1}
                  onInput=${(e) => setOne(l.id, { max: parseFloat(e.target.value) })}
                  style=${{ width: "100%" }} /></label>
            </div>`}
          </div>`;
        })}

        <div class="lever-group-title" style=${{ marginTop: 8 }}>Simulation runs</div>
        <label class="lever">
          <div class="lever-top"><span class="lever-label">Scenarios sampled</span>
            <span class="lever-val">${runs} <span class="lever-unit">runs</span></span></div>
          <input type="range" min="10" max="200" step="5" value=${runs} onInput=${(e) => setRuns(parseInt(e.target.value))} />
          <div class="lever-scale"><span>10</span><span>200</span></div>
        </label>

        <button class="btn" style=${{ width: "100%", marginTop: 12 }} disabled=${running || !chosen.length} onClick=${runSweep}>
          ${running ? "Simulating…" : `▶ Run ${runs} scenario simulations`}
        </button>
        ${!chosen.length && html`<p class="tiny" style=${{ color: COLORS.amber, marginTop: 8 }}>Select at least one lever to sweep.</p>`}
        ${runError && html`<p class="tiny" style=${{ color: "#9f1239", marginTop: 8 }}>${runError}</p>`}
      <//>
    </div>

    <!-- ============ CENTER: money-first results ============ -->
    <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div class="callout"><span class="ico">💰</span><p>Every winter season carries a price tag — crashes, gridlock and lost mobility all cost money. This dashboard runs hundreds of what-if seasons across the dials you choose and maps the <strong>avoidable economic loss</strong>. Use it to see which levers buy down the most loss per season.</p></div>

      ${running && html`<${Card}><${Loader} label=${`Running ${runs} scenario simulations…`} /><//>`}

      ${!running && !result && html`<${Card} title="No sweep yet">
        <${Empty}>Choose levers on the left and press <strong>Run</strong> to map season economic loss across hundreds of scenarios.<//>
      <//>`}

      ${!running && summary && html`
        <${Card} title="Season economic loss — sweep summary" subtitle=${`${summary.runs} scenarios · outcome: avoidable monetary loss ($M)`}>
          <div class="stat-row">
            <${Stat} label="Median season loss" value=${money(summary.medianLoss)} color=${COLORS.rose}
              hint=${`mean ${money(summary.meanLoss)}`} />
            <${Stat} label="Middle-50% loss (IQR)" value=${arrMoney(summary.lossIQR)} color=${COLORS.amber} />
            <${Stat} label="Loss range (best→worst)" value=${arrMoney(summary.lossRange)} color=${COLORS.indigo}
              hint=${summary.lossRange ? `avoidable ≈ ${money(summary.lossRange[1] - summary.lossRange[0])}` : ""} />
            <${Stat} label="Median safety" value=${fmt(summary.medianSafety, 0)} unit="/100" color=${COLORS.green} />
            <${Stat} label="Median fatalities" value=${fmt(summary.medianFatalities, 1)} unit="persons" color=${COLORS.slate} />
            ${topDriver && html`<${Stat} label="Top monetary driver" value=${topDriver.label} unit=${`r = ${fmt(topDriver.r, 2)}`}
              color=${topDriver.r < 0 ? COLORS.green : COLORS.rose} hint="Pearson correlation with loss" />`}
          </div>
        <//>

        <div class="grid cols-2">
          <${Card} title="Loss sensitivity (Pearson correlation)" subtitle=${`Green reduces loss · red raises it · r from ${"< -1"} to +1`}>
            ${sensTrace ? html`<div style=${{ height: Math.max(180, 60 + sensitivity.length * 44) }}>
              <${Plot}
                data=${sensTrace}
                layout=${{
                  margin: { l: 10, r: 18, t: 12, b: 40 },
                  xaxis: { title: "correlation r with economic loss", range: [-1, 1], zeroline: true, zerolinecolor: ZERO, gridcolor: GRID },
                  yaxis: { automargin: true, gridcolor: GRID },
                  bargap: 0.35,
                }} />
            </div>` : html`<${Empty}>No sensitivity data.<//>`}
          <//>

          <${Card} title=${`Top driver vs economic loss`} subtitle=${topDriver ? `${topDriver.label} — each point is one simulated season (colour = mean safety)` : "scatter"}>
            ${scatterTrace ? html`<div style=${{ height: 260 }}>
              <${Plot}
                data=${scatterTrace}
                layout=${{
                  margin: { l: 56, r: 18, t: 12, b: 48 },
                  xaxis: { title: topDriver?.label || "driver value", gridcolor: GRID, zerolinecolor: ZERO },
                  yaxis: { title: "season loss ($M)", gridcolor: GRID, zerolinecolor: ZERO },
                }} />
            </div>` : html`<${Empty}>No scatter data.<//>`}
          <//>
        </div>

        <${Card} title="Generated analytical insights" subtitle="Plain-language read-out of the sweep, framed around avoidable monetary loss">
          ${sweepInsights.length ? sweepInsights.map((ins, i) => html`<div key=${i}
            class=${cx("insight-card", catClass(ins.category))}>
            <h4>${ins.title}</h4>
            <p>${ins.text}</p>
          </div>`) : html`<${Empty}>No insights generated.<//>`}
        <//>
      `}
    </div>

    <!-- ============ RIGHT: per-scenario insights ============ -->
    <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
      <${Card} title="Insights" subtitle="Pre-built scenarios, colour-coded by monetary exposure">
        ${insightsState.loading && html`<${Loader} label="Loading insights…" />`}
        ${insightsState.error && html`<${ErrorBox} error=${insightsState.error} />`}
        ${Array.isArray(insightsState.data) && insightsState.data.map((sc) => {
          const m = sc.metrics || {};
          return html`<div key=${sc.id} class=${cx("insight-card", catClass(sc.category))}>
            <h4>${sc.label}</h4>
            <p>${sc.insight}</p>
            <div style=${{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
              <${Badge} color=${COLORS.rose} title="season economic loss">${money(m.economicLoss)} loss<//>
              <${Badge} color=${COLORS.slate} title="cumulative fatalities">${fmt(m.fatalities, 1)} fatalities<//>
            </div>
          </div>`;
        })}
        ${Array.isArray(insightsState.data) && insightsState.data.length === 0 && html`<${Empty}>No scenario insights.<//>`}
      <//>
    </div>
  </div>`;
}

// map server category -> insight-card modifier class (good/info/critical/neutral)
function catClass(c) {
  if (c === "good" || c === "info" || c === "critical" || c === "neutral" || c === "warn") return c;
  return "neutral";
}

function arrMoney(a) {
  if (!Array.isArray(a) || a.length < 2) return "–";
  return "$" + fmt(a[0], 1) + "–$" + fmt(a[1], 1) + "M";
}
