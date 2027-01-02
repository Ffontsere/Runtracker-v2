// RunTracker v2 — arrencada i navegació entre pantalles (#/avui, #/activitats, … #/perfil).

import { openDB } from "./data/db.js";
import { DEFAULT_SETTINGS, parseStravaReturn } from "./data/config.js";
import { renderProfile } from "./ui/profile.js";
import { renderToday } from "./ui/today.js";
import { renderStrength } from "./ui/strength.js";
import { renderBody } from "./ui/body.js";
import { renderActivities, renderActivity } from "./ui/activities.js";
import { renderProgress } from "./ui/progress.js";
import { renderClimate } from "./ui/climate.js";
import { h, fmtInt } from "./ui/dom.js";
import { syncAll } from "./data/sync.js";
import { ensurePersistent } from "./data/storage.js";
import { autoSync } from "./data/autosync.js";
import { pullWellness } from "./data/garmin.js";
import { renderWeek } from "./ui/week.js";
import { renderHealth } from "./ui/health.js";
import { closeGuided } from "./ui/strength.js";
import { repairZones } from "./data/recalc.js";

export const ROUTES = {
  avui: { title: "Avui", note: "Estat de forma, càrrega i què toca avui." },
  activitats: { title: "Sortides", note: "Llista de sortides i el detall de cadascuna." },
  progres: { title: "Progrés", note: "Marques, prediccions, VO₂max i informe de bloc." },
  forca: { title: "Força", note: "Sessions a casa amb escales d'exercicis i isomètrics." },
  cos: { title: "Cos", note: "Pes, cintura i proteïna." },
  clima: { title: "Clima", note: "Les millors hores per córrer avui i demà." },
  setmana: { title: "Resum de la setmana" },
  salut: { title: "Salut" },
  perfil: { title: "Perfil" },
};

function placeholder(root, route, count) {
  const r = ROUTES[route];
  root.replaceChildren(
    h("div.stack", h("p.eyebrow", "RunTracker v2"), h("h1", r.title)),
    h("section.card.empty",
      h("h2", "Pantalla en construcció"),
      h("p", r.note),
      count ? h("p.small", `Les ${fmtInt(count)} sortides ja són al mòbil i el motor de càlculs està provat.`) :
        h("p.small", h("a", { href: "#/perfil" }, "Comença pel Perfil"), " per connectar Strava i portar les dades de la v1.")));
}

/**
 * Arrenca l'app. Els paràmetres permeten provar-la amb una base de dades i un fetch de mentida.
 */
export async function start({ win = window, db = null, fetchImpl, now, sleep, geo, auto = true } = {}) {
  let view = win.document.getElementById("view");
  let turn = 0;
  /**
   * Cada pantalla pinta al seu propi <main>. Quan hi posa el primer contingut substitueix l'anterior, si encara és
   * la pantalla demanada: si mentre es carregava has canviat de pestanya, el que pinti tard no es veu enlloc.
   */
  function newScreen() {
    const mine = ++turn, el = view.cloneNode(false);
    const show = () => { if (mine === turn && view !== el) { view.replaceWith(el); view = el; } };
    for (const m of ["append", "replaceChildren"]) el[m] = (...kids) => { win.Element.prototype[m].apply(el, kids); show(); };
    return el;
  }
  const root = view;
  try {
    db = db || await openDB(win.indexedDB);
  } catch (e) {
    root.replaceChildren(h("section.card", h("h2", "No es poden guardar dades"), h("p.msg.bad", e.message)));
    throw e;
  }
  // updatedAt 0: en un mòbil nou, la configuració de la còpia guanya a la per defecte.
  if (!(await db.getKV("settings"))) await db.put("kv", { key: "settings", value: { ...DEFAULT_SETTINGS }, updatedAt: 0 });

  try { await repairZones(db, now ? now() : Date.now()); }
  catch (e) { console.error("Zones de les sortides antigues (es tornarà a provar en obrir):", e); }

  // Retorn del Worker després de connectar Strava: #strava=ok → Perfil amb l'avís.
  let notice = parseStravaReturn(win.location.hash);
  if (notice) win.history.replaceState(null, "", win.location.pathname + win.location.search + "#/perfil");

  let current = null;
  const listState = { db, now, fetchImpl }; // es manté entre visites: període, mesos mostrats i on eres
  const progState = { db, now }; // recorda l'apartat de Progrés
  const wxState = { db, now, fetchImpl, geo }; // recorda el tipus i el dia triats
  async function show() {
    const m = win.location.hash.match(/^#\/(\w+)(?:\/(.+))?/) || [];
    const route = m[1], param = m[2] ? decodeURIComponent(m[2]) : null;
    const name = ROUTES[route] ? route : "avui";
    current = name;
    const root = newScreen();
    for (const a of win.document.querySelectorAll("[data-route]")) {
      if (a.dataset.route === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    }
    win.document.title = "RunTracker · " + ROUTES[name].title;
    if (name === "perfil") {
      const n = notice; notice = null;
      return renderProfile(root, { db, fetchImpl, now, win, sleep, notice: n });
    }
    if (name === "avui") return renderToday(root, { db, fetchImpl, now, geo });
    if (name === "forca") return renderStrength(root, { db, now });
    if (name === "cos") return renderBody(root, { db, now, win });
    if (name === "activitats") {
      if (param) { try { win.scrollTo(0, 0); } catch { /* jsdom */ } return renderActivity(root, { db, now, fetchImpl }, param); }
      return renderActivities(root, listState);
    }
    if (name === "progres") return renderProgress(root, progState);
    if (name === "clima") return renderClimate(root, wxState);
    if (name === "salut") return renderHealth(root, { db, now, fetchImpl, sleep });
    if (name === "setmana") return renderWeek(root, { db, now }, param);
    placeholder(root, name, await db.count("activities"));
  }
  win.addEventListener("hashchange", e => {
    closeGuided();
    // En obrir una sortida des de la llista, es recorda on eres per tornar-hi.
    if (/#\/activitats$/.test(e.oldURL || "")) listState.scrollY = win.scrollY; else if (!/#\/activitats/.test(win.location.hash)) listState.scrollY = 0;
    show().catch(err => console.error(err));
  });
  const first = show();
  // Còpia en segon pla en obrir l'app. Si falla, el Perfil ho diu.
  const backup = first.then(() => syncAll(db, { fetchImpl: fetchImpl || ((...a) => fetch(...a)) })).catch(e => ({ ok: false, errors: [e.message] }));
  // Strava: en obrir l'app i en tornar-hi (com a molt cada 15 min). Si hi ha canvis, es repinta la pantalla
  // si és de consulta; on s'escriu (Força, Cos, Perfil) no es toca res.
  const REPAINT = new Set(["avui", "activitats", "progres"]);
  const pull = () => autoSync(db, { fetchImpl: fetchImpl || ((...a) => fetch(...a)), now: now ? now() : Date.now(), sleep })
    .then(r => { if (r.changed && REPAINT.has(current)) return show().then(() => r); return r; })
    .catch(e => { console.warn(e); return { ok: false, error: e.message }; });
  const strava = auto ? first.then(pull) : Promise.resolve({ ok: true, skipped: "off" });
  // Garmin: en tornar a l'app (com a molt cada 15 min), per si ja ha arribat la nit. Si estàs omplint un formulari, no es repinta.
  const clock = now || Date.now;
  let nightAt = clock();
  const pullNight = async () => {
    if (!["avui", "salut"].includes(current) || clock() - nightAt < 15 * 60_000) return;
    nightAt = clock();
    try {
      const r = await pullWellness(db, { ...(fetchImpl ? { fetchImpl } : {}), now: nightAt });
      if (r.changed && ["avui", "salut"].includes(current) && !view.querySelector(".ill-form")) await show();
    } catch (e) { console.warn("Salut (Garmin):", e); }
  };
  if (auto) win.document.addEventListener("visibilitychange", () => { if (win.document.visibilityState === "visible") { pull(); pullNight(); } });
  return { db, ready: first, backup, strava, route: () => current };
}

if (typeof window !== "undefined" && !window.__RT_TEST__) {
  start().catch(e => console.error(e));
  // Que Chrome no esborri les dades si el mòbil va just d'espai. El Perfil diu si s'ha concedit.
  ensurePersistent().then(r => { if (!r.persisted) console.warn("Emmagatzematge no protegit", r); });
  // Service worker: sempre l'última versió si hi ha connexió, i l'app s'obre sense connexió.
  if ("serviceWorker" in navigator) {
    // Quan s'instal·la una versió nova, es recarrega una vegada perquè tota la pàgina sigui de la mateixa versió.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register("./sw.js").catch(e => console.error("Service worker:", e));
  }
}
