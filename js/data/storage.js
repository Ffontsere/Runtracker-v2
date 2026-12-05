// RunTracker v2 — emmagatzematge persistent.
// Sense aquest permís, Chrome pot buidar la base de dades si el mòbil es queda sense espai.
// Chrome no pregunta res: el concedeix sol a les apps instal·lades o molt usades.

/**
 * Demana que les dades no s'esborrin i diu com han quedat.
 * @returns {Promise<{supported:boolean, persisted:boolean, error?:string}>}
 */
export async function ensurePersistent(nav = globalThis.navigator) {
  const st = nav && nav.storage;
  if (!st || typeof st.persist !== "function") return { supported: false, persisted: false };
  try {
    if (typeof st.persisted === "function" && await st.persisted()) return { supported: true, persisted: true };
    return { supported: true, persisted: !!(await st.persist()) };
  } catch (e) {
    return { supported: true, persisted: false, error: e.message };
  }
}

/** Text per al Perfil. */
export function persistText(r) {
  if (!r) return "";
  if (!r.supported) return "Aquest navegador no permet protegir les dades: si el mòbil es queda sense espai, es podrien esborrar.";
  if (r.error) return "No s'ha pogut comprovar si les dades estan protegides: " + r.error;
  return r.persisted
    ? "Dades protegides: Chrome no les esborrarà encara que el mòbil vagi just d'espai."
    : "Dades no protegides: si el mòbil es queda sense espai, Chrome podria esborrar-les. S'activa sol quan l'app és instal·lada.";
}
