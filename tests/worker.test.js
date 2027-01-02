import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/src/index.js";

const APP_KEY = "clau-de-prova-molt-llarga-0123456789";
const NOW = Date.parse("2026-10-24T09:00:00Z");

function kv() {
  const m = new Map();
  return { m, get: async k => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); } };
}
let env, calls, realFetch;
beforeEach(() => {
  env = { STRAVA_CLIENT_ID: "220720", STRAVA_CLIENT_SECRET: "secret", APP_KEY, APP_URL: "https://ffontsere.github.io/runtracker-v2/", FF_DATA: kv() };
  calls = []; realFetch = globalThis.fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

const stravaReplies = (...replies) => {
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
    const r = replies.shift();
    return new Response(JSON.stringify(r.body), { status: r.status || 200 });
  };
};
const call = (path, { method = "GET", key = APP_KEY, body } = {}) =>
  worker.fetch(new Request("https://ff-runtracker.ffontsere.workers.dev" + path, {
    method, headers: { ...(key ? { Authorization: "Bearer " + key } : {}), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {}, NOW);

/** Com l'app: demana un tiquet amb la clau a la capçalera i navega a l'enllaç. */
async function connectLink() {
  const r = await call("/strava/connect-ticket", { method: "POST" });
  assert.equal(r.status, 200);
  const { url } = await r.json();
  assert.ok(!url.includes(APP_KEY), "la clau no va a la URL");
  return call(new URL(url).pathname + new URL(url).search, { key: null });
}

async function connectFlow() {
  const r1 = await connectLink();
  assert.equal(r1.status, 302);
  const auth = new URL(r1.headers.get("Location"));
  assert.equal(auth.origin + auth.pathname, "https://www.strava.com/oauth/authorize");
  assert.equal(auth.searchParams.get("redirect_uri"), "https://ff-runtracker.ffontsere.workers.dev/strava/callback");
  const state = auth.searchParams.get("state");
  stravaReplies({ body: { access_token: "A1", refresh_token: "R1", expires_at: NOW / 1000 + 21600, athlete: { id: 7, firstname: "Francesc", city: "La Garriga" } } });
  const r2 = await call(`/strava/callback?code=CODI&state=${state}&scope=read,activity:read_all`, { key: null });
  assert.equal(r2.status, 302);
  return r2.headers.get("Location");
}

test("connecta amb Strava i el secret no surt mai cap a l'app", async () => {
  const back = await connectFlow();
  assert.equal(back, "https://ffontsere.github.io/runtracker-v2/#strava=ok");
  assert.equal(calls[0].body.client_secret, "secret");
  assert.equal(calls[0].body.grant_type, "authorization_code");
  const r = await call("/strava/token", { method: "POST" });
  const body = await r.json();
  assert.deepEqual(body, { access_token: "A1", expires_at: NOW / 1000 + 21600, athlete: { id: 7, firstname: "Francesc" }, scope: "read,activity:read_all" });
  assert.ok(!JSON.stringify(body).includes("R1") && !JSON.stringify(body).includes("secret"));
});

test("sense la clau de l'app no es pot iniciar la connexió ni demanar tokens", async () => {
  assert.equal((await call("/strava/connect-ticket", { method: "POST", key: "dolenta" })).status, 401);
  assert.equal((await call("/strava/connect?key=" + APP_KEY, { key: null })).status, 401, "la clau a la URL ja no serveix");
  assert.equal((await call("/strava/token", { method: "POST", key: "dolenta" })).status, 401);
  assert.equal((await call("/strava/token", { method: "POST", key: null })).status, 401);
});

test("un callback sense state vàlid no desa res", async () => {
  const r = await call("/strava/callback?code=X&state=inventat&scope=activity:read_all", { key: null });
  assert.match(r.headers.get("Location"), /strava=error/);
  assert.equal(env.FF_DATA.m.has("runtracker:strava:tokens"), false);
});

test("el state només serveix una vegada", async () => {
  const r1 = await connectLink();
  const state = new URL(r1.headers.get("Location")).searchParams.get("state");
  stravaReplies({ body: { access_token: "A", refresh_token: "R", expires_at: 1 } });
  await call(`/strava/callback?code=C&state=${state}&scope=activity:read_all`, { key: null });
  const again = await call(`/strava/callback?code=C&state=${state}&scope=activity:read_all`, { key: null });
  assert.match(again.headers.get("Location"), /strava=error/);
});

test("sense permís de lectura d'activitats, avisa", async () => {
  const r1 = await connectLink();
  const state = new URL(r1.headers.get("Location")).searchParams.get("state");
  const r = await call(`/strava/callback?code=C&state=${state}&scope=read`, { key: null });
  assert.match(decodeURIComponent(r.headers.get("Location")), /permís per llegir/);
  // Només les públiques: no n'hi ha prou, perquè les privades desapareixerien de l'app
  const s2 = new URL((await connectLink()).headers.get("Location")).searchParams.get("state");
  const r2 = await call(`/strava/callback?code=C&state=${s2}&scope=read,activity:read`, { key: null });
  assert.match(decodeURIComponent(r2.headers.get("Location")), /també les privades/);
  assert.equal(env.FF_DATA.m.has("runtracker:strava:tokens"), false);
});

test("renova el token quan està a punt de caducar i guarda el refresh nou", async () => {
  await connectFlow();
  const t = JSON.parse(env.FF_DATA.m.get("runtracker:strava:tokens"));
  t.expires_at = NOW / 1000 + 60; env.FF_DATA.m.set("runtracker:strava:tokens", JSON.stringify(t));
  stravaReplies({ body: { access_token: "A2", refresh_token: "R2", expires_at: NOW / 1000 + 21600 } });
  const body = await (await call("/strava/token", { method: "POST" })).json();
  assert.equal(body.access_token, "A2");
  assert.equal(calls.at(-1).body.refresh_token, "R1");
  assert.equal(JSON.parse(env.FF_DATA.m.get("runtracker:strava:tokens")).refresh_token, "R2");
});

test("si Strava retira el permís, demana reconnectar; si està caigut, ho diu", async () => {
  await connectFlow();
  const t = JSON.parse(env.FF_DATA.m.get("runtracker:strava:tokens")); t.expires_at = 0;
  env.FF_DATA.m.set("runtracker:strava:tokens", JSON.stringify(t));
  stravaReplies({ status: 400, body: { message: "Bad Request" } });
  const r = await call("/strava/token", { method: "POST" });
  assert.equal(r.status, 409); assert.equal((await r.json()).error, "reconnect");
  stravaReplies({ status: 503, body: { message: "down" } });
  const r2 = await call("/strava/token", { method: "POST" });
  assert.equal(r2.status, 502); assert.equal((await r2.json()).error, "strava_unavailable");
});

test("sense connexió prèvia, ho diu clar", async () => {
  const r = await call("/strava/token", { method: "POST" });
  assert.equal(r.status, 409); assert.equal((await r.json()).error, "not_connected");
});

test("còpia de força i cos amb control de versions", async () => {
  assert.deepEqual(await (await call("/sync/strength")).json(), { value: null, version: 0, updatedAt: null });
  const p1 = await call("/sync/strength", { method: "PUT", body: { value: [{ id: "s1" }], baseVersion: 0 } });
  assert.equal((await p1.json()).version, 1);
  // Un altre mòbil desa sobre la versió 0, ja superada: conflicte amb la versió actual.
  const p2 = await call("/sync/strength", { method: "PUT", body: { value: [{ id: "x" }], baseVersion: 0 } });
  assert.equal(p2.status, 409);
  assert.deepEqual((await p2.json()).current.value, [{ id: "s1" }]);
  const g = await (await call("/sync/strength")).json();
  assert.equal(g.version, 1); assert.deepEqual(g.value, [{ id: "s1" }]);
  assert.equal((await call("/sync/altres")).status, 404);
  assert.equal((await call("/sync/body", { method: "PUT", body: { value: 1 } })).status, 400);
});

test("CORS només per a l'app i error clar si falta configuració", async () => {
  const r = await call("/sync/body", { method: "OPTIONS", key: null });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://ffontsere.github.io");
  delete env.STRAVA_CLIENT_SECRET;
  const e = await call("/");
  assert.equal(e.status, 500);
  assert.match((await e.json()).message, /STRAVA_CLIENT_SECRET/);
});

// ── Garmin ──
const GKEY = "clau-personal-de-garmin-de-prova";
/** Garmin de mentida. `fail` és un fragment de ruta que respon 500; `tokenStatus` simula una clau caducada. */
function garminFake({ fail = null, tokenStatus = 200 } = {}) {
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    calls.push({ url: u.pathname + u.search, auth: init.headers.Authorization });
    const res = (body, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    if (u.pathname.endsWith("/token")) return res("jwt-de-prova", tokenStatus);
    if (fail && u.pathname.includes(fail)) return res("", 500);
    if (u.pathname.includes("/hrv/")) return res({ hrvSummaries: [{ calendarDate: "2026-10-24", lastNightAvg: 31, weeklyAvg: 30, status: "BALANCED" }] });
    if (u.pathname.includes("SleepSummaries")) return res(u.searchParams.get("endDate") === "2026-10-24" ? [{ calendarDate: "2026-10-24", sleepTimeSeconds: 27000, averageRespirationValue: 15.5, sleepStartTimestampLocal: "2026-10-23T23:40:00.0", sleepEndTimestampLocal: Date.UTC(2026, 9, 24, 7, 25), sleepNeed: { baseline: 470, actual: 500 }, nextSleepNeed: { actual: 490 }, avgSleepStress: 19, sleepScores: { overall: { value: 85 } } }] : []);
    if (u.pathname.includes("dailysummaries")) return res({ data: [{ calendarDate: "2026-10-24", heartRate: { restingValue: 49 }, stress: { avgLevel: -1 }, movement: { steps: { value: 8000 } }, bodyBattery: { maxValue: 80, minValue: 12 } }] });
    if (u.pathname.includes("maxmet")) return res([{ generic: { calendarDate: "2026-10-23", vo2MaxPreciseValue: 56.4 } }]);
    if (u.pathname.includes("weight")) return res({ dailyWeightSummaries: [{ summaryDate: "2026-10-24", latestWeight: { weight: 68400 } }] });
    return res({ calendarDate: u.searchParams.get("calendarDate"), bodyBatteryAtWakeTime: 74 });
  };
}
const wellness = async () => (await call("/garmin/wellness")).json();

test("Garmin: sense clau no es crida Garmin", async () => {
  garminFake();
  assert.deepEqual(await wellness(), { days: {}, updatedAt: null, configured: false, error: null, pending: false, oldest: null });
  assert.equal(calls.length, 0);
});

test("Garmin: sense la clau de l'app no es llegeix res, i les rutes antigues ja no hi són", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake();
  assert.equal((await call("/garmin/wellness", { key: null })).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await call("/garmin/tokens")).status, 404);
  assert.equal((await call("/garmin/wellness", { method: "PUT", body: { days: {} } })).status, 404);
});

test("Garmin: la primera vegada baixa 60 dies i ajunta els camps per dia", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake();
  const g = await wellness();
  assert.equal(g.error, null); assert.equal(g.updatedAt, NOW);
  assert.deepEqual(g.days["2026-10-24"], { hrvLast: 31, hrvWeekly: 30, hrvStatus: "BALANCED", sleepSec: 27000, sleepScore: 85, resp: 15.5, sleepStress: 19, bedMin: -20, wakeMin: 445, sleepNeed: 470, needNext: 490, rhr: 49, steps: 8000, bbHigh: 80, bbLow: 12, bbWake: 74, weight: 68.4 });
  assert.equal(g.days["2026-10-23"].vo2max, 56.4);
  assert.equal(calls[0].auth, "ApiKey " + GKEY);
  assert.ok(calls.slice(1).every(c => c.auth === "Bearer jwt-de-prova"), "la clau només va a la petició del token");
  assert.ok(calls.some(c => c.url.includes("/hrv/daily/2026-08-26/2026-10-24")));
  assert.equal(calls.filter(c => c.url.includes("SleepSummaries")).length, 2);
  assert.ok(calls.length < 50, "límit de subpeticions del pla gratuït");
  assert.ok(!JSON.stringify(g).includes(GKEY));
});

test("Garmin: no es torna a demanar abans de 3 h, i després només 7 dies", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake();
  while ((await wellness()).pending);
  calls.length = 0; await wellness();
  assert.equal(calls.length, 0);
  await worker.fetch(new Request("https://w.example/garmin/wellness", { headers: { Authorization: "Bearer " + APP_KEY } }), env, {}, NOW + 3 * 3600_000 + 1);
  assert.ok(calls.some(c => c.url.includes("/hrv/daily/2026-10-18/2026-10-24")));
});

test("Garmin: si al matí falta la nit d'avui, es torna a demanar cada 15 min; a la tarda, no", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake();
  while ((await wellness()).pending);
  const stored = JSON.parse(await env.FF_DATA.get("runtracker:garmin:wellness"));
  const ask = async (from, min) => {
    await env.FF_DATA.put("runtracker:garmin:wellness", JSON.stringify({ ...stored, triedAt: from, days: { ...stored.days, "2026-10-24": { rhr: 49 } } }));
    calls.length = 0;
    const r = await worker.fetch(new Request("https://w.example/garmin/wellness", { headers: { Authorization: "Bearer " + APP_KEY } }), env, {}, from + min * 60_000);
    return { n: calls.length, days: (await r.json()).days };
  };
  assert.equal((await ask(NOW, 10)).n, 0);
  const r = await ask(NOW, 16);
  assert.ok(r.n > 0); assert.equal(r.days["2026-10-24"].hrvLast, 31);
  assert.equal((await ask(Date.parse("2026-10-24T13:00:00Z"), 60)).n, 0, "a la tarda, cada 3 h");
});

test("Garmin: la clau caducada es diu i no es perden les dades", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake();
  await wellness();
  garminFake({ tokenStatus: 401 });
  const g = await (await worker.fetch(new Request("https://w.example/garmin/wellness", { headers: { Authorization: "Bearer " + APP_KEY } }), env, {}, NOW + 4 * 3600_000)).json();
  assert.match(g.error, /caducat/);
  assert.equal(g.days["2026-10-24"].hrvLast, 31);
});

test("Garmin: si falla un bloc, es diu; si és dels principals, l'historial es torna a demanar", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake({ fail: "/hrv/" });
  const g = await wellness();
  assert.match(g.error, /HRV \(500\)/);
  assert.equal(g.days["2026-10-24"].rhr, 49);
  garminFake(); calls.length = 0;
  const later = await (await worker.fetch(new Request("https://w.example/garmin/wellness", { headers: { Authorization: "Bearer " + APP_KEY } }), env, {}, NOW + 16 * 60_000)).json();
  assert.equal(later.error, null);
  assert.ok(calls.some(c => c.url.includes("/hrv/daily/2026-08-26/")), "torna a demanar el primer tram");
});

test("Garmin: amb dades de la versió anterior torna a baixar l'historial de seguida, sense perdre res", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake();
  await env.FF_DATA.put("runtracker:garmin:wellness", JSON.stringify({ days: { "2026-05-01": { rhr: 47 } }, updatedAt: NOW - 1000, triedAt: NOW - 1000, error: null, source: "garmin-personal-api" }));
  const g = await wellness();
  assert.equal(g.days["2026-10-24"].resp, 15.5); assert.equal(g.days["2026-05-01"].rhr, 47);
});

test("Garmin: l'any arriba per trams, un per petició, fins a 365 dies", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake();
  const starts = []; let g, n = 0;
  do { calls.length = 0; g = await wellness(); n++; starts.push(calls.find(c => c.url.includes("/hrv/")).url.split("/").slice(-2).join(" ")); assert.ok(calls.length <= 9); } while (g.pending && n < 20);
  assert.equal(n, 7); assert.equal(g.oldest, "2025-10-25");
  assert.equal(starts[1], "2026-06-27 2026-08-25"); assert.match(starts.at(-1), /^2025-10-25 /);
});

test("Garmin: un tram antic que falla tres vegades no atura la resta", async () => {
  env.GARMIN_API_KEY = GKEY; garminFake(); await wellness();
  garminFake({ fail: "/hrv/" });
  const at = async t => (await worker.fetch(new Request("https://w.example/garmin/wellness", { headers: { Authorization: "Bearer " + APP_KEY } }), env, {}, t)).json();
  const a = await at(NOW + 1000);
  assert.match(a.error, /HRV/); assert.equal(a.pending, false); assert.equal(a.oldest, "2026-08-26");
  garminFake(); const b = await at(NOW + 16 * 60_000);
  assert.equal(b.error, null); assert.equal(b.pending, true, "després de l'error, continua");
});

// ── Pausa ──
const PKEY = "clau-de-pausa", T0 = Date.parse("2026-10-24T06:00:00Z"), MIN = 60_000;
/** Pols cada 2 min des de les 5:30 fins a `fins`: 70 abans de T0, 58 durant 10 min i 61 després. */
function pausaFake({ fins = T0 + 60 * MIN, acts = [], heartStatus = 200, detall = {} } = {}) {
  env.GARMIN_API_KEY = GKEY; env.PAUSA_KEY = PKEY; env.PAUSA_URL = "https://pausa.example/";
  const vals = []; for (let t = T0 - 30 * MIN; t <= fins; t += 2 * MIN) vals.push([t, t < T0 ? 70 : t < T0 + 10 * MIN ? 58 : 61]);
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    calls.push({ url: u.pathname + u.search, auth: init.headers.Authorization, method: init.method || "GET" });
    const res = (body, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    if (u.pathname.endsWith("/token")) return res("jwt-de-prova");
    if (u.pathname.endsWith("dailyHeartRate")) return res({ heartRateValueDescriptors: [{ index: 0, key: "timestamp" }, { index: 1, key: "heartrate" }], heartRateValues: [...vals, [T0, null]] }, heartStatus);
    if (u.pathname.includes("activitylist")) return res(acts);
    return res({ locationName: "Casa", summaryDTO: { averageHR: 57.4, startStress: 24, endStress: 23, avgRespirationRate: 9.63, startLatitude: 41.6, ...detall } });
  };
}
const resp = (min, start = "2026-10-24 06:00:20") => ({ activityId: 2, activityType: { typeKey: "breathwork" }, startTimeGMT: start, duration: min * 60 });
const cos = (sessions, key = PKEY) => call("/pausa/cos", { method: "POST", key, body: { sessions } });
const un = async (min, start = T0) => (await (await cos([{ inici: start, fi: start + min * MIN }])).json()).resultats[0];

test("Pausa: una sessió gravada porta estrès, pols i respiració, i res més de l'activitat", async () => {
  pausaFake({ acts: [{ activityId: 1, activityType: { typeKey: "running" }, startTimeGMT: "2026-10-24 06:00:00", duration: 300 }, resp(5)] });
  assert.deepEqual(await un(5), { estat: "gravada", estres: [24, 23], pols: 57, resp: 9.6 });
  assert.equal(env.FF_DATA.m.size, 0);
  assert.ok(calls.slice(1).every(c => c.method === "GET" && c.auth === "Bearer jwt-de-prova"));
  pausaFake({ acts: [resp(5)], detall: { startStress: -1 } });
  assert.equal((await un(5)).estres, null);
});

test("Pausa: sense gravar, pols d'abans, durant i després només a partir de 10 minuts", async () => {
  pausaFake();
  assert.deepEqual(await un(10), { estat: "pols", abans: 70, durant: 58, despres: 61 });
  assert.deepEqual(await un(5), { estat: "cap" });
  pausaFake({ fins: T0 + 12 * MIN });
  assert.deepEqual(await un(10), { estat: "pendent" });
});

test("Pausa: una activitat d'una altra hora o massa llarga no es barreja", async () => {
  pausaFake({ acts: [resp(5, "2026-10-24 06:20:00")] });
  assert.equal((await un(5)).estat, "cap");
  pausaFake({ acts: [resp(30)] });
  assert.equal((await un(5)).estat, "cap");
});

test("Pausa: la seva clau només obre la seva ruta, i la de RunTracker no obre aquesta", async () => {
  pausaFake();
  const r = await cos([], PKEY);
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { resultats: [] });
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://pausa.example");
  assert.equal((await cos([], APP_KEY)).status, 401); assert.equal((await cos([], null)).status, 401);
  for (const p of ["/garmin/wellness", "/sync/body"]) assert.equal((await call(p, { key: PKEY })).status, 401);
  assert.equal((await call("/strava/token", { method: "POST", key: PKEY })).status, 401);
  assert.equal((await call("/garmin/wellness", { method: "OPTIONS", key: null })).headers.get("Access-Control-Allow-Origin"), "https://ffontsere.github.io");
  delete env.PAUSA_KEY;
  assert.equal((await cos([], "")).status, 401);
  assert.equal(calls.length, 0);
});

test("Pausa: rebutja sessions impossibles i diu els errors de Garmin", async () => {
  pausaFake({ heartStatus: 500 });
  const s = { inici: T0, fi: T0 + 5 * MIN };
  for (const dolenta of [[{ inici: T0 }], [{ inici: s.fi, fi: s.inici }], [{ inici: NOW, fi: NOW + 3600_000 }], [{ inici: NOW - 40 * 86400_000, fi: NOW - 40 * 86400_000 + 1 }], Array(9).fill(s), "x"]) assert.equal((await cos(dolenta)).status, 400);
  assert.equal(calls.length, 0);
  const r = await cos([s]);
  assert.equal(r.status, 502); assert.match((await r.json()).message, /pols \(500\)/);
});
