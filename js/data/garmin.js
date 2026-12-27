// RunTracker v2 — benestar de Garmin (HRV, son, FC en repòs, Body Battery…).
// El Worker el demana a Garmin amb la clau personal oficial; aquí només es llegeix i es desa al mòbil.
// Mai és obligatori: sense Garmin configurat, l'app funciona igual i la targeta de Recuperació no surt.

import { workerClient } from "./strava.js";
import { getWorkerConfig } from "./config.js";

const KEY = "wellness";

/** El que hi ha desat al mòbil: { days: { 'AAAA-MM-DD': {...} }, updatedAt, fetchedAt } o null. */
export async function loadWellness(db) {
  const w = await db.getKV(KEY);
  return w && w.days && typeof w.days === "object" ? w : null;
}

/**
 * Baixa l'historial que falti, un tram per petició (el Worker en baixa 60 dies cada vegada).
 * @param {{onStep?:(oldest:string)=>void, alive?:()=>boolean, sleep?:(ms:number)=>Promise<void>}} o
 */
export async function pullHistory(db, first, { onStep, alive = () => true, sleep = ms => new Promise(r => setTimeout(r, ms)), max = 10, ...o } = {}) {
  let r = first, changed = false;
  for (let i = 0; i < max && r.ok && r.pending && alive(); i++) {
    if (onStep) onStep(r.oldest);
    await sleep(1200);   // el KV gratuït només deixa escriure una clau un cop per segon
    r = await pullWellness(db, o);
    changed ||= !!r.changed;
  }
  return { ...r, changed };
}

/**
 * Baixa el benestar del Worker i el desa. No llança: retorna què ha passat perquè la pantalla no s'espatlli.
 * @returns {Promise<{ok:boolean, changed?:boolean, days?:number, reason?:"no_key"|"off"|"bad"|"network"|"auth"|"garmin", warning?:string|null, message?:string}>}
 */
export async function pullWellness(db, { fetchImpl = (...a) => fetch(...a), now = Date.now(), worker = null } = {}) {
  try {
    if (!worker) {
      const cfg = await getWorkerConfig(db);
      if (!cfg.appKey) return { ok: false, reason: "no_key" };
      worker = workerClient({ url: cfg.url, appKey: cfg.appKey, fetchImpl });
    }
    const { status, body } = await worker.wellness();
    if (status === 401) return { ok: false, reason: "auth", message: "La clau de l'app no és correcta." };
    if (status === 404) return { ok: false, reason: "off", message: "El Worker encara no té les rutes de Garmin: cal tornar-lo a publicar." };
    if (status !== 200 || !body || typeof body.days !== "object" || body.days === null || Array.isArray(body.days)) return { ok: false, reason: "bad", message: "Resposta inesperada del Worker." };
    const days = Object.keys(body.days).length;
    // Error de Garmin: es mostra, però el que el Worker ja tenia es desa igualment.
    const warning = typeof body.error === "string" && body.error ? body.error : null;
    if (!days) return warning ? { ok: false, reason: "garmin", message: warning } : { ok: true, changed: false, days: 0 };
    const cur = await loadWellness(db);
    const changed = !cur || cur.updatedAt !== body.updatedAt;
    if (changed) await db.setKV(KEY, { days: body.days, updatedAt: body.updatedAt, fetchedAt: now });
    return { ok: true, changed, days, warning, pending: body.pending === true, oldest: body.oldest || null };
  } catch (e) {
    return { ok: false, reason: "network", message: e.message };
  }
}
