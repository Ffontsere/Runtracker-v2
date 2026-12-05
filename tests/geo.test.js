// Traçats: polyline de Strava, encaix al requadre i trams de color.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePolyline, fitProjection, pathD, colorRuns, kmBetween } from "../js/engine/geo.js";

test("descodifica el polyline de l'exemple de Google", () => {
  const p = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  assert.deepEqual(p, [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
  assert.deepEqual(decodePolyline(""), []);
  assert.deepEqual(decodePolyline(null), []);
  assert.deepEqual(decodePolyline("_p~iF"), [], "una cadena tallada no peta");
});

test("l'encaix deixa totes les rutes dins del requadre, centrades i amb el marge", () => {
  const a = [[41.68, 2.28], [41.69, 2.30]], b = [[41.67, 2.29], [41.70, 2.31]];
  const f = fitProjection([a, b], 390, 300, 20);
  for (const pt of [...a, ...b]) {
    const [x, y] = f(pt);
    assert.ok(x >= 19.9 && x <= 370.1 && y >= 19.9 && y <= 280.1, `${x},${y}`);
  }
  assert.ok(f.kmPx > 0);
  assert.equal(fitProjection([], 10, 10), null);
});

test("pathD agafa 1 de cada n punts i sempre l'últim", () => {
  const f = ([la, lo]) => [lo, la];
  assert.equal(pathD([[0, 0], [1, 1], [2, 2], [3, 3]], f, 2), "M0 0 L2 2 L3 3");
  assert.equal(pathD([], f), "");
});

test("trams de color: consecutius, i cada tram comença on acaba l'anterior", () => {
  const pts = [[0, 0], [0, 1], [0, 2], [0, 3]];
  const runs = colorRuns(pts, i => (i < 2 ? "a" : "b"));
  assert.deepEqual(runs, [{ color: "a", pts: [[0, 0], [0, 1]] }, { color: "b", pts: [[0, 1], [0, 2], [0, 3]] }]);
});

test("distància entre dos punts", () => {
  assert.ok(Math.abs(kmBetween([41.68, 2.28], [41.69, 2.28]) - 1.112) < 0.01);
});
