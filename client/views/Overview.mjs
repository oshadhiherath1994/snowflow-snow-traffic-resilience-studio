// Overview.mjs — "Snowverse": a high-end split hero for SnowFlow.
// Left = live UI on a solid panel (title, CTAs, resilience gauge). Right = the clean
// winter scene (mountain, city, highway + status cards) with NOTHING drawn over it, so
// the two never overlap. Everything is wired to the real baseline run (AppCtx.result)
// plus /scenario-insights. Visuals come from the .sv-* classes in styles.css.
import {
  html, useState, useContext, useMemo, useFetch, AppCtx, fmt, safetyColor, safetyBand,
} from "../lib/core.mjs";
import { Plot } from "../lib/shared.mjs";

// ---------- small numeric helpers (all defensive) ----------
const mean = (a) => (a && a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const max = (a) => (a && a.length ? a.reduce((m, x) => (x > m ? x : m), -Infinity) : 0);
const min = (a) => (a && a.length ? a.reduce((m, x) => (x < m ? x : m), Infinity) : 0);
function trapz(t, y) {
  if (!t || !y || t.length < 2) return 0;
  let s = 0;
  for (let i = 1; i < t.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]);
  return s;
}

// shared dark, decorative-sparkline layout for every card Plot
const sparkLayout = (extra) => ({
  paper_bgcolor: "rgba(0,0,0,0)",
  plot_bgcolor: "rgba(0,0,0,0)",
  font: { color: "#9fb3d1", size: 9 },
  margin: { l: 0, r: 0, t: 6, b: 0 },
  xaxis: { visible: false },
  yaxis: { visible: false },
  showlegend: false,
  ...extra,
});
const sparkConfig = { displayModeBar: false, responsive: true };

// quick-nav rows (label -> tab) shown under the hero
const LAYERS = [
  { name: "Snow Forecast", tab: "forecast", ic: "❄" },
  { name: "Traffic Flow", tab: "simulator", ic: "🚗" },
  { name: "Road Conditions", tab: "sfd", ic: "🛣️" },
  { name: "Infrastructure", tab: "submodels", ic: "🏗️" },
  { name: "Data & Fit", tab: "data", ic: "📊" },
  { name: "Risk Zones", tab: "safety", ic: "🧊" },
];

// Interactive "impact of prevention" — three postures on the SAME severe storm, so the
// difference is purely the effect of the tool's policies (not the weather).
const POSTURES = [
  { id: "severe_no_policy", label: "No prevention" },
  { id: "severe_costoptimal", label: "Cost-optimal" },
  { id: "severe_prevention", label: "Full prevention" },
];
const IMPACT_METRICS = [
  { key: "meanSafety", icon: "🛡️", label: "Road safety", better: "up", fmtV: (v) => fmt(v, 0), suffix: "/100" },
  { key: "accidents", icon: "🚗", label: "Season crashes", better: "down", fmtV: (v) => fmt(v, 0), suffix: "" },
  { key: "fatalities", icon: "🩹", label: "Fatalities", better: "down", fmtV: (v) => fmt(v, 1), suffix: "" },
  { key: "economicLoss", icon: "💰", label: "Economic loss", better: "down", fmtV: (v) => "$" + fmt(v, 1) + "M", suffix: "" },
];

export function Overview() {
  // --- all hooks first, before any early return ---
  const ctx = useContext(AppCtx);
  const { result, goTo, model } = ctx || {};
  const series = result?.series;
  const insights = useFetch("/scenario-insights");
  const [posture, setPosture] = useState("severe_prevention");

  const m = useMemo(() => {
    const s = series || {};
    const t = result?.t;
    const resilience = mean(s.safety_level);          // gauge value (0-100)
    const peakSnow = max(s.snow_on_road);             // cm
    const peakImpact = 100 - min(s.speed_retention);  // %, peak traffic slow-down
    const levers = (model?.params || []).filter((p) => p.lever).length;
    const seasonAccidents = trapz(t, s.accidents);
    const minSafety = min(s.safety_level);
    return { resilience, peakSnow, peakImpact, levers, seasonAccidents, minSafety };
  }, [result, model]);

  const go = (tab) => () => goTo && goTo(tab);
  const has = !!series;

  // gauge geometry (r=54 -> circumference ~339)
  const DASH = 339;
  const gaugeColor = has ? safetyColor(m.resilience) : "#64748b";
  const offset = DASH * (1 - (has ? m.resilience : 0) / 100);

  // alerts generated from the run
  const alerts = [];
  if (has) {
    if (m.minSafety < 45) alerts.push("Safety dips to " + fmt(m.minSafety, 0) + "/100 in peak storms");
    if (m.peakSnow > 4) alerts.push("Snow builds to " + fmt(m.peakSnow, 1) + " cm on the carriageway");
    if (m.peakImpact > 12) alerts.push("Traffic slows by up to " + fmt(m.peakImpact, 0) + "% during storms");
    if (m.seasonAccidents > 120) alerts.push(fmt(m.seasonAccidents, 0) + " crashes projected this season");
  }
  if (!alerts.length) alerts.push("Conditions look calm this season.");

  // scenario-comparison bar data
  const scen = Array.isArray(insights.data) ? insights.data : [];
  const scenLabels = scen.map((d) => {
    const l = String(d.label || d.id || "");
    return l.length > 12 ? l.slice(0, 11) + "…" : l;
  });
  const scenLoss = scen.map((d) => d?.metrics?.economicLoss ?? 0);

  // interactive impact — selected posture vs "no prevention", same severe storm
  const scenById = (id) => scen.find((d) => d.id === id) || null;
  const noPrev = scenById("severe_no_policy");
  const curImpact = scenById(posture) || noPrev;
  const impactReady = !!(noPrev && noPrev.metrics && curImpact && curImpact.metrics);
  const isNoPrev = posture === "severe_no_policy";

  // sparkline series
  const t = result?.t || [];
  const snow = series?.snow_on_road || [];
  const slow = (series?.speed_retention || []).map((v) => 100 - v);

  // KPI strip content
  const KPIS = [
    { ic: "❄", val: has ? fmt(m.peakSnow, 1) + " cm" : "—", lab: "Peak snow on road" },
    { ic: "🚗", val: has ? fmt(m.peakImpact, 0) + " %" : "—", lab: "Peak speed loss" },
    { ic: "🛡️", val: has ? fmt(m.resilience, 0) + "/100" : "—", lab: "Season resilience" },
    { ic: "🎛️", val: String(m.levers || 0), lab: "Winter policy levers" },
  ];

  // descriptors for the floating status cards over the video
  const forecastWord = m.peakSnow > 8 ? "Heavy snow" : m.peakSnow > 2 ? "Moderate snow" : "Light snow";
  const impactWord = m.peakImpact > 25 ? "High" : m.peakImpact > 12 ? "Medium" : "Low";

  return html`<div class="snowverse">
    ${/* ===== fixed full-screen video background behind the whole overview ===== */ ""}
    <div class="sv-bg">
      <div class="sv-hero-photo"></div>
      <video class="sv-hero-video" autoplay loop playsinline preload="auto"
        poster="/assets/snowverse-hero.jpg"
        ref=${(el) => {
          if (!el) return;
          try {
            el.muted = true; el.defaultMuted = true;
            const p = el.play && el.play();
            if (p && typeof p.catch === "function") p.catch(() => {});
          } catch (e) { /* jsdom / autoplay-blocked: poster stays */ }
        }}>
        <source src="/assets/winter-road-highway.mp4" type="video/mp4" />
      </video>
      <div class="sv-hero-scrim"></div>
    </div>

    ${/* ===================== HERO (over the video) ===================== */ ""}
    <div class="sv-hero">
      <div class="sv-heroL">
        <div class="sv-brandrow">
          <span class="sv-flake">❄</span>
          <h1 class="sv-title">SnowFlow</h1>
        </div>
        <div class="sv-sub">Snow-Traffic Resilience Studio</div>
        <div class="sv-tag">Forecast & policy, powered by your data</div>
        <p class="sv-desc">Predict how snow throttles traffic, stress-test winter policies, and
          strengthen road resilience — from your own data.</p>
        <div class="sv-cta">
          <button class="sv-btn" onClick=${go("simulator")}>Explore Dashboard →</button>
          <button class="sv-btn ghost" onClick=${go("home")}>▶ Live Map</button>
        </div>

        <div class="sv-resil sv-glass">
          <div class="sv-gauge">
            <svg viewBox="0 0 130 130" width="100%" height="100%">
              <circle cx="65" cy="65" r="54" fill="none" stroke="rgba(120,170,235,0.2)" stroke-width="10" />
              <circle cx="65" cy="65" r="54" fill="none" stroke=${gaugeColor} stroke-width="10"
                stroke-linecap="round" stroke-dasharray=${DASH} stroke-dashoffset=${offset}
                transform="rotate(-90 65 65)" />
            </svg>
            <div class="val">
              <div class="num">${has ? fmt(m.resilience, 0) : "—"}</div>
              <div class="den">/100</div>
            </div>
          </div>
          <div class="rk">
            <div class="rl">Resilience score</div>
            <div class="rband" style=${{ color: gaugeColor }}>${has ? safetyBand(m.resilience) : "…"}</div>
            <div class="rnote">${has ? "Mean road safety across the simulated winter" : "Warming up the model…"}</div>
          </div>
        </div>
      </div>

    </div>

    ${/* ===================== QUICK NAV ===================== */ ""}
    <div class="sv-navrow">
      <span class="nlabel">Jump to</span>
      ${LAYERS.map((l) => html`<button key=${l.tab} class="sv-navchip" onClick=${go(l.tab)}>
        <span class="nico">${l.ic}</span>${l.name}</button>`)}
    </div>

    ${/* ============ INTERACTIVE IMPACT (separate cards) ============ */ ""}
    <div class="sv-impact">
      <div class="sv-impact-head">
        <div>
          <h3>The impact of winter prevention</h3>
          <p>Same severe storm — switch the policy posture and watch the outcomes move.</p>
        </div>
        <div class="sv-seg">
          ${POSTURES.map((p) => html`<button key=${p.id} class=${p.id === posture ? "on" : ""}
            onClick=${() => setPosture(p.id)}>${p.label}</button>`)}
        </div>
      </div>

      <div class="sv-impact-grid">
        ${IMPACT_METRICS.map((mt) => {
          if (!impactReady) {
            return html`<div key=${mt.key} class="sv-impact-card sv-glass">
              <div class="ic2">${mt.icon}</div><div class="ival">—</div>
              <div class="ilab">${mt.label}</div><div class="idelta neutral">computing…</div></div>`;
          }
          const cur = curImpact.metrics[mt.key];
          const ref = noPrev.metrics[mt.key];
          const delta = cur - ref;
          const deltaPct = ref ? (delta / ref) * 100 : 0;
          let improved, chip, chipClass, pct;
          if (isNoPrev) {
            improved = false; chip = "reference case"; chipClass = "neutral";
            pct = mt.better === "up" ? cur : 100;
          } else if (mt.better === "up") {
            improved = delta >= 0; chipClass = improved ? "good" : "bad";
            chip = (improved ? "▲ +" : "▼ ") + fmt(Math.abs(delta), 0) + " pts vs none";
            pct = Math.max(0, Math.min(100, cur));
          } else {
            improved = delta <= 0; chipClass = improved ? "good" : "bad";
            chip = (improved ? "▼ " : "▲ ") + fmt(Math.abs(deltaPct), 0) + "% " + (improved ? "lower" : "higher");
            pct = ref ? Math.max(0, Math.min(100, (cur / ref) * 100)) : 0;
          }
          const barCol = chipClass === "good" ? "#34d399" : chipClass === "bad" ? "#f59e0b" : "#64748b";
          return html`<div key=${mt.key} class="sv-impact-card sv-glass">
            <div class="ic2">${mt.icon}</div>
            <div class="ival">${mt.fmtV(cur)}<span class="isuf">${mt.suffix}</span></div>
            <div class="ilab">${mt.label}</div>
            <div class="ibar"><span style=${{ width: pct + "%", background: barCol }}></span></div>
            <div class=${"idelta " + chipClass}>${chip}</div>
          </div>`;
        })}
      </div>

      ${impactReady && !isNoPrev ? html`<div class="sv-impact-sum">
        Versus doing nothing this severe season:
        <b>${fmt(noPrev.metrics.accidents - curImpact.metrics.accidents, 0)}</b> fewer crashes,
        <b>${fmt(noPrev.metrics.fatalities - curImpact.metrics.fatalities, 1)}</b> fewer fatalities,
        and <b>$${fmt(noPrev.metrics.economicLoss - curImpact.metrics.economicLoss, 1)}M</b> avoided —
        <button class="sv-linkbtn" onClick=${go("simulator")}>tune it in the Policy Simulator →</button>
      </div>` : ""}
    </div>

    ${/* ===================== FEATURE CARDS ===================== */ ""}
    <div class="sv-features">
      <div class="sv-feature sv-glass" onClick=${go("forecast")}>
        <h3>Snow Forecast</h3>
        <div class="sv-chartbox">
          <${Plot}
            data=${[{ x: t, y: snow, type: "scatter", mode: "lines", fill: "tozeroy",
              line: { color: "#38bdf8", width: 2 }, fillcolor: "rgba(56,189,248,0.22)" }]}
            layout=${sparkLayout({})} config=${sparkConfig} style=${{ width: "100%", height: "100%" }} />
        </div>
        <div class="big">${has ? fmt(m.peakSnow, 1) + " cm" : "—"}</div>
        <div class="muted">Peak snow accumulating on the road this season.</div>
        <span class="go">Open forecast →</span>
      </div>

      <div class="sv-feature sv-glass" onClick=${go("simulator")}>
        <h3>Traffic Impact</h3>
        <div class="sv-chartbox">
          <${Plot}
            data=${[{ x: t, y: slow, type: "scatter", mode: "lines",
              line: { color: "#f59e0b", width: 2 } }]}
            layout=${sparkLayout({})} config=${sparkConfig} style=${{ width: "100%", height: "100%" }} />
        </div>
        <div class="big">${has ? fmt(m.peakImpact, 0) + " %" : "—"}</div>
        <div class="muted">Worst speed loss versus free-flow during storms.</div>
        <span class="go">Open simulator →</span>
      </div>

      <div class="sv-feature sv-glass" onClick=${go("simulator")}>
        <h3>Policy Studio</h3>
        <div class="sv-chartbox" style=${{ display: "grid", placeItems: "center", fontSize: 40 }}>🛡️</div>
        <div class="big">${m.levers || 0}</div>
        <div class="muted">Winter levers — plowing, salting, closures, transit — to tune and compare.</div>
        <span class="go">Open studio →</span>
      </div>

      <div class="sv-feature sv-glass" onClick=${go("simulator")}>
        <h3>Scenario Comparison</h3>
        <div class="sv-chartbox">
          <${Plot}
            data=${[{ x: scenLabels, y: scenLoss, type: "bar",
              marker: { color: "#6366f1" } }]}
            layout=${sparkLayout({ margin: { l: 0, r: 0, t: 6, b: 0 } })}
            config=${sparkConfig} style=${{ width: "100%", height: "100%" }} />
        </div>
        <div class="big">${scen.length || 0}</div>
        <div class="muted">Pre-built scenarios ranked by projected economic loss.</div>
        <span class="go">Compare →</span>
      </div>
    </div>

    ${/* ===================== ALERTS ===================== */ ""}
    <div class="sv-alerts sv-glass">
      <span class="badge3 sv-pulse">● Alerts ${alerts.length}</span>
      ${alerts.slice(0, 3).map((a, i) => html`<span key=${i} class="sv-alert">
        <span class="dot"></span>${a}</span>`)}
      <button class="more" onClick=${go("simulator")}>Open Policy Simulator →</button>
    </div>
  </div>`;
}
