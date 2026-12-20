// shared.mjs — reusable presentational components used across all views.
import { html, useRef, useEffect, Plotly, cx, fmt } from "./core.mjs";

export function Card({ title, subtitle, right, children, className }) {
  return html`<section class=${cx("card", className)}>
    ${(title || right) && html`<header class="card-head">
      <div>${title && html`<h2>${title}</h2>`}${subtitle && html`<p class="sub">${subtitle}</p>`}</div>
      ${right && html`<div class="card-right">${right}</div>`}
    </header>`}
    <div class="card-body">${children}</div>
  </section>`;
}

export function Stat({ label, value, unit, color, hint }) {
  // stat-value carries numbers/units: translate="no" keeps them untouched when the
  // interface is machine-translated (only labels/prose are translated).
  return html`<div class="stat" title=${hint || ""}>
    <div class="stat-value notranslate" translate="no" style=${color ? { color } : null}>${value}${unit && html`<span class="stat-unit"> ${unit}</span>`}</div>
    <div class="stat-label">${label}</div>
  </div>`;
}

export function Badge({ children, color, title }) {
  return html`<span class="badge" style=${color ? { background: color + "22", color, borderColor: color + "55" } : null} title=${title || ""}>${children}</span>`;
}

export function Loader({ label = "Loading…" }) {
  return html`<div class="loader"><div class="spinner"></div><span>${label}</span></div>`;
}

export function ErrorBox({ error }) {
  return html`<div class="errorbox"><strong>Something went wrong.</strong><div>${String(error)}</div>
    <p class="sub">Is the backend running? Start it with <code>node server/index.mjs</code>.</p></div>`;
}

// A labelled slider lever.
export function Lever({ def, value, onChange, disabled }) {
  const v = value ?? def.value;
  return html`<label class=${cx("lever", disabled && "lever-off")}>
    <div class="lever-top">
      <span class="lever-label" title=${def.description || ""}>${def.label}</span>
      <span class="lever-val notranslate" translate="no">${fmt(v, 2)} <span class="lever-unit">${def.unit || ""}</span></span>
    </div>
    <input type="range" min=${def.min} max=${def.max} step=${def.step || (def.max - def.min) / 100}
      value=${v} disabled=${disabled}
      onInput=${(e) => onChange(def.id, parseFloat(e.target.value))} />
    <div class="lever-scale"><span>${fmt(def.min, 1)}</span><span>${fmt(def.max, 1)}</span></div>
  </label>`;
}

// A thin wrapper around Plotly.react with cleanup + responsive resize.
export function Plot({ data, layout, config, style, className, onClick }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // light "frosted glass" chart theme (Tool 2)
    const base = {
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      font: { color: "#15233b", family: "Inter, system-ui, sans-serif", size: 12 },
      margin: { l: 56, r: 18, t: 28, b: 44 },
      legend: { bgcolor: "rgba(255,255,255,0.75)", bordercolor: "rgba(15,23,42,0.12)", borderwidth: 1 },
      colorway: ["#0284c7", "#6366f1", "#16a34a", "#d97706", "#e11d48", "#0891b2"],
      ...layout,
    };
    Plotly.react(el, data, base, { responsive: true, displaylogo: false, ...config });
    if (onClick) { el.removeAllListeners && el.removeAllListeners("plotly_click"); el.on("plotly_click", onClick); }
  }, [data, layout, config]);
  useEffect(() => () => { if (ref.current) Plotly.purge(ref.current); }, []);
  return html`<div ref=${ref} class=${cx("plot", className)} style=${style || { width: "100%", height: "100%" }}></div>`;
}

// Segmented control / tab group.
export function Segmented({ options, value, onChange }) {
  return html`<div class="segmented">
    ${options.map((o) => html`<button key=${o.value} class=${cx("seg", value === o.value && "active")}
      onClick=${() => onChange(o.value)} title=${o.title || ""}>${o.label}</button>`)}
  </div>`;
}

export function Empty({ children }) {
  return html`<div class="empty">${children}</div>`;
}

// A compact "sources for this page" footer. items = [{ label, url? }].
export function SourceNote({ items, label = "Data & sources on this page" }) {
  if (!items || !items.length) return null;
  return html`<div class="source-note">
    <span class="sn-key">🔗 ${label}:</span>
    ${items.map((s, i) => html`<span key=${i} class="sn-item">${s.url
      ? html`<a href=${s.url} target="_blank" rel="noreferrer">${s.label}</a>`
      : s.label}</span>`)}
  </div>`;
}
