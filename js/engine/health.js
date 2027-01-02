// RunTracker v2 — salut: quatre senyals nocturns de Garmin contra el teu habitual, dies malalt i tornada a l'entrenament.
// Funcions pures. No és un diagnòstic i NO canvien l'Estat d'entrenament: qui mana sobre l'Estat ets tu, amb «No em trobo bé».
//
// Habitual = mediana de 90 dies, sense els últims 7 (que són els que es jutgen) ni els dies malalt.
// La mediana i la desviació robusta (MAD) fan que una mala ratxa no arrossegui la referència.
// Els llindars són una heurística i viuen aquí, a dalt, per poder-los calibrar amb el teu historial.

import { dateStr, daysAgo } from "./dates.js";
import { actLoad } from "./load.js";

export const HEALTH = {
  baselineDays: 90,
  recentDays: 7,          // finestra de la tendència, fora de l'habitual
  minNights: 14,          // nits mínimes perquè hi hagi habitual
  minWeek: 4,             // nits mínimes dels últims 7 dies per parlar de tendència
  out: 1.5,               // desviacions per dir que una nit és fora (dos senyals alhora: ~6 % de falses alarmes simulades)
  drift: 1,               // el mateix per a la mitjana de 7 dies
  illPad: 2,              // dies abans i després de la malaltia que tampoc compten per a l'habitual
  staleDays: 2,
  sleepShortSec: 6 * 3600,
  sleepLowScore: 60,
  returnMaxDays: 30,      // una tornada no s'allarga més d'això
};

/** dir: cap on és pitjor (−1 baixar, 1 pujar). floor: desviació mínima, perquè uns valors molt iguals no facin saltar tot. */
export const SIGNALS = [
  { key: "hrv", field: "hrvLast", label: "VFC", unit: "ms", dir: -1, log: true, floor: 0.06, off: "baixa", name: "la VFC" },
  { key: "rhr", field: "rhr", label: "FC en repòs", unit: "ppm", dir: 1, floor: 1.5, off: "alta", name: "la FC en repòs" },
  { key: "resp", field: "resp", label: "Respiració", unit: "/min", dir: 1, floor: 0.5, dec: 1, off: "alta", name: "la respiració" },
  { key: "stress", field: "sleepStress", label: "Estrès de nit", unit: "", dir: 1, floor: 2, off: "alt", name: "l'estrès de nit" },
];

export const SYMPTOMS = ["Febre", "Mal de coll", "Mocs", "Tos", "Pit o ofec", "Panxa", "Cansament", "Mal muscular"];
/** Símptomes generals: la tornada és més llarga. */
const SYSTEMIC = new Set(["Febre", "Pit o ofec", "Panxa", "Mal muscular"]);

export const addDays = (ds, n) => { const d = new Date(ds + "T12:00:00"); d.setDate(d.getDate() + n); return dateStr(d); };
const isNum = v => typeof v === "number" && Number.isFinite(v);
const mean = xs => xs.reduce((s, v) => s + v, 0) / xs.length;
const median = xs => { const a = [...xs].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

const live = eps => (eps || []).filter(e => e && !e.deleted && e.date);
/** El dia cau dins d'un episodi (amb `pad` dies de marge)? */
export const isIll = (day, eps, pad = 0) => live(eps).some(e => day >= addDays(e.date, -pad) && (!e.end || day <= addDays(e.end, pad)));

/** L'habitual d'un senyal vist des d'un dia. null si no hi ha prou nits. */
export function baseline(days, sig, day, eps = []) {
  const from = addDays(day, -(HEALTH.recentDays + HEALTH.baselineDays - 1)), to = addDays(day, -HEALTH.recentDays);
  const f = sig.log ? Math.log : x => x, inv = sig.log ? Math.exp : x => x;
  const ill = live(eps).map(e => [addDays(e.date, -HEALTH.illPad), e.end ? addDays(e.end, HEALTH.illPad) : "9999"]);
  const xs = Object.keys(days).filter(d => d >= from && d <= to && isNum(days[d][sig.field]) && days[d][sig.field] > 0 && !ill.some(([a, b]) => d >= a && d <= b))
    .map(d => f(days[d][sig.field]));
  if (xs.length < HEALTH.minNights) return null;
  const c = median(xs), sp = Math.max(1.4826 * median(xs.map(v => Math.abs(v - c))), sig.floor);
  return { n: xs.length, center: inv(c), lo: inv(c - HEALTH.out * sp), hi: inv(c + HEALTH.out * sp), z: v => sig.dir * (f(v) - c) / sp };
}

/** Els quatre senyals d'una nit. */
export function nightSignals(days, day, eps = []) {
  const v = days[day] || {}, out = [];
  for (const sig of SIGNALS) {
    if (!isNum(v[sig.field])) continue;
    const b = baseline(days, sig, day, eps);
    const week = Object.keys(days).filter(d => d > addDays(day, -HEALTH.recentDays) && d <= day && isNum(days[d][sig.field])).map(d => days[d][sig.field]);
    const avg7 = week.length >= HEALTH.minWeek ? mean(week) : null;
    // L'estat del rellotge ja compara la mitjana de 7 dies amb el rang de Garmin: si diu baixa, és tendència.
    const watch = sig.key === "hrv" && (v.hrvStatus === "LOW" || v.hrvStatus === "POOR");
    out.push({ ...sig, value: v[sig.field], base: b && { n: b.n, center: b.center, lo: b.lo, hi: b.hi }, avg7,
      out: !!b && b.z(v[sig.field]) >= HEALTH.out, drift: watch || (!!b && avg7 != null && b.z(avg7) >= HEALTH.drift) });
  }
  return out;
}

/** Dades que només surten de dormir amb el rellotge. La FC en repòs no: Garmin la dona abans de tancar la nit. */
const NIGHT = ["sleepSec", "hrvLast", "resp", "sleepStress"];
/** De `dates` (ordenades), l'última amb la nit. null si cap no en té. */
const lastNight = (days, dates) => dates.filter(d => NIGHT.some(f => isNum((days[d] || {})[f]))).at(-1) || null;

/**
 * Jutja l'última nit que ha arribat. Si avui només hi ha la FC en repòs, és la d'ahir; `waiting` diu que la d'avui encara falta.
 * @returns {null | { date, ageDays, stale, waiting:boolean, signals, nOut, nDrift, hasBase, pattern:"nobase"|"none"|"acute"|"drift"|"both", tone:"ok"|"warn"|"bad"|"", sleep, bb }}
 */
export function healthSummary(wellness, eps, now) {
  const days = wellness && wellness.days;
  if (!days) return null;
  const today = dateStr(new Date(now));
  const dates = Object.keys(days).filter(d => d <= today && (isNum((days[d] || {}).sleepSec) || SIGNALS.some(s => isNum((days[d] || {})[s.field])))).sort();
  const night = lastNight(days, dates);
  // Si fa dies que no dorms amb el rellotge, val més la FC en repòs d'avui que una nit vella.
  const date = night && daysAgo(night, now) <= HEALTH.staleDays ? night : dates.at(-1);
  if (!date) return null;
  const v = days[date], signals = nightSignals(days, date, eps), ageDays = daysAgo(date, now);
  const nOut = signals.filter(s => s.out).length, nDrift = signals.filter(s => s.drift).length;
  const hasBase = signals.some(s => s.base) || nDrift > 0;
  const acute = nOut >= 2, drift = nDrift >= 2;
  const pattern = !hasBase ? "nobase" : acute && drift ? "both" : acute ? "acute" : drift ? "drift" : "none";
  const tone = pattern === "nobase" ? "" : pattern === "both" || nOut >= 3 ? "bad" : pattern === "none" ? "ok" : "warn";
  const sleep = isNum(v.sleepSec) ? { sec: v.sleepSec, score: v.sleepScore ?? null,
    level: v.sleepSec < HEALTH.sleepShortSec ? "curt" : isNum(v.sleepScore) && v.sleepScore < HEALTH.sleepLowScore ? "de mala qualitat" : null } : null;
  return { date, ageDays, stale: ageDays > HEALTH.staleDays, waiting: date === night && ageDays > 0 && ageDays <= HEALTH.staleDays, signals, nOut, nDrift, hasBase, pattern, tone, sleep, bb: isNum(v.bbWake) ? v.bbWake : null };
}

const list = xs => xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " i " + xs.at(-1);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** Què vol dir, en una o dues frases. */
export function healthAdvice(s) {
  const out = s.signals.filter(x => x.out).map(x => x.name), dr = s.signals.filter(x => x.drift).map(x => x.name);
  if (s.pattern === "nobase") return `Encara no hi ha prou nits per saber què és habitual per a tu: en calen ${HEALTH.minNights}, sense comptar l'última setmana.`;
  if (s.pattern === "both") return `Fa dies que ${list(dr)} se surten del teu habitual, i l'última nit també. Avui, descans o molt suau.`;
  if (s.pattern === "acute") return `L'última nit se surten de l'habitual ${list(out)}. Pot ser un inici de malaltia, però també un sopar tard, alcohol, poc son o un entrenament dur. Avui, sense intensitat.`;
  if (s.pattern === "drift") return `No és una sola nit: la mitjana de 7 dies de ${list(dr)} s'ha allunyat del teu habitual. Afluixa uns dies.`;
  const one = [...new Set([...out, ...dr])];
  return (one.length ? `${cap(list(one))} se surt una mica, però la resta acompanya. ` : "Els senyals són al teu habitual. ") + "Això no descarta que estiguis malalt: si no et trobes bé, digues-ho.";
}

// ── Dies malalt ──
/** Episodi obert avui, o null. */
export const activeEpisode = (eps, now) => { const t = dateStr(new Date(now)); return live(eps).filter(e => !e.end && e.date <= t).sort((a, b) => b.date.localeCompare(a.date))[0] || null; };
export const episodeDays = (e, now) => Math.max(1, daysAgo(e.date, now) - (e.end ? daysAgo(e.end, now) : 0) + 1);

/** Quan convé consultar-ho. null si res ho demana. */
export function episodeWarning(e, now) {
  const sy = e.symptoms || [];
  if (sy.includes("Pit o ofec")) return "Si tens dolor al pit, ofec en repòs, palpitacions o et desmaies, truca al 112. Si és lleu, consulta-ho igualment abans de tornar a entrenar.";
  if (sy.includes("Febre") && episodeDays(e, now) >= 3) return "Portes 3 dies o més amb febre: consulta-ho.";
  if (episodeDays(e, now) >= 10) return "Fa 10 dies o més que no et trobes bé: consulta-ho.";
  return null;
}

/** Fracció de la sessió fàcil per a cada dia de tornada, segons com ha estat la malaltia. 0 = descans. */
export function returnSteps(e, now) {
  const n = episodeDays(e, now), sys = (e.symptoms || []).some(x => SYSTEMIC.has(x));
  if (!sys && n <= 3) return [0.5, 0.75];
  if (n <= 7) return [0, 0.5, 0.5, 0.75, 0.75, 1];
  return [0, 0.4, 0.4, 0.5, 0.5, 0.75, 0.75, 1, 1];
}

/**
 * Tornada progressiva després de l'últim episodi tancat. Un dia amb 2 senyals o més fora no fa avançar el pla.
 * @returns {null | { ep, step, total, frac, hold }}
 */
export function returnPlan(eps, wellness, now) {
  if (activeEpisode(eps, now)) return null;
  const ep = live(eps).filter(e => e.end).sort((a, b) => b.end.localeCompare(a.end))[0];
  if (!ep || ep.skipReturn || daysAgo(ep.end, now) > HEALTH.returnMaxDays) return null;
  const today = dateStr(new Date(now)), days = (wellness && wellness.days) || {}, steps = returnSteps(ep, now);
  const blocked = d => nightSignals(days, d, eps).filter(s => s.out).length >= 2;
  let i = 0;
  for (let d = addDays(ep.end, 1); d < today; d = addDays(d, 1)) if (!blocked(d)) i++;
  if (i >= steps.length) return null;
  const hold = blocked(today);
  return { ep, step: i + 1, total: steps.length, frac: hold ? Math.min(steps[i], 0.5) : steps[i], hold };
}

/** Sèries per als gràfics: cada nit, mitjana de 7 dies, franja habitual i dies malalt. */
export function healthSeries(wellness, eps, now, n = 90) {
  const days = (wellness && wellness.days) || {}, today = dateStr(new Date(now));
  const labels = Array.from({ length: n }, (_, i) => addDays(today, i - n + 1));
  const ill = []; labels.forEach((d, i) => { if (!isIll(d, eps)) return; const l = ill.at(-1); if (l && l[1] === i - 1) l[1] = i; else ill.push([i, i]); });
  return { labels, ill, signals: SIGNALS.map(sig => {
    const at = d => { const v = (days[d] || {})[sig.field]; return isNum(v) ? v : null; };
    const avg7 = labels.map(d => { const xs = Array.from({ length: 7 }, (_, k) => at(addDays(d, -k))).filter(v => v != null); return xs.length >= HEALTH.minWeek ? mean(xs) : null; });
    const b = baseline(days, sig, today, eps);
    return { ...sig, nightly: labels.map(at), avg7, base: b && { n: b.n, center: b.center, lo: b.lo, hi: b.hi } };
  }) };
}

/**
 * Els avisos, a prova amb el teu historial: haurien saltat al voltant de cada malaltia? I sense estar malalt?
 * @returns {{ episodes: Array<{ep, hit:boolean|null, day:number|null}>, nights:number, alarms:number }}  day: dies respecte al primer dia (−1 = la vigília)
 */
export function calibration(wellness, eps, now) {
  const days = (wellness && wellness.days) || {}, today = dateStr(new Date(now));
  const check = d => { const s = nightSignals(days, d, eps).filter(x => x.base); return s.length < 2 ? null : s.filter(x => x.out).length >= 2; };
  const episodes = live(eps).sort((a, b) => b.date.localeCompare(a.date)).map(ep => {
    let seen = false;
    for (let k = -2; k <= 2; k++) {
      const d = addDays(ep.date, k);
      if (d > today || (ep.end && k > 0 && d > ep.end)) break;
      const c = check(d); if (c == null) continue;
      seen = true; if (c) return { ep, hit: true, day: k };
    }
    return { ep, hit: seen ? false : null, day: null };
  });
  let nights = 0, alarms = 0;
  for (const d of Object.keys(days)) { if (d > today || isIll(d, eps, HEALTH.illPad)) continue; const c = check(d); if (c != null) { nights++; if (c) alarms++; } }
  return { episodes, nights, alarms };
}

/**
 * Salut d'una setmana (o dels 7 dies fins avui si encara és oberta): tendència, i si la càrrega i la recuperació van juntes.
 * @returns {null | { day, drift:string[], hasBase, illDays:number, load, prevLoad, ratio, link:"up-bad"|"up-ok"|"down-bad"|"same-bad"|"ok" }}
 */
export function weekHealth(wellness, eps, acts, week, now) {
  const days = (wellness && wellness.days) || {}, today = dateStr(new Date(now)), end = [addDays(week, 6), today].sort()[0];
  const dates = Object.keys(days).filter(d => d >= week && d <= end && SIGNALS.some(s => isNum(days[d][s.field]))).sort();
  const day = lastNight(days, dates) || dates.at(-1);
  if (!day) return null;
  const sig = nightSignals(days, day, eps), hasBase = sig.some(s => s.base), drift = sig.filter(s => s.drift).map(s => s.name);
  const sum = (a, b) => acts.filter(x => x.date >= a && x.date <= b).reduce((s, x) => s + actLoad(x), 0);
  const load = Math.round(sum(addDays(end, -6), end)), prevLoad = Math.round(sum(addDays(end, -34), addDays(end, -7)) / 4), ratio = prevLoad > 0 ? load / prevLoad : null;
  const bad = drift.length >= 2, up = ratio != null && ratio > 1.15, down = ratio != null && ratio < 0.85;
  let illDays = 0; for (let d = week; d <= end; d = addDays(d, 1)) if (isIll(d, eps)) illDays++;
  return { day, drift, hasBase, illDays, load, prevLoad, ratio, link: bad ? (up ? "up-bad" : down ? "down-bad" : "same-bad") : up ? "up-ok" : "ok" };
}
