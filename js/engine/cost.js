// RunTracker v2 — què et passa factura: quant canvien la VFC i la FC en repòs després de cada tipus de dia. Funcions pures.
//
// Cada nit es compara amb la mediana de les ±3 setmanes (així la forma i l'època de l'any no hi compten) i una regressió
// reparteix la diferència entre el que vas fer 1, 2 i 3 dies abans, anar a dormir tard i dormir poc. Cal la regressió
// perquè les sortides se solapen: una fàcil l'endemà d'una llarga semblaria més dura del que és.
// Un efecte només és «clar» si l'interval del 99 % no toca el zero. És una associació, no una prova de causa.

import { actLoad } from "./load.js";
import { isQuality } from "./insights.js";
import { SIGNALS, addDays, isIll } from "./health.js";

export const COST = { minNights: 60, minEvents: 8, window: 21, minAround: 14, z: 2.58, lags: 3, longFactor: 1.25, lateMin: 60, shortSec: 3600 };
export const FACTORS = { long: "Llarga", quality: "Qualitat", easy: "Fàcil", strength: "Força", late: "Dormir tard", short: "Dormir poc" };

const isNum = v => typeof v === "number" && Number.isFinite(v);
const median = xs => { const a = [...xs].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/** Tipus de cada dia: qualitat > llarga (1,25 vegades la mediana de les 8 setmanes anteriors) > fàcil > força. */
export function dayTypes(acts, sessions = []) {
  const by = {};
  for (const a of acts) { if (!(actLoad(a) > 0)) continue; const d = by[a.date] ||= { km: 0, q: false }; d.km += a.distance || 0; d.q ||= isQuality(a); }
  const dates = Object.keys(by).sort(), out = {};
  for (const s of sessions || []) if (!s.deleted) out[s.date] = "strength";
  for (const d of dates) {
    const from = addDays(d, -56), prev = dates.filter(x => x >= from && x < d).map(x => by[x].km);
    out[d] = by[d].q ? "quality" : prev.length >= 6 && by[d].km >= COST.longFactor * median(prev) ? "long" : "easy";
  }
  return out;
}

/** Inversa d'una matriu simètrica petita (Gauss-Jordan). null si no es pot invertir. */
function invert(A) {
  const n = A.length, M = A.map((r, i) => [...r, ...r.map((_, j) => +(i === j))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-9) return null;
    [M[c], M[p]] = [M[p], M[c]];
    const k = M[c][c]; M[c] = M[c].map(v => v / k);
    for (let r = 0; r < n; r++) if (r !== c && M[r][c]) { const f = M[r][c]; M[r] = M[r].map((v, j) => v - f * M[c][j]); }
  }
  return M.map(r => r.slice(n));
}

/** Mínims quadrats amb l'error eixamplat segons com s'assemblen les nits seguides. */
export function regress(X, y) {
  const p = X[0].length, n = y.length;
  if (n <= p + 10) return null;
  const XtX = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => X.reduce((s, r) => s + r[i] * r[j], 0)));
  const inv = invert(XtX); if (!inv) return null;
  const Xty = Array.from({ length: p }, (_, i) => X.reduce((s, r, k) => s + r[i] * y[k], 0));
  const b = inv.map(r => r.reduce((s, v, j) => s + v * Xty[j], 0));
  const e = y.map((v, k) => v - X[k].reduce((s, x, j) => s + x * b[j], 0));
  const sse = e.reduce((s, v) => s + v * v, 0);
  if (!(sse > 0)) return null;
  const rho = Math.max(0, Math.min(0.8, e.slice(1).reduce((s, v, i) => s + v * e[i], 0) / sse));
  const s2 = sse / (n - p) * (1 + rho) / (1 - rho);
  return { b, se: inv.map((r, i) => Math.sqrt(s2 * r[i])) };
}

/**
 * @returns {{ nights:number, need:number, late:number|null, signals: Array<{key,label,unit,dir,nights,rows:Array<{key,label,lag,n,eff,lo,hi,clear,bad}>}>, few: Array<{key,label,n}> }}
 */
export function trainingCost({ wellness, eps = [], acts, sessions = [] }) {
  const days = (wellness && wellness.days) || {}, all = Object.keys(days).sort(), types = dayTypes(acts, sessions);
  const ok = all.filter(d => !isIll(d, eps, 2));
  const beds = ok.map(d => days[d].bedMin).filter(isNum), sleeps = ok.map(d => days[d].sleepSec).filter(isNum);
  const bedLimit = beds.length >= 30 ? median(beds) + COST.lateMin : null, sleepLimit = sleeps.length >= 30 ? median(sleeps) - COST.shortSec : null;
  const terms = [];
  for (const k of ["long", "quality", "easy"]) for (let lag = 1; lag <= COST.lags; lag++) terms.push({ key: k, lag, hit: d => types[addDays(d, -lag)] === k });
  terms.push({ key: "strength", lag: 1, hit: d => types[addDays(d, -1)] === "strength" });
  if (bedLimit != null) terms.push({ key: "late", lag: 1, hit: d => isNum(days[d].bedMin) && days[d].bedMin > bedLimit });
  if (sleepLimit != null) terms.push({ key: "short", lag: 1, hit: d => isNum(days[d].sleepSec) && days[d].sleepSec < sleepLimit });

  const few = new Map(), signals = [];
  for (const sig of SIGNALS.filter(s => s.key === "hrv" || s.key === "rhr")) {
    const f = sig.log ? Math.log : x => x;
    const pts = ok.filter(d => isNum(days[d][sig.field]) && days[d][sig.field] > 0).map(d => ({ d, t: Date.parse(d + "T12:00:00Z") / 864e5, v: f(days[d][sig.field]) }));
    const rows = [];
    for (const p of pts) {
      const near = pts.filter(q => q !== p && Math.abs(q.t - p.t) <= COST.window).map(q => q.v);
      if (near.length >= COST.minAround) rows.push({ d: p.d, y: p.v - median(near) });
    }
    const out = { key: sig.key, label: sig.label, unit: sig.unit, dir: sig.dir, nights: rows.length, rows: [] };
    signals.push(out);
    if (rows.length < COST.minNights) continue;
    let used = terms.map(t => ({ ...t, x: rows.map(r => +t.hit(r.d)) })).map(t => ({ ...t, n: t.x.reduce((s, v) => s + v, 0) }))
      .filter(t => { if (t.n >= COST.minEvents) return true; if (t.lag === 1) few.set(t.key, t.n); return false; });
    const solve = ts => ts.length ? regress(rows.map((_, i) => [1, ...ts.map(t => t.x[i])]), rows.map(r => r.y)) : null;
    let fit = solve(used);
    // Setmanes massa iguals: amb tres nits enrere els efectes no es poden separar (l'error es dispara). Llavors, només dues.
    const two = used.filter(t => t.lag < COST.lags), fit2 = solve(two);
    const err = (f, ts) => { const xs = ts.map((t, i) => t.lag === 1 ? f.se[i + 1] : null).filter(v => v != null); return xs.reduce((a, v) => a + v, 0) / xs.length; };
    if (fit2 && (!fit || err(fit, used) > 1.5 * err(fit2, two))) { fit = fit2; used = two; }
    if (!fit) continue;
    const scale = sig.log ? Math.exp(median(pts.map(p => p.v))) : 1;   // de proporció a ms
    out.rows = used.map((t, i) => {
      const eff = fit.b[i + 1] * scale, h = COST.z * fit.se[i + 1] * scale;
      return { key: t.key, label: FACTORS[t.key], lag: t.lag, n: t.n, eff, lo: eff - h, hi: eff + h, clear: eff - h > 0 || eff + h < 0, bad: eff * sig.dir > 0 };
    });
  }
  return { nights: Math.max(0, ...signals.map(s => s.nights)), need: COST.minNights, late: bedLimit, signals, few: [...few].map(([key, n]) => ({ key, label: FACTORS[key], n })) };
}

/** Conclusions en frases, només del que és clar. */
export function costFindings(c) {
  const out = [], n1 = v => Math.abs(v).toLocaleString("ca-ES", { maximumFractionDigits: 1 });
  const AFTER = { long: "Després d'una llarga", quality: "Després d'una sessió de qualitat", easy: "Després d'una fàcil", strength: "Després de la força", late: "Quan vas a dormir tard", short: "Quan dorms poc" };
  for (const s of c.signals) for (const key of Object.keys(FACTORS)) {
    const rows = s.rows.filter(r => r.key === key).sort((a, b) => a.lag - b.lag), first = rows[0];
    if (!first || first.lag !== 1 || !first.clear) continue;
    let nights = 1; while (rows[nights] && rows[nights].clear && rows[nights].bad === first.bad) nights++;
    const name = s.key === "hrv" ? "la VFC" : "la FC en repòs";
    out.push(`${AFTER[key]}, ${name} ${first.eff > 0 ? "puja" : "baixa"} uns ${n1(first.eff)} ${s.unit}` + (rows.length > 1 ? `, i es nota ${nights === 1 ? "una nit" : nights + " nits"}.` : "."));
  }
  return out;
}
