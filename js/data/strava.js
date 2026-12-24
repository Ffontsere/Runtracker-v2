// RunTracker v2 — sincronització amb Strava a través del Worker ff-runtracker.
// Port de la v1 (stravaFetchActivities, runBackfill) amb tres canvis:
//  - el token l'administra el Worker; l'app no guarda ni el secret ni el refresh token;
//  - cada error torna amb un missatge que es pot mostrar (cap error en silenci);
//  - les activitats i els streams es desen a IndexedDB.

import { dateStr } from "../engine/dates.js";
import { trimpBanister } from "../engine/load.js";
import { activeZoneBounds, hrZone, vo2ForActivity } from "../engine/physio.js";
import { deriveFromStreams, SV } from "../engine/derive.js";

const API = "https://www.strava.com/api/v3";
const RUN_TYPES = ["run", "trailrun", "trail_run", "virtualrun", "virtual_run", "treadmill"];
export const STREAM_KEYS = "time,distance,altitude,velocity_smooth,heartrate,cadence,grade_smooth,latlng";
export const STREAM_CACHE_MAX = 120; // streams crus que es guarden (els més recents)

export class SyncError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Client del Worker. */
export function workerClient({ url, appKey, fetchImpl = fetch }) {
  const base = url.replace(/\/+$/, "");
  const call = async (path, init = {}) => {
    let r;
    try { r = await fetchImpl(base + path, { ...init, headers: { Authorization: "Bearer " + appKey, "Content-Type": "application/json", ...(init.headers || {}) } }); }
    catch (e) { throw new SyncError("network", "No s'ha pogut contactar amb el Worker: " + e.message); }
    const body = await r.json().catch(() => ({}));
    return { status: r.status, body };
  };
  return {
    /** Enllaç per connectar Strava amb un tiquet d'un sol ús: la clau de l'app no va mai a la URL. */
    async connectUrl() {
      const { status, body } = await call("/strava/connect-ticket", { method: "POST" });
      if (status === 200 && typeof body.url === "string" && new URL(body.url).origin === new URL(base).origin) return body.url;
      // Worker encara sense desplegar (no coneix la ruta): enllaç antic, amb la clau
      if (status === 404 && body.error === "not_found") return base + "/strava/connect?key=" + encodeURIComponent(appKey);
      if (status === 401) throw new SyncError("app_key", "La clau de l'app no és correcta. Revisa-la al Perfil.");
      throw new SyncError("worker", body.message || "Error del Worker (" + status + ").");
    },
    async token() {
      const { status, body } = await call("/strava/token", { method: "POST" });
      if (status === 200) return body;
      if (body.error === "not_connected") throw new SyncError("not_connected", "Strava no està connectat. Connecta'l des del Perfil.");
      if (body.error === "reconnect") throw new SyncError("reconnect", "Strava ha retirat el permís. Torna a connectar des del Perfil.");
      if (status === 401) throw new SyncError("app_key", "La clau de l'app no és correcta. Revisa-la al Perfil.");
      throw new SyncError("worker", body.message || "Error del Worker (" + status + ").");
    },
    async disconnect() { return call("/strava/disconnect", { method: "POST" }); },
    /** Benestar de Garmin (HRV, son, FC en repòs…) que hi ha deixat l'Action de GitHub. */
    async wellness() { return call("/garmin/wellness"); },
    async syncGet(col) { const { status, body } = await call("/sync/" + col); if (status !== 200) throw new SyncError("worker", body.message || "Error " + status); return body; },
    async syncPut(col, value, baseVersion) { return call("/sync/" + col, { method: "PUT", body: JSON.stringify({ value, baseVersion }) }); },
  };
}

/** Converteix una activitat de Strava al format de RunTracker (v1: stravaParseActivity). */
export function parseActivity(a, settings, bounds) {
  const dist = a.distance ? Math.round(a.distance / 10) / 100 : null;
  const dur = a.moving_time || a.elapsed_time || null;
  const avgHR = a.average_heartrate ? Math.round(a.average_heartrate) : null;
  const out = {
    id: "strava-" + a.id, date: localDate(a), title: a.name || "Cursa",
    distance: dist, duration: dur, avgHR, maxHR: a.max_heartrate ? Math.round(a.max_heartrate) : null,
    pace: (dist && dur && dist > 0) ? dur / dist : null,
    ascent: a.total_elevation_gain ? Math.round(a.total_elevation_gain) : null,
    cadence: a.average_cadence ? Math.round(a.average_cadence * 2) : null,
    temp: (typeof a.average_temp === "number") ? a.average_temp : null,
    lat: (a.start_latlng && a.start_latlng.length) ? a.start_latlng[0] : null,
    lng: (a.start_latlng && a.start_latlng.length) ? a.start_latlng[1] : null,
    startTime: a.start_date_local || a.start_date || null,
    trimp: trimpBanister(dur ? dur / 60 : null, avgHR, settings.hrMax, settings.hrRest),
    hrZone: avgHR ? hrZone(avgHR, bounds) : null,
    // Traçat resumit de Strava (polyline codificat, uns 1–2 KB). null si la sortida no té GPS.
    poly: (a.map && a.map.summary_polyline) || null,
    source: "strava",
  };
  return { ...out, ...vo2ForActivity(out, settings, {}) };
}

/**
 * Dia de la sortida en hora local. Strava dona `start_date_local` amb una «Z» al final, però és l'hora local:
 * llegida com a UTC, una sortida de després de les 23:00 (22:00 a l'estiu) quedava al dia següent.
 */
export function localDate(a) {
  const loc = a.start_date_local;
  if (typeof loc === "string" && /^\d{4}-\d{2}-\d{2}/.test(loc)) return loc.slice(0, 10);
  return dateStr(new Date(a.start_date));
}

/** Dies enrere que cada sincronització torna a revisar, per recollir canvis i esborrats fets a Strava. */
export const RECHECK_DAYS = 30;

/** Camps calculats amb les dades segon a segon: si la sortida canvia a Strava, s'han de refer. */
const DERIVED = ["be", "tiz", "dec", "vo2s", "vo2n", "sv", "_svErr", "_svTry"];
/** Camps que venen de Strava i poden canviar si la sortida s'hi edita (retallar-la, corregir la FC…). */
const FROM_STRAVA = ["distance", "duration", "avgHR", "maxHR", "pace", "ascent", "cadence", "temp", "lat", "lng", "trimp", "hrZone"];
/** La sortida s'ha editat a Strava? Amb marge, perquè un arrodoniment no compti com a canvi. */
const edited = (cur, p) => Math.abs((cur.distance || 0) - (p.distance || 0)) > 0.05 ||
  Math.abs((cur.duration || 0) - (p.duration || 0)) > 5 || Math.abs((cur.avgHR || 0) - (p.avgHR || 0)) > 1;

const isRun = a => RUN_TYPES.includes(String(a.sport_type || a.type || "").toLowerCase());

/**
 * Baixa les sortides noves (o totes, si full = true) i les desa.
 * @returns {Promise<{fetched:number, runs:number, added:number, updated:number, removed:number, kept:number}>}
 *   kept = sortides que Strava no ha tornat però que no s'han esborrat per prudència.
 */
export async function syncActivities({ db, worker, fetchImpl = fetch, now = Date.now(), full = false }) {
  const settings = await db.getKV("settings");
  if (!settings || !settings.hrMax) throw new SyncError("settings", "Falta la configuració (FC màxima i de repòs).");
  const existing = await db.getAll("activities");
  const ids = new Set(existing.map(a => a.id));
  let after = 0;
  // Sortides d'abans que es guardés el traçat: una baixada completa els el posa (només un cop).
  if (existing.some(a => a.source === "strava" && !("poly" in a))) full = true;
  if (!full) {
    const strava = existing.filter(a => a.source === "strava");
    if (strava.length) after = Math.floor(new Date(strava.reduce((m, a) => a.date > m ? a.date : m, strava[0].date)).getTime() / 1000) - 86400;
    // Sempre es tornen a mirar els últims 30 dies, per recollir canvis i esborrats.
    after = Math.min(after || Infinity, Math.floor(now / 1000) - RECHECK_DAYS * 86400);
    if (!strava.length) after = 0;
  }
  let tok = await worker.token();
  const fetched = [];
  let retried = false;
  for (let page = 1; page <= 20;) {
    const url = `${API}/athlete/activities?per_page=200&page=${page}` + (after > 0 ? "&after=" + after : "");
    let r;
    try { r = await fetchImpl(url, { headers: { Authorization: "Bearer " + tok.access_token } }); }
    catch (e) { throw new SyncError("network", "Sense connexió amb Strava: " + e.message); }
    if (r.status === 401 && !retried) { retried = true; tok = await worker.token(); continue; }
    if (r.status === 429) throw new SyncError("quota", "Límit de peticions de Strava assolit. Torna-ho a provar d'aquí 15 minuts.");
    if (!r.ok) throw new SyncError("strava", "Strava ha respost " + r.status + ".");
    const data = await r.json();
    if (!data || !data.length) break;
    fetched.push(...data);
    if (data.length < 200) break;
    page++;
  }
  const runs = fetched.filter(isRun);
  const ctx = { acts: existing, settings, now, streamCache: {} };
  const bounds = activeZoneBounds(ctx);
  const parsed = runs.map(a => parseActivity(a, settings, bounds));
  const added = parsed.filter(a => !ids.has(a.id));
  // Les que ja hi són: s'actualitzen el traçat i el nom, sense tocar res del que s'ha calculat o anotat.
  const byId = new Map(existing.map(a => [a.id, a]));
  // Si a Strava n'ha canviat la distància, el temps o la FC, es refan les xifres i torna a la cua d'anàlisi;
  // les teves notes (RPE, sensacions, cursa…) es conserven.
  const touched = [], temps = (await db.getKV("tempCache")) || {};
  for (const p of parsed) {
    const cur = byId.get(p.id);
    if (!cur) continue;
    const redo = edited(cur, p);
    if (redo || cur.poly !== p.poly || cur.title !== p.title || cur.date !== p.date || !("poly" in cur)) touched.push({ p, redo });
  }
  // Esborrades a Strava, o que ja no són curses: només dins la finestra revisada (amb 2 dies de marge a la vora),
  // on segur que Strava les hauria tornat.
  const seenRuns = new Set(parsed.map(p => p.id));
  const edge = dateStr(new Date(Math.max(after * 1000, now - RECHECK_DAYS * 864e5) + 2 * 864e5));
  const inWindow = existing.filter(a => a.source === "strava" && a.date >= edge && a.date <= dateStr(new Date(now)));
  const missing = inWindow.filter(a => !seenRuns.has(a.id));
  // Sense el permís complet, Strava amaga les sortides privades; i una resposta buida o amb la majoria de sortides
  // de menys és més probable que sigui un problema que no pas que les hagis esborrat. En aquests casos no es treu res.
  const partial = typeof tok.scope === "string" && !tok.scope.includes("activity:read_all");
  const suspicious = !fetched.length || (missing.length >= 3 && missing.length > inWindow.length / 2);
  const removed = partial || suspicious ? [] : missing;
  if (added.length) await db.putMany("activities", added);
  for (const { p, redo } of touched) {
    if (redo) await db.delete("streams", p.id);
    await db.update("activities", p.id, cur => {
      if (!cur) return undefined;
      const next = { ...cur, poly: p.poly, title: p.title, date: p.date, startTime: p.startTime };
      if (!redo) return next;
      for (const k of DERIVED) delete next[k];
      for (const k of FROM_STRAVA) next[k] = p[k];
      return { ...next, ...vo2ForActivity(next, settings, temps) };
    });
  }
  for (const a of removed) { await db.delete("activities", a.id); await db.delete("streams", a.id); }
  return { fetched: fetched.length, runs: runs.length, added: added.length, updated: touched.length, removed: removed.length, kept: missing.length - removed.length };
}

/** Intents amb errors passatgers abans de donar per perdudes les dades segon a segon d'una sortida. */
export const MAX_TRIES = 5;
/** Només un 404 vol dir que Strava no en té dades. La resta d'errors es tornen a provar, fins a MAX_TRIES. */
const gaveUp = a => a._svErr === 404 || (a._svTry || 0) >= MAX_TRIES;

/** Activitats dels últims 365 dies que encara no tenen les mètriques dels streams a la versió actual. */
export function backfillQueue(acts, now) {
  return acts.filter(a => a.source === "strava" && (now - Date.parse(a.date)) / 864e5 <= 365 && a.sv !== SV && !gaveUp(a))
    .sort((x, y) => y.date.localeCompare(x.date));
}

/**
 * Baixa streams i recalcula les mètriques, de la més recent a la més antiga.
 * S'atura amb el límit de Strava i es pot reprendre. `onProgress(pendents)` per a la pantalla.
 */
export async function runBackfill({ db, worker, fetchImpl = fetch, now = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), max = Infinity, onProgress = () => {} }) {
  const settings = await db.getKV("settings");
  const acts = await db.getAll("activities");
  const bounds = activeZoneBounds({ acts, settings, now, streamCache: {} });
  const queue = backfillQueue(acts, now);
  let tok = await worker.token();
  const temps = (await db.getKV("tempCache")) || {};
  let done = 0, failed = 0, stopped = null, down = 0;
  for (let i = 0, retried = false; i < queue.length; ) {
    if (done + failed >= max) break;
    const a = queue[i];
    const sid = a.id.replace("strava-", "");
    let streams = await db.get("streams", a.id);
    if (!streams) {
      const r = await fetchImpl(`${API}/activities/${sid}/streams?keys=${STREAM_KEYS}&key_by_type=true&resolution=medium`, { headers: { Authorization: "Bearer " + tok.access_token } })
        .catch(e => { throw new SyncError("network", "Sense connexió amb Strava: " + e.message); });
      if (r.status === 429) { stopped = "quota"; break; }
      if (r.status === 401 && !retried) { retried = true; tok = await worker.token(); continue; } // mateixa activitat, token nou
      retried = false;
      if (!r.ok) {
        failed++; i++;
        await db.update("activities", a.id, cur => cur && { ...cur, _svErr: r.status, _svTry: (cur._svTry || 0) + 1 });
        // Tres errors seguits del servidor: Strava no va bé. S'atura per no gastar els intents de tota la cua.
        if (r.status >= 500 && ++down >= 3) { stopped = "strava"; break; }
        continue;
      }
      down = 0;
      streams = { id: a.id, ...(await r.json()), _ts: now };
      await db.put("streams", streams);
    }
    const derived = deriveFromStreams(a, streams, settings, bounds);
    await saveDerived(db, a.id, derived, settings, temps);
    done++; i++;
    onProgress(queue.length - done - failed);
    await sleep(1500);
  }
  await pruneStreams(db);
  return { done, failed, remaining: queue.length - done - failed, stopped };
}

/**
 * Afegeix les mètriques calculades a la sortida tal com és ara a la base de dades: si mentre s'analitzava
 * hi has posat l'RPE o una altra nota, es conserva. undefined si ja no hi és.
 */
function saveDerived(db, id, derived, settings, temps) {
  return db.update("activities", id, cur => {
    if (!cur) return undefined;
    const next = { ...cur, ...derived };
    delete next._svErr; delete next._svTry;
    return { ...next, ...vo2ForActivity(next, settings, temps) };
  });
}

/** Manté només els streams de les STREAM_CACHE_MAX sortides més recents (per data de la sortida, no de baixada). */
export async function pruneStreams(db, max = STREAM_CACHE_MAX) {
  const all = await db.getAll("streams");
  if (all.length <= max) return 0;
  const date = new Map((await db.getAll("activities")).map(a => [a.id, a.date]));
  const old = all.sort((a, b) => (date.get(b.id) || "").localeCompare(date.get(a.id) || "") || (b._ts || 0) - (a._ts || 0)).slice(max);
  for (const s of old) await db.delete("streams", s.id);
  return old.length;
}

/**
 * Streams d'una sola sortida (per al Detall): els de la base de dades, o els baixa de Strava,
 * recalcula les mètriques i els desa. Retorna { streams, act } o llança un SyncError.
 */
export async function activityStreams({ db, worker, fetchImpl = fetch, act, now = Date.now() }) {
  let streams = await db.get("streams", act.id);
  if (!streams) {
    if (act.source !== "strava") return { streams: null, act };
    const tok = await worker.token();
    const sid = act.id.replace("strava-", "");
    let r;
    try { r = await fetchImpl(`${API}/activities/${sid}/streams?keys=${STREAM_KEYS}&key_by_type=true&resolution=medium`, { headers: { Authorization: "Bearer " + tok.access_token } }); }
    catch (e) { throw new SyncError("network", "Sense connexió amb Strava: " + e.message); }
    if (r.status === 429) throw new SyncError("quota", "Límit de peticions de Strava assolit. Torna-ho a provar d'aquí 15 minuts.");
    if (r.status === 404) throw new SyncError("strava", "Strava no té dades segon a segon d'aquesta sortida.");
    if (!r.ok) throw new SyncError("strava", "Strava ha respost " + r.status + ".");
    streams = { id: act.id, ...(await r.json()), _ts: now };
    await db.put("streams", streams);
  }
  if (act.sv === SV) return { streams, act };
  const settings = await db.getKV("settings");
  const acts = await db.getAll("activities");
  const bounds = activeZoneBounds({ acts, settings, now, streamCache: {} });
  const updated = await saveDerived(db, act.id, deriveFromStreams(act, streams, settings, bounds), settings, (await db.getKV("tempCache")) || {});
  return { streams, act: updated || act };
}
