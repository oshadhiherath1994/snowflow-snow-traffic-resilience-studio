// SafetyExplorer.mjs — the headline 3D safety-surface tool reproducing the
// project's Fig.7 safety-level surfaces (Du 2026). Pick two axis indicators,
// a safety metric, and hold the remaining baseline indicators fixed while the
// backend sweeps a grid; render as a Plotly 3D surface or 2D heatmap.
import { html, useState, useEffect, useRef, useMemo, useCallback, api, fmt, cx, SAFETY_COLORSCALE } from "../lib/core.mjs";
import { Card, Loader, ErrorBox, Segmented, Badge, Empty, Plot } from "../lib/shared.mjs";

const N_OPTIONS = [
  { value: 20, label: "20" },
  { value: 30, label: "30" },
  { value: 40, label: "40" },
  { value: 60, label: "60" },
];

// A nice three-quarter camera angle for the dome/cliff surfaces.
const CAMERA = { eye: { x: 1.55, y: -1.55, z: 0.95 }, center: { x: 0, y: 0, z: -0.1 } };

export function SafetyExplorer() {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState(null);

  // controls
  const [axisX, setAxisX] = useState(null);
  const [axisY, setAxisY] = useState(null);
  const [metric, setMetric] = useState("safetyLevel");
  const [n, setN] = useState(40);
  const [mode, setMode] = useState("surface"); // 'surface' | 'heatmap'
  const [fixed, setFixed] = useState({}); // overrides for non-axis baseline fields

  // surface result
  const [surface, setSurface] = useState(null);
  const [computing, setComputing] = useState(false);
  const [surfError, setSurfError] = useState(null);

  const debounceRef = useRef(null);
  const reqRef = useRef(0);

  // ---- load metadata once ----
  useEffect(() => {
    let live = true;
    api("/safety/meta").then(
      (m) => {
        if (!live) return;
        setMeta(m);
        const keys = Object.keys(m.axes || {});
        if (keys.length) {
          const p = (m.presets && m.presets[0]) || null;
          setAxisX(p?.axisX || keys[0]);
          setAxisY(p?.axisY || keys[1] || keys[0]);
          if (p?.metric) setMetric(p.metric);
        }
      },
      (e) => live && setMetaError(e.message)
    );
    return () => { live = false; };
  }, []);

  // baseline field map: indicator id -> { label, unit, value } drawn from meta.baseline
  const baselineFields = useMemo(() => {
    if (!meta) return [];
    const axes = meta.axes || {};
    // map each axis to the baseline field it varies, so we can exclude active axes
    const fieldByAxis = Object.fromEntries(Object.entries(axes).map(([id, a]) => [id, a.field || id]));
    const out = [];
    const base = meta.baseline || {};
    for (const [field, value] of Object.entries(base)) {
      if (typeof value !== "number") continue;
      out.push({ field, value });
    }
    // attach a friendly label/unit/range by matching against an axis that drives this field
    for (const o of out) {
      const axisId = Object.keys(fieldByAxis).find((k) => fieldByAxis[k] === o.field);
      const a = axisId ? axes[axisId] : null;
      o.axisId = axisId || null;
      o.label = a?.label || o.field;
      o.unit = a?.unit || "";
      o.min = a?.min;
      o.max = a?.max;
    }
    return out;
  }, [meta]);

  // which baseline fields are currently bound to an axis (and so should be hidden from sliders)
  const axisFields = useMemo(() => {
    if (!meta) return new Set();
    const axes = meta.axes || {};
    const s = new Set();
    [axisX, axisY].forEach((id) => { if (id && axes[id]) s.add(axes[id].field || id); });
    return s;
  }, [meta, axisX, axisY]);

  const heldFields = useMemo(
    () => baselineFields.filter((f) => !axisFields.has(f.field)),
    [baselineFields, axisFields]
  );

  // ---- compute the surface (debounced) whenever controls change ----
  const compute = useCallback(() => {
    if (!axisX || !axisY) return;
    const myReq = ++reqRef.current;
    setComputing(true);
    setSurfError(null);
    // only send overrides for fields the user actually moved AND that are currently held
    const fixedOut = {};
    for (const f of heldFields) {
      if (fixed[f.field] != null) fixedOut[f.field] = fixed[f.field];
    }
    api("/safety/surface", { axisX, axisY, metric, fixed: fixedOut, n }).then(
      (res) => {
        if (myReq !== reqRef.current) return; // stale response
        setSurface(res);
        setComputing(false);
      },
      (e) => {
        if (myReq !== reqRef.current) return;
        setSurfError(e.message);
        setComputing(false);
      }
    );
  }, [axisX, axisY, metric, n, fixed, heldFields]);

  useEffect(() => {
    if (!meta || !axisX || !axisY) return;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(compute, 220);
    return () => clearTimeout(debounceRef.current);
  }, [meta, axisX, axisY, metric, n, fixed, compute]);

  // ---- early states ----
  if (metaError) return html`<div class="view"><${Card} title="3D Safety Explorer"><${ErrorBox} error=${metaError} /><//></div>`;
  if (!meta) return html`<div class="view"><${Card} title="3D Safety Explorer"><${Loader} label="Loading safety model…" /><//></div>`;

  const axes = meta.axes || {};
  const metrics = meta.metrics || {};
  const axisKeys = Object.keys(axes);
  const metricKeys = Object.keys(metrics);
  const presets = meta.presets || [];

  const applyPreset = (p) => {
    if (p.axisX) setAxisX(p.axisX);
    if (p.axisY) setAxisY(p.axisY);
    if (p.metric) setMetric(p.metric);
    setFixed({});
  };

  const setHeld = (field, val) => setFixed((f) => ({ ...f, [field]: val }));
  const resetHeld = () => setFixed({});

  const heldValue = (f) => (fixed[f.field] != null ? fixed[f.field] : f.value);

  // ---- build the Plotly trace + layout from the surface result ----
  const mRange = surface?.metric?.range || metrics[metric]?.range || [0, 100];
  const cmin = mRange[0];
  const cmax = mRange[1];
  const mLabel = surface?.metric?.label || metrics[metric]?.label || metric;
  const mUnit = surface?.metric?.unit || metrics[metric]?.unit || "";
  const xLabel = surface?.axisX ? `${surface.axisX.label} (${surface.axisX.unit || "-"})` : "";
  const yLabel = surface?.axisY ? `${surface.axisY.label} (${surface.axisY.unit || "-"})` : "";
  const zTitle = mUnit ? `${mLabel} (${mUnit})` : mLabel;

  const colorbar = { title: { text: zTitle, side: "right" }, thickness: 14, len: 0.75, outlinewidth: 0, tickfont: { color: "#15233b" } };

  const valid = surface && Array.isArray(surface.x) && Array.isArray(surface.y) && Array.isArray(surface.z) && surface.z.length;

  const plotData = !valid ? [] : mode === "surface"
    ? [{
        type: "surface", x: surface.x, y: surface.y, z: surface.z,
        colorscale: SAFETY_COLORSCALE, cmin, cmax, colorbar,
        showscale: true, opacity: 0.98,
        contours: { z: { show: true, usecolormap: true, project: { z: true }, width: 1 } },
        lighting: { ambient: 0.72, diffuse: 0.62, specular: 0.18, roughness: 0.55 },
        hovertemplate: `${surface.axisX.label}: %{x:.2f}<br>${surface.axisY.label}: %{y:.2f}<br>${mLabel}: %{z:.2f}<extra></extra>`,
      }]
    : [{
        type: "heatmap", x: surface.x, y: surface.y, z: surface.z,
        colorscale: SAFETY_COLORSCALE, zmin: cmin, zmax: cmax, colorbar,
        hovertemplate: `${surface.axisX.label}: %{x:.2f}<br>${surface.axisY.label}: %{y:.2f}<br>${mLabel}: %{z:.2f}<extra></extra>`,
      }];

  const sceneAxis = (title) => ({
    title: { text: title, font: { color: "#15233b", size: 12 } },
    backgroundcolor: "rgba(255,255,255,0)", gridcolor: "rgba(15,23,42,0.12)", zerolinecolor: "rgba(15,23,42,0.20)",
    showbackground: false, tickfont: { color: "#475569", size: 10 },
  });

  const layout = mode === "surface"
    ? {
        margin: { l: 0, r: 0, t: 8, b: 0 },
        scene: {
          xaxis: sceneAxis(xLabel), yaxis: sceneAxis(yLabel),
          zaxis: { ...sceneAxis(zTitle), range: [cmin, cmax] },
          camera: CAMERA, aspectmode: "cube",
        },
      }
    : {
        margin: { l: 64, r: 18, t: 12, b: 52 },
        xaxis: { title: xLabel, gridcolor: "rgba(15,23,42,0.08)", zeroline: false },
        yaxis: { title: yLabel, gridcolor: "rgba(15,23,42,0.08)", zeroline: false },
      };

  const sameAxis = axisX && axisX === axisY;

  return html`<div class="view">
    <div class="callout"><span class="ico">💡</span><p>This view maps how <strong>two driving conditions combine</strong> to set road safety. Pick two factors for the floor of the 3D landscape, choose a safety score for the height, and watch where safety peaks or drops away. Drag to rotate, or switch to the flat heatmap view.</p></div>
    <div class="callout"><span class="ico">💰</span><p><strong>Safety is money.</strong> Every dip in this safety surface translates into more crashes, delay and lost mobility. The <strong>Scenario Analysis</strong> tab puts a dollar figure on it — a severe winter costs roughly <strong>$45M/season</strong> (2024 USD) with no prevention versus <strong>~$30M</strong> when winter operations are funded.</p></div>

    <div class="grid sidebar">
      <!-- ----- control column ----- -->
      <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
        <${Card} title="Safety presets" subtitle="One-click setups that recreate the car-following safety surfaces of Du et al.">
          <div class="btn-row">
            ${presets.length
              ? presets.map((p) => html`<button key=${p.id} class="btn secondary"
                  title=${`${axes[p.axisX]?.label || p.axisX} × ${axes[p.axisY]?.label || p.axisY} → ${metrics[p.metric]?.label || p.metric}`}
                  onClick=${() => applyPreset(p)}>${p.label}</button>`)
              : html`<${Empty}>No presets available.<//>`}
          </div>
        <//>

        <${Card} title="Surface controls" subtitle="Choose the two factors to vary across the floor">
          <div class="lever-group-title">Axis X</div>
          <select value=${axisX || ""} onChange=${(e) => setAxisX(e.target.value)} style=${{ width: "100%" }}>
            ${axisKeys.map((k) => html`<option key=${k} value=${k}>${axes[k].label}${axes[k].unit ? ` (${axes[k].unit})` : ""}</option>`)}
          </select>
          <div class="lever-group-title">Axis Y</div>
          <select value=${axisY || ""} onChange=${(e) => setAxisY(e.target.value)} style=${{ width: "100%" }}>
            ${axisKeys.map((k) => html`<option key=${k} value=${k}>${axes[k].label}${axes[k].unit ? ` (${axes[k].unit})` : ""}</option>`)}
          </select>
          ${sameAxis && html`<p class="tiny" style=${{ color: "#e11d48", marginTop: 8 }}>Pick two different factors to see a meaningful landscape.</p>`}

          <div class="lever-group-title">Safety score (the height)</div>
          <${Segmented} value=${metric} onChange=${setMetric}
            options=${metricKeys.map((k) => ({ value: k, label: metrics[k].label, title: metrics[k].unit || "" }))} />

          <div class="lever-group-title">Detail (grid resolution)</div>
          <div style=${{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <${Segmented} value=${n} onChange=${setN} options=${N_OPTIONS} />
            <span class="tiny muted">${n}×${n} = ${fmt(n * n, 0)} runs</span>
          </div>
        <//>

        <${Card} title="Held steady"
          subtitle="Everything else stays fixed while the two axes vary"
          right=${html`<button class="btn ghost" onClick=${resetHeld}>Reset</button>`}>
          ${heldFields.length === 0
            ? html`<${Empty}>All baseline factors are on an axis.<//>`
            : heldFields.map((f) => {
                const v = heldValue(f);
                const hasRange = isFinite(f.min) && isFinite(f.max) && f.max > f.min;
                const step = hasRange ? (f.max - f.min) / 100 : Math.max(1e-6, Math.abs(f.value || 1) / 100);
                const min = hasRange ? f.min : (f.value != null ? f.value * 0.25 : 0);
                const max = hasRange ? f.max : (f.value != null ? f.value * 1.75 : 1);
                const overridden = fixed[f.field] != null;
                return html`<label key=${f.field} class="lever">
                  <div class="lever-top">
                    <span class="lever-label" title=${f.field}>${f.label}</span>
                    <span class="lever-val">${fmt(v, 2)} <span class="lever-unit">${f.unit || ""}</span></span>
                  </div>
                  <input type="range" min=${min} max=${max} step=${step} value=${v}
                    onInput=${(e) => setHeld(f.field, parseFloat(e.target.value))} />
                  <div class="lever-scale">
                    <span>${fmt(min, 1)}</span>
                    <span class=${cx(overridden && "lever-val")} style=${{ fontSize: 10 }}>${overridden ? "held" : "baseline"}</span>
                    <span>${fmt(max, 1)}</span>
                  </div>
                </label>`;
              })}
        <//>
      </div>

      <!-- ----- surface column ----- -->
      <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
        <${Card}
          title=${`Safety landscape — ${mLabel}`}
          subtitle="Mirrors Du (2026) Fig.7: a dome in TTC × TH (time-to-collision × headway) where safety peaks at a balanced following gap, and a cliff in TTSe where safety drops off sharply once the road-surface state crosses its threshold."
          right=${html`<div style=${{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            ${computing && html`<span class="tiny muted"><span class="spinner" style=${{ width: 13, height: 13, borderWidth: 2, display: "inline-block", verticalAlign: "middle" }}></span> computing…</span>`}
            <${Segmented} value=${mode} onChange=${setMode}
              options=${[{ value: "surface", label: "3D surface" }, { value: "heatmap", label: "2D heatmap" }]} />
          </div>`}>
          ${surfError && html`<${ErrorBox} error=${surfError} />`}
          <div style=${{ position: "relative", height: 520 }}>
            ${!valid && !surfError
              ? html`<div style=${{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}><${Loader} label="Computing safety surface…" /></div>`
              : valid && html`<${Plot} data=${plotData} layout=${layout} style=${{ width: "100%", height: "100%" }} />`}
            ${valid && computing && html`<div style=${{ position: "absolute", top: 10, left: 10 }}><${Loader} label="" /></div>`}
          </div>

          ${valid && html`<div class="legend" style=${{ marginTop: 12 }}>
            <span class="chip"><span class="dot" style=${{ background: "#16a34a" }}></span> high ${mLabel} (safer)</span>
            <span class="chip"><span class="dot" style=${{ background: "#facc15" }}></span> mid</span>
            <span class="chip"><span class="dot" style=${{ background: "#e11d48" }}></span> low (riskier)</span>
            <span class="topbar-spacer" style=${{ flex: 1 }}></span>
            <${Badge}>X · ${surface.axisX.label}<//>
            <${Badge}>Y · ${surface.axisY.label}<//>
            <${Badge} color="#0284c7">${mLabel}${mUnit ? ` · ${mUnit}` : ""}<//>
          </div>`}

          ${valid && html`<div class="stat-row" style=${{ marginTop: 12 }}>
            ${surfaceStats(surface).map((s) => html`<div key=${s.label} class="stat">
              <div class="stat-value" style=${{ fontSize: 20, color: s.color || null }}>${s.value}<span class="stat-unit"> ${s.unit || ""}</span></div>
              <div class="stat-label">${s.label}</div>
            </div>`)}
          </div>`}

          <p class="sub" style=${{ marginTop: 12 }}>
            Each point on the landscape is a separate steady-state run of the safety model: the two chosen factors are
            swept across their ranges while every other factor is held at the value shown on the left. ${n}×${n} grid.
            Drag to rotate (3D) or hover for exact values. Colour uses the shared safety scale (red = critical → green = safe).
          </p>
        <//>
      </div>
    </div>
  </div>`;
}

// summary stats over the z grid (peak / trough / mean)
function surfaceStats(surface) {
  const z = surface.z || [];
  let min = Infinity, max = -Infinity, sum = 0, cnt = 0;
  for (const row of z) {
    if (!Array.isArray(row)) continue;
    for (const v of row) {
      if (v == null || !isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v; cnt++;
    }
  }
  if (!cnt) return [];
  const mean = sum / cnt;
  return [
    { label: "Peak", value: fmt(max, 1), unit: surface.metric?.unit || "", color: "#16a34a" },
    { label: "Trough", value: fmt(min, 1), unit: surface.metric?.unit || "", color: "#e11d48" },
    { label: "Mean", value: fmt(mean, 1), unit: surface.metric?.unit || "", color: "#0284c7" },
    { label: "Spread", value: fmt(max - min, 1), unit: surface.metric?.unit || "" },
  ];
}
