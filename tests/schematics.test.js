// Il·lustracions de força: un dibuix propi per nivell, formes vàlides a tot el recorregut i moviment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LADDERS, PATTERNS } from "../js/engine/strength.js";
import { schematic, artLevels, artShapes, phase } from "../js/ui/schematics.js";

globalThis.document = new JSDOM("").window.document;

test("cada nivell de cada moviment té el seu dibuix, i no n'hi ha dos d'iguals dins d'un moviment", () => {
  for (const p of PATTERNS) {
    assert.equal(artLevels(p), LADDERS[p].levels.length, p);
    const seen = LADDERS[p].levels.map((l, i) => schematic(p, i, l.n).innerHTML);
    assert.equal(new Set(seen).size, seen.length, `${p}: dos nivells amb el mateix dibuix`);
  }
  assert.equal(schematic("no-existeix", 0, "x"), null);
});

test("formes vàlides i en el mateix ordre a tot el moviment (si no, l'animació barrejaria peces)", () => {
  for (const p of PATTERNS) for (let i = 0; i < artLevels(p); i++) {
    const base = artShapes(p, i, 0).map(x => x.fill);
    for (const t of [0, .25, .5, .75, 1]) {
      const sh = artShapes(p, i, t);
      assert.deepEqual(sh.map(x => x.fill), base, `${p} ${i} a t=${t}`);
      for (const x of sh) assert.doesNotMatch(x.d + (x.t || ""), /NaN|undefined|Infinity/, `${p} ${i} a t=${t}`);
    }
  }
});

test("ritme: va, aguanta, torna i espera", () => {
  const T = [3, 2, 1, .5];
  assert.equal(phase(0, T), 0); assert.equal(phase(1.5, T), .5); assert.equal(phase(4, T), 1);
  assert.equal(phase(5.5, T), .5); assert.equal(phase(6.2, T), 0); assert.equal(phase(6.5 + 1.5, T), .5);
});
