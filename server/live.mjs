// live.mjs — live world data for the Home map, fetched SERVER-SIDE (no browser CORS,
// no API keys, no npm deps — only node:https). Layers & sources:
//   • NEWS     — live snow/winter road news from BBC, CNN, Al Jazeera, Sky News & Reuters,
//                geolocated via GDELT 2.0 (each marker tagged + coloured by its broadcaster).
//   • SNOW NOW — current snowing areas worldwide from Open-Meteo (open-meteo.com); the UK
//                Met Office (metoffice.gov.uk) is credited as an additional reference source.
//   • CITY RISK— live winter weather / snow-risk for cold-region cities (Open-Meteo).
// Every call has a timeout and falls back to a bundled snapshot, clearly labelled.
import https from "node:https";

const TTL = 10 * 60 * 1000;
const cache = new Map();

function getJSON(url, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "SnowFlow-SD-Tool/2.0" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) return getJSON(res.headers.location, timeout).then(resolve, reject);
      let data = ""; res.on("data", (c) => (data += c));
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    });
    req.on("error", reject);
    req.setTimeout(timeout, () => req.destroy(new Error("timeout")));
  });
}
async function cached(key, producer) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  const v = await producer();
  cache.set(key, { t: Date.now(), v });
  return v;
}
const num = (x) => (x == null || Number.isNaN(+x) ? 0 : +x);
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const nowIso = () => new Date().toISOString();

// ---- broadcaster news sources ----
export const SOURCES = [
  { key: "bbc", name: "BBC", domains: ["bbc.co.uk", "bbc.com"], color: "#bb1919", url: "https://www.bbc.com/news" },
  { key: "cnn", name: "CNN", domains: ["cnn.com"], color: "#cc0000", url: "https://www.cnn.com" },
  { key: "aljazeera", name: "Al Jazeera", domains: ["aljazeera.com"], color: "#fa9000", url: "https://www.aljazeera.com" },
  { key: "sky", name: "Sky News", domains: ["news.sky.com"], color: "#0c5ba6", url: "https://news.sky.com" },
  { key: "reuters", name: "Reuters", domains: ["reuters.com"], color: "#ff8000", url: "https://www.reuters.com" },
];
const SNOW_Q = '(snow OR snowfall OR blizzard OR "winter storm" OR "snow storm" OR ice OR "cold snap")';
const domainClause = (src) => "(" + src.domains.map((d) => "domainis:" + d).join(" OR ") + ")";
const allDomains = "(" + SOURCES.flatMap((s) => s.domains).map((d) => "domainis:" + d).join(" OR ") + ")";
const sourceForDomain = (domain) => SOURCES.find((s) => s.domains.some((d) => (domain || "").includes(d)));

// ---- LIVE NEWS (geolocated, per broadcaster -> blinking markers) ----
async function geoForSource(src) {
  const q = encodeURIComponent(`${SNOW_Q} ${domainClause(src)} sourcelang:eng`);
  const url = `https://api.gdeltproject.org/api/v2/geo/geo?query=${q}&format=GeoJSON&timespan=3d`;
  const r = await getJSON(url, 13000);
  return (r.features || []).filter((f) => f.geometry && f.geometry.coordinates).slice(0, 30).map((f) => {
    const [lon, lat] = f.geometry.coordinates; const p = f.properties || {};
    return { lat, lon, name: p.name || "", count: +p.count || 1, source: src.key, sourceName: src.name, color: src.color, html: (p.html || "").slice(0, 500) };
  });
}
export async function getIncidents() {
  return cached("incidents", async () => {
    const settled = await Promise.allSettled(SOURCES.map(geoForSource));
    const points = settled.flatMap((s) => (s.status === "fulfilled" ? s.value : []));
    const live = settled.some((s) => s.status === "fulfilled" && s.value.length >= 0) && points.length > 0;
    if (live) return { source: "live", provider: "GDELT 2.0 GEO — BBC · CNN · Al Jazeera · Sky News · Reuters", windowLabel: "last 72 hours", fetchedAt: nowIso(), points };
    return { source: "snapshot", provider: "offline fallback (broadcaster news unavailable)", windowLabel: "last 72 hours", fetchedAt: nowIso(), points: snapshotIncidents() };
  });
}

// ---- LIVE NEWS TICKER (articles with source) ----
export async function getNews() {
  return cached("news", async () => {
    try {
      const q = encodeURIComponent(`${SNOW_Q} ${allDomains} sourcelang:eng`);
      const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${q}&mode=artlist&format=json&maxrecords=40&sort=datedesc`;
      const r = await getJSON(url, 13000);
      const articles = (r.articles || []).map((a) => {
        const s = sourceForDomain(a.domain);
        return { title: a.title, url: a.url, domain: a.domain, source: s?.key || "other", sourceName: s?.name || a.domain, color: s?.color || "#64748b", country: a.sourcecountry, date: a.seendate };
      }).filter((a) => a.source !== "other");
      if (articles.length) return { source: "live", provider: "GDELT 2.0 DOC", fetchedAt: nowIso(), articles };
      return { source: "snapshot", provider: "offline fallback", fetchedAt: nowIso(), articles: snapshotNews() };
    } catch (e) {
      return { source: "snapshot", provider: "offline fallback", fetchedAt: nowIso(), articles: snapshotNews(), error: String(e.message || e) };
    }
  });
}

// ---- CURRENT SNOWING AREAS (global grid, Open-Meteo) ----
function snowGridPoints() {
  // June = Northern-hemisphere summer, Southern-hemisphere winter; sample both + the Arctic.
  const lats = [-52, -44, -36, 34, 42, 48, 54, 60, 66, 72];
  const pts = [];
  for (const lat of lats) for (let lon = -174; lon <= 174; lon += 18) pts.push([lat, lon]);
  return pts;
}
export async function getSnow() {
  return cached("snow", async () => {
    const grid = snowGridPoints();
    try {
      const lat = grid.map((p) => p[0]).join(",");
      const lon = grid.map((p) => p[1]).join(",");
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=snowfall,temperature_2m&wind_speed_unit=ms&timezone=GMT`;
      const r = await getJSON(url, 12000);
      const arr = Array.isArray(r) ? r : [r];
      const obsTime = arr.find((d) => d.current && d.current.time)?.current?.time || null;
      const points = arr.map((d, i) => ({ lat: grid[i][0], lon: grid[i][1], snowfall: round(num(d.current?.snowfall), 2), temp: round(num(d.current?.temperature_2m), 1) }))
        .filter((p) => p.snowfall > 0.01);
      return { source: "live", provider: "Open-Meteo (open-meteo.com)", reference: "Met Office (metoffice.gov.uk)", obsTime, fetchedAt: nowIso(), snowingCells: points.length, points };
    } catch (e) {
      return { source: "snapshot", provider: "Open-Meteo (offline fallback)", reference: "Met Office", obsTime: null, fetchedAt: nowIso(), points: snapshotSnow(), snowingCells: 6, error: String(e.message || e) };
    }
  });
}

// ---- CITY WINTER RISK (Open-Meteo) ----
const CITIES = [
  ["Sapporo", 43.06, 141.35, "JP"], ["Niigata", 37.92, 139.04, "JP"], ["Nagaoka", 37.45, 138.85, "JP"], ["Aomori", 40.82, 140.74, "JP"],
  ["Buffalo", 42.89, -78.88, "US"], ["Minneapolis", 44.98, -93.27, "US"], ["Denver", 39.74, -104.99, "US"], ["Chicago", 41.85, -87.65, "US"],
  ["Anchorage", 61.22, -149.90, "US"], ["Montreal", 45.50, -73.57, "CA"], ["Toronto", 43.65, -79.38, "CA"], ["Calgary", 51.05, -114.07, "CA"],
  ["Oslo", 59.91, 10.75, "NO"], ["Stockholm", 59.33, 18.07, "SE"], ["Helsinki", 60.17, 24.94, "FI"], ["Moscow", 55.75, 37.62, "RU"],
  ["Harbin", 45.80, 126.53, "CN"], ["Seoul", 37.57, 126.98, "KR"], ["Reykjavik", 64.15, -21.94, "IS"], ["Innsbruck", 47.27, 11.39, "AT"],
  ["Munich", 48.14, 11.58, "DE"], ["Almaty", 43.24, 76.95, "KZ"], ["Ulaanbaatar", 47.89, 106.91, "MN"], ["Bariloche", -41.13, -71.31, "AR"], ["Queenstown", -45.03, 168.66, "NZ"],
];
function snowRisk(t, snowMm, wind) {
  const cold = Math.max(0, Math.min(1, (2 - t) / 12)), snow = Math.max(0, Math.min(1, snowMm / 5)), w = Math.max(0, Math.min(1, wind / 12));
  return Math.round(100 * Math.min(1, 0.55 * snow + 0.3 * cold + 0.15 * w));
}
export async function getWeather() {
  return cached("weather", async () => {
    try {
      const lat = CITIES.map((c) => c[1]).join(","), lon = CITIES.map((c) => c[2]).join(",");
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,snowfall,wind_speed_10m&wind_speed_unit=ms&timezone=GMT`;
      const r = await getJSON(url); const arr = Array.isArray(r) ? r : [r];
      const obsTime = arr.find((d) => d.current && d.current.time)?.current?.time || null;
      const points = arr.map((d, i) => {
        const c = d.current || {}, temp = num(c.temperature_2m), snow = num(c.snowfall) * 10, wind = num(c.wind_speed_10m);
        return { city: CITIES[i][0], country: CITIES[i][3], lat: CITIES[i][1], lon: CITIES[i][2], temp: round(temp, 1), snowfall: round(snow, 2), wind: round(wind, 1), risk: snowRisk(temp, snow, wind) };
      });
      return { source: "live", provider: "Open-Meteo (open-meteo.com)", obsTime, fetchedAt: nowIso(), points };
    } catch (e) {
      return { source: "snapshot", provider: "Open-Meteo (offline fallback)", obsTime: null, fetchedAt: nowIso(), points: snapshotWeather(), error: String(e.message || e) };
    }
  });
}

// ---- source metadata for the credits panel ----
export function getSources() {
  return {
    layers: [
      { id: "news", label: "Live snow/winter news", provider: "GDELT 2.0 Project", url: "https://www.gdeltproject.org/", note: "Geolocated articles from the broadcasters below (last 72h).", broadcasters: SOURCES },
      { id: "snow", label: "Current snowing areas", provider: "Open-Meteo", url: "https://open-meteo.com/", reference: { name: "Met Office", url: "https://www.metoffice.gov.uk/" }, note: "Live global current-snowfall grid; Met Office credited as an additional reference source." },
      { id: "weather", label: "City winter risk", provider: "Open-Meteo", url: "https://open-meteo.com/", note: "Live temperature, snowfall and wind for cold-region cities." },
      { id: "basemap", label: "Satellite imagery", provider: "Esri World Imagery", url: "https://www.esri.com/", note: "Map base layer." },
    ],
  };
}

// ---- offline fallbacks ----
function snapshotWeather() {
  const seed = [3, 5, 1, 6, 2, 8, 4, 3, 5, 7, 6, 2, 4, 3, 5, 6, 7, 8, 3, 4, 5, 2, 3, 6, 9];
  return CITIES.map((c, i) => { const s = seed[i % seed.length], temp = -1 - (s % 7), snow = (s % 5) * 0.8, wind = 2 + (s % 6); return { city: c[0], country: c[3], lat: c[1], lon: c[2], temp, snowfall: round(snow, 1), wind, risk: snowRisk(temp, snow, wind) }; });
}
function snapshotSnow() {
  return [{ lat: 66, lon: -42, snowfall: 1.2, temp: -8 }, { lat: 72, lon: 90, snowfall: 0.8, temp: -12 }, { lat: -52, lon: -70, snowfall: 1.5, temp: -4 },
    { lat: -44, lon: 168, snowfall: 0.9, temp: -2 }, { lat: 60, lon: 100, snowfall: 0.5, temp: -6 }, { lat: 34, lon: 76, snowfall: 0.7, temp: -3 }];
}
function snapshotIncidents() {
  const s = (k) => SOURCES.find((x) => x.key === k);
  return [
    { lat: 42.89, lon: -78.88, name: "Buffalo, NY", count: 9, ...tag(s("cnn")), html: "Multi-vehicle pileup on I-90 amid lake-effect snow." },
    { lat: 37.92, lon: 139.04, name: "Niigata, JP", count: 6, ...tag(s("reuters")), html: "Heavy snow slows Kan-Etsu Expressway." },
    { lat: 51.51, lon: -0.13, name: "London, UK", count: 7, ...tag(s("bbc")), html: "Snow and ice disrupt roads; warnings issued." },
    { lat: 59.91, lon: 10.75, name: "Oslo, NO", count: 4, ...tag(s("sky")), html: "Snowstorm triggers road closures and collisions." },
    { lat: 45.80, lon: 126.53, name: "Harbin, CN", count: 5, ...tag(s("aljazeera")), html: "Icy roads lead to chain-reaction crashes." },
    { lat: 41.85, lon: -87.65, name: "Chicago, US", count: 7, ...tag(s("cnn")), html: "Blizzard conditions, dozens of accidents on I-94." },
  ];
}
const tag = (s) => ({ source: s.key, sourceName: s.name, color: s.color });
function snapshotNews() {
  const s = (k) => SOURCES.find((x) => x.key === k);
  return [
    { title: "Lake-effect snow triggers multi-car pileup on interstate", url: "#", domain: "cnn.com", ...tagN(s("cnn")) },
    { title: "Snow and ice: travel disruption and road warnings across the UK", url: "#", domain: "bbc.co.uk", ...tagN(s("bbc")) },
    { title: "Heavy snowfall strands vehicles on mountain expressway", url: "#", domain: "reuters.com", ...tagN(s("reuters")) },
    { title: "Blizzard forces highway closures across the region", url: "#", domain: "news.sky.com", ...tagN(s("sky")) },
    { title: "Cold snap brings icy roads and accidents", url: "#", domain: "aljazeera.com", ...tagN(s("aljazeera")) },
  ];
}
const tagN = (s) => ({ source: s.key, sourceName: s.name, color: s.color, country: "", date: "" });
