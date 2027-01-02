// ff-runtracker — Worker de Cloudflare per a RunTracker v2.
//
// Fa dues coses:
//  1. Strava: la clau secreta i el refresh token viuen aquí. L'app només rep tokens d'accés (6 h).
//     La connexió torna al Worker, no a l'app, així funciona també des de l'app instal·lada.
//  2. Còpia de força, cos, configuració i notes de les sortides (RPE, sensacions, cursa, temperatura),
//     perquè no depenguin d'un sol mòbil.
//
// Variables (wrangler.toml i secrets):
//   STRAVA_CLIENT_ID      id públic de l'app de Strava
//   STRAVA_CLIENT_SECRET  secret (wrangler secret put)
//   APP_KEY               clau llarga i aleatòria que l'app envia a cada petició (wrangler secret put)
//   GARMIN_API_KEY        (opcional) clau personal de Garmin Connect, només lectura (wrangler secret put). Caduca com a
//                         màxim al cap d'un any.
//   PAUSA_KEY             (opcional) clau de l'app Pausa; només obre /pausa/cos (node worker/clau-pausa.mjs)
//   PAUSA_URL             adreça de Pausa, l'únic origen que pot cridar /pausa/cos
//   APP_URL               on torna després de connectar, p. ex. https://ffontsere.github.io/runtracker-v2/
//   FF_DATA               KV dels projectes personals. Claus amb el prefix "runtracker:".

import { fetchGarmin, pausaBody, localDay, addDays, HISTORY_DAYS, HISTORY_CHUNK, REFRESH_DAYS, REFRESH_MS, RETRY_MS, SOURCE, waitingNight } from "./garmin.js";

const P = "runtracker:";
const K = { tokens: P + "strava:tokens", state: s => P + "strava:state:" + s, ticket: t => P + "strava:ticket:" + t, sync: c => P + "sync:" + c,
  gWellness: P + "garmin:wellness" };
export const SYNC_COLLECTIONS = ["strength", "body", "strengthState", "settings", "actNotes", "health"];
const STRAVA_AUTH = "https://www.strava.com/oauth/authorize";
const STRAVA_TOKEN = "https://www.strava.com/oauth/token";

// ── Utilitats ──
function cors(env) {
  const origin = new URL(env.APP_URL).origin;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
const json = (env, status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors(env) } });
const fail = (env, status, code, message) => json(env, status, { error: code, message });

/** Comparació en temps constant, per no filtrar la clau per temps de resposta. */
function sameKey(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !b) return false;
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] || 0) ^ (eb[i] || 0);
  return diff === 0;
}
const bearer = req => (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
const randomState = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, "0")).join("");

function checkEnv(env) {
  const missing = ["STRAVA_CLIENT_ID", "STRAVA_CLIENT_SECRET", "APP_KEY", "APP_URL"].filter(k => !env[k]);
  if (!env.FF_DATA) missing.push("FF_DATA (KV)");
  if (missing.length) throw new Error("Falta configurar al Worker: " + missing.join(", "));
}

async function stravaTokenRequest(env, params) {
  const resp = await fetch(STRAVA_TOKEN, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET, ...params }),
  });
  const text = await resp.text();
  if (!resp.ok) throw Object.assign(new Error(`Strava ha respost ${resp.status}: ${text.slice(0, 200)}`), { status: resp.status });
  return JSON.parse(text);
}

// ── Rutes ──

/**
 * Tiquet d'un sol ús (2 min) per obrir la connexió amb Strava. La connexió és una navegació i no pot portar
 * capçaleres: abans hi anava la clau de l'app a la URL, i quedava a l'historial del navegador i als registres.
 */
async function connectTicket(req, env) {
  const t = randomState();
  await env.FF_DATA.put(K.ticket(t), "1", { expirationTtl: 120 });
  return json(env, 200, { url: new URL(req.url).origin + "/strava/connect?t=" + t });
}

/** Inicia la connexió amb Strava amb un tiquet de connectTicket (només serveix una vegada). */
async function connect(req, env) {
  const url = new URL(req.url);
  const t = url.searchParams.get("t") || "";
  if (!/^[0-9a-f]{48}$/.test(t) || !(await env.FF_DATA.get(K.ticket(t)))) return fail(env, 401, "unauthorized", "L'enllaç per connectar ha caducat. Torna-ho a provar des de l'app.");
  await env.FF_DATA.delete(K.ticket(t));
  const state = randomState();
  await env.FF_DATA.put(K.state(state), "1", { expirationTtl: 600 });
  const redirect = url.origin + "/strava/callback";
  const auth = new URL(STRAVA_AUTH);
  auth.search = new URLSearchParams({ client_id: env.STRAVA_CLIENT_ID, redirect_uri: redirect, response_type: "code", approval_prompt: "auto", scope: "activity:read_all", state }).toString();
  return Response.redirect(auth.toString(), 302);
}

/** Strava torna aquí amb el codi. Es canvia pels tokens i es torna a l'app. */
async function callback(req, env) {
  const url = new URL(req.url);
  const back = (hash) => Response.redirect(env.APP_URL + "#" + hash, 302);
  const state = url.searchParams.get("state") || "";
  if (!state || !(await env.FF_DATA.get(K.state(state)))) return back("strava=error&motiu=" + encodeURIComponent("La connexió ha caducat. Torna-ho a provar."));
  await env.FF_DATA.delete(K.state(state));
  if (url.searchParams.get("error")) return back("strava=error&motiu=" + encodeURIComponent("Has cancel·lat el permís a Strava."));
  const scope = url.searchParams.get("scope") || "";
  // Amb només activity:read, Strava amaga les sortides privades i l'app les donaria per esborrades.
  if (!scope.includes("activity:read_all")) return back("strava=error&motiu=" + encodeURIComponent("Cal donar permís per llegir totes les activitats, també les privades."));
  try {
    const t = await stravaTokenRequest(env, { code: url.searchParams.get("code"), grant_type: "authorization_code" });
    await env.FF_DATA.put(K.tokens, JSON.stringify({
      access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at,
      athlete: t.athlete ? { id: t.athlete.id, firstname: t.athlete.firstname } : null, scope,
    }));
    return back("strava=ok");
  } catch (e) {
    return back("strava=error&motiu=" + encodeURIComponent(e.message));
  }
}

/** Dona a l'app un token d'accés vàlid; el renova si li queden menys de 5 minuts. */
async function token(req, env, now) {
  const raw = await env.FF_DATA.get(K.tokens);
  if (!raw) return fail(env, 409, "not_connected", "Strava no està connectat.");
  let t = JSON.parse(raw);
  if (now / 1000 >= t.expires_at - 300) {
    try {
      const n = await stravaTokenRequest(env, { refresh_token: t.refresh_token, grant_type: "refresh_token" });
      t = { ...t, access_token: n.access_token, refresh_token: n.refresh_token || t.refresh_token, expires_at: n.expires_at };
      await env.FF_DATA.put(K.tokens, JSON.stringify(t));
    } catch (e) {
      // 400/401 de Strava = permís retirat: cal tornar a connectar. Altres errors = temporals.
      if (e.status === 400 || e.status === 401) return fail(env, 409, "reconnect", "Strava ha retirat el permís. Torna a connectar.");
      return fail(env, 502, "strava_unavailable", e.message);
    }
  }
  return json(env, 200, { access_token: t.access_token, expires_at: t.expires_at, athlete: t.athlete, scope: t.scope ?? null });
}

async function disconnect(req, env) {
  await env.FF_DATA.delete(K.tokens);
  return json(env, 200, { ok: true });
}

/** Llegeix una col·lecció de la còpia. */
async function syncGet(env, col) {
  const raw = await env.FF_DATA.get(K.sync(col));
  return json(env, 200, raw ? JSON.parse(raw) : { value: null, version: 0, updatedAt: null });
}

/**
 * Desa una col·lecció. L'app envia la versió sobre la qual ha treballat: si algú (un altre mòbil)
 * l'ha canviat mentrestant, es respon 409 amb la versió actual perquè l'app les combini.
 */
async function syncPut(req, env, col, now) {
  let body;
  try { body = await req.json(); } catch { return fail(env, 400, "bad_json", "El cos no és JSON vàlid."); }
  if (!body || !("value" in body) || typeof body.baseVersion !== "number") return fail(env, 400, "bad_request", "Cal { value, baseVersion }.");
  const size = JSON.stringify(body.value).length;
  if (size > 5_000_000) return fail(env, 413, "too_large", "Massa dades per a una sola col·lecció.");
  const raw = await env.FF_DATA.get(K.sync(col));
  const cur = raw ? JSON.parse(raw) : { value: null, version: 0, updatedAt: null };
  if (body.baseVersion !== cur.version) return json(env, 409, { error: "conflict", message: "Hi ha una versió més nova.", current: cur });
  const next = { value: body.value, version: cur.version + 1, updatedAt: now };
  await env.FF_DATA.put(K.sync(col), JSON.stringify(next));
  return json(env, 200, { version: next.version, updatedAt: now });
}

// ── Garmin ──
// Les dades de salut només viuen al KV privat: el Worker les demana a Garmin amb la clau personal oficial
// i l'app les llegeix amb la clau de l'app.
/** Camps de benestar que es desen (tot el que no hi sigui es descarta). Nombres, excepte els marcats com a text. */
export const WELLNESS_FIELDS = {
  rhr: "n", hrvLast: "n", hrvWeekly: "n", hrvStatus: "s", sleepSec: "n", sleepScore: "n",
  bbHigh: "n", bbLow: "n", bbWake: "n", stressAvg: "n", resp: "n", sleepStress: "n", bedMin: "n", wakeMin: "n", sleepNeed: "n", needNext: "n", weight: "n", vo2max: "n", steps: "n",
};
export const WELLNESS_MAX_DAYS = 400;

function sanitizeDay(d) {
  const out = {};
  if (!d || typeof d !== "object") return out;
  for (const [k, kind] of Object.entries(WELLNESS_FIELDS)) {
    const v = d[k];
    if (kind === "n" && typeof v === "number" && Number.isFinite(v)) out[k] = Math.round(v * 100) / 100;
    if (kind === "s" && typeof v === "string" && v.length <= 40) out[k] = v;
  }
  return out;
}

/** Ajunta dies nous als que ja hi ha (mana el més recent per camp) i guarda els últims WELLNESS_MAX_DAYS. */
function merge(days, fresh) {
  const all = { ...days };
  for (const [day, vals] of Object.entries(fresh)) {
    const clean = sanitizeDay(vals);
    if (Object.keys(clean).length) all[day] = { ...all[day], ...clean };
  }
  return Object.fromEntries(Object.keys(all).sort().slice(-WELLNESS_MAX_DAYS).map(d => [d, all[d]]));
}

const historyStart = now => addDays(localDay(now), -(HISTORY_DAYS - 1));
/** Falta historial per baixar? (`backTo` és el dia més antic que ja s'ha demanat) */
const pendingHistory = (cur, now) => cur.source === SOURCE && typeof cur.backTo === "string" && cur.backTo > historyStart(now);

/**
 * Refresca des de Garmin si toca: els últims dies cada 3 h (cada 15 min si és el matí i falta la nit d'avui) i, si falta historial, un tram més antic per petició.
 * Un error no perd el que ja hi havia: es desa i es torna a l'app.
 */
async function refreshWellness(env, cur, now) {
  const first = cur.source !== SOURCE;   // primera vegada, o hi ha camps nous
  const age = cur.triedAt ? now - cur.triedAt : Infinity;
  if (cur.error && age < RETRY_MS) return cur;
  const recent = first || age >= (waitingNight(cur.days, now) ? RETRY_MS : REFRESH_MS) || Boolean(cur.error);
  if (!recent && !pendingHistory(cur, now)) return cur;
  const today = localDay(now), oldest = historyStart(now);
  const range = recent ? { start: addDays(today, -((first ? HISTORY_CHUNK : REFRESH_DAYS) - 1)), end: today, latest: true }
    : { start: [addDays(cur.backTo, -HISTORY_CHUNK), oldest].sort().at(-1), end: addDays(cur.backTo, -1) };
  const next = { ...cur, error: null, ...(recent ? { triedAt: now } : {}) };
  try {
    const r = await fetchGarmin(env.GARMIN_API_KEY, range);
    if (Object.keys(r.days).length) { next.days = merge(cur.days, r.days); next.updatedAt = now; }
    if (r.failed.length) next.error = "Garmin no ha respost tot: " + r.failed.join(", ") + ".";
    if (r.core && first) { next.source = SOURCE; next.backTo = range.start; next.backFails = 0; }
    if (!recent) {
      // Un tram antic que falla tres vegades es dona per perdut: no ha d'aturar la resta per sempre.
      const fails = r.core ? 0 : (cur.backFails || 0) + 1;
      next.backFails = fails;
      if (r.core || fails >= 3) next.backTo = range.start;
      if (!r.core) next.triedAt = now;
    }
    // Tokens de la via antiga (no oficial): ja no calen.
    if (first) await env.FF_DATA.delete(P + "garmin:tokens");
  } catch (e) {
    next.error = e.message; next.triedAt = now;
  }
  await env.FF_DATA.put(K.gWellness, JSON.stringify(next));
  return next;
}

async function wellnessGet(env, now) {
  const raw = await env.FF_DATA.get(K.gWellness);
  let cur = raw ? JSON.parse(raw) : { days: {}, updatedAt: null };
  const configured = Boolean(env.GARMIN_API_KEY);
  if (configured) cur = await refreshWellness(env, cur, now);
  return json(env, 200, { days: cur.days, updatedAt: cur.updatedAt, configured, error: configured ? cur.error || null : null,
    pending: configured && !cur.error && pendingHistory(cur, now), oldest: cur.backTo || null });
}

// ── Pausa: una sola ruta, amb la seva pròpia clau i el seu propi origen. No dona accés a res més ──
const PAUSA_MAX = 8, PAUSA_DIES = 31;
async function pausa(req, env, now) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
  if (!sameKey(bearer(req), env.PAUSA_KEY)) return fail(env, 401, "unauthorized", "La clau de Pausa no és correcta.");
  if (req.method !== "POST") return fail(env, 405, "method", "Cal un POST.");
  if (!env.GARMIN_API_KEY) return fail(env, 409, "not_configured", "Garmin no està configurat al Worker.");
  let body;
  try { body = await req.json(); } catch { return fail(env, 400, "bad_json", "El cos no és JSON vàlid."); }
  const list = body?.sessions;
  const valid = s => Number.isFinite(s?.inici) && Number.isFinite(s?.fi) && s.inici < s.fi && s.fi - s.inici <= 3 * 3600_000 && s.inici > now - PAUSA_DIES * 86400_000 && s.fi <= now + 5 * 60_000;
  if (!Array.isArray(list) || list.length > PAUSA_MAX || !list.every(valid)) return fail(env, 400, "bad_request", `Calen fins a ${PAUSA_MAX} sessions { inici, fi } dels últims ${PAUSA_DIES} dies.`);
  try {
    return json(env, 200, { resultats: await pausaBody(env.GARMIN_API_KEY, list, { now }) });
  } catch (e) {
    return fail(env, 502, "garmin", e.message);
  }
}

export default {
  async fetch(req, env, _ctx, now = Date.now()) {
    try {
      checkEnv(env);
      const url = new URL(req.url);
      const path = url.pathname.replace(/\/+$/, "") || "/";
      if (path === "/pausa/cos" && env.PAUSA_URL) return await pausa(req, { ...env, APP_URL: env.PAUSA_URL }, now);
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
      if (req.method === "GET" && path === "/") return json(env, 200, { ok: true, app: "ff-runtracker" });
      if (req.method === "GET" && path === "/strava/connect") return connect(req, env);
      if (req.method === "GET" && path === "/strava/callback") return callback(req, env);

      // A partir d'aquí, cal la clau de l'app.
      if (!sameKey(bearer(req), env.APP_KEY)) return fail(env, 401, "unauthorized", "Clau de l'app incorrecta.");
      if (req.method === "POST" && path === "/strava/connect-ticket") return connectTicket(req, env);
      if (req.method === "POST" && path === "/strava/token") return token(req, env, now);
      if (req.method === "POST" && path === "/strava/disconnect") return disconnect(req, env);
      if (req.method === "GET" && path === "/garmin/wellness") return wellnessGet(env, now);
      const m = path.match(/^\/sync\/([A-Za-z]+)$/);
      if (m) {
        if (!SYNC_COLLECTIONS.includes(m[1])) return fail(env, 404, "unknown_collection", "Col·lecció desconeguda.");
        if (req.method === "GET") return syncGet(env, m[1]);
        if (req.method === "PUT") return syncPut(req, env, m[1], now);
      }
      return fail(env, 404, "not_found", "Ruta desconeguda.");
    } catch (e) {
      // Mai en silenci: l'error torna a l'app amb el motiu.
      return new Response(JSON.stringify({ error: "server", message: e.message }), {
        status: 500, headers: { "Content-Type": "application/json; charset=utf-8", ...(env.APP_URL ? cors(env) : {}) },
      });
    }
  },
};
