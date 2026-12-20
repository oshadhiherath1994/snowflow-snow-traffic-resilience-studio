// StockFlowDiagram.mjs — clean, full-width System-Dynamics model view on a white canvas.
// Layout rules that prevent the earlier overlaps:
//   • 3 columns × 2 rows of titled submodel SECTIONS that fill the full width.
//   • Flows are drawn HORIZONTALLY — source/sink clouds sit to the LEFT/RIGHT of a stock,
//     never above it, so they can never collide with a section title bar.
//   • Stocks sit in a top band; auxiliaries fill a tidy grid below; nothing overlaps.
//   • Every node (stock, auxiliary, flow valve) is draggable; scroll to zoom, drag bg to pan.
import { html, useState, useRef, useEffect, useMemo, d3, useFetch, api, fmt, cx } from "../lib/core.mjs";
import { Card, Loader, ErrorBox, Badge, Segmented, Empty } from "../lib/shared.mjs";

// ---- geometry constants ----
// Vertical sizing bumped ~15% so sections aren't stubby (STOCK_H, *_CELL_H, PADTOP);
// widths/gutters left intact so the 3-column full-width layout and cloud spacing are unchanged.
const MARGIN = 24, GUT = 24, SW = 600, TITLE = 40, PADX = 16, PADTOP = 16;
const STOCK_W = 150, STOCK_H = 53, STOCK_CELL_H = 104, STOCKS_PER_ROW = 1;
const AUX_W = 178, AUX_H = 42, AUX_COLS = 3, AUX_CELL_H = 58;
const COLS = 3;
const STOCK_CELL_W = (SW - 2 * PADX) / STOCKS_PER_ROW;
const AUX_CELL_W = (SW - 2 * PADX) / AUX_COLS;

// fixed submodel order -> grid cells (col = i%3, row = i/3)
const GRID_ORDER = ["climate_weather", "road_surface", "traffic_exposure", "accident_risk_safety", "prevention_logistics", "economic_consequence"];

function refsId(eq, id) {
  if (!eq) return false;
  return new RegExp("(^|[^A-Za-z0-9_])" + id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^A-Za-z0-9_])").test(eq);
}
function cloudPath(cx0, cy0) {
  return `M${cx0 - 20},${cy0 + 6} a11,11 0 0 1 2,-20 a13,13 0 0 1 22,-6 a12,12 0 0 1 18,8 a10,10 0 0 1 -2,19 z`;
}

// deterministic layout: sections in a 3×2 grid; stocks top band (horizontal flows), aux grid below.
function buildLayout(data) {
  const subById = Object.fromEntries(data.submodels.map((s) => [s.id, s]));
  const order = GRID_ORDER.filter((id) => subById[id]);
  const stocksBy = {}, auxBy = {};
  for (const id of order) { stocksBy[id] = []; auxBy[id] = []; }
  for (const s of data.stocks) (stocksBy[s.group] ||= []).push(s);
  for (const a of data.auxiliaries) (auxBy[a.group] ||= []).push(a);

  const flowById = Object.fromEntries(data.flows.map((f) => [f.id, f]));

  const meta = order.map((id) => {
    const nStock = (stocksBy[id] || []).length, nAux = (auxBy[id] || []).length;
    const stockRows = Math.ceil(nStock / STOCKS_PER_ROW);
    const auxRows = Math.ceil(nAux / AUX_COLS);
    const h = TITLE + PADTOP + stockRows * STOCK_CELL_H + (stockRows ? 6 : 0) + auxRows * AUX_CELL_H + PADTOP;
    return { id, h, stockRows, auxRows };
  });
  const metaById = Object.fromEntries(meta.map((m) => [m.id, m]));
  const rowH = [0, 0];
  meta.forEach((m, i) => { const r = Math.floor(i / COLS); rowH[r] = Math.max(rowH[r], m.h); });

  const sections = [], stockNodes = {}, auxNodes = {}, flowGlyphs = [];
  order.forEach((id, i) => {
    const col = i % COLS, row = Math.floor(i / COLS);
    const sx = MARGIN + col * (SW + GUT);
    const sy = MARGIN + (row === 0 ? 0 : rowH[0] + GUT);
    const sec = subById[id];
    sections.push({ id, label: sec.label, color: sec.color, x: sx, y: sy, w: SW, h: rowH[row] });

    const by = sy + TITLE + PADTOP;
    // stocks (top band) with horizontal in/out flows
    (stocksBy[id] || []).forEach((s, k) => {
      const r = Math.floor(k / STOCKS_PER_ROW), c = k % STOCKS_PER_ROW;
      const cellX = sx + PADX + c * STOCK_CELL_W, cellY = by + r * STOCK_CELL_H;
      const x = cellX + STOCK_CELL_W / 2, y = cellY + STOCK_H / 2 + 12;
      stockNodes[s.id] = { id: s.id, kind: "stock", ref: s, color: sec.color, x, y, w: STOCK_W, h: STOCK_H };
      // inflow (cloud -> valve -> stock left)
      (s.inflows || []).slice(0, 1).forEach((fid) => {
        const f = flowById[fid]; if (!f) return;
        const vx = x - STOCK_W / 2 - 26, vy = y, cx0 = vx - 38;
        flowGlyphs.push({ id: fid, ref: f, color: sec.color, kind: "in", stock: s.id, vx, vy, cloud: { x: cx0, y: vy }, a: { x: cx0 + 14, y: vy }, b: { x: x - STOCK_W / 2, y } });
      });
      // outflow (stock right -> valve -> cloud)
      (s.outflows || []).slice(0, 1).forEach((fid) => {
        const f = flowById[fid]; if (!f) return;
        const vx = x + STOCK_W / 2 + 26, vy = y, cx0 = vx + 38;
        flowGlyphs.push({ id: fid, ref: f, color: sec.color, kind: "out", stock: s.id, vx, vy, cloud: { x: cx0, y: vy }, a: { x: x + STOCK_W / 2, y }, b: { x: cx0 - 14, y: vy } });
      });
    });
    // auxiliaries grid below
    const auxTop = by + metaById[id].stockRows * STOCK_CELL_H + (metaById[id].stockRows ? 6 : 0);
    (auxBy[id] || []).forEach((a, k) => {
      const r = Math.floor(k / AUX_COLS), c = k % AUX_COLS;
      const x = sx + PADX + c * AUX_CELL_W + AUX_CELL_W / 2, y = auxTop + r * AUX_CELL_H + AUX_H / 2;
      auxNodes[a.id] = { id: a.id, kind: "aux", ref: a, color: sec.color, x, y, w: AUX_W, h: AUX_H };
    });
  });

  const W = MARGIN * 2 + COLS * SW + (COLS - 1) * GUT;
  const H = MARGIN * 2 + rowH[0] + GUT + rowH[1];
  return { sections, stockNodes, auxNodes, flowGlyphs, W, H };
}

export function StockFlowDiagram() {
  const { data, error, loading } = useFetch("/graphs/stock-flow");
  const cites = useFetch("/citations");
  const [values, setValues] = useState({});       // id -> baseline final value
  const [pos, setPos] = useState({});              // id -> {x,y} drag overrides
  const [filter, setFilter] = useState("all");
  const [sel, setSel] = useState(null);
  const [hover, setHover] = useState(null);
  const [transform, setTransform] = useState(d3.zoomIdentity);
  const svgRef = useRef(null);
  const dragRef = useRef(null);

  // baseline run for node values
  useEffect(() => {
    api("/simulate", { scenario: {} }).then((r) => {
      const v = {};
      for (const k of Object.keys(r.series || {})) { const arr = r.series[k]; v[k] = arr && arr.length ? arr[arr.length - 1] : null; }
      setValues(v);
    }).catch(() => {});
  }, []);

  const layout = useMemo(() => (data ? buildLayout(data) : null), [data]);

  // ALL dependency links, built once: for every flow & auxiliary, find which variable ids
  // appear in its equation (refsId) and record a source->target pair. Endpoints are resolved
  // to (possibly dragged) positions at render time via at(). target: flow -> its valve point,
  // aux/stock -> its node centre. We store target kind so render can pick the right point.
  const linkPairs = useMemo(() => {
    if (!layout || !data) return [];
    const ids = new Set([
      ...data.stocks.map((s) => s.id),
      ...data.auxiliaries.map((a) => a.id),
      ...data.flows.map((f) => f.id),
    ]);
    const out = [];
    const addTargets = (item, targetKind) => {
      if (!item.eq) return;
      for (const src of ids) {
        if (src === item.id) continue;
        if (refsId(item.eq, src)) out.push({ src, tgt: item.id, targetKind });
      }
    };
    for (const f of data.flows) addTargets(f, "flow");
    for (const a of data.auxiliaries) addTargets(a, "aux");
    return out;
  }, [layout, data]);

  // zoom / pan
  useEffect(() => {
    if (!svgRef.current || !layout) return;
    const zoom = d3.zoom().scaleExtent([0.3, 2.5]).filter((e) => !e.target.closest(".sf-node")).on("zoom", (e) => setTransform(e.transform));
    const sel0 = d3.select(svgRef.current); sel0.call(zoom);
    return () => sel0.on(".zoom", null);
  }, [layout]);

  if (loading) return html`<${Card} title="Stock-and-Flow Diagram"><${Loader} /><//>`;
  if (error) return html`<${Card} title="Stock-and-Flow Diagram"><${ErrorBox} error=${error} /><//>`;
  if (!layout) return null;

  const { sections, stockNodes, auxNodes, flowGlyphs, W, H } = layout;
  const allNodes = { ...stockNodes, ...auxNodes };
  const at = (id) => { const p = pos[id]; const n = allNodes[id]; return p ? { ...n, x: p.x, y: p.y } : n; };
  const flowGlyphById = Object.fromEntries(flowGlyphs.map((g) => [g.id, g]));
  // resolve a link endpoint id to a point that follows dragged positions
  function pointOf(id, kind) {
    if (kind === "flow") {
      const g = flowGlyphById[id];
      if (g) { const st = at(g.stock); const vx = g.kind === "in" ? st.x - STOCK_W / 2 - 16 : st.x + STOCK_W / 2 + 16; return { x: vx, y: st.y }; }
    }
    const n = at(id);
    return n ? { x: n.x, y: n.y } : null;
  }
  const colorOf = (id) => (allNodes[id]?.color || flowGlyphById[id]?.color || "#94a3b8");
  const visibleGroup = (g) => filter === "all" || filter === g;
  const refList = cites.data?.references || [];
  const refMap = Object.fromEntries(refList.map((r) => [r.key, r]));
  const provBy = {}; for (const p of (cites.data?.provenance || [])) provBy[p.target] = p;
  const valOf = (id) => (values[id] == null ? "" : fmt(values[id], 2));

  // drag
  function clientToSvg(e) {
    const r = svgRef.current.getBoundingClientRect();
    const sx = (e.clientX - r.left) / r.width * W, sy = (e.clientY - r.top) / r.height * H;
    return { x: (sx - transform.x) / transform.k, y: (sy - transform.y) / transform.k };
  }
  function startDrag(e, id) {
    e.stopPropagation();
    const p = at(id), pt = clientToSvg(e);
    dragRef.current = { id, ox: p.x - pt.x, oy: p.y - pt.y };
    window.addEventListener("pointermove", onDrag); window.addEventListener("pointerup", endDrag);
  }
  function onDrag(e) { const d = dragRef.current; if (!d) return; const pt = clientToSvg(e); setPos((p) => ({ ...p, [d.id]: { x: pt.x + d.ox, y: pt.y + d.oy } })); }
  function endDrag() { dragRef.current = null; window.removeEventListener("pointermove", onDrag); window.removeEventListener("pointerup", endDrag); }

  // Resolve every link's endpoints to current (dragged) positions. Links that touch the
  // hovered node are flagged so the render can brighten them in the source node's colour.
  const links = linkPairs.map((lp, i) => {
    const p1 = pointOf(lp.src, "node"), p2 = pointOf(lp.tgt, lp.targetKind);
    if (!p1 || !p2) return null;
    const touch = hover && (lp.src === hover || lp.tgt === hover);
    return { i, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, touch, color: colorOf(lp.src) };
  }).filter(Boolean);
  const anyHoverLink = hover ? links.some((l) => l.touch) : false;

  const selRef = sel ? (allNodes[sel]?.ref || (data.flows.find((f) => f.id === sel))) : null;
  const selKind = sel ? (stockNodes[sel] ? "stock" : auxNodes[sel] ? "auxiliary" : "flow") : null;
  const selProv = sel ? provBy[sel] : null;
  // Stocks carry no equation string in the spec (they integrate their flows); derive one so
  // every element reveals an equation when clicked.
  const flowLabelOf = (fid) => { const f = data.flows.find((x) => x.id === fid); return f ? f.label : fid; };
  const stockEquation = (ref) => {
    const terms = [...(ref.inflows || []).map((fid) => "+ " + flowLabelOf(fid)), ...(ref.outflows || []).map((fid) => "− " + flowLabelOf(fid))];
    return `d(${ref.label})/dt =\n    ${terms.length ? terms.join("\n    ") : "(integrates its flows)"}`;
  };
  const eqText = selRef ? (selRef.eq || (selKind === "stock" ? stockEquation(selRef) : null)) : null;
  const shortCite = (r) => `${(r.authors || "").split(";")[0].split(",")[0].trim()} ${r.year}`;

  function StockBox(n) {
    const p = at(n.id), on = visibleGroup(n.ref.group);
    return html`<g key=${n.id} class="sf-node" transform=${`translate(${p.x},${p.y})`} style=${{ cursor: "grab", opacity: on ? 1 : 0.12 }}
        onPointerDown=${(e) => startDrag(e, n.id)} onMouseEnter=${() => setHover(n.id)} onMouseLeave=${() => setHover(null)} onClick=${() => setSel(n.id)}>
      <rect x=${-STOCK_W / 2} y=${-STOCK_H / 2} width=${STOCK_W} height=${STOCK_H} rx="7" fill=${n.color} stroke="#fff" stroke-width="2" />
      <text x="0" y="-3" text-anchor="middle" class="sf2-stock-label">${trim(n.ref.label, 22)}</text>
      <text x="0" y="13" text-anchor="middle" class="sf2-stock-value">${valOf(n.id)} ${trim(n.ref.unit || "", 16)}</text>
    </g>`;
  }
  function AuxPill(n) {
    const p = at(n.id), on = visibleGroup(n.ref.group);
    return html`<g key=${n.id} class="sf-node" transform=${`translate(${p.x},${p.y})`} style=${{ cursor: "grab", opacity: on ? 1 : 0.12 }}
        onPointerDown=${(e) => startDrag(e, n.id)} onMouseEnter=${() => setHover(n.id)} onMouseLeave=${() => setHover(null)} onClick=${() => setSel(n.id)}>
      <rect x=${-AUX_W / 2} y=${-AUX_H / 2} width=${AUX_W} height=${AUX_H} rx="14" fill="#fff" stroke=${n.color} stroke-width="1.4" stroke-dasharray="4 3" />
      <text x="0" y="-3" text-anchor="middle" style=${{ fontSize: 10.5, fontWeight: 600, fill: "#334155" }}>${trim(n.ref.label, 24)}</text>
      <text x="0" y="11" text-anchor="middle" style=${{ fontSize: 9.5, fill: "#64748b" }}>${valOf(n.id)} ${trim(n.ref.unit || "", 14)}</text>
    </g>`;
  }

  return html`<div class="grid sidebar">
    <${Card} title="Map" subtitle="filter & inspect">
      <div class="callout" style=${{ marginBottom: 12 }}><span class="ico">🪣</span><p>Solid boxes are <strong>stocks</strong> (things that accumulate), valves on the pipes are <strong>flows</strong> (rates), and dashed pills are <strong>helper variables</strong>. Drag anything; scroll to zoom; click a node to read its equation & sources.</p></div>
      <div class="lever-group-title">Focus a submodel</div>
      <${Segmented} value=${filter} onChange=${setFilter} options=${[{ value: "all", label: "All" }, ...sections.map((s) => ({ value: s.id, label: s.label.split(" ")[0] }))]} />
      <hr style=${{ borderColor: "var(--line)", margin: "14px 0" }} />
      <div class="lever-group-title">Notation</div>
      <div class="legend" style=${{ flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
        <span class="chip"><span style=${{ width: 20, height: 13, borderRadius: 3, background: "#0ea5e9", display: "inline-block" }}></span> Stock (box, with value)</span>
        <span class="chip"><span style=${{ fontSize: 14 }}>⧓</span> Flow (valve on a pipe)</span>
        <span class="chip"><span style=${{ width: 18, height: 13, borderRadius: 7, background: "#fff", border: "1.4px dashed #94a3b8", display: "inline-block" }}></span> Helper variable</span>
        <span class="chip"><span style=${{ fontSize: 13 }}>☁</span> Cloud (outside source / sink)</span>
        <span class="chip"><span style=${{ width: 20, borderTop: "2px dashed #6366f1", display: "inline-block" }}></span> Connection (which variable feeds which)</span>
      </div>
      <hr style=${{ borderColor: "var(--line)", margin: "14px 0" }} />
      ${selRef ? html`<div>
        <div class="legend" style=${{ marginBottom: 8 }}><${Badge} color=${allNodes[sel]?.color || "#64748b"}>${selKind}<//></div>
        <h3 style=${{ fontSize: 14 }}>${selRef.label}</h3>
        <p class="sub" style=${{ marginTop: 2 }}>${selRef.unit ? `unit: ${selRef.unit}` : "dimensionless"} · baseline ${valOf(sel)}</p>
        ${eqText && html`<div style=${{ marginTop: 8 }}><div class="lever-group-title">Equation</div>
          <code translate="no" class="notranslate" style=${{ display: "block", whiteSpace: "pre-wrap", lineHeight: 1.5, padding: "8px 10px" }}>${eqText}</code></div>`}
        <div style=${{ marginTop: 8 }}><div class="lever-group-title">Source</div>
          ${selProv ? html`<div><div class="pill-list" style=${{ marginBottom: 4 }}>${(selProv.refs || []).map((k) => refMap[k]).filter(Boolean).map((r) => html`<a key=${r.key} class="badge" style=${{ textDecoration: "none" }} href=${r.url} target="_blank" rel="noreferrer">${shortCite(r)}</a>`)}${selProv.data && html`<${Badge} color="#16a34a">dataset<//>`}</div>
            <p class="prose tiny muted" style=${{ margin: 0 }}>${selProv.note}</p></div>`
          : html`<p class="prose tiny muted" style=${{ margin: 0 }}>Declared in the released model specification (<code translate="no">model/spec/model-spec.json</code>) and the parameter table; a structural relation with no single external literature citation.</p>`}
        </div>
        <button class="btn ghost" style=${{ marginTop: 12 }} onClick=${() => setSel(null)}>Clear</button>
      </div>` : html`<${Empty}>Click a stock, valve or helper variable to inspect it.<//>`}
    <//>

    <${Card} title="Stock-and-Flow Diagram"
      subtitle="Full structure with every connection shown (dashed = which variable feeds which) · hover a node to highlight its links"
      right=${html`<button class="btn ghost" onClick=${() => { setPos({}); setTransform(d3.zoomIdentity); }}>Reset layout</button>`}>
      <div class="diagram-wrap" style=${{ height: "auto", maxHeight: "82vh", background: "#fbfdff", overflow: "auto" }}>
        <svg ref=${svgRef} viewBox=${`0 0 ${W} ${H}`} style=${{ width: "100%", height: "auto", display: "block" }}>
          <defs>
            <marker id="sfArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#94a3b8" /></marker>
            <marker id="sfLink" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9" fill="none" stroke="context-stroke" stroke-width="1.6" /></marker>
          </defs>
          <g transform=${`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
            ${sections.map((s) => html`<g key=${s.id} opacity=${visibleGroup(s.id) ? 1 : 0.25}>
              <rect x=${s.x} y=${s.y} width=${s.w} height=${s.h} rx="12" class="sf2-section" />
              <rect x=${s.x} y=${s.y} width=${s.w} height=${TITLE} rx="12" fill=${s.color} opacity="0.12" />
              <rect x=${s.x} y=${s.y + TITLE - 3} width=${s.w} height="3" fill=${s.color} />
              <text x=${s.x + 16} y=${s.y + 25} class="sf2-section-title" fill=${s.color}>${s.label}</text>
            </g>`)}

            ${links.map((l) => {
              const bright = l.touch;
              // all connections are always drawn and clearly visible (source-coloured, dashed);
              // hovering a node brightens its links and dims the rest so you can still trace them.
              const opacity = bright ? 0.95 : anyHoverLink ? 0.12 : 0.5;
              return html`<line key=${"lnk" + l.i} x1=${l.x1} y1=${l.y1} x2=${l.x2} y2=${l.y2}
                stroke=${l.color} stroke-width=${bright ? 1.9 : 1.1} stroke-dasharray="4 3"
                opacity=${opacity} marker-end=${bright ? "url(#sfLink)" : ""} style=${{ pointerEvents: "none" }} />`;
            })}

            ${flowGlyphs.map((f, i) => {
              const st = at(f.stock);
              // recompute endpoints relative to the (possibly dragged) stock
              const inFlow = f.kind === "in";
              const vx = inFlow ? st.x - STOCK_W / 2 - 16 : st.x + STOCK_W / 2 + 16, vy = st.y;
              const cx0 = inFlow ? vx - 26 : vx + 26;
              const a = inFlow ? { x: cx0 + 14, y: vy } : { x: st.x + STOCK_W / 2, y: st.y };
              const b = inFlow ? { x: st.x - STOCK_W / 2, y: st.y } : { x: cx0 - 14, y: vy };
              const on = visibleGroup(f.ref.group);
              return html`<g key=${"f" + i} opacity=${on ? 1 : 0.12}>
                <path d=${cloudPath(cx0, vy)} fill="#fff" stroke="#cbd5e1" stroke-width="1.2" />
                <line x1=${a.x} y1=${a.y} x2=${b.x} y2=${b.y} stroke=${f.color} stroke-width="2.4" marker-end="url(#sfArrow)" />
                <g class="sf-node" transform=${`translate(${vx},${vy})`} style=${{ cursor: "pointer" }} onClick=${() => setSel(f.id)} onMouseEnter=${() => setHover(f.id)} onMouseLeave=${() => setHover(null)}>
                  <path d="M-7,-7 L0,0 L-7,7 Z M7,-7 L0,0 L7,7 Z" fill=${f.color} stroke="#fff" stroke-width="0.8" />
                </g>
                <text x=${vx} y=${vy + 20} text-anchor="middle" style=${{ fontSize: 9, fill: "#64748b", pointerEvents: "none" }}>${trim(f.ref.label, 16)}</text>
              </g>`;
            })}

            ${Object.values(auxNodes).map(AuxPill)}
            ${Object.values(stockNodes).map(StockBox)}
          </g>
        </svg>
      </div>
      <p class="sub" style=${{ marginTop: 8 }}>VMT, transport emissions and population are kept in the simulation but omitted here to keep the picture focused on the winter-road system. Drag nodes to rearrange; hover a variable to trace what it feeds.</p>
    <//>
  </div>`;
}

function trim(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; }
