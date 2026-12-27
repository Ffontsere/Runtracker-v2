// Benestar de Garmin amb la clau personal oficial (Garmin Connect Personal API): només lectura.
// La clau (secret GARMIN_API_KEY) es canvia per un token de 24 h; les dades es desen al KV privat.

const BASE = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

export const HISTORY_DAYS = 365;           // el màxim que dona Garmin per petició d'HRV i resums
export const HISTORY_CHUNK = 60;           // es baixa per trams, un per petició de l'app: el pla gratuït té poc temps de càlcul
export const REFRESH_DAYS = 7;             // després, només els últims dies
export const REFRESH_MS = 3 * 3600_000;    // no es torna a demanar a Garmin abans d'això
export const RETRY_MS = 15 * 60_000;       // després d'un error
const SLEEP_CHUNK = 31;                    // màxim que accepta Garmin per als resums de son

/** Es canvia quan s'afegeixen camps nous, perquè l'historial es torni a baixar una vegada. */
export const SOURCE = "garmin-personal-api-3";

const pos = v => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
const nonNeg = v => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** El dia d'avui a casa (el Worker va en UTC). */
export const localDay = now => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
export const addDays = (day, n) => new Date(Date.parse(day + "T12:00:00Z") + n * 86400_000).toISOString().slice(0, 10);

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
