// RunTracker v2 — sincronització automàtica amb Strava en obrir l'app i en tornar-hi.
// Com a molt cada 15 minuts. Baixa les sortides noves i els canvis dels últims 30 dies, i analitza
// en segon pla unes quantes sortides amb les dades segon a segon. Res falla en silenci: l'últim error
// queda desat i el Perfil el mostra.

import { getWorkerConfig, getSyncState, setSyncState } from "./config.js";
import { workerClient, syncActivities, runBackfill, backfillQueue } from "./strava.js";
import { applyNotes } from "./notes.js";
import { fillActivityWx } from "./weather.js";

export const AUTO_GAP_MS = 15 * 60000;
export const AUTO_BACKFILL = 5;

/**
 * @returns {Promise<{ok:boolean, skipped?:string, added?:number, updated?:number, removed?:number, analysed?:number, error?:string}>}
 * `changed` és cert si hi ha res nou per pintar.
 */
export async function autoSync(db, { fetchImpl = (...a) => fetch(...a), now = Date.now(), sleep, force = false } = {}) {
  const cfg = await getWorkerConfig(db);
  if (!cfg || !cfg.url || !cfg.appKey) return { ok: true, skipped: "no_key", changed: false };
  const st = await getSyncState(db);
  if (!force && st.lastAuto && now - st.lastAuto < AUTO_GAP_MS) return { ok: true, skipped: "recent", changed: false };
  await setSyncState(db, { lastAuto: now });
  const worker = workerClient({ ...cfg, fetchImpl });
  try {
    const r = await syncActivities({ db, worker, fetchImpl, now });
    await applyNotes(db);
    if (r.added) await fillActivityWx(db, { fetchImpl, now, max: 5, ...(sleep ? { sleep } : {}) }).catch(e => console.warn("Temps de les sortides noves:", e.message));
    await setSyncState(db, { lastSync: now, lastResult: r, lastError: null });
    // Dades segon a segon: unes quantes cada vegada, perquè el límit de Strava és de 100 peticions cada 15 minuts.
    let analysed = 0;
    const acts = await db.getAll("activities");
    if (backfillQueue(acts, now).length) {
      const b = await runBackfill({ db, worker, fetchImpl, now, max: AUTO_BACKFILL, ...(sleep ? { sleep } : {}) });
      analysed = b.done || 0;
    }
    return { ok: true, ...r, analysed, changed: !!(r.added || r.updated || r.removed || analysed) };
  } catch (e) {
    await setSyncState(db, { lastError: { at: now, code: e.code || null, message: e.message } });
    console.warn("Sincronització automàtica:", e.message);
    return { ok: false, error: e.message, code: e.code || null, changed: false };
  }
}
