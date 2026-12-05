// Sincronització automàtica: només amb clau, com a molt cada 15 min, errors desats, anàlisi de poques sortides.
import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "../js/data/db.js";
import { autoSync, AUTO_GAP_MS, AUTO_BACKFILL } from "../js/data/autosync.js";
import { getSyncState } from "../js/data/config.js";

const NOW = new Date("2026-10-24T09:00:00").getTime();
const run = (id, date) => ({ id, name: "Carrera", sport_type: "Run", start_date_local: date + "T09:30:00Z", distance: 15000, moving_time: 4500, average_heartrate: 140, map: { summary_polyline: "abc" } });

async function db0(withKey = true) {
  const db = await openDB(new IDBFactory());
  await db.setKV("settings", { hrMax: 176, hrRest: 45 });
  if (withKey) await db.setKV("worker", { url: "https://w.example", appKey: "k" });
  return db;
}
function net({ acts = [], token = 200, streams = 200 } = {}) {
  const calls = [];
  const f = async (url) => {
    calls.push(String(url));
    const j = (status, body) => new Response(JSON.stringify(body), { status });
    if (/\/strava\/token/.test(url)) return token === 200 ? j(200, { access_token: "t" }) : j(409, { error: "not_connected" });
    if (/athlete\/activities/.test(url)) return j(200, /page=1/.test(url) ? acts : []);
    if (/\/streams/.test(url)) return j(streams, { time: { data: [0, 1] } });
    if (/open-meteo/.test(url)) return j(200, { hourly: { time: [], temperature_2m: [] } });
    return j(404, {});
  };
  f.calls = calls;
  return f;
}

test("sense clau de l'app no fa res", async () => {
  const db = await db0(false);
  const f = net();
  assert.deepEqual(await autoSync(db, { fetchImpl: f, now: NOW }), { ok: true, skipped: "no_key", changed: false });
  assert.equal(f.calls.length, 0);
});

test("baixa les noves i, a la segona obertura en menys de 15 minuts, no torna a anar a Strava", async () => {
  const db = await db0();
  const f = net({ acts: [run(1, "2026-10-23"), run(2, "2026-10-22")] });
  const r = await autoSync(db, { fetchImpl: f, now: NOW, sleep: async () => {} });
  assert.equal(r.ok, true); assert.equal(r.added, 2); assert.equal(r.changed, true);
  assert.equal(await db.count("activities"), 2);
  assert.ok(r.analysed <= AUTO_BACKFILL);
  const n = f.calls.length;
  assert.equal((await autoSync(db, { fetchImpl: f, now: NOW + 60000 })).skipped, "recent");
  assert.equal(f.calls.length, n);
  assert.equal((await autoSync(db, { fetchImpl: f, now: NOW + AUTO_GAP_MS + 1, sleep: async () => {} })).ok, true, "passats 15 minuts, sí");
});

test("un error queda desat perquè el Perfil el mostri, i un èxit l'esborra", async () => {
  const db = await db0();
  const r = await autoSync(db, { fetchImpl: net({ token: 409 }), now: NOW });
  assert.equal(r.ok, false); assert.equal(r.code, "not_connected");
  const st = await getSyncState(db);
  assert.equal(st.lastError.code, "not_connected"); assert.equal(st.lastError.at, NOW);
  await autoSync(db, { fetchImpl: net({ acts: [] }), now: NOW + AUTO_GAP_MS + 1, sleep: async () => {} });
  assert.equal((await getSyncState(db)).lastError, null);
});

test("analitza com a molt 5 sortides per obertura", async () => {
  const db = await db0();
  const acts = Array.from({ length: 9 }, (_, i) => run(10 + i, `2026-10-${String(10 + i).padStart(2, "0")}`));
  const r = await autoSync(db, { fetchImpl: net({ acts }), now: NOW, sleep: async () => {} });
  assert.equal(r.added, 9);
  assert.equal(r.analysed, AUTO_BACKFILL);
});
