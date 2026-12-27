// RunTracker v2 — son: deute de 7 dies contra la necessitat base que calcula Garmin, i regularitat d'horari. Funcions pures.
// Es fa servir la necessitat BASE, no l'ajustada: l'ajustada ja puja quan has dormit poc i el deute es comptaria dues vegades.

import { dateStr } from "./dates.js";
import { addDays } from "./health.js";

export const SLEEP = { minNights: 5, regularNights: 14, minRegular: 10, irregularMin: 60, debtWarn: 180, debtBad: 360 };
const isNum = v => typeof v === "number" && Number.isFinite(v);
const mean = xs => xs.reduce((s, v) => s + v, 0) / xs.length;
const sd = xs => { const m = mean(xs); return Math.sqrt(mean(xs.map(v => (v - m) ** 2))); };

/** Minuts des de mitjanit (negatius abans) → "23:52". */
export const clock = m => { const t = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };

/** @returns {null | { nights, avgSec, debtMin:number|null, needMin:number|null, bed, wake, bedSd, irregular:boolean, needNext:number|null, tone }} vist des del dia `day`. */
export function sleepSummary(wellness, day) {
  const days = (wellness && wellness.days) || {};
  const last = n => Array.from({ length: n }, (_, i) => days[addDays(day, -i)]).filter(Boolean);
  const week = last(7).filter(v => isNum(v.sleepSec));
  if (week.length < SLEEP.minNights) return null;
  const withNeed = week.filter(v => isNum(v.sleepNeed));
  const debtMin = withNeed.length >= SLEEP.minNights ? Math.max(0, Math.round(withNeed.reduce((s, v) => s + v.sleepNeed - v.sleepSec / 60, 0))) : null;
  const two = last(SLEEP.regularNights), beds = two.map(v => v.bedMin).filter(isNum), wakes = two.map(v => v.wakeMin).filter(isNum);
  const reg = beds.length >= SLEEP.minRegular && wakes.length >= SLEEP.minRegular;
  const bedSd = reg ? sd(beds) : null, today = days[day] || {};
  return { nights: week.length, needNights: withNeed.length, avgSec: mean(week.map(v => v.sleepSec)), debtMin, needMin: withNeed.length ? mean(withNeed.map(v => v.sleepNeed)) : null,
    bed: reg ? mean(beds) : null, wake: reg ? mean(wakes) : null, bedSd, irregular: reg && bedSd >= SLEEP.irregularMin,
    needNext: isNum(today.needNext) ? today.needNext : null,
    tone: debtMin == null ? "" : debtMin >= SLEEP.debtBad ? "bad" : debtMin >= SLEEP.debtWarn ? "warn" : "ok" };
}
/** Últim dia amb son, fins a `now`. */
export const lastSleepDay = (wellness, now) => { const t = dateStr(new Date(now)), days = (wellness && wellness.days) || {}; return Object.keys(days).filter(d => d <= t && isNum((days[d] || {}).sleepSec)).sort().at(-1) || null; };
