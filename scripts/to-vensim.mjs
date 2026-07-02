// to-vensim.mjs — transpile model/snow-traffic-model.json into a Vensim .mdl file
// that PySD can load and run. This lets the SAME model execute in our C++/JS engine
// and in PySD, so PySD acts as an independent reference ("master").
//
// Run:  node scripts/to-vensim.mjs   ->   pysd-reference/snow_traffic.mdl
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parse } from "../engine/js/expr.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");
const MODEL = JSON.parse(readFileSync(join(ROOT, "model/snow-traffic-model.json"), "utf8"));

const lookupIds = new Set(Object.keys(MODEL.lookups || {}));

// Render an AST node to a Vensim expression string.
function emit(n) {
  switch (n.k) {
    case "num": return numStr(n.v);
    case "var": return n.name === "time" || n.name === "TIME" ? "Time" : n.name;
    case "unary": {
      const a = emit(n.a);
      if (n.op === "-") return `(-${a})`;
      if (n.op === "+") return `(${a})`;
      if (n.op === "!") return `(:NOT: ${a})`;
      break;
    }
    case "bin": {
      const a = emit(n.a), b = emit(n.b);
      const op = { "==": "=", "!=": "<>", "&&": " :AND: ", "||": " :OR: " }[n.op] || n.op;
      return `(${a} ${op} ${b})`;
    }
    case "call": {
      const name = n.name.toLowerCase();
      const a = n.args.map(emit);
      if (lookupIds.has(n.name)) return `${n.name}(${a.join(", ")})`;
      if (name === "clamp") return `MIN(MAX(${a[0]}, ${a[1]}), ${a[2]})`;
      if (name === "logistic") return `(1/(1+EXP(-(${a[0]}))))`;
      if (name === "if_then_else") return `IF THEN ELSE(${a[0]}, ${a[1]}, ${a[2]})`;
      if (name === "pow") return `(${a[0]})^(${a[1]})`;
      const VF = { max: "MAX", min: "MIN", exp: "EXP", ln: "LN", log10: "LOG", sqrt: "SQRT", abs: "ABS", sin: "SIN", cos: "COS", tan: "TAN", floor: "INTEGER", ceil: "CEIL", round: "INTEGER", step: "STEP", ramp: "RAMP", pulse: "PULSE" };
      const vn = VF[name] || n.name.toUpperCase();
      return `${vn}(${a.join(", ")})`;
    }
  }
  throw new Error("cannot emit node " + JSON.stringify(n));
}
function numStr(v) {
  if (Number.isInteger(v)) return String(v);
  return String(v);
}
const tr = (src) => emit(parse(String(src)));

const blocks = [];
const eq = (name, body, unit = "", comment = "") => blocks.push(`${name}=\n\t${body}\n\t~\t${unit}\n\t~\t${comment}\n\t|`);

// params
for (const p of MODEL.params) eq(p.id, numStr(p.value), p.unit || "", (p.label || "") + (p.lever ? " (policy lever)" : ""));

// lookups:  name([(xmin,ymin)-(xmax,ymax)],(x,y),(x,y)...)
for (const [id, tbl] of Object.entries(MODEL.lookups || {})) {
  const xmin = Math.min(...tbl.x), xmax = Math.max(...tbl.x);
  const ymin = Math.min(...tbl.y), ymax = Math.max(...tbl.y);
  const pts = tbl.x.map((x, i) => `(${x},${tbl.y[i]})`).join(",");
  blocks.push(`${id}(\n\t[(${xmin},${ymin})-(${xmax},${ymax})],${pts})\n\t~\t${tbl.comment || ""}\n\t~\t|`);
}

// auxiliaries + flows (order does not matter to Vensim/PySD)
for (const a of [...MODEL.flows, ...MODEL.auxiliaries]) eq(a.id, tr(a.eq), a.unit || "", a.label || "");

// stocks as INTEG(net flow, init)
for (const s of MODEL.stocks) {
  const inflow = (s.inflows || []).join(" + ");
  const outflow = (s.outflows || []).map((f) => `- ${f}`).join(" ");
  const rate = [inflow, outflow].filter(Boolean).join(" ") || "0";
  eq(s.id, `INTEG (\n\t\t${rate},\n\t\t${tr(s.init)})`, s.unit || "", s.label || "");
}

// control variables
const t = MODEL.time;
eq("INITIAL TIME", numStr(t.start), t.units || "day", "start");
eq("FINAL TIME", numStr(t.stop), t.units || "day", "end");
eq("TIME STEP", numStr(t.dt), t.units || "day", "Euler step");
blocks.push(`SAVEPER  =\n\tTIME STEP\n\t~\t${t.units || "day"}\n\t~\toutput frequency\n\t|`);

const mdl = `{UTF-8}\n` + blocks.join("\n\n") +
  `\n\n\\\\\\---/// Sketch information - do not modify anything except names\nV300  Do not put anything below this section - it will be ignored\n*View 1\n$192-192-192,0,Times New Roman|12||0-0-0|0-0-0|0-0-255|-1--1--1|-1--1--1|96,96,100,0\n`;

const OUT = join(ROOT, "pysd-reference");
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "snow_traffic.mdl"), mdl);
console.log(`wrote snow_traffic.mdl: ${MODEL.stocks.length} stocks, ${MODEL.flows.length} flows, ${MODEL.auxiliaries.length} aux, ${Object.keys(MODEL.lookups).length} lookups, ${mdl.length} bytes`);
