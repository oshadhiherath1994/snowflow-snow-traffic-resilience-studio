// core.mjs — shared contract for every view: React + htm bindings, hooks,
// the API client, and small formatting / colour helpers. All views import from here.
// Third-party libs are global (loaded as UMD in index.html).

export const React = window.React;
export const ReactDOM = window.ReactDOM;
export const d3 = window.d3;
export const Plotly = window.Plotly;
export const L = window.L; // Leaflet (live world map)
export const html = window.htm.bind(React.createElement);
export const Fragment = React.Fragment;

export const {
  useState, useEffect, useRef, useMemo, useCallback,
  useContext, createContext, useLayoutEffect,
} = React;

// Shared app/simulation context (provided by app.mjs, consumed by views).
export const AppCtx = createContext(null);

// ---------- API client ----------
const getCache = new Map();

export async function api(path, body) {
  const key = path;
  if (!body && getCache.has(key)) return getCache.get(key);
  const opts = body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : undefined;
  const res = await fetch("/api" + path, opts);
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
    throw new Error(`API ${path}: ${msg}`);
  }
  const data = await res.json();
  if (!body) getCache.set(key, data);
  return data;
}

// GET hook with loading / error state.
export function useFetch(path, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api(path).then(
      (data) => live && setState({ data, error: null, loading: false }),
      (error) => live && setState({ data: null, error: error.message, loading: false })
    );
    return () => { live = false; };
    // eslint-disable-next-line
  }, deps);
  return state;
}

// ---------- formatting ----------
export function fmt(x, digits = 2) {
  if (x == null || !isFinite(x)) return "–";
  const a = Math.abs(x);
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) return x.toExponential(1);
  if (a >= 1000) return x.toLocaleString(undefined, { maximumFractionDigits: 0 });
  return Number(x.toFixed(digits)).toString();
}
export const cx = (...xs) => xs.filter(Boolean).join(" ");

// ---------- colours ----------
// Polarity of causal links: '+' reinforcing (blue), '-' opposing (red) — matches the project diagrams.
export const POLARITY = { "+": "#3b82f6", "-": "#ef4444" };

// Safety colour bands (Li 2026 x100): >=75 safe, 50-75 caution, 25-50 hazardous, <25 critical.
export function safetyColor(v /* 0-100 */) {
  if (v >= 75) return "#22c55e";
  if (v >= 50) return "#a3e635";
  if (v >= 25) return "#f59e0b";
  return "#ef4444";
}
export function safetyBand(v) {
  if (v >= 75) return "Safe";
  if (v >= 50) return "Caution";
  if (v >= 25) return "Hazardous";
  return "Critical";
}

// Continuous diverging scale (red->amber->green) for surfaces / heat encodings.
export const SAFETY_COLORSCALE = [
  [0.0, "#7f1d1d"], [0.2, "#ef4444"], [0.4, "#f59e0b"],
  [0.6, "#facc15"], [0.8, "#a3e635"], [1.0, "#16a34a"],
];

// Submodel palette (shared with the graph generator).
export const SUBMODEL_COLORS = {
  climate_weather: "#3b82f6",
  road_surface: "#0ea5e9",
  traffic_exposure: "#22c55e",
  accident_risk_safety: "#ef4444",
  prevention_logistics: "#a855f7",
  economic_consequence: "#f59e0b",
};

// Resize observer hook (for responsive SVG/Plotly).
export function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ width: 800, height: 520 });
  useLayoutEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setSize({ width: Math.max(320, r.width), height: Math.max(280, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

// ---------- source catalogue (data & literature behind each page) ----------
const S = {
  dataset: { label: "Project dataset — updated expressway obs. (n=740, OLS R²=0.44)", url: null },
  gbm: { label: "Gradient-boosting risk model (shuffled 5-fold R²=0.45, LOSO R²=0.21)", url: null },
  alirezaei: { label: "Alirezaei 2017 (Systems)", url: "https://doi.org/10.3390/systems5010006" },
  du: { label: "Du 2026 (Adv. Control Appl.)", url: "https://doi.org/10.1002/adc2.70044" },
  hong: { label: "Hong & Yun 2024 (PLoS ONE)", url: "https://doi.org/10.1371/journal.pone.0303605" },
  wang: { label: "Wang 2024 (Sustainability)", url: "https://doi.org/10.3390/su16020888" },
  zhang: { label: "Zhang 2021 (J. Adv. Transp.)", url: "https://doi.org/10.1155/2021/2474784" },
  goh: { label: "Goh & Love 2012 (Safety Science)", url: "https://doi.org/10.1016/j.ssci.2012.03.002" },
  zischg: { label: "Zischg 2005 (NHESS)", url: "https://doi.org/10.5194/nhess-5-821-2005" },
  kizito: { label: "Kizito & Semwanga 2020 (IJSDA)", url: "https://doi.org/10.4018/IJSDA.2020040102" },
  ihueze: { label: "Ihueze & Onwurah 2018 (AAP)", url: "https://doi.org/10.1016/j.aap.2017.12.016" },
  desilva: { label: "De Silva et al. 2024 (Transport Policy)", url: "https://doi.org/10.1016/j.tranpol.2024.01.004" },
  li: { label: "Li et al. 2026 (J. Phys. Conf. Ser.)", url: "https://doi.org/10.1088/1742-6596/3171/1/012038" },
  pysd: { label: "PySD (Houghton & Siegel)", url: "https://doi.org/10.21105/joss.04329" },
  openmeteo: { label: "Open-Meteo", url: "https://open-meteo.com/" },
  metoffice: { label: "Met Office", url: "https://www.metoffice.gov.uk/" },
  gdelt: { label: "GDELT Project", url: "https://www.gdeltproject.org/" },
  broadcasters: { label: "BBC · CNN · Al Jazeera · Sky News · Reuters", url: null },
  esri: { label: "Esri World Imagery", url: "https://www.esri.com/" },
  about: { label: "full reference list on the About tab", url: null },
};

// which sources back each page (keyed by tab id)
export const VIEW_SOURCES = {
  overview: [S.dataset, S.about],
  submodels: [S.alirezaei, S.desilva, S.goh, S.dataset],
  cld: [S.alirezaei, S.du, S.hong, S.wang, S.goh, S.dataset],
  sfd: [S.alirezaei, S.du, S.hong, S.zhang, S.zischg, S.dataset],
  simulator: [S.dataset, S.alirezaei, S.goh, S.ihueze, S.pysd],
  forecast: [S.dataset, S.gbm, S.du, S.wang],
  safety: [S.du, S.wang, S.li, S.hong],
  data: [S.dataset],
  validation: [S.pysd, S.dataset],
  home: [S.openmeteo, S.metoffice, S.gdelt, S.broadcasters, S.esri],
  about: [S.about],
};
