// solver.mjs — run the SD model either via the compiled C++ engine (preferred) or
// the pure-JS solver (always available). The backend stays dependency-free.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { simulate, buildModel } from "../engine/js/simulate.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");

// Candidate locations for the C++ binary (varies by generator/OS).
const CPP_CANDIDATES = [
  join(ROOT, "engine/cpp/build/sdengine"),
  join(ROOT, "engine/cpp/build/sdengine.exe"),
  join(ROOT, "engine/cpp/build/Release/sdengine.exe"),
  join(ROOT, "engine/cpp/build/Debug/sdengine.exe"),
];

export function findCppEngine() {
  for (const p of CPP_CANDIDATES) if (existsSync(p)) return p;
  return null;
}

let MODEL = null;
export function loadModel() {
  if (!MODEL) MODEL = JSON.parse(readFileSync(join(ROOT, "model/snow-traffic-model.json"), "utf8"));
  return MODEL;
}

// Run with the C++ engine; returns null on any failure so callers can fall back.
function runCpp(binPath, model, scenario) {
  try {
    const res = spawnSync(binPath, [], {
      input: JSON.stringify({ model, scenario }),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30000,
    });
    if (res.status !== 0 || !res.stdout) return null;
    const out = JSON.parse(res.stdout);
    if (out.error) return null;
    out.engine = "cpp";
    return out;
  } catch {
    return null;
  }
}

// Main entry: { engine: "auto"|"cpp"|"js", scenario, timeOverride }
export function runSimulation({ engine = "auto", scenario = {}, time } = {}) {
  const base = loadModel();
  const model = time ? { ...base, time: { ...base.time, ...time } } : base;

  if (engine !== "js") {
    const bin = findCppEngine();
    if (bin) {
      const out = runCpp(bin, model, scenario);
      if (out) return out;
      if (engine === "cpp") throw new Error("C++ engine present but failed to run");
    } else if (engine === "cpp") {
      throw new Error("C++ engine not built (run cmake in engine/cpp)");
    }
  }
  const out = simulate(model, scenario);
  out.engine = "js";
  return out;
}

// Expose the prebuilt model object (with metadata) so the API can hand the
// frontend its parameter/lever definitions.
export { buildModel };
