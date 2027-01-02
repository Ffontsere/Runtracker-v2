// Benestar de Garmin amb la clau personal oficial (Garmin Connect Personal API): només lectura.
// La clau (secret GARMIN_API_KEY) es canvia per un token de 24 h; les dades es desen al KV privat.

const BASE = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

export const HISTORY_DAYS = 365;           // el màxim que dona Garmin per petició d'HRV i resums
export const HISTORY_CHUNK = 60;           // es baixa per trams, un per petició de l'app: el pla gratuït té poc temps de càlcul
export const REFRESH_DAYS = 7;             // després, només els últims dies
export const REFRESH_MS = 3 * 3600_000;    // no es torna a demanar a Garmin abans d'això
export const RETRY_MS = 15 * 60_000;       // després d'un error, o si al matí falta la nit d'avui
const SLEEP_CHUNK = 31;                    // màxim que accepta Garmin per als resums de son

/** Es canvia quan s'afegeixen camps nous, perquè l'historial es torni a baixar una vegada. */
export const SOURCE = "garmin-personal-api-3";

const pos = v => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
const nonNeg = v => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** El dia d'avui a casa (el Worker va en UTC). */
export const localDay = now => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
export const addDays = (day, n) => new Date(Date.parse(day + "T12:00:00Z") + n * 86400_000).toISOString().slice(0, 10);

/** Al matí (de 5 a 14 h a casa), encara falta el son o la VFC de la nit d'avui? */
export function waitingNight(days, now) {
  const hour = +new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", hourCycle: "h23" }).format(new Date(now));
  const d = (days || {})[localDay(now)] || {};
  return hour >= 5 && hour < 14 && !(d.sleepSec && d.hrvLast);
}

/** Posa els camps definits al dia corresponent. */
function put(days, day, fields) {
  if (typeof day !== "string" || !DAY.test(day)) return;
  const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  if (Object.keys(clean).length) days[day] = { ...days[day], ...clean };
}

/** Hora local de Garmin (text ISO o ms) → minuts des de mitjanit. A partir de les 15 h compta com a negatiu (nit anterior). */
export function localMinutes(v, evening) {
  let m = null;
  if (typeof v === "string" && /T\d{2}:\d{2}/.test(v)) m = +v.slice(11, 13) * 60 + +v.slice(14, 16);
  else if (typeof v === "number" && v > 1e11) { const d = new Date(v); m = d.getUTCHours() * 60 + d.getUTCMinutes(); }
  return m == null || !Number.isFinite(m) ? undefined : evening && m >= 900 ? m - 1440 : m;
}
/** Necessitat de son en minuts. Si vingués en segons, es converteix; fora de 4–14 h es descarta. */
const need = v => { const m = v > 1440 ? v / 60 : v; return typeof v === "number" && m >= 240 && m <= 840 ? Math.round(m) : undefined; };

/** Converteix les respostes de Garmin als camps de benestar. Tolerant: el que falta, no surt. */
export function extract({ hrv, sleep = [], summaries, vo2max, weight, today = [] }) {
  const days = {};
  for (const s of hrv?.hrvSummaries || []) {
    put(days, s?.calendarDate, {
      hrvLast: pos(s?.lastNightAvg), hrvWeekly: pos(s?.weeklyAvg),
      hrvStatus: typeof s?.status === "string" && !["NONE", "INVALID"].includes(s.status) ? s.status : undefined,
    });
  }
  for (const s of sleep) put(days, s?.calendarDate, { sleepSec: pos(s?.sleepTimeSeconds), sleepScore: pos(s?.sleepScores?.overall?.value), resp: pos(s?.averageRespirationValue), sleepStress: nonNeg(s?.avgSleepStress),
    bedMin: localMinutes(s?.sleepStartTimestampLocal, true), wakeMin: localMinutes(s?.sleepEndTimestampLocal, false),
    sleepNeed: need(s?.sleepNeed?.baseline), needNext: need(s?.nextSleepNeed?.actual) });
  for (const s of summaries?.data || []) {
    put(days, s?.calendarDate, {
      rhr: pos(s?.heartRate?.restingValue), stressAvg: nonNeg(s?.stress?.avgLevel), steps: nonNeg(s?.movement?.steps?.value),
      bbHigh: nonNeg(s?.bodyBattery?.maxValue), bbLow: nonNeg(s?.bodyBattery?.minValue),
    });
  }
  // Resum d'un sol dia: és l'únic que porta la Body Battery en despertar.
  for (const s of today) put(days, s?.calendarDate, { bbWake: nonNeg(s?.bodyBatteryAtWakeTime), rhr: pos(s?.restingHeartRate) });
  for (const m of vo2max || []) put(days, m?.generic?.calendarDate, { vo2max: pos(m?.generic?.vo2MaxPreciseValue) ?? pos(m?.generic?.vo2MaxValue) });
  for (const w of weight?.dailyWeightSummaries || []) {
    const g = pos(w?.latestWeight?.weight);   // Garmin dona el pes en grams
    put(days, w?.summaryDate, { weight: g > 20_000 && g < 300_000 ? Math.round(g / 10) / 100 : undefined });
  }
  return days;
}

async function obtainToken(apiKey, fetchImpl) {
  const r = await fetchImpl(BASE + TOKEN_PATH, { method: "POST", headers: { Authorization: "ApiKey " + apiKey }, signal: AbortSignal.timeout(20_000) });
  if (r.status === 401 || r.status === 403) throw new Error("La clau de Garmin no val o ha caducat: crea'n una de nova i executa «node worker/setup.mjs --clau-garmin».");
  if (!r.ok) throw new Error(`Garmin ha respost ${r.status} en demanar el token.`);
  return (await r.text()).trim();
}

/**
 * Baixa de `start` a `end` (dies). Cada bloc pot fallar sol. Amb `latest`, també el resum d'avui i d'ahir.
 * @returns {Promise<{ days: object, failed: string[], core: boolean }>}  core = HRV, son i resum diari han anat bé
 */
export async function fetchGarmin(apiKey, { start, end, latest = false, fetchImpl = (...a) => fetch(...a) }) {
  const token = await obtainToken(apiKey, fetchImpl);
  const failed = [];
  const get = async (label, path) => {
    try {
      const r = await fetchImpl(BASE + path, { headers: { Authorization: "Bearer " + token, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(String(r.status));
      const text = await r.text();
      return text ? JSON.parse(text) : null;
    } catch (e) {
      const item = `${label} (${e.message})`;
      if (!failed.some(f => f.startsWith(label + " "))) failed.push(item);
      return null;
    }
  };
  const chunks = [];
  for (let from = start; from <= end; from = addDays(from, SLEEP_CHUNK)) {
    const to = addDays(from, SLEEP_CHUNK - 1);
    chunks.push([from, to < end ? to : end]);
  }
  const [hrv, sleep, summaries, vo2max, weight, today] = await Promise.all([
    get("HRV", `/hrv-service/hrv/daily/${start}/${end}`),
    Promise.all(chunks.map(([a, b]) => get("son", `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${a}&endDate=${b}`))),
    get("resum diari", `/usersummary-service/v2/dailysummaries?startDate=${start}&endDate=${end}`),
    get("VO2max", `/metrics-service/metrics/maxmet/daily/${start}/${end}`),
    get("pes", `/weight-service/weight/range/${start}/${end}?includeAll=true`),
    Promise.all((latest ? [end, addDays(end, -1)] : []).map(d => get("Body Battery", `/usersummary-service/usersummary/daily?calendarDate=${d}`))),
  ]);
  const days = extract({ hrv, sleep: sleep.flatMap(x => x || []), summaries, vo2max, weight, today: today.filter(Boolean) });
  const core = !["HRV", "son", "resum diari"].some(l => failed.some(f => f.startsWith(l + " ")));
  return { days, failed, core };
}

// ── Pausa (app de meditació): què deia el rellotge durant una sessió. Només llegeix ──
const QUIET = /breath|medit|yoga|mindful/i;
const MARGE = 10 * 60_000;       // minuts d'abans i de després que es comparen
const PULS_MIN = 9.5 * 60_000;   // Garmin dona un pols cada 2 min: per sota d'uns 10 min, la mitjana no vol dir res
const LECTURES_MIN = 3;

/** Lectures [ms, pols] de la resposta de Garmin, ordenades i sense les buides. */
export function heartSamples(r) {
  const col = (name, def) => (r?.heartRateValueDescriptors || []).find(d => d?.key === name)?.index ?? def;
  const t = col("timestamp", 0), h = col("heartrate", 1);
  return (r?.heartRateValues || []).filter(v => Array.isArray(v) && Number.isFinite(v[t]) && pos(v[h])).map(v => [v[t], v[h]]).sort((a, b) => a[0] - b[0]);
}
/** Hora GMT de Garmin («2026-12-27 15:15:27» o «2026-12-27T15:15:27.0») en ms. */
const gmt = v => (typeof v === "string" ? Date.parse(v.replace(" ", "T").replace(/(\.\d+)?Z?$/, "Z")) : NaN);
const mitjana = (samples, from, to) => {
  const v = samples.filter(([t]) => t >= from && t < to).map(([, h]) => h);
  return v.length >= LECTURES_MIN ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
};

/**
 * Per a cada sessió { inici, fi } (ms):
 *  - "gravada": hi ha una activitat de respiració o meditació a la mateixa hora
 *  - "pols": no es va gravar, però dura prou per fer mitjanes del pols del dia
 *  - "cap": el rellotge ja ha sincronitzat i no hi ha res útil
 *  - "pendent": el rellotge encara no ha sincronitzat aquella estona
 */
export async function pausaBody(apiKey, sessions, { now = Date.now(), fetchImpl = (...a) => fetch(...a) } = {}) {
  if (!sessions.length) return [];
  const token = await obtainToken(apiKey, fetchImpl);
  const get = async (label, path) => {
    const r = await fetchImpl(BASE + path, { headers: { Authorization: "Bearer " + token, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`Garmin no ha donat ${label} (${r.status}).`);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
  const today = localDay(now);
  const days = [...new Set(sessions.flatMap(s => [localDay(s.inici - MARGE), localDay(s.fi + MARGE)]))].filter(d => d <= today).sort();
  const [list, ...hearts] = await Promise.all([
    get("les activitats", `/activitylist-service/activities/search/activities?startDate=${days[0]}&endDate=${days.at(-1)}&limit=99`),
    ...days.map(d => get("el pols", `/wellness-service/wellness/dailyHeartRate?date=${d}`)),
  ]);
  const samples = hearts.flatMap(heartSamples).sort((a, b) => a[0] - b[0]);
  const quiet = (Array.isArray(list) ? list : []).filter(a => QUIET.test(a?.activityType?.typeKey || "")).map(a => {
    const start = gmt(a.startTimeGMT), end = start + a.duration * 1000;
    if (!Number.isFinite(end)) throw new Error("Garmin ha canviat el format de les activitats.");
    return { id: a.activityId, start, end };
  });
  return Promise.all(sessions.map(async ({ inici, fi }) => {
    // Han de coincidir almenys la meitat de la més llarga: així una activitat no serveix per a dues sessions.
    const act = quiet.find(a => Math.min(a.end, fi) - Math.max(a.start, inici) >= Math.max(a.end - a.start, fi - inici) / 2);
    if (act) {
      const d = (await get("el detall de l'activitat", `/activity-service/activity/${encodeURIComponent(act.id)}`))?.summaryDTO;
      const a = nonNeg(d?.startStress), b = nonNeg(d?.endStress), resp = pos(d?.avgRespirationRate), hr = pos(d?.averageHR);
      return { estat: "gravada", estres: a === undefined || b === undefined ? null : [a, b], pols: hr ? Math.round(hr) : null, resp: resp ? Math.round(resp * 10) / 10 : null };
    }
    if (!samples.length || samples.at(-1)[0] < fi + MARGE - 120_000) return { estat: "pendent" };
    if (fi - inici < PULS_MIN) return { estat: "cap" };
    const p = { abans: mitjana(samples, inici - MARGE, inici), durant: mitjana(samples, inici, fi), despres: mitjana(samples, fi, fi + MARGE) };
    return Object.values(p).includes(null) ? { estat: "cap" } : { estat: "pols", ...p };
  }));
}
