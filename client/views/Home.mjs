// Home.mjs — live world satellite map for policymakers. Layers:
//   • NEWS  — blinking markers of live snow/winter road news, one colour per broadcaster
//             (BBC · CNN · Al Jazeera · Sky News · Reuters), geolocated via GDELT.
//   • SNOW  — where it is currently snowing worldwide (Open-Meteo; Met Office credited).
//   • RISK  — live winter snow-risk for cold-region cities (Open-Meteo).
// Every layer credits its source; a side panel lists all data sources with links.
import { html, useState, useEffect, useRef, L, api, useFetch, fmt, cx } from "../lib/core.mjs";
import { Card, Stat, Badge, Loader, Segmented, Empty } from "../lib/shared.mjs";

const SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const riskColor = (r) => (r >= 70 ? "#e11d48" : r >= 45 ? "#f59e0b" : r >= 20 ? "#a3e635" : "#16a34a");
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// GDELT seendate "YYYYMMDDTHHMMSSZ" -> "30 Jun, 14:20 UTC"
function fmtSeen(s) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec(String(s || ""));
  if (!m) return s ? String(s) : "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
}
// ISO / Open-Meteo "YYYY-MM-DDTHH:MM" (UTC) -> local/UTC string
function fmtTime(s) {
  if (!s) return "—";
  const hasTz = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
  let d = new Date(hasTz ? s : s + "Z");
  if (isNaN(d)) d = new Date(s);
  return isNaN(d) ? String(s) : d.toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
}

export function Home() {
  const sources = useFetch("/live/sources");
  const [data, setData] = useState({ news: null, incidents: null, snow: null, weather: null });
  const [loading, setLoading] = useState(true);
  const [updated, setUpdated] = useState(null);
  const [layer, setLayer] = useState("all");
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const groupsRef = useRef({});

  async function loadAll() {
    setLoading(true);
    const b = "?t=" + Date.now();
    const [news, incidents, snow, weather] = await Promise.all([
      api("/live/news" + b).catch(() => null), api("/live/incidents" + b).catch(() => null),
      api("/live/snow" + b).catch(() => null), api("/live/weather" + b).catch(() => null),
    ]);
    setData({ news, incidents, snow, weather }); setUpdated(Date.now()); setLoading(false);
  }
  useEffect(() => { loadAll(); const id = setInterval(loadAll, 5 * 60 * 1000); return () => clearInterval(id); }, []);

  // create the Leaflet map once
  useEffect(() => {
    if (!L || !elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, { worldCopyJump: true, minZoom: 2, maxZoom: 12 }).setView([28, 12], 2);
    L.tileLayer(SAT, { attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics", maxZoom: 12 }).addTo(map);
    groupsRef.current = { news: L.layerGroup().addTo(map), snow: L.layerGroup().addTo(map), risk: L.layerGroup().addTo(map) };
    mapRef.current = map;
    setTimeout(() => map.invalidateSize(), 200);
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  // (re)draw layers when data or the active layer changes
  useEffect(() => {
    const map = mapRef.current, g = groupsRef.current;
    if (!map || !g.news) return;
    g.news.clearLayers(); g.snow.clearLayers(); g.risk.clearLayers();
    const show = (k) => layer === "all" || layer === k;
    const newsWindow = data.incidents?.windowLabel || "last 72 hours";
    const newsFetched = fmtTime(data.incidents?.fetchedAt);
    const snowObs = fmtTime(data.snow?.obsTime || data.snow?.fetchedAt);
    const wxObs = fmtTime(data.weather?.obsTime || data.weather?.fetchedAt);

    if (show("news") && data.incidents) for (const p of data.incidents.points || []) {
      const icon = L.divIcon({ className: "", html: `<div class="news-blip" style="--c:${p.color || "#e11d48"}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
      L.marker([p.lat, p.lon], { icon }).bindPopup(
        `<span class="src-badge" style="background:${p.color}">${esc(p.sourceName)}</span> <b>${esc(p.name || "news")}</b>` +
        `<div style="font-size:11px;margin-top:4px;max-width:240px">${p.html || ""}</div>` +
        `<div style="font-size:10px;color:#64748b;margin-top:4px">Live news · GDELT + ${esc(p.sourceName)} · ${esc(newsWindow)} · fetched ${newsFetched}</div>`).addTo(g.news);
    }
    if (show("snow") && data.snow) for (const p of data.snow.points || []) {
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "", html: `<div class="snow-blip"></div>`, iconSize: [12, 12], iconAnchor: [6, 6] }) })
        .bindPopup(`<b>❄ Snowing now</b><br>${fmt(p.snowfall, 2)} cm/h · ${fmt(p.temp, 1)}°C<div style="font-size:10px;color:#64748b;margin-top:3px">Source: Open-Meteo · observed ${snowObs}</div>`).addTo(g.snow);
    }
    if (show("risk") && data.weather) for (const p of data.weather.points || []) {
      L.circleMarker([p.lat, p.lon], { radius: 6 + p.risk / 12, color: "#fff", weight: 1, fillColor: riskColor(p.risk), fillOpacity: 0.85 })
        .bindPopup(`<b>${esc(p.city)}, ${esc(p.country)}</b><br>snow-risk ${p.risk}/100 · ${fmt(p.temp, 1)}°C · snow ${fmt(p.snowfall, 1)}mm · wind ${fmt(p.wind, 1)}m/s<div style="font-size:10px;color:#64748b;margin-top:3px">Source: Open-Meteo · observed ${wxObs}</div>`).addTo(g.risk);
    }
  }, [data, layer]);

  const incidents = data.incidents?.points || [];
  const snowPts = data.snow?.points || [];
  const cities = data.weather?.points || [];
  const articles = data.news?.articles || [];
  const highRisk = cities.filter((c) => c.risk >= 60);
  const topCity = [...cities].sort((a, b) => b.risk - a.risk)[0];
  const livePill = (src) => html`<span class=${cx("live-pill", src === "live" ? "on" : "off")}>${src === "live" ? html`<span class="live-dot"></span>LIVE` : "snapshot"}</span>`;

  return html`<div class="view">
    <div class="callout"><span class="ico">🛰️</span><p><strong>Live world snow-traffic monitor.</strong> Blinking markers are live snow/winter road news from <strong>BBC, CNN, Al Jazeera, Sky News & Reuters</strong> (coloured by broadcaster). The blue dots show where it is <strong>snowing right now</strong>, and the round markers rate live winter risk for cold-region cities. Every layer credits its source on the right.</p></div>

    <div class="stat-row">
      <${Stat} label="Live news hotspots" value=${incidents.length} unit="locations" color="#e11d48" hint="geolocated snow/winter road-news points" />
      <${Stat} label="Areas snowing now" value=${snowPts.length} unit="grid cells" color="#3b82f6" hint="current global snowfall (Open-Meteo)" />
      <${Stat} label="High-risk cities" value=${highRisk.length} unit=${`of ${cities.length}`} color="#f59e0b" />
      <${Stat} label="Highest risk" value=${topCity ? topCity.city : "–"} unit=${topCity ? `${topCity.risk}/100` : ""} color=${topCity ? riskColor(topCity.risk) : "#64748b"} />
      <${Stat} label="Updated" value=${updated ? new Date(updated).toLocaleTimeString() : "…"} hint="auto-refreshes every 5 min" />
    </div>

    <div class="map-panel">
      <${Card} title="Live world satellite map" subtitle="Esri World Imagery · click any marker for source & details"
        right=${html`<div style=${{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <${Segmented} value=${layer} onChange=${setLayer} options=${[{ value: "all", label: "All" }, { value: "news", label: "News" }, { value: "snow", label: "Snow now" }, { value: "risk", label: "City risk" }]} />
          <button class="btn ghost" onClick=${loadAll} disabled=${loading}>${loading ? "…" : "↻ Refresh"}</button>
        </div>`}>
        <div class="map-host">
          ${!L && html`<div class="empty">The map library failed to load — this needs internet on first load (Leaflet via CDN).</div>`}
          <div ref=${elRef} class="map-wrap" style=${{ height: "64vh" }}></div>
          <div class="map-legend">
            <div style=${{ fontWeight: 700, marginBottom: 4 }}>Legend</div>
            <div><span class="news-blip" style=${{ "--c": "#e11d48", display: "inline-block", verticalAlign: "middle" }}></span> blinking = live news (by broadcaster)</div>
            <div><span class="snow-blip" style=${{ display: "inline-block", verticalAlign: "middle" }}></span> snowing now</div>
            <div><span style=${{ display: "inline-block", width: 11, height: 11, borderRadius: "50%", background: "#e11d48", verticalAlign: "middle" }}></span> city risk (red→green)</div>
          </div>
        </div>
        <div style=${{ display: "flex", gap: 14, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>
          <span class="tiny muted">News ${livePill(data.incidents?.source)} · ${data.incidents?.windowLabel || "72h"} · fetched ${fmtTime(data.incidents?.fetchedAt)}</span>
          <span class="tiny muted">Snow ${livePill(data.snow?.source)} · observed ${fmtTime(data.snow?.obsTime || data.snow?.fetchedAt)}</span>
          <span class="tiny muted">Weather ${livePill(data.weather?.source)} · observed ${fmtTime(data.weather?.obsTime || data.weather?.fetchedAt)}</span>
        </div>
        ${data.incidents?.source !== "live" && html`<p class="tiny muted" style=${{ marginTop: 6 }}>Live broadcaster feeds appear when the server reaches GDELT; showing a labelled snapshot meanwhile.</p>`}
      <//>

      <div style=${{ display: "flex", flexDirection: "column", gap: 16 }}>
        <${Card} title="Live news" subtitle=${data.news?.provider || "snow / winter road incidents"}>
          ${loading && !articles.length ? html`<${Loader} />` : articles.length ? html`<div class="news-list">
            ${articles.slice(0, 18).map((a, i) => html`<a key=${i} class="news-item" href=${a.url || "#"} target="_blank" rel="noreferrer">
              <span class="src-badge" style=${{ background: a.color || "#64748b" }}>${a.sourceName}</span> ${a.title || "(untitled)"}
              <div class="src">${a.domain || ""}${a.country ? " · " + a.country : ""}${a.date ? " · " + fmtSeen(a.date) : ""}</div>
            </a>`)}
          </div>` : html`<${Empty}>No live articles right now.<//>`}
        <//>

        <${Card} title="Data sources" subtitle="Every layer on the map, credited">
          ${sources.data ? html`<div>
            ${sources.data.layers.map((ly) => html`<div class="source-row" key=${ly.id}>
              <span class="source-dot" style=${{ background: ly.id === "news" ? "#e11d48" : ly.id === "snow" ? "#3b82f6" : ly.id === "weather" ? "#f59e0b" : "#64748b" }}></span>
              <div style=${{ flex: 1 }}>
                <div><strong>${ly.label}</strong> — <a href=${ly.url} target="_blank" rel="noreferrer">${ly.provider}</a>${ly.reference ? html` · ref: <a href=${ly.reference.url} target="_blank" rel="noreferrer">${ly.reference.name}</a>` : ""}</div>
                <div class="tiny muted">${ly.note || ""}</div>
                ${ly.broadcasters && html`<div class="broadcaster-chips">${ly.broadcasters.map((b) => html`<a key=${b.key} class="src-badge" style=${{ background: b.color, textDecoration: "none" }} href=${b.url} target="_blank" rel="noreferrer">${b.name}</a>`)}</div>`}
              </div>
            </div>`)}
            <p class="tiny muted" style=${{ marginTop: 8 }}>Note: no open feed publishes real-time individual road accidents worldwide, so live <em>news</em> of snow/ice incidents from the broadcasters above is used as the proxy. Weather & snow are live observations.</p>
          </div>` : html`<${Loader} />`}
        <//>
      </div>
    </div>
  </div>`;
}
