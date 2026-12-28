// RunTracker v2 — peces gràfiques del disseny «cartell»: mapa de rutes, mur de rutes, volta de la setmana
// i perfil d'altitud amb la franja de pulsacions. Tot és SVG construït amb createElementNS (cap HTML de fora).

import { decodePolyline, fitProjection, pathD, colorRuns, kmBetween } from "../engine/geo.js";
import { hrZone } from "../engine/physio.js";

const NS = "http://www.w3.org/2000/svg";
export const ZONE_COLORS = ["#7FB8D9", "#2DB59A", "#F5B53B", "#E8622C", "#B3261E"];
const GOLD = "#F5B53B", NIGHT = "#0C2733";

/** Element SVG: s("path", { d, fill }, ...fills). */
export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, String(v));
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k);
  return el;
}

const svgRoot = (W, H, label) => s("svg", label
  ? { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label }
  : { viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });

/** Punts [lat,lng] d'una sortida: el GPS dels streams si n'hi ha, si no el traçat resumit. */
export function routePoints(act, streams) {
  const ll = streams && streams.latlng && streams.latlng.data;
  if (ll && ll.length > 1) return ll;
  return decodePolyline(act && act.poly);
}

/**
 * Colors per zona de pulsacions punt a punt, si els streams tenen GPS i FC alineats; si no, null.
 */
function zoneColorsFor(streams, bounds) {
  const ll = streams && streams.latlng && streams.latlng.data;
  const hr = streams && streams.heartrate && streams.heartrate.data;
  if (!ll || !hr || ll.length !== hr.length || !bounds) return null;
  return i => ZONE_COLORS[hrZone(hr[i], bounds)];
}

/**
 * Mapa de rutes: totes les `acts` en blanc tènue i `focus` destacada (per zones si hi ha streams, si no daurada).
 * Només entren les rutes a menys de `radiusKm` de l'inici de `focus`, perquè una sortida lluny no encongeixi el mapa.
 */
export function routeMap({ acts, focus, streams = null, bounds = null, W = 390, H = 320, pad = 22, radiusKm = 12, label }) {
  const fpts = routePoints(focus, streams);
  if (fpts.length < 2) return null;
  const origin = fpts[0];
  const others = acts.filter(a => a !== focus && a.poly)
    .map(a => decodePolyline(a.poly))
    .filter(p => p.length > 1 && kmBetween(p[0], origin) <= radiusKm);
  // L'escala la marca la sortida destacada; les altres rutes queden de fons i es retallen a la vora.
  const f = fitProjection([fpts], W, H, pad);
  const root = svgRoot(W, H, label || "Les teves rutes; destacada, la sortida més recent");
  const g = s("g", { fill: "none", "stroke-linejoin": "round", "stroke-linecap": "round" });
  const inView = p => p.some(q => { const [x, y] = f(q); return x > -W && x < 2 * W && y > -H && y < 2 * H; });
  for (const p of others) if (inView(p)) g.append(s("path", { d: pathD(p, f, 2), stroke: "#FFFFFF", "stroke-opacity": 0.14, "stroke-width": 1.2 }));
  const color = zoneColorsFor(streams, bounds);
  const step = fpts.length > 600 ? 3 : 1;
  g.append(s("path", { d: pathD(fpts, f, step), stroke: NIGHT, "stroke-width": 9 }));
  if (color) {
    const pts = step > 1 ? fpts.filter((_, i) => i % step === 0) : fpts;
    for (const run of colorRuns(pts, i => color(i * step))) g.append(s("path", { d: pathD(run.pts, f), stroke: run.color, "stroke-width": 4.5 }));
  } else {
    g.append(s("path", { d: pathD(fpts, f, step), stroke: GOLD, "stroke-width": 4 }));
  }
  const [sx, sy] = f(origin);
  root.append(g, s("circle", { cx: sx.toFixed(1), cy: sy.toFixed(1), r: 6, fill: GOLD, stroke: NIGHT, "stroke-width": 3 }));
  // Escala d'1 km
  const km = f.kmPx;
  if (km > 12 && km < W / 2) {
    const x = W - 18 - km, y = H - 14;
    root.append(s("path", { d: `M${x} ${y - 5} V${y} H${x + km} V${y - 5}`, fill: "none", stroke: "#FFFFFF", "stroke-opacity": 0.8, "stroke-width": 1.5 }),
      s("text", { x: x + km / 2, y: y - 9, "text-anchor": "middle", "font-size": 11, fill: "#FFFFFF", "fill-opacity": 0.8, "font-weight": 700 }, "1 km"));
  }
  return root;
}

/** Miniatura d'una ruta (per al mur de Sortides). */
export function routeThumb(act, { hot = false } = {}) {
  const pts = decodePolyline(act.poly);
  if (pts.length < 2) return null;
  const f = fitProjection([pts], 56, 56, 5);
  return s("svg", { viewBox: "0 0 56 56", "aria-hidden": "true" },
    s("path", { d: pathD(pts, f, Math.max(1, Math.floor(pts.length / 90))), fill: "none", stroke: hot ? GOLD : "#FFFFFF", "stroke-opacity": hot ? 1 : 0.75, "stroke-width": hot ? 2 : 1.4, "stroke-linejoin": "round" }));
}

/**
 * Volta de la setmana sobre una pista: cada sortida és un tram del carril, en proporció a l'objectiu.
 * `runs` = km de cada sortida en ordre; `target` = km de l'objectiu.
 */
export function weekLap(runs, target, { label } = {}) {
  const W = 222, H = 130, LANE = 22, X = 13, Y = 13, Wd = W - 26, Hd = H - 26;
  const root = svgRoot(W, H, label);
  const ring = extra => s("rect", { x: X, y: Y, width: Wd, height: Hd, rx: Hd / 2, fill: "none", ...extra });
  root.append(ring({ stroke: "#C4D3D2", "stroke-width": LANE }));
  // Comença a la línia de sortida (a dalt a l'esquerra) i va en el sentit de les agulles.
  const total = runs.reduce((x, y) => x + y, 0), gap = 1;
  let at = 0;
  for (const km of runs) {
    const len = Math.min(km / target * 100, 100 - at);
    if (len <= 0) break;
    root.append(ring({ stroke: "#17635F", "stroke-width": LANE, pathLength: 100, "stroke-dasharray": `0 ${at} ${Math.max(len - gap, 0.3)} 100` }));
    at += len;
  }
  for (const o of [-LANE / 6, LANE / 6]) root.append(s("rect", { x: X + o, y: Y + o, width: Wd - 2 * o, height: Hd - 2 * o, rx: (Hd - 2 * o) / 2, fill: "none", stroke: "#FFFFFF", "stroke-opacity": .55, "stroke-width": 1 }));
  root.append(s("line", { x1: X + Hd / 2, y1: Y - LANE / 2 - 2, x2: X + Hd / 2, y2: Y + LANE / 2 + 2, stroke: "#E8622C", "stroke-width": 4 }),
    s("text", { x: W / 2, y: H / 2 + 10, "text-anchor": "middle", "font-size": 30, "font-weight": 900, "letter-spacing": "-1", fill: "#0F1E26" }, `${Math.round(total / target * 100)} %`));
  return root;
}

/**
 * Perfil d'altitud a tota amplada, pintat amb el color de la zona de pulsacions de cada moment i amb els quilòmetres a sota.
 * Retorna null si els streams no porten altitud.
 */
export function profileWithStripe(streams, bounds, { W = 390, H = 150, label } = {}) {
  const alt = streams && streams.altitude && streams.altitude.data;
  if (!alt || alt.length < 10) return null;
  const hr = streams.heartrate && streams.heartrate.data, dist = streams.distance && streams.distance.data;
  const km = dist && dist.length === alt.length && dist.at(-1) > 0 ? dist.at(-1) / 1000 : null;
  // Mitjanes per trams iguals: de distància si n'hi ha (l'eix són quilòmetres), si no de temps.
  const n = Math.min(alt.length, 200), bins = Array.from({ length: n }, () => ({ a: 0, h: 0, k: 0, kh: 0 }));
  const useHr = hr && hr.length === alt.length && bounds;
  alt.forEach((v, i) => {
    const b = bins[Math.min(n - 1, Math.floor((km ? dist[i] / 1000 / km : i / alt.length) * n))];
    if (Number.isFinite(v)) { b.a += v; b.k++; }
    if (useHr && hr[i] > 0) { b.h += hr[i]; b.kh++; }
  });
  let la = bins.find(b => b.k), lh = bins.find(b => b.kh);
  if (!la) return null;
  const a = bins.map(b => { if (b.k) la = b; return la.a / la.k; });
  const zone = useHr && lh ? bins.map(b => { if (b.kh) lh = b; return hrZone(Math.round(lh.h / lh.kh), bounds); }) : null;
  const lo = Math.min(...a), hi = Math.max(...a), span = Math.max(hi - lo, 20);
  const y = v => H - 24 - (v - lo) / span * (H - 52), x = i => i * W / (n - 1), pt = i => `${x(i).toFixed(1)} ${y(a[i]).toFixed(1)}`;
  const root = svgRoot(W, H + 20, label || `Perfil d'altitud, de ${Math.round(lo)} a ${Math.round(hi)} m` + (zone ? ", pintat per zones de pulsacions" : ""));
  for (let i = 0; i < n - 1;) { // un polígon per tram seguit de la mateixa zona
    let j = i + 1; while (j < n - 1 && zone && zone[j] === zone[i]) j++;
    if (!zone) j = n - 1;
    root.append(s("path", { d: `M${x(i).toFixed(1)} ${H}L${Array.from({ length: j - i + 1 }, (_, k) => pt(i + k)).join("L")}L${x(j).toFixed(1)} ${H}Z`, fill: zone ? ZONE_COLORS[zone[i]] : "#0E4744", ...(zone ? { stroke: ZONE_COLORS[zone[i]], "stroke-width": .4 } : {}) }));
    i = j;
  }
  root.append(s("path", { d: "M" + a.map((_, i) => pt(i)).join("L"), fill: "none", stroke: "#FFFFFF", "stroke-width": 2.5, "stroke-linejoin": "round" }));
  const top = a.indexOf(hi), tx = Math.max(24, Math.min(W - 24, x(top)));
  root.append(s("text", { x: tx, y: y(hi) - 9, "text-anchor": "middle", "font-size": 12, "font-weight": 800, fill: "#FFFFFF" }, `${Math.round(hi)} m`));
  if (km) {
    const step = [1, 2, 5, 10, 20].find(q => km / q <= 7) || 50;
    for (let q = step; q < km - step * .3; q += step) root.append(s("line", { x1: q / km * W, x2: q / km * W, y1: H, y2: H + 5, stroke: "#FFFFFF", "stroke-width": 1.5 }), s("text", { x: q / km * W, y: H + 16, "text-anchor": "middle", "font-size": 11, "font-weight": 700, fill: "#FFFFFF" }, `${q} km`));
  }
  return { svg: root, lo: Math.round(lo), hi: Math.round(hi) };
}

/**
 * Mapa de calor: totes les rutes a menys de `radiusKm` de l'inici més habitual, superposades en daurat tènue;
 * els camins que més repeteixes queden més intensos. null si hi ha menys de 5 rutes.
 */
export function heatMap(acts, { W = 390, H = 360, radiusKm = 12, label } = {}) {
  const routes = acts.filter(a => a.poly).map(a => decodePolyline(a.poly)).filter(p => p.length > 1);
  if (routes.length < 5) return null;
  // Inici més habitual: el de la ruta amb més inicis a menys de 500 m.
  const home = routes.map(p => p[0]).reduce((best, s0, _, all) => {
    const n = all.filter(x => kmBetween(x, s0) < 0.5).length;
    return !best || n > best.n ? { p: s0, n } : best;
  }, null).p;
  const near = routes.filter(p => kmBetween(p[0], home) <= radiusKm);
  const f = fitProjection(near, W, H, 18);
  const root = svgRoot(W, H, label || `Mapa de calor de ${near.length} rutes`);
  // Opacitat segons quantes rutes hi ha: amb poques es veu cada traçat; amb moltes, els camins repetits brillen.
  const op = Math.max(0.06, Math.min(0.5, 3 / near.length));
  const g = s("g", { fill: "none", stroke: GOLD, "stroke-opacity": op.toFixed(3), "stroke-width": 2.2, "stroke-linejoin": "round", "stroke-linecap": "round" });
  for (const p of near) g.append(s("path", { d: pathD(p, f, 2) }));
  const [hx, hy] = f(home);
  root.append(g, s("circle", { cx: hx.toFixed(1), cy: hy.toFixed(1), r: 5, fill: "#FFFFFF" }));
  return root;
}
