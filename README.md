# ❄️ SnowFlow — Snow-Traffic Resilience Studio

**A friendly, interactive System Dynamics companion for winter-road traffic resilience.**
Forecast the snow-time speed drop, explore causal loops and stock-and-flow structure, stress-test
what-if winter policies, read a 3-D safety surface, and monitor live world snow-traffic — all in one
**zero-install** web app.

> Built for policymakers and researchers who want to *see* how snow throttles traffic and *quantify*
> what prevention buys back. Its headline outcome is **Traffic Resilience** — how much of its normal speed
> a road keeps under snow — calibrated on an updated expressway dataset with a forecast/early-warning framing
> and a light, frosted-glass interface.

---

## ✨ Highlights

| View | What it does |
| --- | --- |
| **Overview** | Full-screen winter-road video hero with an **interactive "impact of prevention"** panel — switch between *No prevention / Cost-optimal / Full prevention* on the same severe storm and watch road safety, crashes, fatalities and economic loss move. |
| **Sub-models** | Relationship map of the six sub-systems and how each nudges the others. |
| **Causal Loop** | Polarity-coloured causal-loop diagram (blue `+`, red `−`) with **10 feedback loops**; select a loop to trace it and see its **R (reinforcing) / B (balancing)** marker. |
| **Stock & Flow** | The full stock-and-flow structure — `cloud → valve → stock → valve → cloud` — laid out cleanly across the six sub-models. Click any element to read its equation and sources. |
| **Policy Simulator** | Slide the winter-policy dials (plough/salt capacity, warnings, closures, speed limits, budgets), run the season, and compare against a "do nothing" baseline; includes scenario analysis, generated insights and methodology. |
| **Live Map** | Live world snow/winter-road news from **BBC, CNN, Al Jazeera, Sky News & Reuters** (via GDELT) plus **where it is snowing right now** (Open-Meteo), on a satellite map. |
| **Risk Forecast** | A **gradient-boosting** model that predicts the **3-hour speed-difference risk** from current + forecast conditions (cross-validated **R² ≈ 0.46, ±3.7 km/h**), running entirely in the browser. |
| **Safety Explorer** | Interactive 3-D safety surface / heatmap: sweep any two conditions and watch where safety peaks or collapses. |
| **Data & Fit** | What the real-world dataset says, and how the model fits it (expressway observations, `n = 740`, OLS `R² = 0.44`). |
| **Validation** | Model health checks: sensible behaviour, real-data trends, sensitivity, numerics, and **cross-engine parity with PySD**. |
| **About / Model** | Every equation and every source, in one place, with a provenance table and DOIs. |
| 🌐 **Language** | Searchable language selector in the top bar — translate the entire interface into 130+ languages (English is the default). |

---

## 🏗️ Architecture

SnowFlow is deliberately **zero-install** — it runs from a single Node command with **no `npm install`**
(`"dependencies": {}`).

- **Front-end** — React 18 + D3 + Plotly + Leaflet loaded as classic UMD globals from a CDN, composed with
  [`htm`](https://github.com/developit/htm) tagged templates (no JSX, no bundler, no build step).
- **Back-end** — a small HTTP server + JSON API written against the **Node.js standard library only**
  (`server/index.mjs`). It serves the static client and exposes `/api/*` endpoints (simulate, scenarios,
  safety surface, risk, live data) with HTTP Range streaming for media.
- **Simulation engine** — a pure-JavaScript System Dynamics solver (`engine/js/`, an expression compiler +
  Euler/RK4), with an **optional C++17 engine** (`engine/cpp/`) that mirrors the numerics for speed.
- **PySD-grounded** — the runnable `model.json` is transpiled to a Vensim `.mdl` (`scripts/to-vensim.mjs`) and
  checked for **cross-engine parity** against [PySD](https://github.com/SDXorg/pysd), so the numbers are reproducible.
- **Machine-learning risk** — a gradient-boosting model exported to JSON and evaluated in pure JS
  (verified to reproduce scikit-learn to ~1e-6).

The same model runs in all engines; the canonical definition is
[`model/snow-traffic-model.json`](model/snow-traffic-model.json).

---

## 🧠 The model

Six sub-systems, wired into one closed feedback system:

1. **Climate & Weather** — climate baseline (in slow forcing/relaxation equilibrium), storms, temperature, snowfall, wind.
2. **Road Surface & Infrastructure** — snow on road, black-ice mass, infrastructure condition, friction (μ), clearance.
3. **Traffic & Exposure** — accumulated delay, trip cancellation, effective exposure, congestion, speed retention.
4. **Accident Risk & Safety** — vehicle conditions, car-following safety degree, time-to-collision, accident rate, a 0–100 **Safety Level**.
5. **Prevention & Logistics** — de-icer inventory, salting/plowing, warnings, closures, dynamic speed limits, budgets.
6. **Economy & Consequence** — economic output, crash/congestion/mobility/climate costs, cumulative fatalities.

**Scale:** 9 stocks · 16 flows · 44 auxiliaries · 10 winter-policy levers · 28 causal-loop nodes · 48 signed
links · 10 feedback loops. **Calibrated baseline:** mean road safety ≈ **77 / 100**.

The winter-hazard physics and the accident-risk relationship are grounded in the dataset fit (drivers,
strongest first: *Snowfall › Vehicle Speed › Side Clearance › Road Condition › Temperature*); the macro
causal structure reconciles the project CLD with the literature.

---

## 🚀 Getting started

**Prerequisites:** Node.js 18+ (only the standard library is used — nothing to install). An internet
connection is needed the first time (the CDN libraries), and for the live-data, map and translation features.

```bash
cd snow-traffic-sd-tool-2
node server/index.mjs        # or: npm start
```

Then open **http://localhost:5173**.

To use a different port:

```bash
# macOS / Linux
PORT=5174 node server/index.mjs
# Windows PowerShell
$env:PORT="5174"; node server/index.mjs
```

### Optional / developer commands

```bash
npm run build:cpp      # build the native C++ engine (needs CMake + a C++17 compiler); auto-detected at runtime
npm run test:engine    # engine self-test (RK4 vs the analytic teacup solution)
npm run validate       # structural / data / sensitivity / numerics / parity checks -> Validation tab
npm run validate:pysd  # independent PySD cross-engine check (needs: pip install pysd numpy pandas)
npm run build:graphs   # regenerate the diagram data after editing the model
npm run build:vensim   # regenerate the Vensim .mdl for PySD
```

---

## 📁 Project structure

```
snow-traffic-sd-tool-2/
├── client/                 # front-end (served statically, no build)
│   ├── index.html          # CDN libs + app entry
│   ├── app.mjs             # shell: top bar, navigation, shared sim store, language menu
│   ├── views/              # one module per tab (Overview, CausalLoopDiagram, StockFlowDiagram, …)
│   ├── lib/                # core.mjs (globals, hooks, helpers) + shared.mjs (Card, Plot, …)
│   ├── styles.css          # all styling (light app + dark "Snowverse" overview)
│   └── assets/             # poster image (+ your own hero video — see note below)
├── server/                 # Node stdlib HTTP server + JSON API
│   ├── index.mjs           # static serving (with HTTP Range) + routing
│   ├── solver.mjs          # runs the simulation (JS engine, optional C++)
│   ├── scenarios.mjs       # scenario presets, insights, Monte-Carlo sweep
│   └── safety.mjs · risk.mjs · live.mjs
├── engine/
│   ├── js/                 # pure-JS SD engine (expr compiler + Euler/RK4 solver + self-tests)
│   └── cpp/                # optional C++17 engine (CMake) — 1:1 port of the JS numerics
├── model/                  # snow-traffic-model.json + graphs/ (cld · stock-flow · submodels) + spec/ + citations.json
├── pysd-reference/         # PySD validation (validate.py)
└── scripts/                # build-graphs.mjs · to-vensim.mjs · validate-model.mjs
```

If you edit `model/snow-traffic-model.json`, regenerate the derived diagram data with `npm run build:graphs`.

---

## 📊 Data, calibration & sources

The model is grounded in an expressway winter-driving dataset (`n = 740`, target = the *3-hour speed
difference*, OLS `R² = 0.44`) and reconciled with the published literature. Every equation, parameter and
data source is mapped to its paper in [`model/citations.json`](model/citations.json); the provenance table
and full reference list (with DOIs) appear on the **About / Model** tab, and each variable shows its source
inline in the **Stock & Flow** panel.

Live layers credit their source in the Live Map:

- **News:** BBC · CNN · Al Jazeera · Sky News · Reuters (via [GDELT](https://www.gdeltproject.org/)).
- **Weather / snow:** [Open-Meteo](https://open-meteo.com/) · [Met Office](https://www.metoffice.gov.uk/).
- **Map tiles:** Esri World Imagery.
- **Methodology:** [PySD](https://github.com/SDXorg/pysd) for reproducible System Dynamics.

Key references include Alirezaei et al. (2017), Du et al. (2026), Hong & Yun (2024), Wang et al. (2024),
Zhang et al. (2021), Goh & Love (2012), Zischg et al. (2005) and De Silva, Nakayama et al. (2024) — see the
**About / Model** tab for the complete, DOI-linked list.

---

## 🌐 Languages

The top-bar 🌐 selector lets worldwide users translate the whole interface into 130+ languages (powered by
Google Translate; English is the default). Numbers, charts and model equations are left as-is. Translation
runs client-side and needs internet, like the app's other CDN-based features.

---

## 🎬 Hero video (important)

The full-screen hero plays a winter-road clip at `client/assets/winter-road-highway.mp4`. **That file is
intentionally not committed** — the version used during development was a watermarked stock-footage *preview*,
which isn't licensed for redistribution. Drop your own **licensed or royalty-free** winter-road clip at that
path and it plays automatically (the server already serves it with the correct MIME type and HTTP Range
streaming). Until then the app shows a still poster image, and everything else works normally.

Good royalty-free sources: [Pexels](https://www.pexels.com/), [Coverr](https://coverr.co/), [Mixkit](https://mixkit.co/).

---

## ✅ Quality & verification

- Headless render harness (jsdom) that mounts every view and the full app.
- Cross-engine parity checks against PySD (`npm run validate:pysd`).
- A validation battery covering behavioural sanity, real-data trends, sensitivity and numerics
  (visible on the **Validation** tab, produced by `npm run validate`).

---

## 📌 Notes & scope

This is a **research / decision-support** tool. The dataset fit is moderate and the model is *strategic*,
not a short-term operational forecaster — treat parameters as calibrated priors and recalibrate for a specific
network before operational use. SnowFlow runs independently of the earlier dark-themed sibling tool; use a
different port if running both.

---

## 📜 License

No license is set yet — add the one you prefer (e.g. MIT) before sharing publicly. Third-party libraries
(React, D3, Plotly, Leaflet, PySD) remain under their own licenses; live data and map tiles are subject to
their providers' terms.

---

*SnowFlow — see the storm, price the prevention.* ❄️
