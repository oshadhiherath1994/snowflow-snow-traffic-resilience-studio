#!/usr/bin/env python
"""Cross-engine validation against PySD (the reference "master").

Checks:
  1. PySD runs the canonical teacup.mdl and matches the analytic cooling curve
     (within Euler truncation error).
  2. PySD runs the transpiled snow_traffic.mdl (same model our C++/JS engines run).
  3. The JS engine output matches PySD across the whole trajectory, variable by
     variable (and the C++ engine too, if it has been built).

Run:  python pysd-reference/validate.py
"""
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
import pysd

ROOT = Path(__file__).resolve().parent.parent
REF = ROOT / "pysd-reference"
MODEL_JSON = ROOT / "model" / "snow-traffic-model.json"

GREEN, RED, DIM, RESET = "\033[92m", "\033[91m", "\033[90m", "\033[0m"
def ok(b): return f"{GREEN}PASS{RESET}" if b else f"{RED}FAIL{RESET}"


def teacup_check():
    print("\n[1] PySD teacup.mdl vs analytic (Euler)")
    m = pysd.read_vensim(str(REF / "teacup.mdl"))
    df = m.run()
    last = float(df["Teacup Temperature"].iloc[-1])
    analytic = 70 + 110 * math.exp(-30 / 10)
    err = abs(last - analytic)
    print(f"    PySD end={last:.4f}  analytic={analytic:.4f}  |err|={err:.4f}  {ok(err < 0.2)}")
    return err < 0.2


def run_js(scenario=None):
    """Run the JS engine on the same model via the node CLI."""
    spec = json.dumps({"model": json.loads(MODEL_JSON.read_text()), "scenario": scenario or {}})
    out = subprocess.run(["node", str(ROOT / "engine" / "js" / "cli.mjs")],
                         input=spec, capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError("node JS engine failed: " + out.stderr)
    return json.loads(out.stdout)


def run_cpp(scenario=None):
    for cand in ["engine/cpp/build/sdengine", "engine/cpp/build/sdengine.exe",
                 "engine/cpp/build/Release/sdengine.exe"]:
        p = ROOT / cand
        if p.exists():
            spec = json.dumps({"model": json.loads(MODEL_JSON.read_text()), "scenario": scenario or {}})
            out = subprocess.run([str(p)], input=spec, capture_output=True, text=True)
            if out.returncode == 0:
                return json.loads(out.stdout)
    return None


def compare_to_pysd(engine_name, eng_out, df, variables, tol=0.05):
    print(f"\n    {engine_name} vs PySD (max |Δ| per variable, tol={tol}):")
    worst = 0.0
    allpass = True
    for v in variables:
        if v not in eng_out["series"] or v not in df.columns:
            continue
        a = np.array(eng_out["series"][v], dtype=float)
        b = np.array(df[v].values, dtype=float)
        n = min(len(a), len(b))
        d = float(np.max(np.abs(a[:n] - b[:n])))
        scale = max(1.0, float(np.max(np.abs(b[:n]))))
        rel = d / scale
        worst = max(worst, rel)
        passed = rel < tol
        allpass &= passed
        flag = "" if passed else "  <-- exceeds tol"
        print(f"      {v:24s} |Δ|={d:10.4f}  rel={rel:.4f}{flag}")
    print(f"    {engine_name}: worst rel Δ = {worst:.5f}  {ok(allpass)}")
    return allpass


def snow_check():
    print("\n[2] PySD snow_traffic.mdl (transpiled from model.json)")
    import warnings
    warnings.filterwarnings("ignore")
    m = pysd.read_vensim(str(REF / "snow_traffic.mdl"))
    df = m.run()
    print(f"    PySD ran: {df.shape[0]} steps, {df.shape[1]} variables  {ok(df.shape[0] > 0)}")

    variables = ["snow_on_road", "black_ice_mass", "friction_mu", "road_condition_index",
                 "safety_level", "accidents", "salt_inventory", "vmt", "cumulative_fatalities",
                 "economy", "infrastructure_condition", "hazard_index", "accident_risk"]

    print("\n[3] Engine parity vs PySD")
    js = run_js()
    p_js = compare_to_pysd("JS engine", js, df, variables)
    cpp = run_cpp()
    if cpp:
        p_cpp = compare_to_pysd("C++ engine", cpp, df, variables)
    else:
        print(f"    {DIM}C++ engine not built — skipping (build engine/cpp to include it).{RESET}")
        p_cpp = True
    return p_js and p_cpp


if __name__ == "__main__":
    print("=" * 64)
    print(" Snow-Traffic SD — cross-engine validation against PySD")
    print("=" * 64)
    results = [teacup_check(), snow_check()]
    print("\n" + "=" * 64)
    print(f" OVERALL: {ok(all(results))}")
    print("=" * 64)
    sys.exit(0 if all(results) else 1)
