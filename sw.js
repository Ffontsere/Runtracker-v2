// RunTracker v2 — service worker.
// - En instal·lar-se desa tota l'app: s'obre sense connexió des de la primera vegada.
// - Amb connexió, l'última versió publicada (GitHub Pages diu als navegadors que guardin els fitxers 10 minuts,
//   per això es pregunta amb "no-cache"). Si la xarxa triga més de 3 s i hi ha còpia desada, s'obre la còpia
//   i la versió nova es desa en segon pla per a la pròxima vegada. Després d'un retard, 20 s sense esperar la xarxa.
// - Només els fitxers de l'app: Strava, el Worker i Open-Meteo no passen per aquí.
// Quan afegeixis un fitxer a l'app, afegeix-lo a APP_FILES (tests/sw.test.js ho comprova).

// Canvia VERSION a cada publicació: la còpia nova es baixa sencera i la vella s'esborra, així
// la pàgina mai barreja fitxers de dues versions (p. ex. l'HTML vell amb l'estil nou).
const VERSION = "2026-12-28.1";
const CACHE = "runtracker-v2-" + VERSION;
const NET_TIMEOUT = 3000;

const APP_FILES = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/app.css",
  "./fonts/overpass-latin-400-normal.woff2",
  "./fonts/overpass-latin-600-normal.woff2",
  "./fonts/overpass-latin-700-normal.woff2",
  "./fonts/overpass-latin-800-normal.woff2",
  "./fonts/overpass-latin-900-normal.woff2",
  "./icons/apple-touch-icon.png",
  "./icons/contours.svg",
  "./icons/favicon-48.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-192.png",
  "./icons/icon-maskable-512.png",
  "./icons/icon.svg",
  "./js/app.js",
  "./js/data/autosync.js",
  "./js/data/body.js",
  "./js/data/config.js",
  "./js/data/db.js",
  "./js/data/garmin.js",
  "./js/data/health.js",
  "./js/data/migrate.js",
  "./js/data/notes.js",
  "./js/data/recalc.js",
  "./js/data/storage.js",
  "./js/data/strava.js",
  "./js/data/strength.js",
  "./js/data/sync.js",
  "./js/data/weather.js",
  "./js/engine/activity.js",
  "./js/engine/body.js",
  "./js/engine/climate.js",
  "./js/engine/cost.js",
  "./js/engine/dates.js",
  "./js/engine/derive.js",
  "./js/engine/easy.js",
  "./js/engine/geo.js",
  "./js/engine/health.js",
  "./js/engine/insights.js",
  "./js/engine/load.js",
  "./js/engine/performance.js",
  "./js/engine/physio.js",
  "./js/engine/progress.js",
  "./js/engine/schedule.js",
  "./js/engine/sleep.js",
  "./js/engine/strength.js",
  "./js/engine/today.js",
  "./js/engine/weather.js",
  "./js/ui/activities.js",
  "./js/ui/body.js",
  "./js/ui/chart.js",
  "./js/ui/climate.js",
  "./js/ui/dom.js",
  "./js/ui/figure.js",
  "./js/ui/health.js",
  "./js/ui/maps.js", "./js/ui/schematics.js",
  "./js/ui/profile.js",
  "./js/ui/progress.js",
  "./js/ui/strength.js",
  "./js/ui/today.js",
  "./js/ui/week.js",
];

self.addEventListener("install", e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // Un per un: si en falla algun, la resta queda desada i l'error es veu a la consola.
  const results = await Promise.allSettled(APP_FILES.map(f => cache.add(new Request(f, { cache: "reload" }))));
  const failed = APP_FILES.filter((f, i) => results[i].status === "rejected");
  if (failed.length) console.error("Service worker: no s'han pogut desar", failed);
  await self.skipWaiting();
})()));

self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("runtracker-v2") && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

const wait = ms => new Promise(r => setTimeout(r, ms));
// Quan una petició supera el marge, la xarxa es dona per lenta uns segons: la resta de fitxers d'aquesta
// obertura surten directament de la còpia (si no, els 3 s se sumarien a cada nivell d'imports).
const SLOW_FOR = 20000;
let slowUntil = 0;

async function cached(cache, req) {
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit || req.mode !== "navigate") return hit;
  return cache.match(new URL("./", self.registration.scope).href);
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;

  // "no-cache" = pregunta al servidor si ha canviat (ETag); si no, és una resposta curta.
  const fresh = fetch(req, { cache: "no-cache" }).then(async res => {
    if (res.ok) await (await caches.open(CACHE)).put(req, res.clone());
    return res;
  });
  // La còpia nova s'acaba de desar encara que ja s'hagi respost amb la vella.
  e.waitUntil(fresh.catch(err => console.warn("Service worker: sense xarxa per a", url.pathname, err.message)));

  e.respondWith((async () => {
    const hit = await cached(await caches.open(CACHE), req);
    if (!hit) return fresh; // res desat: s'espera la xarxa, i si falla, l'error arriba a l'app
    if (Date.now() < slowUntil) return hit;
    return Promise.race([
      fresh.then(res => (res.ok ? res : hit), () => hit),
      wait(NET_TIMEOUT).then(() => { slowUntil = Date.now() + SLOW_FOR; return hit; }),
    ]);
  })());
});
