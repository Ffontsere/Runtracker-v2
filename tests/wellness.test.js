// Benestar de Garmin: motor (senyals i base pròpia), baixada del Worker i targeta a Avui.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { makeDataset } from "./fixtures/make-dataset.mjs";
import { SIGNALS, HEALTH, baseline, healthSummary, healthAdvice, healthSeries, returnPlan, returnSteps, activeEpisode, episodeWarning, isIll, calibration, weekHealth } from "../js/engine/health.js";
import { loadHealth, saveEpisode, closeEpisode, removeEpisode } from "../js/data/health.js";
import { dateStr } from "../js/engine/dates.js";
import { trainingCost, costFindings, dayTypes, regress } from "../js/engine/cost.js";
import { sleepSummary, clock } from "../js/engine/sleep.js";
import { pullWellness, pullHistory, loadWellness } from "../js/data/garmin.js";

const NOW = new Date("2026-10-31T08:00:00").getTime();
const day = n => dateStr(new Date(NOW - n * 864e5));

/** `n` nits estables (VFC 32±3, FC 48±1, respiració 15±0,4, estrès 18±2). `today` toca avui; `week`, els 7 últims dies. */
function make(today = {}, { stale = 0, n = 110, week = null } = {}) {
  const days = {};
  for (let i = 0; i < n; i++) {
    const k = i % 3 - 1;
    days[day(i + stale)] = { hrvLast: 32 + 3 * k, rhr: 48 - k, resp: 15 + 0.4 * k, sleepStress: 18 - 2 * k, sleepSec: 27000, sleepScore: 80, ...(week && i < 7 ? week : {}) };
  }
  days[day(stale)] = { ...days[day(stale)], hrvLast: 32, rhr: 48, resp: 15, sleepStress: 18, bbWake: 85, ...(week || {}), ...today };
  return { days };
}
const BAD = { hrvLast: 22, rhr: 56, resp: 17.5, sleepStress: 30 };
const ep = (from, to, symptoms = [], extra = {}) => ({ id: "e" + from, date: day(from), end: to == null ? null : day(to), symptoms, updatedAt: 1, ...extra });
const hrv = SIGNALS[0];

test("habitual: mediana de 90 dies, sense l'última setmana ni els dies malalt", () => {
  const w = make();
  const b = baseline(w.days, hrv, day(0));
  assert.equal(b.n, 90); assert.ok(Math.abs(b.center - 32) < 0.01); assert.ok(b.lo < 32 && b.hi > 32);
  const week = make({}, { week: BAD });
  assert.equal(baseline(week.days, hrv, day(0)).center, b.center, "l'última setmana no la mou");
  for (let i = 20; i < 34; i++) w.days[day(i)].hrvLast = 20;
  assert.ok(Math.abs(baseline(w.days, hrv, day(0)).center - 32) < 2, "dues setmanes dolentes gairebé no la mouen");
  assert.equal(baseline(w.days, hrv, day(0), [ep(33, 20)]).n, 90 - 18, "els dies malalt i 2 de marge no compten");
  assert.equal(baseline(make({}, { n: 15 }).days, hrv, day(0)), null, "sense prou nits no hi ha habitual");
});

test("dia normal: cap senyal fora, i no promet que estiguis sa", () => {
  const s = healthSummary(make(), [], NOW);
  assert.equal(s.nOut, 0); assert.equal(s.pattern, "none"); assert.equal(s.tone, "ok"); assert.equal(s.signals.length, 4);
  assert.match(healthAdvice(s), /no descarta que estiguis malalt/);
});

test("un sol senyal fora no alarma; dos sí; i només cap al costat dolent", () => {
  assert.equal(healthSummary(make({ rhr: 56 }), [], NOW).pattern, "none");
  const two = healthSummary(make({ rhr: 56, hrvLast: 22 }), [], NOW);
  assert.equal(two.pattern, "acute"); assert.equal(two.tone, "warn"); assert.match(healthAdvice(two), /la VFC i la FC en repòs/);
  assert.equal(healthSummary(make(BAD), [], NOW).tone, "bad");
  assert.equal(healthSummary(make({ hrvLast: 50, rhr: 40, resp: 12, sleepStress: 5 }), [], NOW).nOut, 0);
});

test("agut o tendència: una nit contra una setmana", () => {
  assert.equal(healthSummary(make({}, { week: { hrvLast: 27.5, rhr: 50, resp: 15.65, sleepStress: 18 } }), [], NOW).pattern, "drift");
  assert.equal(healthSummary(make({}, { week: BAD }), [], NOW).pattern, "both");
  const watch = healthSummary(make({ hrvStatus: "LOW" }), [], NOW);
  assert.equal(watch.signals[0].drift, true, "l'estat baix del rellotge compta com a tendència");
  assert.equal(healthSummary(make({ hrvStatus: "UNBALANCED" }), [], NOW).nDrift, 0, "desequilibrada també pot ser alta");
});

test("poques nits, dades velles i futur", () => {
  const few = healthSummary(make(BAD, { n: 10 }), [], NOW);
  assert.equal(few.pattern, "nobase"); assert.match(healthAdvice(few), /prou nits/);
  const st = healthSummary(make({}, { stale: 5 }), [], NOW);
  assert.equal(st.stale, true); assert.equal(st.ageDays, 5);
  const fut = make(); fut.days[dateStr(new Date(NOW + 864e5))] = { rhr: 99 }; fut.days[day(0)] = { steps: 10 };
  assert.equal(healthSummary(fut, [], NOW).date, day(1), "un dia sense nit no compta");
  assert.equal(healthSummary({ days: {} }, [], NOW), null); assert.equal(healthSummary(null, [], NOW), null);
});

test("tornada: més llarga amb febre, s'atura amb senyals fora i s'acaba", () => {
  assert.deepEqual(returnSteps(ep(3, 1, ["Mocs"]), NOW), [0.5, 0.75]);
  assert.equal(returnSteps(ep(3, 1, ["Febre"]), NOW)[0], 0);
  assert.equal(returnSteps(ep(12, 1, ["Mocs"]), NOW).length, 9);
  const e = [ep(6, 3, ["Febre"])];
  const p = returnPlan(e, make(), NOW);
  assert.equal(p.step, 3); assert.equal(p.frac, 0.5); assert.equal(p.hold, false);
  const held = returnPlan(e, make(BAD), NOW);
  assert.equal(held.hold, true); assert.equal(held.step, 3);
  assert.equal(returnPlan(e, null, NOW).step, 3, "sense Garmin avança per dies");
  assert.equal(returnPlan([ep(20, 12, ["Mocs"])], make(), NOW), null);
  assert.equal(returnPlan([ep(6, 3, ["Febre"], { skipReturn: true })], make(), NOW), null);
  assert.equal(returnPlan([...e, ep(1, null)], make(), NOW), null, "si torna a estar malalt, no hi ha tornada");
});

test("avisos de consulta i sèries del gràfic", () => {
  assert.match(episodeWarning(ep(0, null, ["Pit o ofec"]), NOW), /112/);
  assert.match(episodeWarning(ep(2, null, ["Febre"]), NOW), /consulta/);
  assert.equal(episodeWarning(ep(1, null, ["Mocs"]), NOW), null);
  const s = healthSeries(make(), [ep(10, 8), ep(1, null)], NOW);
  assert.equal(s.labels.length, 90); assert.equal(s.labels.at(-1), day(0));
  assert.deepEqual(s.ill, [[79, 81], [88, 89]]);
  assert.equal(isIll(day(9), [ep(10, 8, [], { deleted: true })]), false);
  assert.ok(HEALTH.baselineDays === 90);
});

test("episodis: desar, validar, tancar i esborrar", async () => {
  const db = fakeDb();
  const e = await saveEpisode(db, { date: day(2), symptoms: ["Febre", "Inventat"] }, NOW);
  assert.deepEqual(e.symptoms, ["Febre"]); assert.equal(activeEpisode(await loadHealth(db), NOW).id, e.id);
  await assert.rejects(saveEpisode(db, { date: day(1) }, NOW + 1), /altre episodi/);
  await assert.rejects(saveEpisode(db, { date: "2027-01-01" }, NOW + 1), /futur/);
  assert.equal((await closeEpisode(db, e, NOW)).end, day(1));
  const same = await saveEpisode(db, { date: day(0) }, NOW + 2);
  assert.equal((await closeEpisode(db, same, NOW + 3)).end, day(0), "començat i tancat avui");
  await removeEpisode(db, same, NOW + 4);
  assert.equal((await loadHealth(db)).filter(x => !x.deleted).length, 1);
});

test("la nit d'avui encara no ha arribat: es jutja l'última nit i es diu", () => {
  const w = make(); w.days[day(0)] = { rhr: 48, bbHigh: 68, stressAvg: 16 };
  const s = healthSummary(w, [], NOW);
  assert.equal(s.date, day(1)); assert.equal(s.waiting, true); assert.equal(s.signals.length, 4); assert.ok(s.sleep);
  assert.equal(healthSummary(make(), [], NOW).waiting, false);
  const bad = make({}, { week: BAD }); bad.days[day(0)] = { rhr: 56 };
  assert.equal(weekHealth(bad, [], [], day(5), NOW).drift.length, 4, "el resum setmanal tampoc es queda només amb la FC en repòs");
  const off = make({}, { stale: 5 }); for (let i = 0; i < 5; i++) off.days[day(i)] = { rhr: 48 };
  const o = healthSummary(off, [], NOW);
  assert.equal(o.date, day(0), "sense dormir amb el rellotge, val la FC en repòs d'avui"); assert.equal(o.waiting, false);
});

// ── Baixada del Worker ──
function fakeDb() {
  const kv = new Map();
  return { kv, getKV: async k => kv.get(k) ?? null, setKV: async (k, v) => { kv.set(k, v); } };
}
const cfgDb = (db, appKey = "a".repeat(64)) => { db.kv.set("worker", { url: "https://w.example", appKey }); return db; };
const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });

test("pullWellness: sense clau de l'app no fa res", async () => {
  const db = fakeDb();
  assert.deepEqual(await pullWellness(db, { fetchImpl: reply(200, {}), now: NOW }), { ok: false, reason: "no_key" });
});

test("pullWellness: desa el que arriba i només marca canvi quan n'hi ha", async () => {
  const db = cfgDb(fakeDb());
  const body = { days: make().days, updatedAt: 111 };
  const r1 = await pullWellness(db, { fetchImpl: reply(200, body), now: NOW });
  assert.equal(r1.ok, true); assert.equal(r1.changed, true);
  assert.equal(Object.keys((await loadWellness(db)).days).length, 110);
  const r2 = await pullWellness(db, { fetchImpl: reply(200, body), now: NOW });
  assert.equal(r2.changed, false);
});

test("pullWellness: Worker vell, clau dolenta, xarxa caiguda o resposta rara no trenquen res", async () => {
  const db = cfgDb(fakeDb());
  assert.equal((await pullWellness(db, { fetchImpl: reply(404, { error: "not_found" }), now: NOW })).reason, "off");
  assert.equal((await pullWellness(db, { fetchImpl: reply(401, { error: "unauthorized" }), now: NOW })).reason, "auth");
  assert.equal((await pullWellness(db, { fetchImpl: async () => { throw new Error("sense xarxa"); }, now: NOW })).reason, "network");
  assert.equal((await pullWellness(db, { fetchImpl: reply(200, { hourly: {} }), now: NOW })).reason, "bad", "una previsió del temps no és benestar");
  assert.equal(await loadWellness(db), null);
});

// ── Pantalla ──
const HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8").replace(/<script type="module".*?<\/script>/, "");
let openDB, renderToday;
before(async () => {
  globalThis.IDBKeyRange = IDBKeyRange;
  const dom = new JSDOM(HTML, { url: "https://ffontsere.github.io/Runtracker-v2/", pretendToBeVisual: true });
  for (const k of ["window", "document", "Node", "HTMLElement", "Event"]) globalThis[k] = k === "window" ? dom.window : dom.window[k];
  ({ openDB } = await import("../js/data/db.js"));
  ({ renderToday } = await import("../js/ui/today.js"));
});

async function screen(extra, fetchImpl) {
  const { acts, settings } = makeDataset();
  const db = await openDB(new IDBFactory());
  await db.putMany("activities", acts);
  await db.setKV("settings", { ...settings, hrMax: 176, hrRest: 45, wxLat: 41.68, wxLng: 2.28 });
  if (extra) await extra(db);
  const root = document.getElementById("view");
  await renderToday(root, { db, now: () => NOW, fetchImpl: fetchImpl || (async () => new Response("{}", { status: 500 })) });
  return { db, root };
}
const tick = () => new Promise(r => setTimeout(r, 30));

const h2 = (root, t) => [...root.querySelectorAll("h2")].find(x => x.textContent === t);
const btn = (root, t) => [...root.querySelectorAll("button")].find(x => x.textContent === t);
const until = async f => { for (let i = 0; i < 60 && !f(); i++) await tick(); return f(); };

test("Avui: sense dades de Garmin no hi ha targeta de Salut, però sí el botó", async () => {
  const { root } = await screen();
  assert.ok(!h2(root, "Salut")); assert.ok(btn(root, "No em trobo bé"));
});

test("Avui: senyals dolents surten a la targeta i no canvien l'Estat, només hi afegeixen una línia", async () => {
  const plain = (await screen()).root.querySelector(".verdict-label").textContent;
  const { root } = await screen(db => db.setKV("wellness", { days: make(BAD).days, updatedAt: 1 }));
  const card = h2(root, "Salut").closest("section");
  assert.match(card.textContent, /4 de 4 senyals fora/); assert.match(card.textContent, /VFC baixa/); assert.equal(card.dataset.tone, "bad");
  assert.equal(root.querySelector(".verdict-label").textContent, plain);
  assert.equal(root.querySelector(".verdict-note").hidden, false);
});

test("Avui: «No em trobo bé» mana sobre l'Estat, amaga el pla i es pot tancar", async () => {
  const { root, db } = await screen(d => d.setKV("wellness", { days: make().days, updatedAt: 1 }));
  assert.equal(root.querySelector(".verdict-note").hidden, true);
  btn(root, "No em trobo bé").click(); btn(root, "Febre").click(); btn(root, "Desa").click();
  assert.ok(await until(() => root.querySelector(".verdict-label")?.textContent === "Descansa" && h2(root, "Proteïna d'avui")));
  assert.ok(!h2(root, "Sessió fàcil d'avui")); assert.ok(!h2(root, "La resta de la setmana"));
  assert.match(root.textContent, /24 hores sense febre/);
  assert.equal((await loadHealth(db))[0].symptoms[0], "Febre");
  btn(root, "Ja em trobo bé").click();
  assert.ok(await until(() => root.querySelector(".verdict-label")?.textContent === "Amb calma"));
  assert.ok(await until(() => h2(root, "Tornada"))); 
});

test("Salut: quatre gràfics, dies malalt i esborrar amb confirmació", async () => {
  const { renderHealth } = await import("../js/ui/health.js");
  const { root, db } = await screen(async d => { await d.setKV("wellness", { days: make().days, updatedAt: 1 }); await d.setKV("health", [ep(10, 8, ["Tos"])]); });
  await renderHealth(root, { db, now: () => NOW, fetchImpl: async () => new Response("{}", { status: 500 }) });
  assert.equal(root.querySelectorAll(".chart-wrap svg").length, 4);
  assert.equal(root.querySelectorAll(".chart-span").length, 4); assert.ok(root.querySelectorAll(".chart-night").length >= 300);
  btn(root, "Esborra").click(); btn(root, "Segur?").click();
  assert.ok(await until(() => /Cap anotat/.test(root.textContent)));
});

test("Avui: baixa en segon pla i repinta quan arriba benestar nou", async () => {
  const body = { days: make().days, updatedAt: 5 };
  const f = async url => String(url).endsWith("/garmin/wellness") ? new Response(JSON.stringify(body), { status: 200 }) : new Response("{}", { status: 500 });
  const { root } = await screen(db => db.setKV("worker", { url: "https://w.example", appKey: "b".repeat(64) }), f);
  for (let i = 0; i < 50 && ![...root.querySelectorAll("h2")].some(x => x.textContent === "Salut"); i++) await tick();
  assert.ok([...root.querySelectorAll("h2")].some(x => x.textContent === "Salut"), "la targeta apareix després de la baixada");
});

test("Avui: un error de Garmin es mostra, amb dades o sense", async () => {
  const f = async url => String(url).endsWith("/garmin/wellness") ? new Response(JSON.stringify({ days: {}, updatedAt: null, configured: true, error: "La clau de Garmin no val o ha caducat." }), { status: 200 }) : new Response("{}", { status: 500 });
  const { root } = await screen(db => db.setKV("worker", { url: "https://w.example", appKey: "b".repeat(64) }), f);
  for (let i = 0; i < 50 && !/ha caducat/.test(root.textContent); i++) await tick();
  assert.match(root.textContent, /La clau de Garmin no val o ha caducat/);
});


test("Salut és una pestanya de la barra, i sense dades ho explica", async () => {
  assert.match(HTML, /<nav[\s\S]*data-route="salut"[\s\S]*<\/nav>/);
  const { renderHealth } = await import("../js/ui/health.js");
  const { root, db } = await screen();
  await renderHealth(root, { db, now: () => NOW, fetchImpl: async () => new Response("{}", { status: 500 }) });
  assert.match(root.textContent, /Encara no hi ha dades de Garmin/); assert.ok(btn(root, "No em trobo bé"));
});

// ── Un any de dades ──
/** Un any amb una llarga cada diumenge i dues fàcils; `eff` = ms que baixa la VFC les nits 1 i 2 després de la llarga. */
function year(eff = [0, 0], n = 365) {
  let seed = 11; const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, G = () => Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(6.28318 * R());
  const days = {}, acts = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = day(i), dow = new Date(d + "T12:00:00").getDay();
    if (dow === 0 || dow === 2 || dow === 4) acts.push({ id: "a" + i, date: d, trimp: 100, distance: dow === 0 ? 22 : 13, tiz: [20, 50, 0, 0, 0] });
    days[d] = { hrvLast: 32 + G() * 3 - (dow === 1 ? eff[0] : dow === 2 ? eff[1] : 0), rhr: 48 + G() * 1.5, sleepSec: 27000 + G() * 2000, bedMin: G() * 30, wakeMin: 420 + G() * 20, sleepNeed: 480 };
  }
  return { wellness: { days }, acts };
}

test("factura: troba l'efecte de la llarga i no se n'inventa cap", () => {
  const c = trainingCost(year([5, 4]));
  const r = c.signals[0].rows.filter(x => x.key === "long");
  assert.ok(r[0].clear && r[0].bad && Math.abs(r[0].eff + 5) < 1.5, "nit 1"); assert.ok(r[1].clear, "nit 2"); assert.equal(r.length, 2, "setmanes idèntiques: només dues nits, perquè la tercera no es pot separar");
  assert.match(costFindings(c)[0], /Després d'una llarga, la VFC baixa uns \d.* 2 nits/);
  assert.deepEqual(costFindings(trainingCost(year())), []);
  assert.deepEqual(trainingCost({ ...year(), acts: year().acts.slice(-5) }).few.map(f => f.key).includes("quality"), true);
  assert.equal(trainingCost(year([5, 4], 40)).signals[0].rows.length, 0, "amb 40 nits no diu res");
  assert.equal(trainingCost({ wellness: null, acts: [] }).nights, 0);
  assert.equal(regress([[1, 1], [1, 1]], [1, 2]), null);
});

test("factura: tipus de dia", () => {
  const acts = Array.from({ length: 8 }, (_, i) => ({ date: day(20 - i), trimp: 80, distance: 12 }));
  const t = dayTypes([...acts, { date: day(5), trimp: 150, distance: 20 }, { date: day(3), trimp: 90, distance: 12, tiz: [10, 20, 5, 12, 0] }], [{ date: day(1), type: "A" }]);
  assert.equal(t[day(5)], "long"); assert.equal(t[day(3)], "quality"); assert.equal(t[day(13)], "easy"); assert.equal(t[day(1)], "strength");
});

test("son: deute contra la necessitat base, horari i falta de dades", () => {
  const days = {}; for (let i = 0; i < 14; i++) days[day(i)] = { sleepSec: 7 * 3600, sleepNeed: 480, bedMin: i % 2 ? -90 : 90, wakeMin: 420 };
  const s = sleepSummary({ days }, day(0));
  assert.equal(s.debtMin, 420); assert.equal(s.tone, "bad"); assert.equal(s.irregular, true); assert.equal(Math.round(s.bed), 0);
  for (const d of Object.values(days)) delete d.sleepNeed;
  assert.equal(sleepSummary({ days }, day(0)).debtMin, null);
  assert.equal(sleepSummary({ days: {} }, day(0)), null); assert.equal(clock(-8), "23:52"); assert.equal(clock(1445), "00:05");
});

test("calibratge: si l'avís hauria saltat, i falses alarmes", () => {
  const w = make(); for (const i of [11, 10, 9]) Object.assign(w.days[day(i)], BAD);
  const c = calibration(w, [ep(10, 8), ep(3, 2)], NOW);
  assert.equal(c.episodes[1].hit, true); assert.equal(c.episodes[1].day, -1);
  assert.equal(c.episodes[0].hit, false); assert.equal(c.alarms, 0); assert.ok(c.nights > 50);
  assert.equal(calibration(w, [], NOW).alarms, 3);
});

test("setmana: càrrega i recuperació", () => {
  const wk = day(5), w = make({}, { week: BAD });
  const acts = [40, 30, 20, 10].map(i => ({ date: day(i), trimp: 100 }));
  assert.equal(weekHealth(w, [], [...acts, { date: day(1), trimp: 400 }], wk, NOW).link, "up-bad");
  assert.equal(weekHealth(w, [], acts, wk, NOW).link, "down-bad");
  assert.equal(weekHealth(make(), [], [...acts, { date: day(1), trimp: 75 }], wk, NOW).link, "ok");
  assert.equal(weekHealth(make(), [ep(2, 1)], acts, wk, NOW).illDays, 2);
  assert.equal(weekHealth({ days: {} }, [], acts, wk, NOW), null);
});

test("historial: demana trams fins que no en queden, i s'atura si surts", async () => {
  const db = cfgDb(fakeDb()); let n = 0;
  const f = async () => new Response(JSON.stringify({ days: make().days, updatedAt: ++n, pending: n < 4, oldest: "2026-01-0" + n }), { status: 200 });
  const o = { fetchImpl: f, now: NOW }, steps = [], r = await pullHistory(db, await pullWellness(db, o), { ...o, sleep: async () => {}, onStep: d => steps.push(d) });
  assert.equal(n, 4); assert.equal(r.pending, false); assert.equal(r.changed, true); assert.equal(steps.length, 3);
  n = 0; await pullHistory(db, await pullWellness(db, o), { ...o, sleep: async () => {}, alive: () => false }); assert.equal(n, 1);
});

test("Salut i Setmana amb un any: factura, son, període i malaltia passada", async () => {
  const { renderHealth } = await import("../js/ui/health.js"); const { renderWeek } = await import("../js/ui/week.js");
  const y = year([5, 4]);
  const { root, db } = await screen(async d => { await d.clear?.("activities"); await d.setKV("wellness", { days: y.wellness.days, updatedAt: 1 }); await d.putMany("activities", y.acts); });
  const o = { db, now: () => NOW, fetchImpl: async () => new Response("{}", { status: 500 }) };
  await renderHealth(root, o);
  assert.ok(h2(root, "Què et passa factura")); assert.ok(h2(root, "Son")); assert.ok(root.querySelectorAll(".eff-dot").length > 5);
  btn(root, "1 any").click(); assert.equal(btn(root, "1 any").getAttribute("aria-pressed"), "true");
  btn(root, "Afegeix una malaltia passada").click(); btn(root, "Desa").click();
  assert.match(root.textContent, /Falta l'últim dia/);
  root.querySelector("#ill-from").value = day(40); root.querySelector("#ill-to").value = day(38); btn(root, "Desa").click();
  assert.ok(await until(() => /L'avís no hauria saltat|hauria saltat/.test(h2(root, "Dies malalt")?.closest("section").textContent || "")));
  await renderWeek(root, o); assert.match(h2(root, "Salut").closest("section").textContent, /Senyals.*Son.*Càrrega i recuperació/s);
});
