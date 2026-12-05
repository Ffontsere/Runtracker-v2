// RunTracker v2 — funcionalitats noves de l'auditoria (5/12/2026): resum setmanal, control 80/20,
// calendari de l'any, pla per pujar el VO₂max, planificador de la setmana, rutes habituals i avisos.
// Funcions pures: reben dades i retornen dades, sense pantalla.

import { dateStr, weekKey, daysAgo } from "./dates.js";
import { actLoad, calcFF, ffNow, calcACWR } from "./load.js";
import { groupSessions, efficiency } from "./activity.js";
import { vo2Series } from "./progress.js";
import { longRunDow, strengthDays } from "./schedule.js";
import { decodePolyline, kmBetween } from "./geo.js";

const DAY = 864e5;
const r1 = n => Math.round(n * 10) / 10;
const addDays = (ds, n) => { const d = new Date(ds + "T12:00:00"); d.setDate(d.getDate() + n); return dateStr(d); };

// ─────────────── Minuts fàcils i intensos ───────────────

/**
 * Minuts a baixa intensitat (Z1–Z2) i a alta (Z3 i amunt) d'una sortida. Amb dades segon a segon, el temps
 * per zona; si no, tota la sortida a la zona de la seva FC mitjana.
 */
export function intensityMinutes(a) {
  if (Array.isArray(a.tiz) && a.tiz.some(m => m > 0)) {
    return { easy: (a.tiz[0] || 0) + (a.tiz[1] || 0), hard: a.tiz.slice(2).reduce((s, m) => s + (m || 0), 0), exact: true };
  }
  const min = (a.duration || 0) / 60;
  if (a.hrZone == null || !min) return { easy: 0, hard: 0, exact: false };
  return a.hrZone <= 1 ? { easy: min, hard: 0, exact: false } : { easy: 0, hard: min, exact: false };
}

/**
 * Control 80/20 per setmanes (de dilluns a diumenge), de la més antiga a la més recent.
 * `pctEasy` = % del temps a Z1–Z2. `ok` si arriba al 75 % (marge sobre el 80 %).
 */
export function polarization({ acts, now }, weeks = 8) {
  const cur = weekKey(dateStr(new Date(now)));
  const keys = Array.from({ length: weeks }, (_, i) => addDays(cur, -7 * (weeks - 1 - i)));
  const by = Object.fromEntries(keys.map(k => [k, { week: k, easy: 0, hard: 0, exact: 0, n: 0 }]));
  for (const a of acts) {
    const w = by[weekKey(a.date)];
    if (!w) continue;
    const m = intensityMinutes(a);
    w.easy += m.easy; w.hard += m.hard; w.n++; if (m.exact) w.exact++;
  }
  return keys.map(k => {
    const w = by[k], tot = w.easy + w.hard;
    return { week: k, easy: Math.round(w.easy), hard: Math.round(w.hard), runs: w.n,
      pctEasy: tot ? Math.round(w.easy / tot * 100) : null, ok: tot ? w.easy / tot >= 0.75 : null, exactShare: w.n ? w.exact / w.n : 0 };
  });
}

// ─────────────── Resum setmanal ───────────────

/**
 * Resum d'una setmana (la que comença a `week`, un dilluns): km, sortides (les partides compten com una),
 * temps, pujada, càrrega, força, la més llarga i la més ràpida, 80/20 i comparació amb les 4 setmanes anteriors.
 */
export function weekSummary({ acts, now, sessions = [] }, week) {
  const end = addDays(week, 6);
  const inW = acts.filter(a => a.date >= week && a.date <= end);
  const sess = groupSessions(inW);
  const sum = (xs, k) => xs.reduce((s, a) => s + (a[k] || 0), 0);
  const km = r1(sum(inW, "distance"));
  const prev = [1, 2, 3, 4].map(i => {
    const w0 = addDays(week, -7 * i), w1 = addDays(w0, 6);
    return r1(acts.filter(a => a.date >= w0 && a.date <= w1).reduce((s, a) => s + (a.distance || 0), 0));
  });
  const prevAvg = r1(prev.reduce((s, v) => s + v, 0) / prev.length);
  const longest = sess.reduce((b, a) => (!b || (a.distance || 0) > (b.distance || 0) ? a : b), null);
  const fastest = sess.filter(a => (a.distance || 0) >= 5 && a.pace).reduce((b, a) => (!b || a.pace < b.pace ? a : b), null);
  const pol = polarization({ acts, now: Date.parse(week + "T12:00:00") }, 1)[0];
  const str = (sessions || []).filter(s => !s.deleted && s.date >= week && s.date <= end);
  return {
    week, end, km, runs: sess.length, duration: sum(inW, "duration"), ascent: Math.round(sum(inW, "ascent")),
    load: Math.round(inW.reduce((s, a) => s + actLoad(a), 0)),
    strength: str.length, longest, fastest, pol,
    prevAvg, deltaPct: prevAvg ? Math.round((km - prevAvg) / prevAvg * 100) : null,
    open: end >= dateStr(new Date(now)),
  };
}

// ─────────────── Calendari de l'any ───────────────

/** Km per dia de l'any `year` (dies sense sortida = 0), en setmanes de dilluns a diumenge per a la graella. */
export function yearGrid(acts, year) {
  const km = {};
  for (const a of acts) if (a.date.startsWith(String(year))) km[a.date] = (km[a.date] || 0) + (a.distance || 0);
  const first = weekKey(`${year}-01-01`), last = `${year}-12-31`;
  const weeks = [];
  for (let w = first; w <= last; w = addDays(w, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => { const d = addDays(w, i); return d.startsWith(String(year)) ? { date: d, km: r1(km[d] || 0) } : null; }));
  }
  const days = Object.keys(km).length;
  const total = r1(Object.values(km).reduce((s, v) => s + v, 0));
  return { year, weeks, days, total, max: Math.max(0, ...Object.values(km)) };
}

// ─────────────── Pla per pujar el VO₂max ───────────────

/** Sessió de qualitat: almenys 10 minuts a Z4 o més amunt (o, sense dades segon a segon, una sortida a Z4–Z5). */
export const isQuality = a => Array.isArray(a.tiz) ? ((a.tiz[3] || 0) + (a.tiz[4] || 0)) >= 10 : (a.hrZone != null && a.hrZone >= 3 && (a.duration || 0) >= 1200);

/**
 * Pla de VO₂max: una sessió de qualitat per setmana. Diu si en toca una ara (cap en 7 dies i la càrrega ho
 * permet), quantes setmanes de les últimes 8 n'han tingut, i com ha anat el VO₂max des de fa 12 setmanes.
 */
export function vo2Plan({ acts, now }) {
  const q = acts.filter(isQuality).sort((x, y) => y.date.localeCompare(x.date));
  const last = q[0] || null;
  const since = last ? daysAgo(last.date, now) : null;
  const cur = weekKey(dateStr(new Date(now)));
  const weeksWith = new Set(q.filter(a => daysAgo(a.date, now) < 56).map(a => weekKey(a.date)));
  const weeks8 = Array.from({ length: 8 }, (_, i) => addDays(cur, -7 * i)).filter(w => weeksWith.has(w)).length;
  const fn = ffNow(calcFF({ acts, now }));
  const acwr = calcACWR({ acts, now });
  const tooTired = (fn && fn.tsb < -20) || (acwr != null && acwr > 1.3);
  const due = !tooTired && (since == null || since >= 6) && !weeksWith.has(cur);
  const vs = vo2Series({ acts, now }, 12);
  const trend = vs.length >= 2 ? r1(vs[vs.length - 1].value - vs[0].value) : null;
  return {
    last, since, weeks8, due, tooTired, trend, current: vs.length ? vs[vs.length - 1].value : null,
    session: "4 × 4 min a Z4, amb 3 min suaus entre sèries, després de 15 min d'escalfament",
  };
}

// ─────────────── Planificador de la setmana ───────────────

/** Dies de la setmana (0 = diumenge) que acostumes a córrer: els que han tingut sortida en almenys la meitat de 8 setmanes. */
export function habitualDays(acts, now, weeks = 8) {
  const seen = {};
  for (const a of acts) {
    if (daysAgo(a.date, now) > weeks * 7 || daysAgo(a.date, now) < 1) continue;
    const dow = new Date(a.date + "T12:00:00").getDay();
    (seen[dow] = seen[dow] || new Set()).add(weekKey(a.date));
  }
  return Object.entries(seen).filter(([, s]) => s.size >= weeks / 2).map(([d]) => +d).sort((x, y) => x - y);
}

/**
 * Reparteix els km que falten per a l'objectiu entre els dies que queden de la setmana que acostumes a córrer.
 * La llarga va el seu dia habitual; si toca qualitat (pla de VO₂max), un altre dia que no sigui ni el de la llarga
 * ni el d'abans; la resta, rodatges fàcils. Avui compta si encara no has sortit.
 * @returns {{remaining:number, days:Array<{date, dow, type:'long'|'quality'|'easy', km:number}>, done:boolean}}
 */
export function planWeek({ acts, settings, now, sessions = [] }) {
  const today = dateStr(new Date(now));
  const run = planRuns({ acts, settings, now, today });
  return { ...run, strength: planStrength({ sessions, settings, today, runs: run.days, longDow: longRunDow(acts, now) }) };
}

/**
 * Força de la resta de la setmana: els dies A/B del Perfil que encara no s'han fet. Avís si la sessió de cames (A)
 * cau el dia abans de la llarga o de la qualitat, amb un dia alternatiu de la mateixa setmana si n'hi ha.
 */
function planStrength({ sessions, settings, today, runs, longDow }) {
  const wk = weekKey(today), end = addDays(wk, 6);
  const done = new Set((sessions || []).filter(s => !s.deleted && s.date >= wk && s.date <= end).map(s => s.type));
  const dow = d => new Date(d + "T12:00:00").getDay();
  const sd = strengthDays(settings);
  const hard = new Set(runs.filter(r => r.type !== "easy").map(r => r.date));
  // Sense pla de quilòmetres, almenys la llarga habitual.
  if (longDow != null && !runs.length) for (let d = today; d <= end; d = addDays(d, 1)) if (dow(d) === longDow) hard.add(d);
  const out = [];
  for (let d = today; d <= end; d = addDays(d, 1)) {
    for (const type of ["A", "B"]) {
      if (dow(d) !== sd[type] || done.has(type)) continue;
      const next = addDays(d, 1);
      let warn = null, alt = null;
      if (type === "A" && hard.has(next)) {
        const what = runs.find(r => r.date === next)?.type === "quality" ? "la qualitat" : "la llarga";
        const taken = new Set(out.map(o => o.date));
        for (let x = today; x <= end; x = addDays(x, 1)) {
          if (x === d || hard.has(x) || hard.has(addDays(x, 1)) || dow(x) === sd.B || taken.has(x)) continue;
          alt = x; break;
        }
        warn = `Demà toca ${what}: les cames arribarien cansades.` + (alt ? ` Millor ${new Date(alt + "T12:00:00").toLocaleDateString("ca-ES", { weekday: "long" })}.` : " Fes-la curta o passa-la a la setmana vinent.");
      }
      out.push({ date: d, dow: dow(d), type, warn, alt });
    }
  }
  return out;
}

function planRuns({ acts, settings, now, today }) {
  const target = settings && settings.weeklyTarget;
  const wk = weekKey(today), end = addDays(wk, 6);
  const doneKm = acts.filter(a => a.date >= wk && a.date <= today).reduce((s, a) => s + (a.distance || 0), 0);
  const remaining = target ? r1(Math.max(target - doneKm, 0)) : 0;
  if (!target || remaining < 3) return { remaining, days: [], done: !!target };
  const ranToday = acts.some(a => a.date === today);
  const habit = new Set(habitualDays(acts, now));
  const left = [];
  for (let d = ranToday ? addDays(today, 1) : today; d <= end; d = addDays(d, 1)) left.push(d);
  let days = left.filter(d => habit.has(new Date(d + "T12:00:00").getDay()));
  if (!days.length) days = left.slice(-Math.min(2, left.length));
  if (!days.length) return { remaining, days: [], done: false };
  const lr = longRunDow(acts, now);
  const longDate = days.find(d => new Date(d + "T12:00:00").getDay() === lr) || null;
  // Llarga: la mitjana de les llargues de les últimes 8 setmanes, sense passar del que falta.
  const longs = {};
  for (const a of acts) if (daysAgo(a.date, now) <= 56 && a.date < wk) { const k = weekKey(a.date); if (!longs[k] || a.distance > longs[k]) longs[k] = a.distance || 0; }
  const lv = Object.values(longs);
  const longKm = longDate ? Math.min(remaining, r1(lv.length ? lv.reduce((s, v) => s + v, 0) / lv.length : remaining / days.length)) : 0;
  const vp = vo2Plan({ acts, now });
  const qualityDate = vp.due ? days.find(d => d !== longDate && (!longDate || d !== addDays(longDate, -1))) || null : null;
  const rest = days.filter(d => d !== longDate);
  const each = rest.length ? r1((remaining - longKm) / rest.length) : 0;
  const out = days.map(d => ({ date: d, dow: new Date(d + "T12:00:00").getDay(),
    type: d === longDate ? "long" : d === qualityDate ? "quality" : "easy",
    km: d === longDate ? longKm : Math.max(each, 0) }));
  return { remaining, days: out.filter(x => x.km >= 3), done: false };
}

/** La setmana planificada en format iCalendar (.ics), un esdeveniment de tot el dia per sortida. */
export function planToICS(plan, { now = Date.now() } = {}) {
  const NAMES = { long: "Llarga", quality: "Qualitat", easy: "Rodatge fàcil" };
  const stamp = new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//RunTracker//ca", "CALSCALE:GREGORIAN"];
  for (const d of plan.days) {
    const ymd = d.date.replace(/-/g, ""), next = addDays(d.date, 1).replace(/-/g, "");
    lines.push("BEGIN:VEVENT", `UID:runtracker-${ymd}-${d.type}@ffontsere`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd}`, `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${NAMES[d.type]}: ${String(d.km).replace(".", ",")} km`, "END:VEVENT");
  }
  for (const d of plan.strength || []) {
    const ymd = d.date.replace(/-/g, ""), next = addDays(d.date, 1).replace(/-/g, "");
    lines.push("BEGIN:VEVENT", `UID:runtracker-${ymd}-forca${d.type}@ffontsere`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd}`, `DTEND;VALUE=DATE:${next}`, `SUMMARY:Força ${d.type}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

// ─────────────── Rutes habituals ───────────────

/** 20 punts repartits per la ruta, per comparar formes. */
const sample = (pts, n = 20) => Array.from({ length: n }, (_, i) => pts[Math.round(i * (pts.length - 1) / (n - 1))]);

/** Distància mitjana (km) entre dues rutes mostrejades; prova també el sentit contrari. */
function shapeGap(p, q) {
  const a = sample(p), b = sample(q), br = [...b].reverse();
  const gap = x => x.reduce((s, pt, i) => s + kmBetween(pt, a[i]), 0) / a.length;
  return Math.min(gap(b), gap(br));
}

/**
 * Altres passades per la mateixa ruta que `act`: sortida a menys de 400 m, distància ±8 % i forma semblant
 * (separació mitjana < 0,25 km). De la més recent a la més antiga, amb el ritme, la FC i l'eficiència.
 */
export function sameRoute(act, acts, { maxGapKm = 0.25 } = {}) {
  const p = decodePolyline(act.poly);
  if (p.length < 5 || !act.distance) return [];
  const out = [];
  for (const b of acts) {
    if (b.id === act.id || !b.poly || !b.distance) continue;
    if (Math.abs(b.distance - act.distance) / act.distance > 0.08) continue;
    const q = decodePolyline(b.poly);
    if (q.length < 5 || kmBetween(p[0], q[0]) > 0.4) continue;
    if (shapeGap(p, q) <= maxGapKm) out.push(b);
  }
  return out.sort((x, y) => y.date.localeCompare(x.date)).map(b => ({ id: b.id, date: b.date, pace: b.pace, avgHR: b.avgHR, duration: b.duration, eff: efficiency(b) }));
}

// ─────────────── Avisos ───────────────

/**
 * Avisos per a Avui, ordenats de més a menys importants. Cada un: { key, tone:'bad'|'warn'|'info', text }.
 * `ctx.forecast` (opcional) = hores d'Open-Meteo; `ctx.pain` (opcional) = molèsties anotades [{date, where}].
 */
export function alerts({ acts, now, settings, sessions = [], strengthDue = false, forecast = null, pain = [] }) {
  const out = [];
  const acwr = calcACWR({ acts, now });
  const fn = ffNow(calcFF({ acts, now }));
  if (acwr != null && acwr > 1.5) out.push({ key: "acwr", tone: "bad", text: `ACWR ${String(Math.round(acwr * 100) / 100).replace(".", ",")}: has carregat molt més del que acostumes. Avui, descans o molt suau.` });
  else if (acwr != null && acwr > 1.3) out.push({ key: "acwr", tone: "warn", text: `ACWR ${String(Math.round(acwr * 100) / 100).replace(".", ",")}: la càrrega puja de pressa. No afegeixis volum aquesta setmana.` });
  if (fn && fn.tsb < -25) out.push({ key: "tsb", tone: "warn", text: `Forma ${Math.round(fn.tsb)}: hi ha molta fatiga acumulada. Un dia de descans ajudaria.` });
  const recentPain = (pain || []).filter(p => daysAgo(p.date, now) <= 3);
  if (recentPain.length) out.push({ key: "pain", tone: "warn", text: `Molèstia anotada fa ${daysAgo(recentPain[0].date, now)} dies (${recentPain.map(p => p.where).join(", ")}). Si persisteix, baixa la intensitat.` });
  const lastRun = acts.reduce((m, a) => (a.date > m ? a.date : m), "");
  const habit = habitualDays(acts, now);
  if (lastRun && habit.length >= 2 && daysAgo(lastRun, now) >= 4) out.push({ key: "gap", tone: "info", text: `Fa ${daysAgo(lastRun, now)} dies que no surts a córrer.` });
  // Pluja el dia de la llarga (avui o demà), a les hores del matí en què acostumes a sortir.
  const lr = longRunDow(acts, now);
  if (forecast && lr != null) {
    for (const off of [0, 1]) {
      const d = dateStr(new Date(now + off * DAY));
      if (new Date(d + "T12:00:00").getDay() !== lr) continue;
      const hrs = forecast.filter(h => h.t.startsWith(d) && +h.t.slice(11, 13) >= 7 && +h.t.slice(11, 13) <= 12);
      const wet = hrs.filter(h => (h.pprob || 0) >= 60);
      if (hrs.length && wet.length >= hrs.length / 2) out.push({ key: "rain", tone: "warn", text: `${off ? "Demà" : "Avui"} és el dia de la llarga i la previsió dona pluja al matí. Mira Quan córrer per moure-la.` });
    }
  }
  if (strengthDue) out.push({ key: "strength", tone: "info", text: "Avui toca força." });
  const order = { bad: 0, warn: 1, info: 2 };
  return out.sort((x, y) => order[x.tone] - order[y.tone]);
}
