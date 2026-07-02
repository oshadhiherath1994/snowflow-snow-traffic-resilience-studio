# PySD reference ("master" engine)

This folder uses **[PySD](https://pysd.readthedocs.io/)** as an independent reference
implementation that validates the tool's C++ and JavaScript engines.

The key idea: the model lives once, in [`../model/snow-traffic-model.json`](../model/snow-traffic-model.json).
`node scripts/to-vensim.mjs` transpiles it into a Vensim file, `snow_traffic.mdl`, that
PySD can load and run. Because all three engines run the **same equations**, PySD acts
as a ground-truth "master": if our engines agree with PySD, the numerics are trustworthy.

## Files
- `teacup.mdl` — the canonical SD test model (known analytic solution).
- `snow_traffic.mdl` — the snow-traffic model, auto-generated from `model/snow-traffic-model.json` (do not edit by hand; re-run the transpiler).
- `validate.py` — cross-engine validation (PySD vs JS, and C++ if built).
- `run_reference.py` — runs the model in PySD and exports `reference_output.csv`.

## Prerequisites
```bash
pip install pysd numpy pandas
```

## Regenerate the Vensim model after editing the SD model
```bash
node scripts/to-vensim.mjs
```

## Validate the engines against PySD
```bash
python pysd-reference/validate.py
```
Checks (1) PySD reproduces the teacup analytic curve, (2) PySD runs the transpiled
snow-traffic model, and (3) the JS engine (and the C++ engine, if built) match PySD
across the whole trajectory. Current status: **PASS** — the JS engine matches PySD to
within ~3% relative on every reported variable (and to <1% on most).

## Export the reference trajectory
```bash
python pysd-reference/run_reference.py
# or with a scenario:
python pysd-reference/run_reference.py storm_intensity=2.2 base_temperature=-4
```
Writes `reference_output.csv`.

## Notes
- PySD integrates with **Euler** (Vensim's default); the tool's model also uses Euler,
  so trajectories line up. (The RK4 option in the engines is for higher-accuracy runs.)
- PySD extrapolates lookup tables beyond their range, whereas the JS/C++ engines clamp
  at the endpoints. The two agree wherever inputs stay within the tabulated range, which
  covers all baseline and moderate scenarios; extreme scenarios may differ slightly in
  the deep-extrapolation regime.
- The original PySD source tree shipped with the project lives in `../../pysd-master/`.
