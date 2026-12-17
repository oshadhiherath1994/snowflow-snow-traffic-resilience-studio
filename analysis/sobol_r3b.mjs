// Revision-3 Sobol re-estimation with a LOW-VARIANCE first-order estimator (Janon/Monod)
// and a LARGER base sample, to fix the S1 > ST inconsistency flagged in review.
//   - First-order S1: Janon (2014) correlation-ratio estimator (bounded, efficient).
//   - Total ST: Jansen (1999) estimator.
//   - Base sample N (set below); runs = N*(K+2). Bootstrap CIs + half-sample check.
import { readFileSync, writeFileSync } from "node:fs";
import { buildModel24 } from "./model24.mjs";

import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("..", import.meta.url)).replace(/[\/]$/, "");
const { simulate } = await import("file://" + REPO + "/engine/js/simulate.mjs");
const MODEL = buildModel24(REPO);

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const trapz = (t, y) => { let s = 0; for (let i = 1; i < t.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (t[i] - t[i - 1]); return s; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

const LEVERS = MODEL.params.filter((p) => p.lever);
const K = LEVERS.length;
const loss = (row) => {
  const scn = {}; LEVERS.forEach((p, k) => (scn[p.id] = row[k]));
  const r = simulate(MODEL, scn);
  return trapz(r.t, r.series.economic_loss);
};

const N = 4096, r3 = rng(2024);
const draw = () => LEVERS.map((p) => p.min + r3() * (p.max - p.min));
const A = Array.from({ length: N }, draw), Bm = Array.from({ length: N }, draw);
console.error(`evaluating ${N * (K + 2)} runs...`);
const t0 = Date.now();
const fA = A.map((row, i) => { if (i % 256 === 0) console.error("A", i, ((Date.now()-t0)/1000|0)+"s"); return loss(row); });
const fB = Bm.map((row, i) => { if (i % 512 === 0) console.error("B", i); return loss(row); });
const fAB = [];
for (let k = 0; k < K; k++) {
  fAB.push(A.map((row, i) => { const rr = row.slice(); rr[k] = Bm[i][k]; return loss(rr); }));
  console.error("AB done", LEVERS[k].id, ((Date.now()-t0)/1000|0)+"s");
}

// Janon first-order estimator (uses fA and fABi):
//  S_i = [ <fA*fABi> - <(fA+fABi)/2>^2 ] / [ <(fA^2+fABi^2)/2> - <(fA+fABi)/2>^2 ]
function janonS1(fAs, fABs) {
  const n = fAs.length;
  let sProd = 0, sMean = 0, sSq = 0;
  for (let i = 0; i < n; i++) {
    sProd += fAs[i] * fABs[i];
    sMean += 0.5 * (fAs[i] + fABs[i]);
    sSq += 0.5 * (fAs[i] * fAs[i] + fABs[i] * fABs[i]);
  }
  const m2 = (sMean / n) ** 2;
  return (sProd / n - m2) / (sSq / n - m2);
}
// Jansen total estimator (uses full A/B variance):
function jansenST(fAs, fBs, fABs) {
  const all = fAs.concat(fBs); const m = mean(all);
  const V = mean(all.map((v) => (v - m) ** 2));
  let st = 0; const n = fAs.length;
  for (let i = 0; i < n; i++) st += (fAs[i] - fABs[i]) ** 2;
  return (st / (2 * n)) / V;
}

const full = LEVERS.map((p, k) => ({
  id: p.id,
  S1: +janonS1(fA, fAB[k]).toFixed(3),
  ST: +jansenST(fA, fB, fAB[k]).toFixed(3),
}));

// bootstrap over base-sample rows
const rB = rng(555);
const bsS1 = Array.from({ length: K }, () => []), bsST = Array.from({ length: K }, () => []);
for (let b = 0; b < 500; b++) {
  const idx = Array.from({ length: N }, () => Math.floor(rB() * N));
  const fAb = idx.map((i) => fA[i]), fBb = idx.map((i) => fB[i]);
  for (let k = 0; k < K; k++) {
    const fABb = idx.map((i) => fAB[k][i]);
    bsS1[k].push(janonS1(fAb, fABb));
    bsST[k].push(jansenST(fAb, fBb, fABb));
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
full.forEach((f, k) => {
  f.S1_ci = [+q(bsS1[k], 0.025).toFixed(3), +q(bsS1[k], 0.975).toFixed(3)];
  f.ST_ci = [+q(bsST[k], 0.025).toFixed(3), +q(bsST[k], 0.975).toFixed(3)];
});
// half-sample convergence (first N/2)
const half = LEVERS.map((p, k) => ({
  id: p.id,
  S1: +janonS1(fA.slice(0, N / 2), fAB[k].slice(0, N / 2)).toFixed(3),
  ST: +jansenST(fA.slice(0, N / 2), fB.slice(0, N / 2), fAB[k].slice(0, N / 2)).toFixed(3),
}));
const sumS1 = full.reduce((s, f) => s + Math.max(0, f.S1), 0);
const anyViolation = full.some((f) => f.S1 > f.ST + 0.02);
writeFileSync("sobol_r3b.json", JSON.stringify({ N, runs: N * (K + 2), estimator: "Janon S1 / Jansen ST", full, half, sumS1: +sumS1.toFixed(3), anyS1gtST: anyViolation }, null, 1));
console.error("DONE sumS1=", sumS1.toFixed(3), "anyS1>ST?", anyViolation);
console.error(JSON.stringify(full.map(f => `${f.id}: S1 ${f.S1}${JSON.stringify(f.S1_ci)} ST ${f.ST}${JSON.stringify(f.ST_ci)}`), null, 1));
