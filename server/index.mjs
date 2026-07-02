// index.mjs — zero-dependency Node backend for the Snow-Traffic SD tool.
// Serves the React client (static, CDN-based) and a small JSON API. Uses only
// the Node standard library, so it runs with `node server/index.mjs` — no install.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, normalize, extname } from "node:path";
import { runSimulation, findCppEngine, loadModel } from "./solver.mjs";
import { buildSurface, AXES, METRICS, PRESETS, BASELINE } from "./safety.mjs";
import { predict as predictRisk, riskMeta } from "./risk.mjs";
import { SCENARIOS, scenarioInsights, scenarioSweep, leverDefs } from "./scenarios.mjs";
import { getWeather, getIncidents, getNews, getSnow, getSources } from "./live.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");
const CLIENT = join(ROOT, "client");
const PORT = process.env.PORT ? Number(process.env.PORT) : 5173;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff2": "font/woff2",
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store" });
  res.end(body);
}

async function sendFileJson(res, relPath) {
  try {
    const txt = await readFile(join(ROOT, relPath), "utf8");
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(txt);
  } catch (e) {
    sendJson(res, 500, { error: `cannot read ${relPath}: ${e.message}` });
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 4e6) reject(new Error("body too large")); });
    req.on("end", () => resolve(data ? JSON.parse(data) : {}));
    req.on("error", reject);
  });
}

// Pipe a read stream to the response with error/cleanup handling so a mid-stream
// read error (e.g. a locked media file: EBUSY/EACCES/EIO) cannot crash the server.
function pipeStream(res, rs) {
  rs.on("error", () => { if (!res.headersSent) res.writeHead(500); res.destroy(); });
  res.on("close", () => rs.destroy());
  rs.pipe(res);
}

async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split("?")[0]);
  if (rel === "/" || rel === "") rel = "/index.html";
  // prevent path traversal
  const full = normalize(join(CLIENT, rel));
  if (!full.startsWith(CLIENT)) { res.writeHead(403); res.end("forbidden"); return; }
  try {
    const s = await stat(full);
    if (s.isDirectory()) return serveStatic(req, res, rel.replace(/\/?$/, "/index.html"));
    const type = MIME[extname(full)] || "application/octet-stream";
    const range = req && req.headers && req.headers.range;
    // HTTP Range support — required for smooth <video> playback / seeking of large media.
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        let start, end;
        if (m[1] === "" && m[2] !== "") {
          // suffix range "bytes=-N" -> the last N bytes (RFC 7233)
          const n = parseInt(m[2], 10);
          start = Math.max(0, s.size - (Number.isFinite(n) ? n : 0));
          end = s.size - 1;
        } else {
          start = m[1] ? parseInt(m[1], 10) : 0;
          end = m[2] ? parseInt(m[2], 10) : s.size - 1;
        }
        if (!Number.isFinite(start)) start = 0;
        if (!Number.isFinite(end) || end >= s.size) end = s.size - 1;
        if (start > end || start >= s.size) {
          res.writeHead(416, { "Content-Range": `bytes */${s.size}`, "Accept-Ranges": "bytes" });
          res.end();
          return;
        }
        res.writeHead(206, {
          "Content-Type": type,
          "Content-Range": `bytes ${start}-${end}/${s.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
          "Cache-Control": "public, max-age=3600",
        });
        return pipeStream(res, createReadStream(full, { start, end }));
      }
    }
    // Stream large files (video/images); buffer small text assets.
    if (s.size > 1_000_000) {
      res.writeHead(200, { "Content-Type": type, "Content-Length": s.size, "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=3600" });
      return pipeStream(res, createReadStream(full));
    } else {
      const buf = await readFile(full);
      res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes" });
      res.end(buf);
    }
  } catch {
    // SPA fallback to index.html for unknown non-asset routes
    if (!extname(full)) {
      try { const buf = await readFile(join(CLIENT, "index.html")); res.writeHead(200, { "Content-Type": MIME[".html"] }); res.end(buf); return; } catch { /* fallthrough */ }
    }
    res.writeHead(404); res.end("not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;
  try {
    if (path.startsWith("/api/")) {
      // ---- API ----
      if (path === "/api/health") return sendJson(res, 200, { ok: true, time: new Date().toISOString() });
      if (path === "/api/engine") { const bin = findCppEngine(); return sendJson(res, 200, { cpp: !!bin, path: bin || null, fallback: "js" }); }
      if (path === "/api/model") return sendJson(res, 200, loadModel());
      if (path === "/api/graphs/cld") return sendFileJson(res, "model/graphs/cld.json");
      if (path === "/api/graphs/submodels") return sendFileJson(res, "model/graphs/submodels.json");
      if (path === "/api/graphs/stock-flow") return sendFileJson(res, "model/graphs/stock-flow.json");
      if (path === "/api/data-fit") return sendFileJson(res, "model/data-fit.json");
      if (path === "/api/dataset") return sendFileJson(res, "model/dataset.json");
      if (path === "/api/spec") return sendFileJson(res, "model/spec/model-spec.json");
      if (path === "/api/citations") return sendFileJson(res, "model/citations.json");
      if (path === "/api/validation") return sendFileJson(res, "model/validation-report.json");
      if (path === "/api/scenarios") return sendJson(res, 200, SCENARIOS);
      if (path === "/api/scenario-insights") return sendJson(res, 200, scenarioInsights());
      if (path === "/api/scenario-levers") return sendJson(res, 200, leverDefs());
      if (path === "/api/live/weather") return sendJson(res, 200, await getWeather());
      if (path === "/api/live/incidents") return sendJson(res, 200, await getIncidents());
      if (path === "/api/live/news") return sendJson(res, 200, await getNews());
      if (path === "/api/live/snow") return sendJson(res, 200, await getSnow());
      if (path === "/api/live/sources") return sendJson(res, 200, getSources());
      if (path === "/api/safety/meta") return sendJson(res, 200, { axes: AXES, metrics: METRICS, presets: PRESETS, baseline: BASELINE });
      if (path === "/api/risk/meta") return sendJson(res, 200, riskMeta());

      if (req.method === "POST" && path === "/api/simulate") {
        const body = await readBody(req);
        const out = runSimulation(body);
        return sendJson(res, 200, out);
      }
      if (req.method === "POST" && path === "/api/safety/surface") {
        const body = await readBody(req);
        return sendJson(res, 200, buildSurface(body));
      }
      if (req.method === "POST" && path === "/api/risk/predict") {
        const body = await readBody(req);
        return sendJson(res, 200, predictRisk(body || {}));
      }
      if (req.method === "POST" && path === "/api/scenario-sweep") {
        const body = await readBody(req);
        return sendJson(res, 200, scenarioSweep(body || {}));
      }
      return sendJson(res, 404, { error: "unknown endpoint" });
    }
    // ---- static client ----
    return serveStatic(req, res, path);
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
});

server.listen(PORT, () => {
  const bin = findCppEngine();
  console.log(`\n  Snow-Traffic SD tool running at  http://localhost:${PORT}`);
  console.log(`  Simulation engine: ${bin ? "C++ (" + bin + ")" : "JavaScript fallback (C++ not built)"}`);
  console.log(`  Press Ctrl+C to stop.\n`);
});
