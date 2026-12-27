// RunTracker v2 — dies que no et trobes bé. Llista a kv "health", amb còpia al Worker (KV privat) com les notes.
// Episodi: { id, date (primer dia), end (últim dia, o null si encara dura), symptoms[], skipReturn?, updatedAt, deleted? }

import { dateStr } from "../engine/dates.js";
import { SYMPTOMS, addDays } from "../engine/health.js";

export const loadHealth = async db => (await db.getKV("health")) || [];

/** Crea o canvia un episodi. Valida abans de desar. */
export async function saveEpisode(db, ep, now = Date.now()) {
  const all = await loadHealth(db), today = dateStr(new Date(now));
  const cur = all.find(e => e.id === ep.id) || { id: "ill-" + now, end: null, symptoms: [] };
  const next = { ...cur, ...ep, id: cur.id, updatedAt: now };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next.date || "")) throw new Error("Falta el dia que vas començar a trobar-te malament.");
  if (next.date > today) throw new Error("El primer dia no pot ser futur.");
  if (next.end && (next.end < next.date || next.end > today)) throw new Error("L'últim dia ha d'estar entre el primer i avui.");
  next.symptoms = SYMPTOMS.filter(x => (next.symptoms || []).includes(x));
  const clash = all.find(e => e.id !== next.id && !e.deleted && e.date <= (next.end || "9999") && (e.end || "9999") >= next.date);
  if (clash && !next.deleted) throw new Error("Aquests dies ja són dins d'un altre episodi: canvia'l a Salut.");
  await db.setKV("health", [...all.filter(e => e.id !== next.id), next]);
  return next;
}
/** «Ja em trobo bé»: l'últim dia dolent és ahir (o avui, si havia començat avui). */
export const closeEpisode = (db, ep, now = Date.now()) => {
  const y = addDays(dateStr(new Date(now)), -1);
  return saveEpisode(db, { id: ep.id, end: y < ep.date ? ep.date : y }, now);
};
export const removeEpisode = (db, ep, now = Date.now()) => saveEpisode(db, { id: ep.id, deleted: true }, now);
