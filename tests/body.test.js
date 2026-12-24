import { test } from "node:test";
import assert from "node:assert/strict";
import { navyBodyFat, waistToHeight, waistToHip, leanMass, proteinTarget,
  weightAverage, weightTrend, muscleLossSignal, bodySummary, readWaistHeight } from "../js/engine/body.js";

test("Marina amb mesures d'exemple", () => {
  assert.equal(navyBodyFat({ waist: 80, neck: 38, height: 180 }), 12.1);
  assert.equal(navyBodyFat({ waist: 77, neck: 38, height: 180 }), 9.4);
});

test("Marina rebutja mesures impossibles", () => {
  assert.equal(navyBodyFat({ waist: 30, neck: 38, height: 180 }), null);
  assert.equal(navyBodyFat({ waist: 0, neck: 38, height: 180 }), null);
  assert.equal(navyBodyFat({ waist: 70, neck: 32, height: 165, sex: "female" }), null); // falta el maluc
  assert.ok(navyBodyFat({ waist: 70, neck: 32, height: 165, hip: 95, sex: "female" }) > 15);
});

test("índexs de cintura", () => {
  assert.equal(waistToHeight(80, 180), 0.44);
  assert.equal(waistToHip(80, 96), 0.83);
  assert.equal(readWaistHeight(0.44).level, "ok");
  assert.equal(readWaistHeight(0.55).level, "warn");
  assert.equal(leanMass(72, 12.6), 62.9);
});

test("proteïna 1,6 g/kg amb rang 1,4–1,8", () => {
  assert.deepEqual(proteinTarget(72), { g: 115, lo: 101, hi: 130 });
  assert.equal(proteinTarget(0), null);
});

const days = (start, n, f) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.parse(start + "T00:00:00Z") + i * 864e5).toISOString().slice(0, 10);
  return { date: d, ...f(i) };
});

test("mitjana i tendència del pes", () => {
  const e = days("2026-09-01", 50, i => ({ weight: 72 - i * 0.05 })); // −0,35 kg/setmana
  const avg = weightAverage(e, "2026-10-20", 7);
  assert.equal(avg.n, 7);
  const tr = weightTrend(e, "2026-10-20", 4);
  assert.equal(tr.delta, -1.4);
  assert.equal(tr.perWeek, -0.35);
  assert.equal(weightTrend(e.slice(-5), "2026-10-20", 4), null); // falten dades fa 4 setmanes
});

test("senyal de pèrdua de múscul: pes baixa, cintura igual", () => {
  const e = days("2026-09-01", 50, i => ({ weight: 72 - i * 0.05 }));
  e[20].waist = 79; e[49].waist = 79;
  const s = muscleLossSignal(e, "2026-10-20", 4);
  assert.ok(s);
  assert.equal(s.waistDelta, 0);
  e[49].waist = 77.5; // la cintura també baixa: és greix, no hi ha senyal
  assert.equal(muscleLossSignal(e, "2026-10-20", 4), null);
});

test("resum amb una sola entrada", () => {
  const e = [{ date: "2026-10-18", weight: 72, waist: 80, neck: 38, hip: 96, scaleFat: 18 }];
  const s = bodySummary(e, { height: 180 }, "2026-10-19");
  assert.equal(s.weight, 72);
  assert.equal(s.navyFat, 12.1);
  assert.equal(s.waistHeight, 0.44);
  assert.equal(s.waistHip, 0.83);
  assert.equal(s.protein.g, 115);
  assert.equal(s.trend, null);
  assert.equal(s.signal, null);
});
