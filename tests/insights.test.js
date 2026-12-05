// Funcionalitats noves: 80/20, resum setmanal, calendari, pla de VO₂max, planificador, .ics, rutes habituals, avisos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { intensityMinutes, polarization, weekSummary, yearGrid, isQuality, vo2Plan, habitualDays, planWeek, planToICS, sameRoute, alerts } from "../js/engine/insights.js";

const NOW = new Date("2026-12-05T10:00:00").getTime(); // dissabte
const run = (date, km, extra = {}) => ({ id: "a" + date + km, date, startTime: date + "T19:00:00Z", distance: km, duration: km * 300, pace: 300, avgHR: 138, hrZone: 1, trimp: km * 6, ...extra });
// 8 setmanes de dimarts 15 km, dijous 15 km i diumenge 21 km.
function history(weeks = 8) {
  const out = [];
  for (let w = 1; w <= weeks; w++) {
    const mon = new Date("2026-11-30T12:00:00"); mon.setDate(mon.getDate() - 7 * w);
    const d = n => { const x = new Date(mon); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
    out.push(run(d(1), 15), run(d(3), 15), run(d(6), 21, { startTime: d(6) + "T09:00:00Z" }));
  }
  return out;
}

test("minuts fàcils i intensos: temps per zona si n'hi ha, si no la zona de la mitjana", () => {
  assert.deepEqual(intensityMinutes({ tiz: [10, 40, 5, 4, 1] }), { easy: 50, hard: 10, exact: true });
  assert.deepEqual(intensityMinutes({ duration: 3600, hrZone: 2 }), { easy: 0, hard: 60, exact: false });
  assert.deepEqual(intensityMinutes({ duration: 3600, hrZone: 1 }), { easy: 60, hard: 0, exact: false });
});

test("80/20: per setmana, amb el % de temps fàcil", () => {
  const acts = [run("2026-12-01", 10, { tiz: [5, 40, 5, 0, 0] }), run("2026-12-03", 10, { tiz: [0, 20, 10, 10, 0] })];
  const p = polarization({ acts, now: NOW }, 2);
  assert.equal(p.length, 2); assert.equal(p[0].pctEasy, null);
  assert.equal(p[1].easy, 65); assert.equal(p[1].hard, 25); assert.equal(p[1].pctEasy, 72); assert.equal(p[1].ok, false);
});

test("resum setmanal: sortides partides en compten una, comparació amb les 4 anteriors", () => {
  const acts = [...history(5), run("2026-11-24", 10, { startTime: "2026-11-24T10:00:00Z", duration: 3000 }), run("2026-11-24", 5, { startTime: "2026-11-24T11:00:00Z", duration: 1500, id: "b" })];
  const s = weekSummary({ acts, now: NOW, sessions: [{ date: "2026-11-25", type: "A" }] }, "2026-11-23");
  assert.equal(s.km, 66); assert.equal(s.runs, 4, "els dos trams del dimarts són una sortida");
  assert.equal(s.strength, 1); assert.equal(s.longest.distance, 21); assert.equal(s.prevAvg, 51);
  assert.equal(s.deltaPct, 29); assert.equal(s.open, false);
});

test("calendari de l'any: km per dia en setmanes de dilluns a diumenge", () => {
  const g = yearGrid([run("2026-01-01", 10), run("2026-01-01", 5), run("2026-03-02", 8), run("2025-12-31", 9)], 2026);
  assert.equal(g.weeks[0][3].date, "2026-01-01"); assert.equal(g.weeks[0][3].km, 15);
  assert.equal(g.weeks[0][0], null, "el 29/12/2025 no és de l'any");
  assert.equal(g.days, 2); assert.equal(g.total, 23); assert.equal(g.max, 15);
});

test("pla de VO₂max: en toca una si fa 6 dies o més de l'última i la càrrega ho permet", () => {
  assert.equal(isQuality({ tiz: [0, 20, 10, 8, 3] }), true);
  assert.equal(isQuality({ tiz: [0, 50, 10, 5, 0] }), false);
  const acts = history(8);
  assert.equal(vo2Plan({ acts, now: NOW }).due, true);
  const q = [...acts, run("2026-12-02", 12, { tiz: [5, 15, 10, 12, 2] })];
  const p = vo2Plan({ acts: q, now: NOW });
  assert.equal(p.due, false); assert.equal(p.since, 3); assert.equal(p.weeks8, 1);
});

test("planificador: reparteix el que falta entre els teus dies, amb la llarga el seu dia", () => {
  const acts = [...history(8), run("2026-12-01", 15), run("2026-12-03", 15)];
  assert.deepEqual(habitualDays(acts, NOW), [0, 2, 4]);
  const p = planWeek({ acts, settings: { weeklyTarget: 51 }, now: NOW });
  assert.equal(p.remaining, 21);
  assert.deepEqual(p.days.map(d => [d.date, d.type, d.km]), [["2026-12-06", "long", 21]]);
  assert.deepEqual(planWeek({ acts, settings: { weeklyTarget: 30 }, now: NOW }).days, [], "objectiu fet");
  const ics = planToICS(p, { now: NOW });
  assert.match(ics, /BEGIN:VCALENDAR/); assert.match(ics, /DTSTART;VALUE=DATE:20261206/); assert.match(ics, /SUMMARY:Llarga: 21 km/);
});

test("planificador de força: dies A/B pendents i avís si cames cau abans de la llarga", () => {
  const acts = history(8);
  // Dissabte A i diumenge la llarga: avís, i ja no queda cap altre dia.
  const p = planWeek({ acts, settings: { weeklyTarget: 51, strengthDays: { A: 6, B: 4 } }, now: NOW });
  assert.deepEqual(p.strength.map(x => [x.date, x.type]), [["2026-12-05", "A"]]);
  assert.match(p.strength[0].warn, /llarga/); assert.equal(p.strength[0].alt, null);
  assert.match(planToICS(p, { now: NOW }), /SUMMARY:Força A/);
  // Ja feta aquesta setmana: no surt.
  assert.deepEqual(planWeek({ acts, settings: { strengthDays: { A: 6, B: 4 } }, now: NOW, sessions: [{ date: "2026-12-01", type: "A" }] }).strength, []);
  // Dilluns: A dissabte → proposa un altre dia, que no sigui abans de la llarga ni el dia de B.
  const mon = new Date("2026-11-30T08:00:00").getTime();
  const q = planWeek({ acts, settings: { strengthDays: { A: 6, B: 4 } }, now: mon });
  const a = q.strength.find(x => x.type === "A");
  assert.ok(a.warn && a.alt && !["2026-12-05", "2026-12-06", "2026-12-03"].includes(a.alt));
  assert.equal(q.strength.find(x => x.type === "B").warn, null);
  // Dies per defecte (dl A, dj B): sense avís.
  assert.ok(planWeek({ acts, settings: {}, now: mon }).strength.every(x => !x.warn));
});

test("rutes habituals: mateixa sortida, distància i forma; el sentit contrari també compta", () => {
  // Polyline de 3 punts codificat a mà no cal: fem servir rutes reals curtes codificades.
  const enc = pts => { let out = "", plat = 0, plng = 0; const e = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ""; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
    for (const [la, lo] of pts) { const a = Math.round(la * 1e5), b = Math.round(lo * 1e5); out += e(a - plat) + e(b - plng); plat = a; plng = b; } return out; };
  const loop = Array.from({ length: 30 }, (_, i) => [41.68 + 0.02 * Math.sin(i / 29 * Math.PI), 2.28 + 0.03 * i / 29]);
  const other = loop.map(([la, lo]) => [la - 0.03, lo]);
  const a = { id: "x", date: "2026-12-04", distance: 15, poly: enc(loop) };
  const acts = [a, { id: "y", date: "2026-11-20", distance: 15.3, pace: 290, avgHR: 140, poly: enc(loop) },
    { id: "z", date: "2026-11-10", distance: 15.1, poly: enc([...loop].reverse()) },
    { id: "w", date: "2026-11-01", distance: 15, poly: enc(other) },
    { id: "v", date: "2026-10-01", distance: 21, poly: enc(loop) }];
  assert.deepEqual(sameRoute(a, acts).map(r => r.id), ["y"], "el sentit contrari comença lluny i no compta; la paral·lela, tampoc");
});

test("avisos: ACWR alt, molèstia recent, pluja el dia de la llarga, força pendent", () => {
  const acts = [...history(8), run("2026-12-01", 30, { trimp: 500 }), run("2026-12-03", 30, { trimp: 500 }), run("2026-12-04", 30, { trimp: 500 })];
  const fc = Array.from({ length: 24 }, (_, h) => ({ t: `2026-12-06T${String(h).padStart(2, "0")}:00`, pprob: 80 }));
  const a = alerts({ acts, now: NOW, settings: {}, strengthDue: true, forecast: fc, pain: [{ date: "2026-12-04", where: "genoll" }] });
  const keys = a.map(x => x.key);
  assert.ok(keys.includes("acwr")); assert.ok(keys.includes("pain")); assert.ok(keys.includes("rain")); assert.ok(keys.includes("strength"));
  assert.equal(a.at(-1).tone, "info", "els informatius van al final");
  assert.match(a.find(x => x.key === "rain").text, /Demà és el dia de la llarga/);
});
