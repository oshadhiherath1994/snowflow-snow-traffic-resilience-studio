// CausalLoopDiagram.mjs — interactive CLD: draggable nodes, polarity-coloured
// curved edges (blue +, red -), feedback-loop highlighting, hover focus, zoom/pan.
// Positions are RE-COMPUTED here: each submodel is a clean cluster placed around a
// big ring, with its nodes fanned on a local arc so chips never overlap.
import { html, useState, useRef, useEffect, useMemo, d3, useFetch, POLARITY, cx } from "../lib/core.mjs";
import { Card, Loader, ErrorBox, Badge, Segmented } from "../lib/shared.mjs";

// approximate rendered chip width for a label (matches the rect sizing below)
function chipWidth(label) {
  return Math.max(86, (label ? label.length : 4) * 8.2 + 30);
}
const CHIP_H = 38;

// Lay submodels out around a large ring; within each submodel fan its nodes on a
// local arc whose radius grows with node count so chips stay well separated.
function computeLayout(nodes, submodels) {
  const order = submodels.map((s) => s.id);
  const groups = new Map(order.map((id) => [id, []]));
  for (const n of nodes) {
    if (!groups.has(n.submodel)) groups.set(n.submodel, []);
    groups.get(n.submodel).push(n);
  }
  const groupIds = [...groups.keys()];
  const G = groupIds.length || 1;

  // ring of submodel cluster centres
  const ringR = 560;
  const cx0 = 700, cy0 = 560;

  const out = {};
  groupIds.forEach((gid, gi) => {
    const members = groups.get(gid);
    const m = members.length || 1;
    const ga = (gi / G) * Math.PI * 2 - Math.PI / 2; // start at top
    const gcx = cx0 + ringR * Math.cos(ga);
    const gcy = cy0 + ringR * Math.sin(ga);

    if (m === 1) {
      out[members[0].id] = { x: gcx, y: gcy };
      return;
    }
    // local cluster radius scales with member count to avoid intra-cluster overlap
    const localR = Math.max(120, 34 * m);
    // orient the local fan so it opens away from the ring centre (outward),
    // spreading members across a generous arc.
    const spread = Math.min(Math.PI * 1.5, 0.55 * m + 1.1);
    const baseA = ga; // outward direction
    members.forEach((n, i) => {
      const t = m === 1 ? 0 : i / (m - 1) - 0.5; // -0.5..0.5
      const a = baseA + t * spread;
      out[n.id] = { x: gcx + localR * Math.cos(a), y: gcy + localR * Math.sin(a) };
    });
  });

  // gentle overlap-relaxation pass: push apart any two chips whose boxes collide
  const ids = Object.keys(out);
  const halfW = {}, halfH = CHIP_H / 2 + 10;
  for (const n of nodes) halfW[n.id] = chipWidth(n.label) / 2 + 14;
  for (let iter = 0; iter < 220; iter++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const A = out[ids[i]], B = out[ids[j]];
        const dx = B.x - A.x, dy = B.y - A.y;
        const minX = halfW[ids[i]] + halfW[ids[j]];
        const minY = halfH * 2;
        const ox = minX - Math.abs(dx);
        const oy = minY - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          // resolve along the cheaper axis
          if (ox < oy) {
            const push = (ox / 2 + 0.5) * (dx < 0 ? -1 : 1);
            A.x -= push; B.x += push;
          } else {
            const push = (oy / 2 + 0.5) * (dy < 0 ? -1 : 1);
            A.y -= push; B.y += push;
          }
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  return out;
}

// curved path between two points, ends shortened so the arrowhead clears the node chip
function edgePath(a, b, curve) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist, uy = dy / dist;
  const trimA = 34, trimB = 38;
  const ax = a.x + ux * trimA, ay = a.y + uy * trimA;
  const bx = b.x - ux * trimB, by = b.y - uy * trimB;
  // perpendicular offset for the control point (the curve's bow)
  const mx = (ax + bx) / 2 - uy * dist * curve;
  const my = (ay + by) / 2 + ux * dist * curve;
  // glyph position: on the curve at ~62% and nudged off the chord so it never sits on a node
  const t = 0.62;
  const qx = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * mx + t * t * bx;
  const qy = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * my + t * t * by;
  const gx = qx - uy * 11;
  const gy = qy + ux * 11;
  return { d: `M${ax},${ay} Q${mx},${my} ${bx},${by}`, gx, gy };
}

export function CausalLoopDiagram() {
  const { data, error, loading } = useFetch("/graphs/cld");
  const [pos, setPos] = useState(null);
  const [hover, setHover] = useState(null);
  const [loopId, setLoopId] = useState(null);
  const svgRef = useRef(null);
  const gRef = useRef(null);
  const [transform, setTransform] = useState(d3.zoomIdentity);
  const dragRef = useRef(null);

  // freshly computed, well-spaced layout (memoised on the data)
  const layout = useMemo(() => {
    if (!data) return null;
    return computeLayout(data.nodes, data.submodels || []);
  }, [data]);

  // view box that tightly fits the computed layout with padding, filling the width
  const view = useMemo(() => {
    if (!data || !layout) return { x: 0, y: 0, w: 1240, h: 880 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of data.nodes) {
      const p = layout[n.id]; if (!p) continue;
      const hw = chipWidth(n.label) / 2;
      minX = Math.min(minX, p.x - hw); maxX = Math.max(maxX, p.x + hw);
      minY = Math.min(minY, p.y - CHIP_H / 2); maxY = Math.max(maxY, p.y + CHIP_H / 2);
    }
    const pad = 70;
    if (!isFinite(minX)) return { x: 0, y: 0, w: 1240, h: 880 };
    return { x: minX - pad, y: minY - pad, w: (maxX - minX) + pad * 2, h: (maxY - minY) + pad * 2 };
  }, [data, layout]);

  useEffect(() => {
    if (layout) setPos(Object.fromEntries(Object.entries(layout).map(([id, p]) => [id, { x: p.x, y: p.y }])));
  }, [layout]);

  // zoom / pan
  useEffect(() => {
    if (!svgRef.current) return;
    const zoom = d3.zoom().scaleExtent([0.4, 3]).filter((e) => !e.target.closest(".cld-node"))
      .on("zoom", (e) => setTransform(e.transform));
    const sel = d3.select(svgRef.current);
    sel.call(zoom);
    return () => sel.on(".zoom", null);
  }, [data]);

  const loops = data?.loops || [];
  const activeLoop = loops.find((l) => l.id === loopId);
  const loopNodes = useMemo(() => new Set(activeLoop ? activeLoop.nodes : []), [activeLoop]);
  // ordered consecutive pairs of the loop, so we can highlight only the loop's own edges
  const loopPairs = useMemo(() => {
    const s = new Set();
    if (activeLoop && activeLoop.nodes.length > 1) {
      const ns = activeLoop.nodes;
      for (let i = 0; i < ns.length; i++) {
        const a = ns[i], b = ns[(i + 1) % ns.length];
        s.add(a + "->" + b); s.add(b + "->" + a);
      }
    }
    return s;
  }, [activeLoop]);

  if (loading) return html`<div class="view"><${Card} title="Causal Loop Diagram"><${Loader} /><//></div>`;
  if (error) return html`<div class="view"><${Card} title="Causal Loop Diagram"><${ErrorBox} error=${error} /><//></div>`;
  if (!pos || !data) return null;

  const { nodes, edges, submodels } = data;
  const nodeById = Object.fromEntries(nodes.map((n) => [n.id, n]));

  function clientToSvg(e) {
    const svg = svgRef.current;
    const rect = svg.getBoundingClientRect();
    const sx = view.x + (e.clientX - rect.left) / rect.width * view.w;
    const sy = view.y + (e.clientY - rect.top) / rect.height * view.h;
    return { x: (sx - transform.x) / transform.k, y: (sy - transform.y) / transform.k };
  }
  function onDrag(e) {
    const d = dragRef.current; if (!d) return;
    const pt = clientToSvg(e);
    setPos((p) => ({ ...p, [d.id]: { x: pt.x + d.offX, y: pt.y + d.offY } }));
  }
  function endDrag() {
    dragRef.current = null;
    window.removeEventListener("pointermove", onDrag);
    window.removeEventListener("pointerup", endDrag);
  }
  function startDrag(e, id) {
    e.stopPropagation();
    const pt = clientToSvg(e);
    dragRef.current = { id, offX: pos[id].x - pt.x, offY: pos[id].y - pt.y };
    window.addEventListener("pointermove", onDrag);
    window.addEventListener("pointerup", endDrag);
  }
  function resetLayout() {
    if (layout) setPos(Object.fromEntries(Object.entries(layout).map(([id, p]) => [id, { x: p.x, y: p.y }])));
    setTransform(d3.zoomIdentity);
    if (svgRef.current) d3.select(svgRef.current).call(d3.zoom().transform, d3.zoomIdentity);
  }

  const isFocused = (id) => hover === id || (hover && edges.some((e) => (e.from === hover && e.to === id) || (e.to === hover && e.from === id)));
  const edgeActive = (e) => {
    if (activeLoop) return loopPairs.has(e.from + "->" + e.to);
    if (hover) return e.from === hover || e.to === hover;
    return false;
  };
  const anyHL = !!hover || !!activeLoop;
  const loopColor = activeLoop ? (activeLoop.type === "reinforcing" ? "#f59e0b" : "#38bdf8") : null;
  // centre of the active loop, for the R/B feedback marker
  let loopCentroid = null;
  if (activeLoop && pos) {
    const ps = activeLoop.nodes.map((id) => pos[id]).filter(Boolean);
    if (ps.length) loopCentroid = { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length };
  }

  return html`<div class="view">
    <div class="callout"><span class="ico">💡</span><p>A causal-loop diagram maps how the snow-and-traffic variables push on one another. Each arrow is a cause → effect: <strong>blue (+)</strong> means the two move the <em>same</em> way, <strong>red (−)</strong> means they move in <em>opposite</em> ways. Closed loops are feedback — pick one on the left to light up its story, or hover a variable to isolate just its links.</p></div>
    <div class="grid sidebar">
    <${Card} title="Feedback loops" subtitle=${`${loops.length} loops · ${edges.length} cause-and-effect links`}>
      <${Segmented} value=${loopId || "all"} onChange=${(v) => setLoopId(v === "all" ? null : v)}
        options=${[{ value: "all", label: "All" }, ...loops.map((l) => ({ value: l.id, label: l.id, title: l.type }))]} />
      <div style=${{ marginTop: 12 }}>
        ${activeLoop ? html`<div>
            <div class="legend" style=${{ marginBottom: 8 }}>
              <${Badge} color=${loopColor}>${activeLoop.id} · ${activeLoop.type}<//>
            </div>
            <p class="prose tiny">${activeLoop.story}</p>
            <div class="pill-list">${activeLoop.nodes.map((n) => html`<${Badge} key=${n}>${nodeById[n]?.label || n}<//>`)}</div>
          </div>`
          : html`<p class="sub">Select a loop (<strong>B</strong> = balancing / self-correcting, <strong>R</strong> = reinforcing / snowballing) to trace it on the diagram. Drag nodes to rearrange; scroll to zoom.</p>
            <ul class="prose tiny" style=${{ paddingLeft: 16 }}>${loops.map((l) => html`<li key=${l.id} style=${{ marginBottom: 4, cursor: "pointer" }} onClick=${() => setLoopId(l.id)}>
              <strong style=${{ color: l.type === "reinforcing" ? "#f59e0b" : "#38bdf8" }}>${l.id}</strong> — ${l.story.split(".")[0]}.</li>`)}</ul>`}
      </div>
      <hr style=${{ borderColor: "var(--line)", margin: "14px 0" }} />
      <div class="legend">
        <span class="chip"><span class="ln" style=${{ borderColor: POLARITY["+"] }}></span> + same direction</span>
        <span class="chip"><span class="ln" style=${{ borderColor: POLARITY["-"] }}></span> − opposite</span>
      </div>
      <div class="legend" style=${{ marginTop: 8 }}>
        ${submodels.map((s) => html`<span class="chip" key=${s.id}><span class="dot" style=${{ background: s.color }}></span>${s.label}</span>`)}
      </div>
    <//>

    <${Card} title="Causal Loop Diagram — Snow-Traffic Disaster Prevention"
      subtitle="Variables grouped by sub-system (Climate · Road surface · Traffic · Accidents & safety · Prevention · Economy); arrows show cause-and-effect direction and polarity"
      right=${html`<button class="btn ghost" onClick=${resetLayout}>Reset layout</button>`}>
      <div class="diagram-wrap">
        <svg ref=${svgRef} viewBox=${`${view.x} ${view.y} ${view.w} ${view.h}`}
          preserveAspectRatio="xMidYMid meet"
          style=${{ width: "100%", height: "100%", cursor: dragRef.current ? "grabbing" : "default" }}>
          <defs>
            ${["+", "-"].map((p) => html`<marker key=${p} id=${`arrow${p === "+" ? "p" : "n"}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill=${POLARITY[p]} /></marker>`)}
            <marker id="arrowHL" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill=${loopColor || "#d97706"} /></marker>
          </defs>
          <g ref=${gRef} transform=${`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
            ${edges.map((e, i) => {
              const a = pos[e.from], b = pos[e.to];
              if (!a || !b) return null;
              const curve = 0.14 + (i % 3) * 0.05;
              const { d, gx, gy } = edgePath(a, b, curve);
              const active = edgeActive(e);
              const dim = anyHL && !active;
              const col = active && activeLoop ? loopColor : POLARITY[e.polarity];
              return html`<g key=${i} opacity=${dim ? 0.07 : 1} style=${{ transition: "opacity .15s" }}>
                <path d=${d} fill="none" stroke=${col} stroke-width=${active ? 3 : 1.4}
                  marker-end=${`url(#${active && activeLoop ? "arrowHL" : (e.polarity === "+" ? "arrowp" : "arrown")})`}>
                  <title>${`${nodeById[e.from]?.label} → ${nodeById[e.to]?.label}\n(${e.polarity}) ${e.label || ""}`}</title>
                </path>
                ${!dim && html`<g style=${{ pointerEvents: "none" }}>
                  <circle cx=${gx} cy=${gy} r="8" fill="#ffffff" opacity="0.92" />
                  <text x=${gx} y=${gy} dy="4.5" text-anchor="middle" font-size="14" font-weight="800"
                    fill=${active && activeLoop ? loopColor : POLARITY[e.polarity]}>${e.polarity}</text>
                </g>`}
              </g>`;
            })}
            ${nodes.map((n) => {
              const p = pos[n.id];
              if (!p) return null;
              const w = chipWidth(n.label);
              const focused = isFocused(n.id);
              const inLoop = loopNodes.has(n.id);
              const dim = anyHL && !focused && !inLoop;
              return html`<g key=${n.id} class="cld-node" transform=${`translate(${p.x},${p.y})`}
                  onPointerDown=${(e) => startDrag(e, n.id)}
                  onMouseEnter=${() => setHover(n.id)} onMouseLeave=${() => setHover(null)}
                  style=${{ cursor: "grab", opacity: dim ? 0.16 : 1, transition: "opacity .15s" }}>
                <rect x=${-w / 2} y=${-CHIP_H / 2} width=${w} height=${CHIP_H} rx="9"
                  fill="#ffffff" stroke=${inLoop ? loopColor : n.color} stroke-width=${inLoop ? 2.8 : 1.6} />
                <circle cx=${-w / 2 + 14} cy=${0} r="5" fill=${n.color} />
                <text x=${9} y=${5} text-anchor="middle" class="node-label"
                  style=${{ fontWeight: focused || inLoop ? 700 : 500 }}>${n.label}</text>
              </g>`;
            })}
            ${loopCentroid && html`<g transform=${`translate(${loopCentroid.x},${loopCentroid.y})`} style=${{ pointerEvents: "none" }}>
              <circle r="30" fill="#ffffff" opacity="0.96" stroke=${loopColor} stroke-width="2.6" />
              <text y="-3" text-anchor="middle" font-size="26" font-weight="700" fill=${loopColor}>${activeLoop.type === "reinforcing" ? "↻" : "↺"}</text>
              <text y="19" text-anchor="middle" font-size="16" font-weight="800" fill=${loopColor}>${activeLoop.id}</text>
            </g>`}
          </g>
        </svg>
      </div>
      <p class="sub" style=${{ marginTop: 8 }}>Tip: hover a variable to isolate its links; pick a loop on the left to trace a feedback story. Source: project CLD reconciled with Alirezaei (2017), Du (2026), Hong & Yun (2024), Goh (2012) and the project dataset.</p>
    <//>
    </div>
  </div>`;
}
