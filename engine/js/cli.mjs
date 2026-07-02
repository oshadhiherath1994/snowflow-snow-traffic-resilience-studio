// cli.mjs — command-line front-end for the JS engine, symmetric with the C++ binary.
//   node engine/js/cli.mjs           read {"model":..,"scenario":..} (or bare model) from stdin
//   node engine/js/cli.mjs --model path.json [--scenario path.json]
//   node engine/js/cli.mjs --selftest
import { readFileSync } from "node:fs";
import { simulate } from "./simulate.mjs";

function readStdin() {
  try { return readFileSync(0, "utf8"); } catch { return ""; }
}

const args = process.argv.slice(2);
if (args.includes("--selftest")) {
  const teacup = {
    name: "Teacup", time: { start: 0, stop: 30, dt: 0.125, method: "rk4" },
    params: [{ id: "room_temperature", value: 70 }, { id: "characteristic_time", value: 10 }],
    stocks: [{ id: "teacup_temperature", init: "180", outflows: ["heat_loss_to_room"] }],
    flows: [{ id: "heat_loss_to_room", eq: "(teacup_temperature - room_temperature) / characteristic_time" }],
    auxiliaries: [],
  };
  const r = simulate(teacup);
  const last = r.series.teacup_temperature.at(-1);
  const analytic = 70 + 110 * Math.exp(-3);
  process.stderr.write(`teacup end=${last.toFixed(4)} analytic=${analytic.toFixed(4)} err=${Math.abs(last - analytic).toExponential(2)}\n`);
  process.exit(Math.abs(last - analytic) < 1e-3 ? 0 : 1);
}

let model, scenario = {};
const mi = args.indexOf("--model");
if (mi >= 0) {
  model = JSON.parse(readFileSync(args[mi + 1], "utf8"));
  const si = args.indexOf("--scenario");
  if (si >= 0) scenario = JSON.parse(readFileSync(args[si + 1], "utf8"));
} else {
  const input = readStdin();
  if (!input) { process.stderr.write("no input on stdin\n"); process.exit(2); }
  const spec = JSON.parse(input);
  model = spec.model || spec;
  scenario = spec.scenario || {};
}

try {
  const out = simulate(model, scenario);
  out.engine = "js";
  process.stdout.write(JSON.stringify(out));
} catch (e) {
  process.stdout.write(JSON.stringify({ error: e.message }));
  process.stderr.write("ERROR: " + e.message + "\n");
  process.exit(1);
}
