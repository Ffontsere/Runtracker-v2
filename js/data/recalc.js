// RunTracker v2 — recàlcul de totes les sortides quan canvies la FC màxima o la de repòs.
// Fa servir el mateix camí que la migració (TRIMP, zones estables, mètriques dels streams, VO₂),
// així una sortida té els mateixos números tant si ve de la v1 com si s'ha recalculat aquí.

import { migrate, stableZones } from "./migrate.js";

/**
 * Un sol cop: torna a posar la zona de cada sortida amb les zones actuals. Abans, un recàlcul i una sincronització
 * podien fer servir un LT1 diferent. El temps per zona es refà sol amb la cua d'anàlisi (SV nova).
 * @returns {Promise<number>} sortides canviades
 */
export async function repairZones(db, now = Date.now()) {
  if (await db.getKV("zonesV3")) return 0;
  const settings = (await db.getKV("settings")) || {};
  let n = 0;
  if (settings.hrMax && settings.hrRest) {
    const before = await db.getAll("activities");
    const acts = before.map(a => ({ ...a }));
    stableZones({ acts, settings, now });
    for (let i = 0; i < acts.length; i++) if (acts[i].hrZone !== before[i].hrZone) {
      await db.update("activities", acts[i].id, cur => cur && { ...cur, hrZone: acts[i].hrZone });
      n++;
    }
  }
  await db.setKV("zonesV3", true);
  return n;
}

/**
 * Recalcula i desa, tot o res. Conserva tots els camps de configuració que la migració no coneix.
 * @returns {Promise<{count:number, bounds:number[]}>}
 */
export async function recalcAll(db, { hrMax, hrRest, now = Date.now() }) {
  const settings = (await db.getKV("settings")) || {};
  const acts = await db.getAll("activities");
  const streamsArr = await db.getAll("streams");
  const streams = {};
  for (const s of streamsArr) { const { id, ...rest } = s; streams[String(id).replace("strava-", "")] = rest; }
  const temps = (await db.getKV("tempCache")) || {};
  const r = migrate({ source: "recàlcul", acts, settings, temps, streams, errors: [] }, { hrMax, hrRest, now });
  // migrate() esborra _svErr: es recupera perquè no es tornin a demanar streams que Strava ja ha negat.
  const errs = new Map(acts.filter(a => a._svErr).map(a => [a.id, a._svErr]));
  for (const a of r.acts) if (errs.get(a.id) === 404 && a.sv == null) a._svErr = 404;
  await db.putAtomic({
    activities: r.acts,
    kv: [{ key: "settings", value: { ...settings, hrMax, hrRest }, updatedAt: now }],
  });
  // Les sortides sense streams a la cache perden les mètriques que en depenen i tornen a la cua d'anàlisi.
  return { count: r.acts.length, bounds: r.report.bounds, pendingStreams: r.report.pendingStreams };
}
