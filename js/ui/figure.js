// RunTracker v2 — el ninot dels exercicis: un esquelet amb mides fixes que es vesteix amb formes plenes.
// Cada postura diu on són el maluc (o l'espatlla), l'angle del tronc, els peus i les mans; colzes i genolls surten
// de la geometria, així cap braç ni cama canvia de llargada quan el dibuix es mou.
// Només calcula formes: retorna una llista de camins SVG sempre en el mateix ordre (per poder-los animar).
//
// Coordenades: x cap a la dreta, y cap avall. Dret, el ninot mira cap a la dreta. Angles en graus:
// tronc 0 = dret, 90 = de bocaterrosa amb el cap a la dreta, −90 = panxa amunt amb el cap a l'esquerra.

export const LEN = { torso: 42, neck: 48, thigh: 38, shin: 37, upper: 27, fore: 25 };
const C = {
  skin: "#E2AC86", skinFar: "#C08A66", shirt: "#F5B53B", shirtFar: "#CF9320", sleeve: "#EBA428",
  shorts: "#17323F", shortsFar: "#0C2029", shoe: "#17635F", shoeFar: "#0E4744", sole: "#FFFFFF", hair: "#2B1D16", work: "#E2461B",
};

const RAD = Math.PI / 180;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = v => Math.hypot(v[0], v[1]);
const unit = v => { const l = len(v) || 1; return [v[0] / l, v[1] / l]; };
const rot = ([x, y], deg) => { const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD); return [x * c - y * s, x * s + y * c]; };
const f1 = n => (Math.round(n * 10) / 10).toString();
const at = p => `${f1(p[0])} ${f1(p[1])}`;

/** Barreja dues postures (números, llistes i objectes amb la mateixa forma). */
export function mix(a, b, t) {
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * t;
  if (Array.isArray(a) && Array.isArray(b)) return a.map((v, i) => mix(v, b[i], t));
  if (a && b && typeof a === "object" && typeof b === "object") return Object.fromEntries(Object.keys(a).map(k => [k, mix(a[k], b[k], t)]));
  return a;
}

/** Turmell a partir del punt de suport (la part davantera del peu) i la inclinació: positiu = taló amunt. */
export const ankleFrom = (ball, deg) => add(ball, rot([-15.5, -5.6], deg));

/** Articulació del mig d'una extremitat de dos trams. `side` = 1 doblega cap endavant (genoll), −1 cap enrere (colze). */
function joint(a, b, l1, l2, side) {
  const v = sub(b, a), d = Math.min(len(v), l1 + l2 - 0.01) || 0.01, u = unit(v);
  const x = (d * d + l1 * l1 - l2 * l2) / (2 * d), y = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const n = [u[1], -u[0]];
  return { mid: add(add(a, u, x), n, y * side), end: add(a, u, d) };
}

/** Corba tancada que passa suaument per tots els punts. */
function blob(pts) {
  const n = pts.length, P = i => pts[(i + n) % n];
  let d = "M" + at(pts[0]);
  for (let i = 0; i < n; i++) d += `C${at(add(P(i), sub(P(i + 1), P(i - 1)), 1 / 6))} ${at(add(P(i + 1), sub(P(i + 2), P(i)), -1 / 6))} ${at(P(i + 1))}`;
  return d + "Z";
}
const disc = (c, rx, ry = rx, deg = 0) => { const v = rot([rx, 0], deg); return `M${at(sub(c, v))}A${f1(rx)} ${f1(ry)} ${f1(deg)} 1 0 ${at(add(c, v))}A${f1(rx)} ${f1(ry)} ${f1(deg)} 1 0 ${at(sub(c, v))}Z`; };

/** Gruix d'un perfil [[t, davant, darrere], …] al punt t. */
function widths(prof, t) {
  let i = 0; while (i < prof.length - 2 && t > prof[i + 1][0]) i++;
  const [t0, a0, b0] = prof[i], [t1, a1, b1] = prof[i + 1], k = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
  return [a0 + (a1 - a0) * k, b0 + (b1 - b0) * k];
}
/** Eix d'una part: punt i vector «davant» a cada t. `bend` corba l'eix (columna). */
function axis(a, b, bend = 0) {
  const v = sub(b, a), u = unit(v), n = [u[1], -u[0]];
  return t => {
    const p = add(add(a, v, t), n, 4 * bend * t * (1 - t)), tan = unit(add(v, n, 4 * bend * (1 - 2 * t)));
    return { p, n: [tan[1], -tan[0]], u: tan };
  };
}
/** Forma plena d'una part entre t0 i t1; `flat` talla recte el final (màniga, camal). */
function tube(ax, prof, t0 = 0, t1 = 1, { grow = 0, flat = false, steps = 7, cap = .42 } = {}) {
  const A = [], B = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + (t1 - t0) * i / steps, { p, n } = ax(t), [f, b] = widths(prof, t);
    A.push(add(p, n, f + grow)); B.push(add(p, n, -(b + grow)));
  }
  const s = ax(t0), e = ax(t1), ws = widths(prof, t0), we = widths(prof, t1);
  const cap0 = add(s.p, s.u, -(ws[0] + ws[1]) * cap);
  if (!flat) return blob([cap0, ...A, add(e.p, e.u, (we[0] + we[1]) * 0.42), ...B.reverse()]);
  const line = pts => { let d = ""; for (let i = 0; i < pts.length - 1; i++) { const q = j => pts[Math.max(0, Math.min(pts.length - 1, j))]; d += `C${at(add(q(i), sub(q(i + 1), q(i - 1)), 1 / 6))} ${at(add(q(i + 1), sub(q(i + 2), q(i)), -1 / 6))} ${at(q(i + 1))}`; } return d; };
  return `M${at(A[0])}${line(A)}L${at(B.at(-1))}${line(B.reverse())}Q${at(cap0)} ${at(A[0])}Z`;
}
/** Múscul: una fulla dins d'una part, entre t0 i t1, del costat `k0` al `k1` (1 = vora de davant, −1 = vora de darrere). */
function leaf(ax, prof, t0, t1, k0, k1) {
  const A = [], B = [], N = 6;
  for (let i = 0; i <= N; i++) {
    const s = i / N, t = t0 + (t1 - t0) * s, { p, n } = ax(t), [f, b] = widths(prof, t), o = k => (k > 0 ? f : b) * k;
    const mid = (o(k0) + o(k1)) / 2, half = Math.abs(o(k1) - o(k0)) / 2 * Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * s)), 0.6);
    A.push(add(p, n, mid + half)); B.push(add(p, n, mid - half));
  }
  return blob([...A, ...B.reverse()]);
}

const THIGH = [[0, 9.6, 9.6], [.25, 10.3, 9.4], [.6, 8.6, 8], [.88, 6.6, 6], [1, 6.2, 5.6]];
const SHIN = [[0, 6, 5.4], [.14, 5.4, 6.6], [.34, 4.7, 8], [.6, 4.1, 5.6], [.84, 3.4, 3.5], [1, 3.5, 3.9]];
const UPPER = [[0, 6.6, 6.6], [.3, 6.1, 6], [.7, 5, 5.1], [1, 4.4, 4.4]];
const FORE = [[0, 4.4, 4.4], [.25, 4.9, 4.6], [.7, 3.4, 3.4], [1, 2.8, 2.8]];
// El tronc va del maluc al coll: cap amunt, el «davant» de l'eix és l'esquena; per això les columnes van girades.
const TORSO = [[0, 10.5, 9], [.2, 9.2, 8.8], [.42, 8, 8.8], [.7, 9.6, 11.4], [.88, 8.6, 9.6], [1, 4.6, 4.6]];
const TORSO_FRONT = [[0, 13.5, 13.5], [.2, 12.4, 12.4], [.42, 11.8, 11.8], [.72, 15.6, 15.6], [.88, 16.6, 16.6], [1, 6, 6]];

const HEAD = "M-6 -8C-2 -12 6 -11 8 -5L8.2 -2L10.8 1.8L8.7 3L8.8 6C8.6 9.5 5 11 1.5 10.2C-2 9 -5 6 -7 3C-9 -1 -9 -5 -6 -8Z";
const HAIR = "M8.7 -5.3C8.6 -12.6 -2 -14.2 -7.6 -9.2C-11 -5 -10 1 -7.5 4.7L-4.6 3.6L-3.7 -1L-1.2 -1.5L0.3 -5C3 -5.2 6 -4.7 8.7 -5.3Z";
const SHOE = "M-6 -3.5C-7.8 0 -8.3 3 -7.5 5.2L17 5.2C18.2 3.4 16.8 2 14.5 1.4C10.5 0.5 7 -1.5 4.2 -4.5Z";
const SOLE = "M-7.7 4.5H17.3C17.4 6 16.6 6.7 15 6.7H-6C-7.3 6.7 -7.9 5.8 -7.7 4.5Z";
const FOOT = "M-4 -4C-5.5 0 -8 3 -6.5 6.2C-3 6.9 0 5 4 5.3C8 6.3 13 6.7 16.5 6.2C18.2 5.4 17.8 3.6 15.8 2.9C10.5 1.8 7 -0.5 4 -4Z";

/**
 * Formes d'una postura.
 * pose: { hip:[x,y] | sh:[x,y], tr:graus, bend?, hd?:graus del cap respecte al tronc,
 *         ln/lf: cama propera/llunyana, an/af: braç proper/llunyà }
 * cama: { k:[x,y] turmell | b:[x,y] punta de suport, a:graus del peu, via?:[x,y] genoll fix, s?:1|−1 }
 * braç: { h:[x,y] canell, via?:[x,y] colze fix, s?:1|−1, a?:graus de la mà }
 * opts: { work:[músculs a la part propera i el tronc], workFar:[…], bare, eyes:"closed", front }
 */
export function shapes(pose, opts = {}) {
  const out = [], put = (d, fill, extra) => out.push({ d, fill, ...extra });
  const work = new Set(opts.work || []), workFar = new Set(opts.workFar || []), front = !!opts.front;
  const u = rot([0, -1], pose.tr), fw = rot([1, 0], pose.tr); // amunt i endavant del tronc
  const hip = pose.hip || add(pose.sh, u, -LEN.torso);
  const short = pose.short ?? 1;                              // tronc escurçat (vist de dalt)
  const neck = add(hip, u, LEN.neck * short);
  const spine = axis(hip, neck, pose.bend || 0), TP = front ? TORSO_FRONT : TORSO;
  const shoulder = pose.sh && !pose.bend ? pose.sh : spine(LEN.torso / LEN.neck).p;
  const wide = front ? { sh: 14, hip: 6.8 } : { sh: 0, hip: 0 };

  const leg = (L, far) => {
    const m = far ? workFar : work, skin = far ? C.skinFar : C.skin;
    const a = add(hip, fw, far ? -wide.hip : wide.hip);
    const target = L.b ? ankleFrom(L.b, L.a) : L.k;
    const j = L.via ? { mid: L.via, end: target } : joint(a, target, LEN.thigh, LEN.shin, L.s ?? 1);
    const th = axis(a, j.mid), sh = axis(j.mid, j.end);
    put(tube(sh, SHIN), skin);
    if (front) put(disc(add(j.end, sh(1).u, 2.5), 5.4, 7, Math.atan2(sh(1).u[1], sh(1).u[0]) / RAD - 90), opts.bare ? skin : far ? C.shoeFar : C.shoe);
    if (m.has("bessó")) put(leaf(sh, SHIN, .04, .58, front ? -.8 : -.1, front ? .8 : -.96), C.work);
    if (m.has("soli")) put(leaf(sh, SHIN, .28, .98, -.05, -.96), C.work);
    put(tube(th, THIGH, .4), skin);
    if (m.has("quàdriceps")) put(leaf(th, THIGH, .3, .96, -.05, .94), C.work);
    if (m.has("isquios")) put(leaf(th, THIGH, .3, .98, .05, -.94), C.work);
    if (m.has("adductors")) put(leaf(th, THIGH, .3, .95, far ? .9 : -.9, far ? -.1 : .1), C.work);
    put(tube(th, THIGH, 0, .46, { grow: 1.1, flat: true }), far ? C.shortsFar : C.shorts);
    if (m.has("glutis") && !front) put(disc(add(add(hip, fw, -5), u, -1.5), 7.6, 8.6, pose.tr), C.work);
    if (!front) {
      const T = `translate(${at(j.end)}) rotate(${f1(L.a || 0)})`;
      if (opts.bare) put(FOOT, skin, { t: T });
      else { put(SOLE, C.sole, { t: T }); put(SHOE, far ? C.shoeFar : C.shoe, { t: T }); }
      if (m.has("turmell")) put(disc(j.end, 5.2, 4.6), C.work);
    }
  };
  const arm = (A, far) => {
    const m = far ? workFar : work, skin = far ? C.skinFar : C.skin;
    const a = add(shoulder, fw, far ? -wide.sh : wide.sh);
    const j = A.via ? { mid: A.via, end: A.h } : joint(a, A.h, LEN.upper, LEN.fore, A.s ?? -1);
    const up = axis(a, j.mid), fo = axis(j.mid, j.end), dir = A.a == null ? unit(sub(j.end, j.mid)) : rot([1, 0], A.a);
    const hand = () => put(disc(add(j.end, dir, 3.4), 5.2, 3.3, Math.atan2(dir[1], dir[0]) / RAD), skin);
    hand();
    put(tube(up, UPPER, .42), skin);
    if (m.has("tríceps")) put(leaf(up, UPPER, .2, .95, .1, -.95), C.work);
    if (m.has("bíceps")) put(leaf(up, UPPER, .2, .95, -.1, .95), C.work);
    put(tube(fo, FORE), skin);
    put(tube(up, UPPER, 0, .5, { grow: 1, flat: true }), far ? C.shirtFar : front ? C.shirt : C.sleeve);
    if (m.has("espatlla")) put(disc(add(a, unit(sub(j.mid, a)), 3), 4.8, 5.2), C.work);
  };
  const body = () => {
    put(tube(axis(add(neck, u, -3), add(neck, u, 8)), [[0, 4.6, 4.8], [1, 4.2, 4.2]], 0, 1, { steps: 2 }), C.skin);
    if (!front) put(disc(add(add(hip, fw, -3.6), u, -1), 9.6, 10, pose.tr), C.shorts);
    put(tube(spine, TP, 0, .2), C.shorts);
    put(tube(spine, TP, .2, .97, { grow: .5, cap: front ? .08 : .42 }), C.shirt);
    if (work.has("abdominals")) put(leaf(spine, TP, .2, .66, front ? .62 : -.2, front ? -.62 : -.95), C.work);
    if (work.has("lumbars")) put(leaf(spine, TP, .16, .5, .35, .95), C.work);
    if (work.has("esquena")) put(leaf(spine, TP, .4, .9, front ? .85 : .05, front ? -.85 : .95), C.work);
    if (work.has("pit")) put(leaf(spine, TP, .58, .9, -.2, -.96), C.work);
    if (work.has("oblics")) put(leaf(spine, TP, .14, .66, -.15, -.95), C.work);
    const hd = pose.tr + (pose.hd || 0), hu = rot([0, -1], hd), hf = rot([1, 0], hd);
    const c = add(add(neck, hu, front ? 15 : 14.5), hf, front ? 0 : 2.2), T = `translate(${at(c)}) rotate(${f1(hd)})`;
    if (front) {
      put(disc([0, 0], 8.4, 10.6), opts.back ? C.hair : C.skin, { t: T });
      if (!opts.back) {
        put("M-9 -1C-10.5 -14.5 10.5 -14.5 9 -1C7.5 -5 5 -6.3 0 -6.3C-5 -6.3 -7.5 -5 -9 -1Z", C.hair, { t: T });
        put("M-4.2 .5a1 1.2 0 1 0 .01 0ZM4.2 .5a1 1.2 0 1 0 .01 0Z", C.hair, { t: T });
      }
    } else {
      put(HEAD, C.skin, { t: T });
      put(HAIR, C.hair, { t: T });
      put(disc([-1.9, 1.6], 1.9, 2.6), C.skinFar, { t: T });
      if (opts.eyes === "closed") put("M4 -1.2q1.7 1.7 3.5 .2", "none", { t: T, stroke: C.hair, sw: 1.3 });
      else put(disc([5.9, -1.2], .95, 1.2), C.hair, { t: T });
    }
  };
  arm(pose.af, true);
  leg(pose.lf, true);
  if (opts.nearLegBehind) leg(pose.ln, false);
  body();
  if (!opts.nearLegBehind) leg(pose.ln, false);
  arm(pose.an, false);
  return out;
}

/** Silueta d'una postura (per a l'ombra de la posició inicial): les mateixes formes, sense detalls. */
export const silhouette = (pose, opts = {}) => shapes(pose, { ...opts, work: [], workFar: [] });
