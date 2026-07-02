// Relationships.mjs — "Relationships among sub-models" influence diagram (Fig.2):
// six sub-model nodes on a ring, polarity-coloured curved directed edges (blue +,
// red −) sized by weight, hover focus with per-submodel descriptions, zoom/pan.
import { html, useState, useRef, useEffect, useMemo, d3, useFetch, POLARITY, cx } from "../lib/core.mjs";
import { Card, Loader, ErrorBox, Badge, Empty } from "../lib/shared.mjs";

// curved path between two node centres, ends trimmed so the arrowhead clears the chip
function edgePath(a, b, curve = 0.16) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist, uy = dy / dist;
  const trimA = 34, trimB = 40;
  const ax = a.x + ux * trimA, ay = a.y + uy * trimA;
  const bx = b.x - ux * trimB, by = b.y - uy * trimB;
  const mx = (ax + bx) / 2 - uy * dist * curve;
  const my = (ay + by) / 2 + ux * dist * curve;
  return { d: `M${ax},${ay} Q${mx},${my} ${bx},${by}`, mx, my };
}

// loose match of a node to a descriptions{} key (keys are synthesis submodel names)
function matchDescription(descriptions, node) {
  if (!descriptions || !node) return null;
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const want = [norm(node.id), norm(node.label)].filter(Boolean);
  const keys = Object.keys(descriptions);
  // exact normalised match first
  for (const k of keys) if (want.includes(norm(k))) return descriptions[k];
  // then substring either direction
  for (const k of keys) {
    const nk = norm(k);
    if (want.some((w) => w && (w.includes(nk) || nk.includes(w)))) return descriptions[k];
  }
  return null;
}

export function Relationships() {
  const { data, error, loading } = useFetch("/graphs/submodels");
  const [hover, setHover] = useState(null);          // hovered node id
  const [edgeTip, setEdgeTip] = useState(null);      // { x, y, text } for edge tooltip
  const svgRef = useRef(null);
  const [transform, setTransform] = useState(d3.zoomIdentity);

  // zoom / pan
  useEffect(() => {
    if (!svgRef.current) return;
    const zoom = d3.zoom().scaleExtent([0.5, 3])
      .filter((e) => !e.target.closest(".rel-node"))
      .on("zoom", (e) => setTransform(e.transform));
    const sel = d3.select(svgRef.current);
    sel.call(zoom);
    return () => sel.on(".zoom", null);
  }, [data]);

  const nodes = data?.nodes || [];
  const edges = data?.edges || [];
  const descriptions = data?.descriptions || {};

  const nodeById = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n])), [nodes]);
  const descByNode = useMemo(
    () => Object.fromEntries(nodes.map((n) => [n.id, matchDescription(descriptions, n)])),
    [nodes, descriptions]
  );

  // viewBox bounds from node positions (fallback to a sensible canvas)
  const bounds = useMemo(() => {
    if (!nodes.length) return { w: 960, h: 620 };
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
    return {
      w: Math.max(...xs) + Math.min(...xs, 120) + 80 > 0 ? Math.max(...xs) + 120 : 960,
      h: Math.max(...ys) + 120,
    };
  }, [nodes]);

  if (loading) return html`<${Card} title="Relationships among sub-models"><${Loader} /><//>`;
  if (error) return html`<${Card} title="Relationships among sub-models"><${ErrorBox} error=${error} /><//>`;
  if (!nodes.length) return html`<${Card} title="Relationships among sub-models"><${Empty}>No sub-model graph available.<//><//>`;

  const maxW = Math.max(1, ...edges.map((e) => e.weight || 1));
  const strokeFor = (e) => 1.4 + ((e.weight || 1) / maxW) * 3.6;

  const edgeActive = (e) => hover && (e.from === hover || e.to === hover);
  const isFocused = (id) =>
    hover === id ||
    (hover && edges.some((e) => (e.from === hover && e.to === id) || (e.to === hover && e.from === id)));
  const anyHL = !!hover;

  const hoverNode = hover ? nodeById[hover] : null;
  const hoverDesc = hover
    ? descByNode[hover] ||
      "This sub-model exchanges feedback with the rest of the snow-traffic system; see the side panel for the full set of relationships."
    : null;

  const onEdgeMove = (e, text) =>
    setEdgeTip({ x: e.clientX + 12, y: e.clientY + 12, text });

  return html`<div class="view">
    <div class="callout"><span class="ico">💡</span><p>This map shows the six parts of the snow-and-traffic model and how each one nudges the others. Hover any chip to light up what it affects and what affects it, and hover an arrow to read how that pair is connected — blue means "pushes up", red means "pushes down".</p></div>
    <div class="grid sidebar">
    <${Card} title="Sub-models" subtitle=${`${nodes.length} sub-models · ${edges.length} influence links (arrows between them)`}>
      ${hoverNode
        ? html`<div>
            <div class="legend" style=${{ marginBottom: 8 }}>
              <${Badge} color=${hoverNode.color}>${hoverNode.label}<//>
            </div>
            <p class="prose tiny">${hoverDesc}</p>
          </div>`
        : html`<p class="sub">Hover a sub-model to highlight its incoming and outgoing influences and read its role. Hover a link to see how the two sub-models are coupled. Scroll to zoom, drag the canvas to pan.</p>`}

      <hr style=${{ borderColor: "var(--line)", margin: "14px 0" }} />
      <div class="legend">
        <span class="chip"><span class="ln" style=${{ borderColor: POLARITY["+"] }}></span> + reinforcing</span>
        <span class="chip"><span class="ln" style=${{ borderColor: POLARITY["-"] }}></span> − opposing</span>
        <span class="chip"><span class="ln" style=${{ borderColor: "var(--text-dim)", borderTopWidth: 5 }}></span> width ∝ strength</span>
      </div>

      <hr style=${{ borderColor: "var(--line)", margin: "14px 0" }} />
      <div class="scroll-y" style=${{ display: "flex", flexDirection: "column", gap: 12 }}>
        ${nodes.map((n) => html`<div key=${n.id}
          onMouseEnter=${() => setHover(n.id)} onMouseLeave=${() => setHover(null)}
          style=${{ cursor: "default", opacity: anyHL && hover !== n.id ? 0.55 : 1 }}>
          <div class="legend" style=${{ marginBottom: 4 }}>
            <span class="chip"><span class="dot" style=${{ background: n.color }}></span>
              <strong style=${{ color: "var(--text)" }}>${n.label}</strong></span>
          </div>
          <p class="prose tiny" style=${{ margin: 0 }}>
            ${descByNode[n.id] || "Couples to the wider snow-traffic system through the links shown in the diagram."}</p>
        </div>`)}
      </div>
    <//>

    <${Card} title=${data?.title || "Relationships among sub-models"}
      subtitle="How the six sub-models push on each other (blue + reinforces / pushes up, red − opposes / pushes down; thicker line = stronger effect)"
      right=${html`<div class="legend tiny muted">drag to pan · scroll to zoom</div>`}>
      <div class="diagram-wrap">
        <svg ref=${svgRef} viewBox=${`0 0 ${bounds.w} ${bounds.h}`}
          style=${{ width: "100%", height: "100%" }}
          onMouseLeave=${() => setEdgeTip(null)}>
          <defs>
            ${["+", "-"].map((p) => html`<marker key=${p} id=${`relarrow${p === "+" ? "p" : "n"}`}
              viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill=${POLARITY[p]} /></marker>`)}
          </defs>
          <g transform=${`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
            ${edges.map((e, i) => {
              const a = nodeById[e.from], b = nodeById[e.to];
              if (!a || !b) return null;
              const { d, mx, my } = edgePath(a, b, 0.16 + (i % 3) * 0.05);
              const active = edgeActive(e);
              const dim = anyHL && !active;
              const col = POLARITY[e.polarity] || "var(--text-dim)";
              const tip = `${a.label} → ${b.label}  (${e.polarity})\n${e.detail || ""}`.trim();
              return html`<g key=${i} opacity=${dim ? 0.1 : 1}
                onMouseEnter=${(ev) => onEdgeMove(ev, tip)}
                onMouseMove=${(ev) => onEdgeMove(ev, tip)}
                onMouseLeave=${() => setEdgeTip(null)}>
                <path d=${d} fill="none" stroke="transparent" stroke-width=${Math.max(12, strokeFor(e) + 10)} />
                <path d=${d} fill="none" stroke=${col} stroke-width=${active ? strokeFor(e) + 1 : strokeFor(e)}
                  marker-end=${`url(#relarrow${e.polarity === "+" ? "p" : "n"})`} style=${{ pointerEvents: "none" }}>
                  <title>${tip}</title>
                </path>
                <g style=${{ pointerEvents: "none" }}>
                  <circle cx=${mx} cy=${my} r="9" fill="#ffffff" stroke=${col} stroke-width="1.4" />
                  <text x=${mx} y=${my} dy="4" text-anchor="middle" font-size="13" font-weight="700" fill=${col}>${e.polarity}</text>
                </g>
              </g>`;
            })}
            ${nodes.map((n) => {
              const w = Math.max(96, n.label.length * 6.6 + 26);
              const focused = isFocused(n.id);
              const dim = anyHL && !focused;
              return html`<g key=${n.id} class="rel-node" transform=${`translate(${n.x},${n.y})`}
                  onMouseEnter=${() => setHover(n.id)} onMouseLeave=${() => setHover(null)}
                  style=${{ cursor: "pointer", opacity: dim ? 0.2 : 1 }}>
                <rect x=${-w / 2} y=${-20} width=${w} height=${40} rx="10"
                  fill="#ffffff" stroke=${n.color} stroke-width=${hover === n.id ? 2.8 : 1.8} />
                <circle cx=${-w / 2 + 14} cy=${0} r="5" fill=${n.color} />
                <text x=${8} y=${5} text-anchor="middle" class="node-label"
                  style=${{ fontWeight: focused ? 700 : 500 }}>${n.label}</text>
              </g>`;
            })}
          </g>
        </svg>
        ${edgeTip && edgeTip.text && html`<div class="tooltip-float"
          style=${{ left: edgeTip.x, top: edgeTip.y, whiteSpace: "pre-line" }}>${edgeTip.text}</div>`}
      </div>
      <p class="sub" style=${{ marginTop: 8 }}>Each arrow is a directed influence between sub-models; blue arrows reinforce the target (push it up), red arrows oppose it (push it down), and thicker arrows mean a stronger effect. Hover a node to isolate its relationships; hover a link for the mechanism.</p>
    <//>
    </div>
  </div>`;
}