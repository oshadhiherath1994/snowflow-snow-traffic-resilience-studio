// build-graphs.mjs — derive the diagram data the frontend renders (CLD, stock-flow,
// submodel relationships) from the synthesized spec and the runnable model, with
// precomputed clustered layouts so the diagrams look clean on first load.
//
// Run:  node scripts/build-graphs.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");
const MODEL = JSON.parse(readFileSync(join(ROOT, "model/snow-traffic-model.json"), "utf8"));
const SPEC = JSON.parse(readFileSync(join(ROOT, "model/spec/model-spec.json"), "utf8")).synthesis;

const OUT = join(ROOT, "model/graphs");
mkdirSync(OUT, { recursive: true });

// Submodel order + display metadata (colors mirror the project diagrams' palette).
const SUBMODELS = [
  { id: "climate_weather", label: "Climate & Weather", color: "#3b82f6" },
  { id: "road_surface", label: "Road Surface & Infrastructure", color: "#0ea5e9" },
  { id: "traffic_exposure", label: "Traffic & Exposure", color: "#22c55e" },
  { id: "accident_risk_safety", label: "Accident Risk & Safety", color: "#ef4444" },
  { id: "prevention_logistics", label: "Prevention & Logistics", color: "#a855f7" },
  { id: "economic_consequence", label: "Economy & Consequence", color: "#f59e0b" },
];
const subIndex = Object.fromEntries(SUBMODELS.map((s, i) => [s.id, i]));

// Variables kept in the simulation model but HIDDEN from the diagrams, to keep the
// causal-loop & stock-flow views focused on the snow-traffic disaster-prevention story
// (the macro carbon/VMT/population exposure loop clutters the picture). The model itself
// is unchanged — only the CLD / SFD / sub-model graphics omit these.
const DIAGRAM_EXCLUDE = new Set([
  "ghg_emissions",
  "vmt", "potential_vmt", "indicated_vmt", "vmt_adjustment",
  "population", "population_growth",
]);
const keep = (id) => !DIAGRAM_EXCLUDE.has(id);

// Label lookup from the runnable model (stocks/flows/aux/params).
const labelOf = {};
const submodelOf = {};
for (const arr of [MODEL.stocks, MODEL.auxiliaries, MODEL.flows]) {
  for (const v of arr) { labelOf[v.id] = v.label || v.id; submodelOf[v.id] = v.group; }
}
for (const p of MODEL.params) labelOf[p.id] = p.label || p.id;

const W = 1240, H = 880, cx = W / 2, cy = H / 2;

// ---------- CLD: clustered radial layout ----------
const cldNodes = SPEC.cld_nodes.filter((n) => keep(n.id)).map((n) => ({ ...n }));
const haveNode = new Set(cldNodes.map((n) => n.id));
// Add any edge endpoints missing from cld_nodes (route them to a sensible submodel).
for (const e of SPEC.cld_edges) {
  if (!keep(e.from) || !keep(e.to)) continue;
  for (const id of [e.from, e.to]) {
    if (!haveNode.has(id)) {
      cldNodes.push({ id, label: labelOf[id] || id.replace(/_/g, " "), submodel: submodelOf[id] || "accident_risk_safety" });
      haveNode.add(id);
    }
  }
}
// group nodes by submodel
const bySub = {};
for (const n of cldNodes) (bySub[n.submodel] ||= []).push(n);

const clusterR = 360; // radius of cluster centers
SUBMODELS.forEach((s, si) => {
  const list = bySub[s.id] || [];
  const ang = (si / SUBMODELS.length) * 2 * Math.PI - Math.PI / 2;
  const ccx = cx + clusterR * Math.cos(ang);
  const ccy = cy + clusterR * Math.sin(ang);
  const innerR = Math.min(130, 34 + list.length * 13);
  list.forEach((n, i) => {
    const a = (i / Math.max(1, list.length)) * 2 * Math.PI;
    n.x = +(ccx + innerR * Math.cos(a)).toFixed(1);
    n.y = +(ccy + innerR * Math.sin(a)).toFixed(1);
    n.color = s.color;
  });
});

const cld = {
  title: "Causal Loop Diagram — Snow-Traffic Disaster Prevention",
  width: W, height: H,
  submodels: SUBMODELS,
  nodes: cldNodes,
  edges: SPEC.cld_edges.filter((e) => keep(e.from) && keep(e.to) && haveNode.has(e.from) && haveNode.has(e.to)).map((e) => ({ ...e })),
  loops: SPEC.feedback_loops.map((l) => ({ ...l, nodes: (l.nodes || []).filter(keep) })),
};
writeFileSync(join(OUT, "cld.json"), JSON.stringify(cld, null, 2));

// ---------- Submodel relationships (aggregated signed influence) ----------
const relAgg = {}; // key from->to -> {plus, minus}
for (const e of SPEC.cld_edges) {
  if (!keep(e.from) || !keep(e.to)) continue;
  const fa = submodelOf[e.from] || (cldNodes.find((n) => n.id === e.from) || {}).submodel;
  const ta = submodelOf[e.to] || (cldNodes.find((n) => n.id === e.to) || {}).submodel;
  if (!fa || !ta || fa === ta) continue;
  const k = fa + "|" + ta;
  (relAgg[k] ||= { from: fa, to: ta, plus: 0, minus: 0 });
  if (e.polarity === "+") relAgg[k].plus++; else relAgg[k].minus++;
}
const relNodes = SUBMODELS.map((s, i) => {
  const ang = (i / SUBMODELS.length) * 2 * Math.PI - Math.PI / 2;
  return { ...s, x: +(cx + 270 * Math.cos(ang)).toFixed(1), y: +(cy + 230 * Math.sin(ang)).toFixed(1) };
});
const relEdges = Object.values(relAgg).map((r) => ({
  from: r.from, to: r.to,
  polarity: r.plus >= r.minus ? "+" : "-",
  weight: r.plus + r.minus,
  detail: `${r.plus} reinforcing / ${r.minus} opposing link(s)`,
}));
writeFileSync(join(OUT, "submodels.json"), JSON.stringify({
  title: "Relationships among Sub-models", width: W, height: H, nodes: relNodes, edges: relEdges,
  descriptions: Object.fromEntries(SPEC.submodels.map((s) => [s.name, s.description])),
}, null, 2));

// ---------- Stock-Flow structure (laid out by the frontend) ----------
const stocks = MODEL.stocks.filter((s) => keep(s.id)).map((s) => ({ id: s.id, label: s.label, unit: s.unit, group: s.group, inflows: (s.inflows || []).filter(keep), outflows: (s.outflows || []).filter(keep), description: s.description }));
const flows = MODEL.flows.filter((f) => keep(f.id)).map((f) => {
  // find which stock(s) this flow feeds / drains (excluded stocks already filtered)
  const into = MODEL.stocks.filter((s) => keep(s.id) && s.inflows.includes(f.id)).map((s) => s.id);
  const outof = MODEL.stocks.filter((s) => keep(s.id) && s.outflows.includes(f.id)).map((s) => s.id);
  return { id: f.id, label: f.label, unit: f.unit, group: f.group, eq: f.eq, into, outof };
});
const auxes = MODEL.auxiliaries.filter((a) => keep(a.id)).map((a) => ({ id: a.id, label: a.label, unit: a.unit, group: a.group, eq: a.eq }));
writeFileSync(join(OUT, "stock-flow.json"), JSON.stringify({
  title: "Stock-and-Flow Diagram", submodels: SUBMODELS, stocks, flows, auxiliaries: auxes,
}, null, 2));

console.log(`graphs written: cld(${cld.nodes.length} nodes/${cld.edges.length} edges/${cld.loops.length} loops), ` +
  `submodels(${relNodes.length} nodes/${relEdges.length} edges), ` +
  `stock-flow(${stocks.length} stocks/${flows.length} flows/${auxes.length} aux)`);
