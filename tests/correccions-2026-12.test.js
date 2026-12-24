// Correccions de l'auditoria del 25/12/2026: cada prova reprodueix un error que hi havia.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { makeDataset, makeStreams } from "./fixtures/make-dataset.mjs";
import { openDB } from "../js/data/db.js";
import { syncActivities, runBackfill, backfillQueue, MAX_TRIES, STREAM_CACHE_MAX } from "../js/data/strava.js";
import { setNote } from "../js/data/notes.js";
import { fillActivityWx } from "../js/data/weather.js";
import { recalcAll, repairZones } from "../js/data/recalc.js";
import { activeZoneBounds, hrZone } from "../js/engine/physio.js";
import { SV } from "../js/engine/derive.js";

const NOW = new Date("2026-10-24T09:00:00").getTime();
const SETTINGS = { hrMax: 176, hrRest: 45 };
const day = k => new Date(NOW - k * 864e5).toISOString().slice(0, 10);
const worker = (extra = {}) => ({ token: async () => ({ access_token: "A", ...extra }) });
const res = (b, status = 200) => new Response(JSON.stringify(b), { status });
const noSleep = async () => {};
const stravaRun = (id, date, x = {}) => ({ id, name: "Carrera", sport_type: "Run", start_date_local: date + "T09:30:00Z", distance: 15000, moving_time: 4600, average_heartrate: 141, max_heartrate: 158, map: { summary_polyline: "abc" }, ...x });
const act = (id, date, x = {}) => ({ id: "strava-" + id, date, source: "strava", distance: 15, duration: 4600, avgHR: 141, pace: 306, title: "Carrera", poly: "abc", ...x });
async function freshDB(acts = []) {
  globalThis.IDBKeyRange = IDBKeyRange;
  const db = await openDB(new IDBFactory());
  await db.setKV("settings", SETTINGS);
  if (acts.length) await db.putMany("activities", acts);
  return db;
}

test("zones: les mateixes en sincronitzar i en recalcular, hi hagi els streams que hi hagi", async () => {
  // Una llarga estable a 155 ppm: abans feia pujar el LT1 (sostre de Z2) només en recalcular.
  const db = await freshDB([...makeDataset().acts, act(1, day(3), { duration: 4400, avgHR: 153 })]);
  await db.put("streams", { id: "strava-1", ...makeStreams({ secs: 4400, hr0: 155, drift: 0 }) });
  const r = await recalcAll(db, { ...SETTINGS, now: NOW });
  const after = activeZoneBounds({ acts: await db.getAll("activities"), settings: SETTINGS, now: NOW });
  assert.deepEqual(r.bounds, after);
  assert.equal(after[1], Math.round(45 + 0.65 * (176 - 45)));
});

test("zones de les sortides antigues: es reparen un sol cop, sense tocar la resta", async () => {
  const db = await freshDB([...makeDataset().acts.map(a => ({ ...a, hrZone: 0 })), act(1, day(2), { avgHR: 135, hrZone: 0, rpe: 6 })]);
  assert.ok(await repairZones(db, NOW) > 0);
  const acts = await db.getAll("activities"), b = activeZoneBounds({ acts, settings: SETTINGS, now: NOW });
  assert.ok(acts.every(a => a.hrZone === (a.avgHR ? hrZone(a.avgHR, b) : null)));
  assert.equal(acts.find(a => a.id === "strava-1").rpe, 6);
  assert.equal(await repairZones(db, NOW), 0);
});

test("streams: es guarden els de les sortides més recents, encara que s'hagin baixat abans", async () => {
  const n = STREAM_CACHE_MAX + 30;
  const db = await freshDB(Array.from({ length: n }, (_, i) => act(9000 - i, day(i))));
  const s = makeStreams({ secs: 700 });
  await runBackfill({ db, worker: worker(), now: NOW, sleep: noSleep, fetchImpl: async () => res(s) });
  const ids = new Set((await db.getAll("streams")).map(x => x.id));
  assert.equal(ids.size, STREAM_CACHE_MAX);
  for (let i = 0; i < n; i++) assert.equal(ids.has("strava-" + (9000 - i)), i < STREAM_CACHE_MAX, "fa " + i + " dies");
});

test("un error passatger de Strava no descarta la sortida; un 404, sí; i hi ha un límit d'intents", async () => {
  const db = await freshDB([act(1, day(1)), act(2, day(2)), act(3, day(3), { _svErr: 503 })]);
  assert.equal(backfillQueue(await db.getAll("activities"), NOW).length, 3, "les que ja havien quedat encallades tornen a la cua");
  const go = f => runBackfill({ db, worker: worker(), now: NOW, sleep: noSleep, fetchImpl: f });
  await go(async url => res({}, /activities\/2\//.test(url) ? 404 : 403));
  assert.deepEqual(backfillQueue(await db.getAll("activities"), NOW).map(a => a.id), ["strava-1", "strava-3"]);
  await go(async url => /activities\/1\//.test(url) ? res(makeStreams({ secs: 3000 })) : res({}, 403));
  const a1 = await db.get("activities", "strava-1");
  assert.equal(a1.sv, SV); assert.equal(a1._svErr, undefined); assert.equal(a1._svTry, undefined);
  for (let i = 2; i < MAX_TRIES; i++) await go(async () => res({}, 403));
  assert.equal(backfillQueue(await db.getAll("activities"), NOW).length, 0);
});

test("si Strava no va bé, s'atura després de tres errors seguits", async () => {
  const db = await freshDB(Array.from({ length: 8 }, (_, i) => act(i + 1, day(i))));
  let calls = 0;
  const r = await runBackfill({ db, worker: worker(), now: NOW, sleep: noSleep, fetchImpl: async () => { calls++; return res({}, 503); } });
  assert.equal(r.stopped, "strava"); assert.equal(calls, 3);
});

test("sortida retallada a Strava: xifres noves, torna a la cua i conserva les notes", async () => {
  const db = await freshDB([act(1, day(3), { rpe: 7, feel: 4, isRace: true, trimp: 150, sv: SV, tiz: [1, 2, 3, 4, 5], vo2s: 55, be: { 60: 4 } })]);
  await db.put("streams", { id: "strava-1", ...makeStreams({ secs: 700 }) });
  const f = async () => res([stravaRun(1, day(3), { distance: 10000, moving_time: 3000, map: { summary_polyline: "xyz" } })]);
  const r = await syncActivities({ db, worker: worker(), now: NOW, fetchImpl: f });
  assert.equal(r.updated, 1);
  const a = await db.get("activities", "strava-1");
  assert.deepEqual([a.distance, a.duration, a.pace, a.poly], [10, 3000, 300, "xyz"]);
  assert.deepEqual([a.rpe, a.feel, a.isRace, a.vo2conf], [7, 4, true, "race"]);
  assert.deepEqual([a.sv, a.tiz, a.vo2s, a.be], [undefined, undefined, undefined, undefined]);
  assert.ok(a.trimp > 0 && a.trimp < 150);
  assert.equal(await db.get("streams", "strava-1"), undefined);
  assert.equal(backfillQueue(await db.getAll("activities"), NOW).length, 1);
  assert.equal((await syncActivities({ db, worker: worker(), now: NOW, fetchImpl: f })).updated, 0, "la segona vegada no hi ha res a canviar");
});

test("un arrodoniment diferent no fa refer la sortida", async () => {
  const db = await freshDB([act(1, day(3), { distance: 15.03, duration: 4602, avgHR: 142, sv: SV, tiz: [1, 2, 3, 4, 5] })]);
  const r = await syncActivities({ db, worker: worker(), now: NOW, fetchImpl: async () => res([stravaRun(1, day(3))]) });
  assert.equal(r.updated, 0);
  assert.equal((await db.get("activities", "strava-1")).sv, SV);
});

test("una nota posada mentre s'analitza o es busca el temps no es perd", async () => {
  const db = await freshDB([act(1, day(3), { lat: 41, lng: 2, startTime: day(3) + "T09:30:00Z" })]);
  await runBackfill({ db, worker: worker(), now: NOW, sleep: noSleep, fetchImpl: async () => { await setNote(db, "strava-1", { rpe: 7 }, NOW); return res(makeStreams({ secs: 3000 })); } });
  let a = await db.get("activities", "strava-1");
  assert.equal(a.rpe, 7); assert.equal(a.sv, SV);
  const hourly = { temperature_2m: Array(24).fill(12), dew_point_2m: Array(24).fill(5), wind_speed_10m: Array(24).fill(3) };
  const r = await fillActivityWx(db, { now: NOW, sleep: noSleep, fetchImpl: async () => { await setNote(db, "strava-1", { feel: 5 }, NOW); return res({ hourly, elevation: [200] }); } });
  assert.equal(r.done, 1);
  a = await db.get("activities", "strava-1");
  assert.deepEqual([a.rpe, a.feel], [7, 5]);
  assert.equal((await db.getKV("tempCache"))["strava-1"].t, 12);
});

test("no s'esborra res amb un permís parcial, una resposta buida o si en falten la majoria", async () => {
  const acts = Array.from({ length: 6 }, (_, i) => act(i + 1, day(i + 2)));
  const cases = [
    [worker({ scope: "read,activity:read" }), acts.slice(1).map((a, i) => stravaRun(i + 2, a.date))], // en falta una
    [worker(), []],
    [worker(), [stravaRun(1, day(2)), stravaRun(2, day(3))]], // en falten 4 de 6
  ];
  for (const [w, list] of cases) {
    const db = await freshDB(acts);
    const r = await syncActivities({ db, worker: w, now: NOW, fetchImpl: async () => res(list) });
    assert.equal(r.removed, 0); assert.ok(r.kept > 0);
    assert.equal(await db.count("activities"), 6);
  }
  const db = await freshDB(acts);
  const r = await syncActivities({ db, worker: worker({ scope: "read,activity:read_all" }), now: NOW, fetchImpl: async () => res(acts.slice(1).map((a, i) => stravaRun(i + 2, a.date))) });
  assert.deepEqual([r.removed, r.kept], [1, 0], "una de sola, amb tots els permisos: sí que s'ha esborrat");
});

// ── Pantalles ──
let start, win, db;
const until = async (fn, what) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > 5000) throw new Error("temps esgotat: " + what); await new Promise(r => setTimeout(r, 10)); } };
const heads = () => [...document.querySelectorAll("#view h1, #view h2")].map(x => x.textContent);
const go = hash => { win.location.hash = hash; };
before(async () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8").replace(/<script type="module".*?<\/script>/, "");
  win = new JSDOM(html, { url: "https://ffontsere.github.io/Runtracker-v2/#/avui", pretendToBeVisual: true }).window;
  win.scrollTo = () => {}; win.__RT_TEST__ = true;
  for (const k of ["document", "Node", "HTMLElement", "Event"]) globalThis[k] = win[k];
  globalThis.window = win;
  ({ start } = await import("../js/app.js"));
  db = await freshDB(makeDataset().acts);
  const app = await start({ win, db, now: () => NOW, auto: false, fetchImpl: async () => { throw new Error("sense xarxa"); } });
  await app.ready;
});

test("canviar de pestanya de pressa no barreja pantalles", async () => {
  for (const wait of [0, 3, 6, 12, 25]) for (const [to, title] of [["perfil", "Perfil"], ["cos", "Cos"], ["forca", "Força"], ["progres", "Progrés"]]) {
    go("#/avui"); await new Promise(r => setTimeout(r, wait)); go("#/" + to);
    await until(() => heads()[0] === title, title);
    await new Promise(r => setTimeout(r, 120));
    const hs = heads();
    assert.equal(document.querySelectorAll("#view").length, 1);
    assert.equal(document.querySelectorAll("#view h1").length, 1);
    for (const x of ["Sessió fàcil d'avui", "Quan córrer", "Proteïna d'avui"]) assert.ok(!hs.includes(x), `«${x}» surt a ${title}`);
  }
});

test("sessió guiada: el botó enrere la tanca i et quedes a Força", async () => {
  go("#/forca"); await until(() => document.querySelector("#go-guided"), "Força");
  document.querySelector("#go-guided").click();
  assert.ok(document.querySelector(".guided"));
  win.history.back();
  await until(() => !document.querySelector(".guided"), "tancar");
  assert.equal(win.location.hash, "#/forca");
  assert.equal(document.body.classList.contains("noscroll"), false);
  assert.equal(heads()[0], "Força");
});

test("sessió guiada: tancar-la amb «Surt» no deixa rastre a l'historial, i canviar de pantalla la tanca", async () => {
  go("#/avui"); await until(() => heads()[0] === "Avui", "Avui");
  go("#/forca"); await until(() => document.querySelector("#go-guided"), "Força");
  document.querySelector("#go-guided").click();
  document.querySelector(".g-x").click();
  await until(() => !(win.history.state && win.history.state.guided), "historial net");
  win.history.back();
  await until(() => win.location.hash === "#/avui" && heads()[0] === "Avui", "enrere va a Avui");
  go("#/forca"); await until(() => document.querySelector("#go-guided"), "Força");
  document.querySelector("#go-guided").click();
  go("#/cos"); await until(() => heads()[0] === "Cos", "Cos");
  assert.equal(document.querySelector(".guided"), null);
  assert.equal(document.body.classList.contains("noscroll"), false);
});
