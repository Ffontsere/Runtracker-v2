// Molèsties: es desen com a nota de la sortida, només llocs coneguts, i una llista buida les treu.
import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "../js/data/db.js";
import { setNote, getNotes } from "../js/data/notes.js";

test("molèsties: es desen, es validen i es treuen", async () => {
  const db = await openDB(new IDBFactory());
  await db.put("activities", { id: "a", date: "2026-12-04", distance: 15 });
  const a = await setNote(db, "a", { pain: ["Genoll"] }, 1);
  assert.deepEqual(a.pain, ["Genoll"]);
  assert.deepEqual((await getNotes(db)).find(n => n.id === "a").pain, ["Genoll"], "viatja amb la còpia, com l'RPE");
  await assert.rejects(setNote(db, "a", { pain: ["Orella"] }), /desconegut/);
  const b = await setNote(db, "a", { pain: [] }, 2);
  assert.equal("pain" in b, false);
});
