// RunTracker v2 — traçats: descodificar el polyline de Strava i encaixar rutes en un requadre. Funcions pures.

/** Polyline codificat de Google/Strava → [[lat, lng], …]. Una cadena buida o invàlida dona []. */
export function decodePolyline(str) {
  const pts = [];
  if (typeof str !== "string" || !str) return pts;
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let res = 0, sh = 0, b;
    do {
      if (i >= str.length) return null;
      b = str.charCodeAt(i++) - 63;
      res |= (b & 0x1f) << sh; sh += 5;
    } while (b >= 0x20);
    return res & 1 ? ~(res >> 1) : res >> 1;
  };
  while (i < str.length) {
    const dLat = next(), dLng = next();
    if (dLat == null || dLng == null) break;
    lat += dLat; lng += dLng;
    pts.push([lat / 1e5, lng / 1e5]);
  }
  return pts;
}

/**
 * Projecció plana (equirectangular, prou bona per a uns quants km) que encaixa totes les rutes
 * dins de W×H amb un marge, centrades i sense deformar. Retorna una funció [lat,lng] → [x,y].
 */
export function fitProjection(routes, W, H, pad = 0) {
  const all = routes.flat();
  if (!all.length) return null;
  let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
  for (const [la, lo] of all) { if (la < la0) la0 = la; if (la > la1) la1 = la; if (lo < lo0) lo0 = lo; if (lo > lo1) lo1 = lo; }
  const kx = Math.cos((la0 + la1) / 2 * Math.PI / 180);
  const w = Math.max((lo1 - lo0) * kx, 1e-6), h = Math.max(la1 - la0, 1e-6);
  const s = Math.min((W - 2 * pad) / w, (H - 2 * pad) / h);
  const ox = (W - w * s) / 2, oy = (H - h * s) / 2;
  const f = ([la, lo]) => [ox + (lo - lo0) * kx * s, oy + (la1 - la) * s];
  f.kmPx = s / 111.32; // píxels per km, per a l'escala
  return f;
}

/** Punts → atribut d (M … L …), agafant 1 de cada `step` i sempre l'últim. */
export function pathD(pts, f, step = 1) {
  if (!pts.length) return "";
  const out = [];
  for (let k = 0; k < pts.length; k += step) out.push(f(pts[k]));
  if ((pts.length - 1) % step) out.push(f(pts[pts.length - 1]));
  return "M" + out.map(([x, y]) => `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`).join(" L");
}

/** Distància en km entre dos punts [lat, lng] (haversine). */
export function kmBetween(a, b) {
  const R = 6371, r = Math.PI / 180;
  const dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/**
 * Trams de color consecutius: `colorAt(i)` per a cada punt; retorna [{ color, pts }],
 * on cada tram comparteix el primer punt amb l'anterior perquè la línia no es talli.
 */
export function colorRuns(pts, colorAt) {
  const runs = [];
  for (let i = 1; i < pts.length; i++) {
    const c = colorAt(i);
    const last = runs[runs.length - 1];
    if (last && last.color === c) last.pts.push(pts[i]);
    else runs.push({ color: c, pts: [pts[i - 1], pts[i]] });
  }
  return runs;
}
