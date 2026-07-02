// app.mjs — root component: top bar, navigation, and a shared simulation store
// exposed via context so the Overview and Simulator stay in sync.
import { React, ReactDOM, html, useState, useEffect, useCallback, api, AppCtx, VIEW_SOURCES } from "./lib/core.mjs";
import { Loader, ErrorBox, Badge, SourceNote } from "./lib/shared.mjs";

import { Overview } from "./views/Overview.mjs";
import { CausalLoopDiagram } from "./views/CausalLoopDiagram.mjs";
import { StockFlowDiagram } from "./views/StockFlowDiagram.mjs";
import { Relationships } from "./views/Relationships.mjs";
import { Simulator } from "./views/Simulator.mjs";
import { RiskForecaster } from "./views/RiskForecaster.mjs";
import { SafetyExplorer } from "./views/SafetyExplorer.mjs";
import { DataExplorer } from "./views/DataExplorer.mjs";
import { Validation } from "./views/Validation.mjs";
import { About } from "./views/About.mjs";
import { Home } from "./views/Home.mjs";
// Scenario Analysis is now rendered as a sub-tab inside the Policy Simulator.

const TABS = [
  { id: "overview", label: "Overview", ico: "🏔️", view: Overview },
  { id: "submodels", label: "Sub-models", ico: "🧩", view: Relationships },
  { id: "cld", label: "Causal Loop", ico: "🔁", view: CausalLoopDiagram },
  { id: "sfd", label: "Stock & Flow", ico: "🪣", view: StockFlowDiagram },
  { id: "simulator", label: "Policy Simulator", ico: "🎛️", view: Simulator },
  { id: "home", label: "Live Map", ico: "🛰️", view: Home },
  { id: "forecast", label: "Risk Forecast", ico: "🔮", view: RiskForecaster },
  { id: "safety", label: "Safety Explorer", ico: "🧊", view: SafetyExplorer },
  { id: "data", label: "Data & Fit", ico: "📊", view: DataExplorer },
  { id: "validation", label: "Validation", ico: "✅", view: Validation },
  { id: "about", label: "About / Model", ico: "📚", view: About },
];

function useSimStore() {
  const [scenario, setScenario] = useState({});
  const [scenarioId, setScenarioId] = useState("baseline");
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);

  const run = useCallback(async (sc = scenario, opts = {}) => {
    setRunning(true); setError(null);
    try {
      const out = await api("/simulate", { scenario: sc, engine: opts.engine || "auto", time: opts.time });
      setResult(out);
      return out;
    } catch (e) { setError(e.message); }
    finally { setRunning(false); }
  }, [scenario]);

  const setLever = useCallback((id, v) => setScenario((s) => ({ ...s, [id]: v })), []);
  return { scenario, setScenario, scenarioId, setScenarioId, result, running, error, run, setLever };
}

// Searchable language selector (drives the hidden Google Translate widget). English is the default.
function LanguageMenu() {
  const [langs, setLangs] = useState([]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [current, setCurrent] = useState("English");

  useEffect(() => {
    const readCurrent = () => {
      const m = document.cookie.match(/googtrans=\/[^/]+\/([^;]+)/);
      return m ? decodeURIComponent(m[1]) : "en";
    };
    let tries = 0;
    const iv = setInterval(() => {
      const combo = document.querySelector(".goog-te-combo");
      if (combo && combo.options.length > 1) {
        const list = Array.from(combo.options).filter((o) => o.value).map((o) => ({ code: o.value, name: o.text }));
        setLangs(list);
        const cur = readCurrent();
        const found = list.find((l) => l.code === cur);
        setCurrent(cur === "en" ? "English" : found ? found.name : "English");
        clearInterval(iv);
      } else if (++tries > 80) clearInterval(iv);
    }, 250);
    return () => clearInterval(iv);
  }, []);

  const choose = (code, name) => {
    const combo = document.querySelector(".goog-te-combo");
    if (combo) { combo.value = code; combo.dispatchEvent(new Event("change")); }
    setCurrent(code === "en" ? "English" : name);
    setOpen(false); setQ("");
    if (code === "en") {
      document.cookie = "googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
      document.cookie = "googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=." + location.hostname + ";";
    }
  };

  const filtered = q ? langs.filter((l) => l.name.toLowerCase().includes(q.toLowerCase())) : langs;

  return html`<div class="langmenu notranslate" translate="no">
    <button class="lang-btn" onClick=${() => setOpen((o) => !o)} title="Change language">
      <span class="globe">🌐</span><span class="lang-cur">${current}</span><span class="caret">▾</span>
    </button>
    ${open && html`<div class="lang-backdrop" onClick=${() => setOpen(false)}></div>`}
    ${open && html`<div class="lang-pop">
      <input class="lang-search" placeholder="Search language…" value=${q}
        onInput=${(e) => setQ(e.target.value)} autoFocus=${true} />
      <div class="lang-list">
        <button class="lang-item" onClick=${() => choose("en", "English")}>English<span class="deftag">default</span></button>
        ${langs.length === 0 && html`<div class="lang-empty">Loading languages… (needs internet)</div>`}
        ${filtered.map((l) => html`<button key=${l.code} class="lang-item" onClick=${() => choose(l.code, l.name)}>${l.name}</button>`)}
        ${langs.length > 0 && filtered.length === 0 && html`<div class="lang-empty">No match</div>`}
      </div>
    </div>`}
  </div>`;
}

function App() {
  const [tab, setTab] = useState("overview");
  const [boot, setBoot] = useState({ model: null, engine: null, loading: true, error: null });
  const sim = useSimStore();

  useEffect(() => {
    Promise.all([api("/model"), api("/engine")]).then(
      ([model, engine]) => setBoot({ model, engine, loading: false, error: null }),
      (e) => setBoot({ model: null, engine: null, loading: false, error: e.message })
    );
  }, []);

  // run the baseline once the model is loaded so the Overview has data
  useEffect(() => { if (boot.model && !sim.result) sim.run({}); }, [boot.model]);

  if (boot.loading) return html`<div class="boot"><div class="boot-card"><div class="boot-flake">❄</div><${Loader} label="Connecting to simulation engine…" /></div></div>`;
  if (boot.error) return html`<div class="view" style=${{ padding: 24 }}><${ErrorBox} error=${boot.error} /></div>`;

  const Active = (TABS.find((t) => t.id === tab) || TABS[0]).view;
  const ctx = { ...sim, model: boot.model, engineInfo: boot.engine, goTo: setTab };

  return html`<${AppCtx.Provider} value=${ctx}>
    <div class="app">
      <header class="topbar">
        <div class="brand"><span class="flake">❄</span>
          <div>SnowFlow<small>Snow-Traffic Resilience Studio · forecast & policy</small></div>
        </div>
        <div class="topbar-spacer"></div>
        <${Badge} color=${boot.engine?.cpp ? "#16a34a" : "#0284c7"} title=${boot.engine?.cpp ? boot.engine.path : "Pure-JS reference solver"}>
          engine: ${boot.engine?.cpp ? "C++" : "JS"}
        <//>
        <${Badge} color="#6366f1">PySD-grounded<//>
        <${LanguageMenu} />
      </header>
      <nav class="nav">
        ${TABS.map((t) => html`<button key=${t.id} class=${tab === t.id ? "active" : ""} onClick=${() => setTab(t.id)}>
          <span class="nav-ico">${t.ico}</span>${t.label}</button>`)}
      </nav>
      <main class="main">
        <${Active} />
        <div class="view" style=${{ marginTop: 4 }}><${SourceNote} items=${VIEW_SOURCES[tab]} /></div>
      </main>
    </div>
  <//>`;
}

ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
