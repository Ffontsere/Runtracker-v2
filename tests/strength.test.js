import { test } from "node:test";
import assert from "node:assert/strict";
import { LADDERS, PATTERNS, initState, planSession, applyResult, fatigueState, strengthLoad, rangeLabel, RULES, DEFAULT_START, movementHistory, strengthAdherence } from "../js/engine/strength.js";

test("totes les escales són coherents", () => {
  for (const p of PATTERNS) {
    const lad = LADDERS[p];
    assert.ok(lad.levels.length >= 3, p);
    for (const lv of lad.levels) {
      assert.ok(lv.lo > 0 && lv.hi >= lv.lo, `${p}: ${lv.n}`);
      assert.ok(lv.cue.length > 10, `${p}: ${lv.n} sense explicació`);
    }
  }
});

test("sessió A normal: 5 exercicis (amb peu i turmell), 3 sèries, comença pel mínim", () => {
  const s = planSession("A", initState(), { tsb: 0, acwr: 1, regularWeeks: 10 });
  assert.equal(s.exercises.length, 5);
  assert.equal(s.exercises[4].pattern, "peuTurmell");
  const g = s.exercises[0];
  assert.equal(g.name, "Sentadilla búlgara");
  assert.deepEqual(g.targets, [8, 8, 8]);
  assert.equal(g.rirTarget, 2);
  assert.equal(s.exercises[3].sets, 2);
});

test("sessió B amb fatiga: sense pliometria, una sèrie menys, RIR 3", () => {
  const s = planSession("B", initState(), { tsb: -15, regularWeeks: 10 });
  assert.equal(s.fatigued, true);
  assert.ok(!s.exercises.some(e => e.plyo));
  assert.equal(s.exercises[0].sets, 2);
  assert.equal(s.exercises[0].rirTarget, 3);
  assert.ok(s.notes.some(n => n.includes("Fatiga alta")));
});

test("pliometria només amb 6 setmanes de base", () => {
  assert.ok(!planSession("B", initState(), { regularWeeks: 3 }).exercises.some(e => e.plyo));
  assert.ok(planSession("B", initState(), { regularWeeks: 6 }).exercises.some(e => e.plyo));
});

test("doble progressió: +1 rep, després nivell al cap de 2 sessions al màxim", () => {
  let st = initState();
  let r = applyResult(st, "genoll", { reps: [10, 9, 8], rirLast: 1 });
  assert.equal(r.verdict.action, "progress");
  st = r.state;
  assert.deepEqual(planSession("A", st).exercises[0].targets, [11, 10, 9]);
  r = applyResult(st, "genoll", { reps: [15, 15, 15], rirLast: 1 }); st = r.state;
  assert.equal(r.verdict.action, "progress");
  assert.equal(st.genoll.level, 1);
  r = applyResult(st, "genoll", { reps: [15, 15, 15], rirLast: 0 }); st = r.state;
  assert.equal(r.verdict.action, "up");
  assert.equal(st.genoll.level, 2);
  assert.deepEqual(planSession("A", st).exercises[0].targets, [8, 8, 8]);
});

test("massa fàcil: puja de cop si sobren 3 repeticions", () => {
  const r = applyResult(initState(), "genoll", { reps: [15, 15, 15], rirLast: 3 });
  assert.equal(r.verdict.action, "up");
  assert.equal(r.state.genoll.level, 2);
});

test("baixa de nivell després de 2 sessions per sota del mínim", () => {
  let st = initState();
  let r = applyResult(st, "genoll", { reps: [6, 5, 5], rirLast: 0 }); st = r.state;
  assert.equal(r.verdict.action, "hold");
  r = applyResult(st, "genoll", { reps: [7, 6, 5], rirLast: 0 }); st = r.state;
  assert.equal(r.verdict.action, "down");
  assert.equal(st.genoll.level, 0);
});

test("una sessió normal entre dues de baixes reinicia el comptador", () => {
  let st = initState();
  st = applyResult(st, "genoll", { reps: [6, 5, 5] }).state;
  st = applyResult(st, "genoll", { reps: [9, 9, 8] }).state;
  const r = applyResult(st, "genoll", { reps: [6, 5, 5] });
  assert.equal(r.verdict.action, "hold");
  assert.equal(r.state.genoll.level, 1);
});

test("amb fatiga es guarda però no es puja", () => {
  const r = applyResult(initState(), "genoll", { reps: [15, 15], rirLast: 4 }, { fatigued: true });
  assert.equal(r.verdict.action, "hold");
  assert.equal(r.state.genoll.level, 1);
  assert.equal(r.state.genoll.topStreak, 0);
});

test("molèstia: no puja i proposa el nivell anterior", () => {
  const r = applyResult(initState(), "genoll", { reps: [15, 15, 15], rirLast: 3, pain: true });
  assert.equal(r.verdict.action, "pain");
  assert.equal(r.state.genoll.level, 1);
  assert.equal(r.verdict.suggestLevel, 0);
});

test("pliometria: puja després de 3 sessions netes, baixa amb molèstia", () => {
  let st = { ...initState(), pliometria: { level: 1, topStreak: 0, lowStreak: 0, cleanCount: 0, lastReps: null } };
  for (let i = 0; i < 2; i++) st = applyResult(st, "pliometria", { quality: "ok" }).state;
  let r = applyResult(st, "pliometria", { quality: "ok" });
  assert.equal(r.verdict.action, "up");
  assert.equal(r.state.pliometria.level, 2);
  r = applyResult(r.state, "pliometria", { quality: "pain" });
  assert.equal(r.verdict.action, "down");
  assert.equal(r.state.pliometria.level, 1);
});

test("no surt del rang de nivells", () => {
  const top = LADDERS.traccio.levels.length - 1;
  let st = { ...initState(), traccio: { level: top, topStreak: 0, lowStreak: 0, cleanCount: 0, lastReps: null } };
  for (let i = 0; i < 3; i++) st = applyResult(st, "traccio", { reps: [8, 8, 8], rirLast: 4 }).state;
  assert.equal(st.traccio.level, top);
  st = { ...initState(), traccio: { level: 0, topStreak: 0, lowStreak: 0, cleanCount: 0, lastReps: null } };
  for (let i = 0; i < 3; i++) st = applyResult(st, "traccio", { reps: [2, 2, 2], rirLast: 0 }).state;
  assert.equal(st.traccio.level, 0);
});

test("l'estat d'entrada no es modifica", () => {
  const st = initState();
  const before = JSON.stringify(st);
  applyResult(st, "genoll", { reps: [15, 15, 15], rirLast: 3 });
  assert.equal(JSON.stringify(st), before);
});

test("fatiga, càrrega i etiquetes", () => {
  assert.equal(fatigueState({ tsb: -13 }).high, true);
  assert.equal(fatigueState({ acwr: 1.4 }).high, true);
  assert.equal(fatigueState({ tsb: -5, acwr: 1.1 }).high, false);
  assert.equal(fatigueState({}).high, false);
  assert.equal(strengthLoad(25, 7), Math.round(25 * 7 * RULES.loadFactor));
  assert.equal(strengthLoad(0, 7), 0);
  const s = planSession("A", initState(), { regularWeeks: 10 });
  assert.equal(rangeLabel(s.exercises[0]), "8–15 per cama");
  assert.equal(rangeLabel(s.exercises[3]), "30–60 s");
});

import { withAllPatterns, unitOf } from "../js/engine/strength.js";

test("isomètrics: +5 s per sessió i sèries intactes amb fatiga", () => {
  let st = initState();
  st = applyResult(st, "isoGenoll", { reps: [40, 35], rirLast: 1 }).state;
  const b = planSession("B", st, { regularWeeks: 10 });
  const iso = b.exercises.find(e => e.pattern === "isoGenoll");
  assert.equal(iso.iso, true);
  assert.deepEqual(iso.targets, [45, 40]);
  const bf = planSession("B", st, { tsb: -20, regularWeeks: 10 });
  assert.equal(bf.exercises.find(e => e.pattern === "isoGenoll").sets, 2);
  assert.equal(bf.exercises.find(e => e.pattern === "empenta").sets, 2);
});

test("core del tot isomètric", () => {
  assert.equal(LADDERS.coreFrontal.iso, true);
  assert.equal(LADDERS.coreLateral.iso, true);
  assert.equal(LADDERS.coreFrontal.levels[0].n, "Dead bug aguantat");
});

test("empentes explosives: 4×10 repeticions, no segons", () => {
  const top = LADDERS.isoPanxell.levels.length - 1;
  const st = { ...initState(), isoPanxell: { level: top, topStreak: 0, lowStreak: 0, cleanCount: 0, lastReps: null } };
  const ex = planSession("B", st, { regularWeeks: 10 }).exercises.find(e => e.pattern === "isoPanxell");
  assert.equal(unitOf("isoPanxell", top), "reps");
  assert.equal(ex.sets, 4);
  assert.equal(ex.iso, false);
  assert.equal(rangeLabel(ex), "10");
});

test("un estat desat abans dels isomètrics es completa sol", () => {
  const old = initState(); delete old.isoGenoll; delete old.isoPanxell;
  const full = withAllPatterns(old);
  assert.equal(full.isoGenoll.level, 0);
  assert.equal(old.isoGenoll, undefined);
  assert.doesNotThrow(() => planSession("B", old, { regularWeeks: 10 }));
  assert.doesNotThrow(() => applyResult(old, "isoPanxell", { reps: [30, 30] }));
});

test("sessió curta: 3 moviments clau, 2 sèries", () => {
  const a = planSession("A", initState(), { regularWeeks: 10, short: true });
  assert.deepEqual(a.exercises.map(e => e.pattern), ["genoll", "maluc", "panxell"]);
  assert.ok(a.exercises.every(e => e.sets === 2 && e.targets.length === 2));
  assert.equal(a.short, true);
  const b = planSession("B", initState(), { regularWeeks: 10, short: true });
  assert.deepEqual(b.exercises.map(e => e.pattern), ["empenta", "traccio", "isoPanxell"]);
  assert.ok(b.exercises.every(e => e.sets <= 2));
});

test("molèstia de genoll: sentadilla → isomètric de genoll, sense duplicats", () => {
  const a = planSession("A", initState(), { regularWeeks: 10, pain: ["Genoll"] });
  const ps = a.exercises.map(e => e.pattern);
  assert.ok(!ps.includes("genoll") && ps[0] === "isoGenoll");
  assert.equal(a.exercises[0].swappedFrom, "Genoll");
  assert.ok(a.notes.some(n => /genoll/.test(n)));
  const b = planSession("B", initState(), { regularWeeks: 10, pain: ["Genoll"] });
  assert.ok(!b.exercises.some(e => e.pattern === "pliometria"));
  assert.equal(b.exercises.filter(e => e.pattern === "isoGenoll").length, 1);
});

test("molèstia de bessó: talons → isomètric; turmell: equilibri al nivell fàcil sense progressió", () => {
  const st = initState({ ...DEFAULT_START, peuTurmell: 2 });
  const a = planSession("A", st, { regularWeeks: 10, pain: ["Bessó", "Turmell"] });
  const ps = a.exercises.map(e => e.pattern);
  assert.ok(ps.includes("isoPanxell") && !ps.includes("panxell"));
  const pt = a.exercises.find(e => e.pattern === "peuTurmell");
  assert.equal(pt.level, 0); assert.equal(pt.noProgress, true);
  assert.ok(planSession("A", st, { pain: ["Res"] }).pain.length === 0);
});

test("historial per moviment: ordenat, amb puntuació dins del nivell", () => {
  const sessions = [
    { date: "2026-10-20", results: [{ pattern: "genoll", level: 1, reps: [8, 8, 8] }] },
    { date: "2026-10-13", results: [{ pattern: "genoll", level: 1, reps: [15, 15, 15] }, { pattern: "maluc", level: 0, reps: [15] }] },
    { date: "2026-10-27", results: [{ pattern: "genoll", level: 2, reps: [8, 8, 8], noProgress: false }] },
    { date: "2026-10-28", results: [{ pattern: "genoll", level: 0, reps: [12], noProgress: true }] },
  ];
  const h = movementHistory(sessions, "genoll");
  assert.deepEqual(h.map(x => x.date), ["2026-10-13", "2026-10-20", "2026-10-27"]);
  assert.equal(h[0].score, 2.99); assert.equal(h[1].score, 2); assert.equal(h[2].score, 3);
  assert.deepEqual(movementHistory(sessions, "res"), []);
});

test("constància: setmanes complertes, ratxa i percentatge", () => {
  const now = new Date("2026-10-29T12:00").getTime(); // dijous
  const s = d => ({ date: d });
  const sessions = [s("2026-10-26"), // aquesta setmana: 1
    s("2026-10-19"), s("2026-10-22"), s("2026-10-12"), s("2026-10-15"), s("2026-10-08")];
  const a = strengthAdherence(sessions, now, { weeks: 4 });
  assert.deepEqual(a.rows.map(r => r.done), [1, 2, 2, 1]);
  assert.equal(a.streak, 2);
  assert.equal(a.pct, 83);
  assert.equal(strengthAdherence([...sessions, s("2026-10-28")], now, { weeks: 4 }).streak, 3);
});
