// Quick correctness checks for the engine (no test framework needed).
import { compile } from "./expr.mjs";
import { simulate } from "./simulate.mjs";

let pass = 0, fail = 0;
const approx = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
function check(name, cond) { if (cond) { pass++; } else { fail++; console.error("FAIL:", name); } }

// --- expression tests ---
const sc = { time: 5, get: (n) => ({ x: 3, y: 4 }[n]), call: () => undefined };
check("arith", approx(compile("2 + 3 * 4").eval(sc), 14));
check("pow right-assoc", approx(compile("2 ^ 3 ^ 2").eval(sc), 512));
check("unary/paren", approx(compile("-(x + y) * 2").eval(sc), -14));
check("max/min", approx(compile("max(x, y, 10)").eval(sc), 10));
check("if_then_else", approx(compile("if_then_else(x > y, 1, 0)").eval(sc), 0));
check("logical", approx(compile("(x < y) && (y == 4)").eval(sc), 1));
check("clamp", approx(compile("clamp(x*10, 0, 25)").eval(sc), 25));
check("step", approx(compile("step(7, 5)").eval(sc), 7));
check("exp/ln", approx(compile("ln(exp(2))").eval(sc), 2));

// --- teacup model (analytic: T = 70 + 110 e^{-t/10}) ---
const teacup = {
  name: "Teacup",
  time: { start: 0, stop: 30, dt: 0.125, method: "rk4" },
  params: [{ id: "room_temperature", value: 70 }, { id: "characteristic_time", value: 10 }],
  stocks: [{ id: "teacup_temperature", init: "180", outflows: ["heat_loss_to_room"] }],
  flows: [{ id: "heat_loss_to_room", eq: "(teacup_temperature - room_temperature) / characteristic_time" }],
  auxiliaries: [],
};
const r = simulate(teacup);
const tEnd = r.t[r.t.length - 1];
const Tend = r.series.teacup_temperature[r.series.teacup_temperature.length - 1];
const analytic = 70 + 110 * Math.exp(-tEnd / 10);
check(`teacup t_end=${tEnd}`, approx(tEnd, 30));
check(`teacup RK4 vs analytic (${Tend.toFixed(4)} vs ${analytic.toFixed(4)})`, approx(Tend, analytic, 1e-3));

// midpoint
const iMid = r.t.indexOf(10);
check("teacup t=10 sample exists", iMid >= 0);
if (iMid >= 0) {
  const a10 = 70 + 110 * Math.exp(-1);
  check(`teacup t=10 (${r.series.teacup_temperature[iMid].toFixed(4)} vs ${a10.toFixed(4)})`,
    approx(r.series.teacup_temperature[iMid], a10, 1e-3));
}

// --- euler should also be close-ish ---
const re = simulate({ ...teacup, time: { ...teacup.time, method: "euler", dt: 0.03125 } });
const TendE = re.series.teacup_temperature[re.series.teacup_temperature.length - 1];
check(`teacup euler close (${TendE.toFixed(3)})`, approx(TendE, analytic, 0.05));

// --- algebraic loop detection ---
let looped = false;
try {
  simulate({ name: "loop", time: { start: 0, stop: 1, dt: 1 }, params: [],
    stocks: [], flows: [], auxiliaries: [{ id: "a", eq: "b + 1" }, { id: "b", eq: "a + 1" }] });
} catch (e) { looped = /loop/i.test(e.message); }
check("algebraic loop detected", looped);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
