// Revision-3 Sobol analysis: first-order (S1) and total (ST) indices for ALL TEN
// adjustable inputs (reviewers: the r2 analysis covered only 5 of 10, leaving the
// rest fixed -> conditional indices). Saltelli design, Jansen estimators,
// mean-centred; N = 1024 base sample -> N*(k+2) = 12,288 model evaluations.
// Bootstrap CIs (500 resamples over the base-sample index) + half-sample
// convergence check (N=512 vs N=1024).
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

const N = 1024, r3 = rng(2024);
const draw = () => LEVERS.map((p) => p.min + r3() * (p.max - p.min));
const A = Array.from({ length: N }, draw), Bm = Array.from({ length: N }, draw);
console.error(`evaluating ${N * (K + 2)} runs...`);
const t0 = Date.now();
const fA = A.map((row, i) => { if (i % 128 === 0) console.error("A", i, ((Date.now()-t0)/1000|0)+"s"); return loss(row); });
const fB = Bm.map((row, i) => { if (i % 256 === 0) console.error("B", i); return loss(row); });
const fAB = [];
for (let k = 0; k < K; k++) {
  fAB.push(A.map((row, i) => { const rr = row.slice(); rr[k] = Bm[i][k]; return loss(rr); }));
  console.error("AB done", LEVERS[k].id, ((Date.now()-t0)/1000|0)+"s");
}

function jansen(fAs, fBs, fABs) {
  const n = fAs.length;
  const all = fAs.concat(fBs); const m = mean(all);
  const varTot = mean(all.map((v) => (v - m) ** 2));
  let s1 = 0, st = 0;
  for (let i = 0; i < n; i++) { s1 += fBs[i] * (fABs[i] - fAs[i]); st += (fAs[i] - fABs[i]) ** 2; }
  return { S1: s1 / n / varTot, ST: st / (2 * n) / varTot };
}

const idxAll = Array.from({ length: N }, (_, i) => i);
const full = LEVERS.map((p, k) => {
  const { S1, ST } = jansen(fA, fB, fAB[k]);
  return { id: p.id, S1: +S1.toFixed(3), ST: +ST.toFixed(3) };
});
// bootstrap over base-sample rows
const rB = rng(555);
const bsS1 = Array.from({ length: K }, () => []), bsST = Array.from({ length: K }, () => []);
for (let b = 0; b < 500; b++) {
  const idx = Array.from({ length: N }, () => Math.floor(rB() * N));
  for (let k = 0; k < K; k++) {
    const { S1, ST } = jansen(idx.map((i) => fA[i]), idx.map((i) => fB[i]), idx.map((i) => fAB[k][i]));
    bsS1[k].push(S1); bsST[k].push(ST);
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
full.forEach((f, k) => {
  f.S1_ci = [+q(bsS1[k], 0.025).toFixed(3), +q(bsS1[k], 0.975).toFixed(3)];
  f.ST_ci = [+q(bsST[k], 0.025).toFixed(3), +q(bsST[k], 0.975).toFixed(3)];
});
// half-sample convergence
const half = LEVERS.map((p, k) => {
  const n2 = N / 2;
  const { S1, ST } = jansen(fA.slice(0, n2), fB.slice(0, n2), fAB[k].slice(0, n2));
  return { id: p.id, S1: +S1.toFixed(3), ST: +ST.toFixed(3) };
});
const sumS1 = full.reduce((s, f) => s + Math.max(0, f.S1), 0);
writeFileSync("sobol_r3.json", JSON.stringify({ N, runs: N * (K + 2), full, half, sumS1: +sumS1.toFixed(3) }, null, 1));
console.error("DONE", JSON.stringify(full));
