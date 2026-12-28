// RunTracker v2 — il·lustracions dels exercicis de força: un dibuix per a cada nivell, amb el moble que fa servir,
// el moviment de la posició inicial a la final i, en taronja, els músculs que treballen.
// El ninot surt de figure.js; aquí hi ha les postures, els mobles i l'animació.

import { s } from "./maps.js";
import { shapes, silhouette, mix, ankleFrom, LEN } from "./figure.js";

const W = 320, H = 200, G = 178; // mida del dibuix i alçada del terra
const PROP = "#8FB5B0", PROP_TOP = "#B9D3CF", PROP_DARK = "#5E8C87", INK = "#0F1E26", MOVE = "#17635F";

// ── Peces per escriure postures ──
const ball = (x, y, a = 0, o = {}) => ({ b: [x, y], a, ...o });     // peu recolzat per la punta
const ank = (x, y, a = 0, o = {}) => ({ k: [x, y], a, ...o });      // peu a l'aire o recolzat pel taló
const hand = (x, y, o = {}) => ({ h: [x, y], ...o });
const dir = deg => { const r = deg * Math.PI / 180; return [Math.cos(r), Math.sin(r)]; };
const lerp = (a, b, t) => a + (b - a) * t;
const between = (a, b) => t => mix(a, b, t);
/** Cos recte de turmells a espatlles, amb els peus a l'esquerra. `up` = graus d'inclinació cap amunt. */
const line = (k, up) => { const [c, q] = dir(-up); const L = LEN.thigh + LEN.shin + LEN.torso; return { sh: [k[0] + c * L, k[1] + q * L], hip: [k[0] + c * (L - LEN.torso), k[1] + q * (L - LEN.torso)], tr: 90 - up }; };
const flat = G - 6; // alçada del turmell amb el peu pla

// ── Postures ──
const squat = between(
  { hip: [150, 98], tr: 2, ln: ank(150, flat), lf: ank(154, flat), an: hand(160, 106), af: hand(163, 106) },
  { hip: [118, 136], tr: 40, hd: -26, ln: ank(150, flat), lf: ank(154, flat), an: hand(196, 106), af: hand(198, 104) });

const BULG_A = { hip: [146, 100], tr: 4, ln: ank(166, flat), lf: ank(98, 133, 165), an: hand(154, 93), af: hand(158, 93) };
const BULG_B = { hip: [136, 133], tr: 16, hd: -8, ln: ank(166, flat), lf: ank(98, 133, 165), an: hand(147, 125), af: hand(150, 124) };
const bulgarian = between(BULG_A, BULG_B);

const toChair = between(
  { hip: [146, 98], tr: 3, ln: ank(146, flat), lf: ank(172, 158, -10), an: hand(160, 103), af: hand(166, 101) },
  { hip: [112, 128], tr: 38, hd: -26, ln: ank(146, flat), lf: ank(184, 148, -18), an: hand(190, 98), af: hand(192, 96) });

const shrimp = between(
  { hip: [150, 99], tr: 4, ln: ank(127, 104, 150), lf: ank(150, flat), an: hand(130, 98, { s: 1 }), af: hand(196, 82) },
  { hip: [130, 141], tr: 44, hd: -30, ln: ank(111, 132, 175), lf: ank(154, flat), an: hand(113, 128, { s: 1 }), af: hand(210, 100) });

const pistol = between(
  { hip: [140, 98], tr: 2, ln: ank(140, flat), lf: ank(184, 144, -25), an: hand(158, 102), af: hand(162, 100) },
  { hip: [114, 153], tr: 42, hd: -30, ln: ank(140, flat), lf: ank(188, 155, -55), an: hand(192, 124), af: hand(194, 122) });

const bridge = between(
  { sh: [104, 167], tr: -90, hd: -6, ln: ank(186, flat), lf: ank(192, flat), an: hand(152, 174, { s: 1 }), af: hand(150, 172, { s: 1 }) },
  { sh: [104, 167], tr: -114, hd: 18, ln: ank(186, flat), lf: ank(192, flat), an: hand(152, 174, { s: 1 }), af: hand(150, 172, { s: 1 }) });

const thrust = between(
  { sh: [112, 128], tr: -44, hd: 26, ln: ank(186, flat), lf: ank(176, 118, -20), an: hand(142, 143), af: hand(146, 142) },
  { sh: [108, 126], tr: -90, hd: 34, ln: ank(186, flat), lf: ank(196, 90, -20), an: hand(142, 113, { s: -1 }), af: hand(145, 112, { s: -1 }) });

/** Curl nòrdic: tot el cos gira sobre el genoll. */
const nordic = (end, hands) => t => {
  const phi = lerp(4, end, t), [c, q] = dir(phi - 90), K = [124, 172], hip = [K[0] + c * LEN.thigh, K[1] + q * LEN.thigh];
  const sh = [hip[0] + c * LEN.torso, hip[1] + q * LEN.torso];
  const n = dir(phi), near = [sh[0] + n[0] * 20 - c * 12, sh[1] + n[1] * 20 - q * 12]; // mans davant del pit
  const h0 = hands ? mix(near, [214, 173], Math.min(1, t * 1.15)) : near;
  return { hip, tr: phi, hd: -8 * t, ln: ank(87, 170, 172, { via: K }), lf: ank(90, 169, 172, { via: [K[0] + 3, K[1]] }), an: hand(...h0), af: hand(h0[0] + 5, h0[1] - 2) };
};

/** Talons a l'esglaó. `one`: una cama; `knee`: genoll flexionat. */
const calf = (one, knee) => t => {
  const b = [158, 154], a = lerp(-24, 34, t), k = ankleFrom(b, a), hip = [k[0] + (knee ? 0 : 2), k[1] - (knee ? 70 : 74.5)];
  return { hip, tr: knee ? 7 : 2, ln: ball(...b, a), lf: one ? ank(hip[0] - 20, hip[1] + 58, 50) : ball(b[0] + 4, b[1], a),
    an: hand(191, hip[1] - 30), af: hand(191, hip[1] - 36) };
};
const calfHold = () => { const k = ankleFrom([158, G], 24), hip = [k[0] + 2, k[1] - 74]; return { hip, tr: 2, ln: ball(158, G, 24), lf: ank(hip[0] - 20, hip[1] + 58, 50), an: hand(191, hip[1] - 30), af: hand(191, hip[1] - 36) }; };

/** Flexions: els peus fan de frontissa. k: turmell, up: inclinació a dalt i a baix, h: mans, foot: angle del peu. */
const push = (k, up0, up1, h, foot) => t => {
  const l = line(k, lerp(up0, up1, t));
  return { ...l, hd: -14, ln: ank(...k, foot), lf: ank(k[0] + 3, k[1], foot), an: hand(...h, { a: 0 }), af: hand(h[0] + 5, h[1], { a: 0 }) };
};

/** Flexions arquer, vistes de dalt: el cos es desplaça cap a una mà. */
const archer = t => {
  const x = lerp(160, 137, t), foot = 26;
  return { hip: [lerp(160, 146, t), 88], tr: 180 + lerp(0, 12, t), short: .8, ln: ank(155, foot, 0, { via: [lerp(154, 146, t), 58] }), lf: ank(165, foot, 0, { via: [lerp(166, 157, t), 58] }),
    an: hand(96, 126, { via: [lerp(121, 98, t), lerp(126, 104, t)] }), af: hand(224, 126, { via: [lerp(199, 186, t), lerp(126, 125, t)] }), x };
};

/** Rem sota la taula. straight: cames estirades; one: un sol braç. */
const row = (straight, one) => {
  const arms = sh => ({ an: hand(130, 114, { a: 0 }), af: one ? hand(sh[0] + 34, sh[1] - 13, { s: 1 }) : hand(136, 114, { a: 0 }) });
  if (straight) return t => { const k = [242, 169.5], up = lerp(4, 17.5, t), [c, q] = dir(180 + up), L = LEN.thigh + LEN.shin + LEN.torso, sh = [k[0] + c * L, k[1] + q * L]; return { sh, tr: -90 + up, hd: 8, ln: ank(...k, -78), lf: ank(k[0] + 3, k[1], -78), ...arms(sh) }; };
  return t => { const sh = [126, lerp(163, 137, t)]; return { sh, tr: lerp(-92, -89, t), hd: 8, ln: ank(208, flat), lf: ank(213, flat), ...arms(sh) }; };
};

const deadbug = between(
  { sh: [104, 166], tr: -90, hd: 4, ln: ank(188, 128, -80), lf: ank(192, 128, -80), an: hand(106, 115), af: hand(111, 115) },
  { sh: [104, 166], tr: -90, hd: 4, ln: ank(217, 155, -72), lf: ank(192, 128, -80), an: hand(106, 115), af: hand(111, 115) });

const plank = elbow => () => {
  const k = [84, 161], up = elbow ? 5.2 : 7.4, l = line(k, up), E = [l.sh[0] + elbow, 174];
  return { ...l, hd: -14, ln: ank(...k, 72), lf: ank(k[0] + 3, k[1], 72), an: hand(E[0] + 24, 174, { via: E, a: 0 }), af: hand(E[0] + 28, 173, { via: [E[0] + 4, 173], a: 0 }) };
};
const hollow = () => ({ hip: [152, 168], tr: -72, bend: 5, hd: 14, ln: ank(225, 151, -30), lf: ank(227, 147, -30), an: hand(66, 138, { s: 1 }), af: hand(68, 133, { s: 1 }) });

/** Planxa lateral, vista de cara: `leg` = "side" | "short" | "long". */
const side = leg => () => {
  const up = leg === "side" ? 17 : 4, k = leg === "side" ? [250, 168] : [246, 140];
  const [c, q] = dir(180 + up), L = LEN.thigh + LEN.shin + LEN.torso, hip = [k[0] + c * (L - LEN.torso), k[1] + q * (L - LEN.torso)];
  const tr = -90 + up, sh = [k[0] + c * L, k[1] + q * L];
  const E = [sh[0] + 1, 172];
  const pose = { hip, tr, hd: 2, lf: ank(k[0] + 2, k[1] + 4, 10), ln: ank(k[0] - 1, k[1] - 7, 10), af: hand(E[0] - 23, 174, { via: E, a: 180 }), an: hand(sh[0] + 34, sh[1] - 12, { via: [sh[0] + 16, sh[1] - 34] }) };
  if (leg === "short") { pose.ln = ank(hip[0] + 72, 133, 10); pose.lf = ank(hip[0] + 62, 162, 25, { via: [hip[0] + 34, hip[1] + 21] }); }
  if (leg === "long") { pose.ln = ank(k[0], 133, 10); pose.lf = ank(k[0] - 4, 160, 20); }
  return pose;
};

const wallsit = one => () => ({ hip: [104, 135], tr: 0, ln: one ? ank(178, 130, -12) : ank(141, flat), lf: ank(one ? 141 : 145, flat), an: hand(126, 103, { via: [111, 118] }), af: hand(122, 97, { via: [114, 119] }) });
const soleus = t => { const a = 30 + 3 * t, k = ankleFrom([152, G], a); return { hip: [106, 128], tr: 5, ln: ball(152, G, a), lf: ball(156, G, a), an: hand(150, 111, { a: 0 }), af: hand(155, 111, { a: 0 }), k }; };

const balance = lift => () => { const y = -lift; return { hip: [152, 99 + y], tr: 2, ln: ank(182, 133 + y, 12), lf: ank(150, flat + y), an: hand(118, 78 + y, { s: 1 }), af: hand(200, 76 + y) }; };

/** Salt de turmell: genolls gairebé rectes. */
const hop = one => t => {
  const y = 20 * t, a = lerp(6, 48, t), k = ankleFrom([158, G - y], a), hip = [k[0] + 4, k[1] - 73.5];
  return { hip, tr: 3, ln: ball(158, G - y, a), lf: one ? ank(hip[0] - 22, hip[1] + 56, 50) : ball(162, G - y, a), an: hand(lerp(140, 172, t), hip[1] - lerp(2, 22, t)), af: hand(lerp(146, 176, t), hip[1] - lerp(4, 24, t)) };
};
const jumpSquat = between(
  { hip: [128, 124], tr: 34, hd: -20, ln: ank(150, flat), lf: ank(154, flat), an: hand(120, 116), af: hand(124, 114) },
  { hip: [152, 72], tr: 2, hd: -4, ln: ank(150, 146, 58), lf: ank(155, 145, 58), an: hand(172, -8 + 20), af: hand(177, 14) });

/** Salts laterals, de cara: d'una cama a l'altra. */
const skaterFlat = between(
  { hip: [112, 112], tr: 10, ln: ank(150, 142, 0, { via: [130, 140] }), lf: ank(100, flat, 0, { via: [98, 140] }), an: hand(156, 100, { via: [151, 76] }), af: hand(82, 84, { via: [96, 98] }) },
  { hip: [208, 112], tr: -10, ln: ank(220, flat, 0, { via: [222, 140] }), lf: ank(170, 142, 0, { via: [190, 140] }), an: hand(238, 84, { via: [224, 98] }), af: hand(164, 100, { via: [169, 76] }) });

const skater = t => { const p = skaterFlat(t), y = -16 * Math.sin(Math.PI * t), up = q => [q[0], q[1] + y]; // vola entre una cama i l'altra
  return { ...p, hip: up(p.hip), ...Object.fromEntries(["ln", "lf"].map(k => [k, { ...p[k], k: up(p[k].k), via: up(p[k].via) }])), ...Object.fromEntries(["an", "af"].map(k => [k, { ...p[k], h: up(p[k].h), via: up(p[k].via) }])) }; };

const bound = between(
  { hip: [128, 98], tr: 12, ln: ball(100, G, 44), lf: ank(152, 134, 20), an: hand(170, 72), af: hand(112, 92) },
  { hip: [172, 78], tr: 10, ln: ank(112, 112, 70), lf: ank(214, 122, -8), an: hand(212, 54), af: hand(148, 74) });

// ── Mobles ── (es dibuixen darrere del ninot; `over` al davant)
const R = (x, y, w, h, fill = PROP, rx = 0) => s("rect", { x, y, width: w, height: h, fill, rx });
const PROPS = {
  chairBack: () => [R(58, 82, 6, 58, PROP_DARK, 2), R(60, 138, 48, 7, PROP_TOP, 2), R(62, 145, 5, G - 145, PROP_DARK), R(100, 145, 5, G - 145, PROP_DARK)],
  chairSit: x => () => [R(x, 76, 6, 64, PROP_DARK, 2), R(x + 2, 138, 50, 7, PROP_TOP, 2), R(x + 5, 145, 5, G - 145, PROP_DARK), R(x + 44, 145, 5, G - 145, PROP_DARK)],
  sofa: (x, w, back = -1) => () => [back ? R(back < 0 ? x : x + w - 18, 98, 18, 70, PROP_DARK, 7) : null, R(x, 146, w, 24, PROP, 5), R(x + 3, 137, w - 6, 17, PROP_TOP, 7), R(x + 8, 170, 6, G - 170, PROP_DARK), R(x + w - 14, 170, 6, G - 170, PROP_DARK)].filter(Boolean),
  sofaLow: () => [R(18, 88, 18, 74, PROP_DARK, 7), R(18, 138, 84, 24, PROP, 5), R(22, 128, 80, 17, PROP_TOP, 7), R(26, 162, 6, G - 162, PROP_DARK), R(92, 162, 6, G - 162, PROP_DARK)],
  table: (x, w, y = 117) => () => [R(x, y, w, 8, PROP_TOP, 2), R(x + 10, y + 8, 6, G - y - 8, PROP_DARK), R(x + w - 16, y + 8, 6, G - y - 8, PROP_DARK)],
  // Taula amb les potes per separat: les de l'esquerra queden darrere de les cames.
  deskLeg: () => [R(136, 122, 6, G - 122, PROP_DARK)],
  desk: () => [R(126, 114, 126, 8, PROP_TOP, 2), R(236, 122, 6, G - 122, PROP_DARK)],
  step: () => [R(150, 154, 74, G - 154, PROP), R(150, 154, 74, 5, PROP_TOP)],
  wallR: () => [R(196, -60, 200, G + 60, PROP_TOP), R(196, -60, 4, G + 60, PROP_DARK)],
  wallL: () => [R(-80, -60, 173, G + 60, PROP_TOP), R(89, -60, 4, G + 60, PROP_DARK)],
  pad: (x, w, h) => () => [R(x, G - h, w, h, PROP_DARK, h / 2), R(x + 3, G - h, w - 6, h * .55, PROP_TOP, h / 3)],
  mat: () => [R(84, 12, 152, 168, PROP_TOP, 6), s("rect", { x: 90, y: 18, width: 140, height: 156, rx: 4, fill: "none", stroke: PROP, "stroke-width": 1.5 })],
};

// Ritmes, en segons: [anar, aguantar, tornar, esperar].
const T = { normal: [1.1, .3, 1, .5], slow: [3, .2, .9, .5], hold2: [1, 2, 1, .4], quick: [.28, .04, .26, .32], jump: [.36, .08, .34, .7], push: [.22, .8, .3, 1.4], slide: [.6, .7, .6, .7] };

const legs = ["quàdriceps", "glutis"], pushW = ["pit", "tríceps", "espatlla"], rowW = ["esquena", "bíceps"];
const TABLE_IN = PROPS.table(192, 108, 134);
/**
 * Una entrada per moviment i nivell: p = postura (t de 0 a 1), w/wf = músculs (costat proper / llunyà), props, over (al davant),
 * tempo (sense tempo = posició aguantada), tag = què cal tenir present, z = [ampliació, x que queda al centre], arrow = [des de, fins a, doble?].
 */
const ART = {
  genoll: [
    { p: squat, w: legs, tempo: T.normal, arrow: [[236, 96], [236, 138], true] },
    { p: bulgarian, w: legs, props: [PROPS.chairBack], tempo: T.normal, arrow: [[218, 92], [218, 132], true] },
    { p: bulgarian, w: legs, props: [PROPS.chairBack], tempo: T.slow, tag: "Baixa en 3 s", arrow: [[218, 92], [218, 132]] },
    { p: toChair, w: legs, props: [PROPS.chairSit(74)], tempo: T.normal, tag: "Només toca el seient", arrow: [[236, 92], [236, 132], true] },
    { p: shrimp, wf: legs, w: ["glutis"], props: [PROPS.pad(74, 52, 7)], tempo: T.normal, arrow: [[244, 96], [244, 142], true] },
    { p: pistol, w: legs, tempo: T.normal, arrow: [[240, 92], [240, 148], true] },
  ],
  maluc: [
    { z: [1.3, 150], p: bridge, w: ["glutis", "isquios"], tempo: T.normal, arrow: [[146, 134], [146, 104]] },
    { z: [1.12, 130], p: thrust, w: ["glutis", "isquios"], props: [PROPS.sofa(34, 74)], tempo: T.normal, arrow: [[236, 160], [236, 128]] },
    { z: [1.12, 130], p: thrust, w: ["glutis", "isquios"], props: [PROPS.sofa(34, 74)], tempo: T.hold2, tag: "2 s a dalt", arrow: [[236, 160], [236, 128]] },
    { z: [1.15, 130], p: nordic(64, true), w: ["isquios"], over: [PROPS.sofaLow], tempo: T.slow, tag: "Frena amb les mans", arrow: [[186, 62], [228, 98]] },
    { z: [1.15, 130], p: nordic(76, false), w: ["isquios"], over: [PROPS.sofaLow], tempo: T.slow, tag: "Sense mans", arrow: [[186, 62], [228, 98]] },
  ],
  panxell: [
    { z: [.84, 170], p: calf(false), w: ["bessó"], props: [PROPS.wallR, PROPS.step], tempo: T.normal, arrow: [[112, 160], [112, 128], true] },
    { z: [.84, 170], p: calf(true), w: ["bessó"], props: [PROPS.wallR, PROPS.step], tempo: T.normal, arrow: [[104, 160], [104, 128], true] },
    { z: [.84, 170], p: calf(true), w: ["bessó"], props: [PROPS.wallR, PROPS.step], tempo: [.7, .3, 3, .3], tag: "Baixa en 3 s", arrow: [[104, 128], [104, 160]] },
    { z: [.84, 170], p: calf(true, true), w: ["soli"], props: [PROPS.wallR, PROPS.step], tempo: [.7, .3, 3, .3], tag: "Genoll flexionat", arrow: [[104, 128], [104, 160]] },
  ],
  empenta: [
    { z: [1.12, 172], p: push([84, 161], 39, 27, [204, 129], 58), w: pushW, props: [TABLE_IN], tempo: T.normal, arrow: [[122, 72], [134, 94], true] },
    { z: [1.3, 158], p: push([78, 161], 20.5, 3, [190, 174], 72), w: pushW, tempo: T.normal, arrow: [[242, 126], [242, 162], true] },
    { z: [1.3, 158], p: push([78, 161], 20.5, 3, [190, 174], 72), w: pushW, tempo: T.slow, tag: "Baixa en 3 s", arrow: [[242, 126], [242, 162]] },
    { z: [1.14, 152], p: push([84, 127], 1.5, -12.5, [204, 174], 80), w: pushW, props: [PROPS.chairSit(44)], tempo: T.normal, arrow: [[250, 126], [250, 162], true] },
    { p: archer, w: ["tríceps", "espatlla"], props: [PROPS.mat], top: true, front: true, back: true, tempo: T.normal, tag: "Vist de dalt", arrow: [[184, 186], [136, 186], true] },
  ],
  traccio: [
    { z: [1.2, 165], p: row(false), w: rowW, props: [PROPS.table(124, 128)], tempo: T.normal, arrow: [[72, 164], [72, 134], true] },
    { z: [1.2, 165], p: row(true), w: rowW, props: [PROPS.table(124, 128)], tempo: T.normal, arrow: [[66, 164], [66, 134], true] },
    { z: [1.2, 165], p: row(true), w: rowW, props: [PROPS.table(124, 128)], tempo: T.hold2, tag: "2 s a dalt", arrow: [[66, 164], [66, 134], true] },
    { z: [1.2, 165], p: row(true, true), w: rowW, props: [PROPS.table(124, 128)], tempo: T.normal, tag: "Un sol braç", arrow: [[66, 164], [66, 134], true] },
  ],
  coreFrontal: [
    { z: [1.3, 160], p: deadbug, w: ["abdominals"], tempo: [1.6, 2.4, 1.4, .5], tag: "Lumbar a terra", arrow: [[222, 116], [244, 138]] },
    { z: [1.35, 158], p: plank(0), w: ["abdominals", "lumbars"], tag: "Aguanta" },
    { z: [1.3, 145], p: hollow, w: ["abdominals"], tag: "Aguanta" },
    { z: [1.35, 158], p: plank(14), w: ["abdominals", "lumbars"], tag: "Colzes endavant" },
  ],
  coreLateral: [
    { z: [1.25, 178], p: side("side"), w: ["oblics"], front: true, tag: "Aguanta" },
    { z: [1.12, 188], p: side("short"), w: ["oblics", "adductors"], front: true, props: [PROPS.sofa(196, 100, 1)], tag: "Genoll al sofà" },
    { z: [1.08, 188], p: side("long"), w: ["oblics", "adductors"], front: true, props: [PROPS.sofa(228, 80, 1)], tag: "Peu al sofà" },
  ],
  isoGenoll: [
    { z: [1.1, 130], p: wallsit(false), w: ["quàdriceps"], wf: ["quàdriceps"], props: [PROPS.wallL], tag: "Aguanta" },
    { z: [1.1, 130], p: wallsit(true), w: ["quàdriceps"], wf: ["quàdriceps"], props: [PROPS.wallL], tag: "Aguanta" },
    { p: () => BULG_B, w: legs, props: [PROPS.chairBack], tag: "Aguanta a baix" },
  ],
  isoPanxell: [
    { z: [.95, 160], p: calfHold, w: ["bessó", "soli"], props: [PROPS.wallR], tag: "A mitja alçada" },
    { z: [1.05, 160], p: soleus, w: ["soli"], props: [PROPS.chairSit(70), PROPS.deskLeg], over: [PROPS.desk], tag: "Empeny i aguanta", arrow: [[184, 160], [184, 130]] },
    { z: [1.05, 160], p: soleus, w: ["soli"], props: [PROPS.chairSit(70), PROPS.deskLeg], over: [PROPS.desk], tempo: T.push, tag: "1 s a tope, 5 s de pausa", arrow: [[184, 160], [184, 130]] },
  ],
  peuTurmell: [
    { z: [.95, 160], p: balance(0), wf: ["turmell", "soli"], bare: true, tag: "Descalç" },
    { z: [.95, 160], p: balance(0), wf: ["turmell", "soli"], bare: true, eyes: "closed", tag: "Ulls tancats" },
    { z: [.95, 160], p: balance(9), wf: ["turmell", "soli"], bare: true, props: [PROPS.pad(126, 60, 10)], tag: "Sobre un coixí" },
    { z: [.95, 160], p: balance(9), wf: ["turmell", "soli"], bare: true, eyes: "closed", props: [PROPS.pad(126, 60, 10)], tag: "Coixí i ulls tancats" },
  ],
  pliometria: [
    { z: [.88, 160], p: hop(false), w: ["bessó"], tempo: T.quick, arrow: [[216, 172], [216, 142], true] },
    { z: [.84, 160], p: jumpSquat, w: [...legs, "bessó"], tempo: T.jump, arrow: [[222, 160], [222, 104]] },
    { z: [.88, 160], p: hop(true), w: ["bessó"], tempo: T.quick, tag: "Una cama", arrow: [[216, 172], [216, 142], true] },
    { z: [1, 160], p: skater, w: ["quàdriceps", "adductors"], wf: ["quàdriceps", "adductors"], front: true, tempo: T.slide, arrow: [[132, 164], [188, 164], true] },
    { z: [.95, 160], p: bound, w: ["glutis", "bessó"], wf: ["quàdriceps"], tempo: T.slide, arrow: [[128, 172], [208, 172]] },
  ],
};

const artOf = (pattern, level = 0) => { const L = ART[pattern]; return L ? L[Math.max(0, Math.min(L.length - 1, level))] : null; };
/** Quants dibuixos té un moviment (n'hi ha d'haver un per nivell). */
export const artLevels = pattern => (ART[pattern] || []).length;
/** Formes del dibuix a l'instant t (0 = inici, 1 = final), per a les proves. */
export const artShapes = (pattern, level, t) => { const a = artOf(pattern, level); return a && shapes(a.p(t), optsOf(a)); };

const optsOf = a => ({ work: a.w, workFar: a.wf, bare: a.bare, eyes: a.eyes, front: a.front, back: a.back });

function arrow([[x1, y1], [x2, y2], both = false]) {
  const head = (ax, ay, bx, by) => {
    const a = Math.atan2(by - ay, bx - ax), L = 9, q = o => `${(bx - L * Math.cos(a + o)).toFixed(1)} ${(by - L * Math.sin(a + o)).toFixed(1)}`;
    return `M${q(-.6)}L${bx} ${by}L${q(.6)}`;
  };
  return s("path", { d: `M${x1} ${y1}L${x2} ${y2}` + head(x1, y1, x2, y2) + (both ? head(x2, y2, x1, y1) : ""), class: "schem-arrow", stroke: MOVE, "stroke-width": 3.5, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" });
}

const ease = x => x < .5 ? 2 * x * x : 1 - (2 - 2 * x) ** 2 / 2;
/** On és el moviment (0–1) al cap de `sec` segons, segons el ritme. */
export function phase(sec, [go, hold, back, wait]) {
  let x = sec % (go + hold + back + wait);
  if (x < go) return ease(x / go);
  if ((x -= go) < hold) return 1;
  if ((x -= hold) < back) return 1 - ease(x / back);
  return 0;
}

/**
 * Mou el dibuix mentre es veu. Amb «reduir moviment» o sense suport es queda a la posició final, amb l'ombra de la inicial.
 * Un toc el para o el torna a engegar.
 */
function animate(svg, paint, tempo) {
  const win = svg.ownerDocument.defaultView;
  if (!win || !win.IntersectionObserver || !win.matchMedia || win.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let raf = 0, t0 = 0, seen = false, paused = false;
  const tick = now => {
    raf = 0;
    if (!svg.isConnected) { io.disconnect(); return; }
    t0 ||= now - tempo[0] * 1000; // comença a la posició que ja es veia
    paint(phase((now - t0) / 1000, tempo));
    raf = win.requestAnimationFrame(tick);
  };
  const sync = () => { if (seen && !paused) raf ||= win.requestAnimationFrame(tick); else { win.cancelAnimationFrame(raf); raf = 0; } };
  const io = new win.IntersectionObserver(es => { seen = es.at(-1).isIntersecting; if (!svg.isConnected) { win.cancelAnimationFrame(raf); raf = 0; io.disconnect(); return; } sync(); });
  io.observe(svg);
  svg.addEventListener("click", () => { paused = !paused; if (paused) { paint(1); t0 = 0; } sync(); });
}

/** SVG de l'exercici, amb una etiqueta accessible. */
export function schematic(pattern, level, label) {
  const a = artOf(pattern, level);
  if (!a) return null;
  const o = optsOf(a), nodes = shapes(a.p(1), o).map(x => s("path", { d: x.d, fill: x.fill, transform: x.t, stroke: x.stroke, "stroke-width": x.sw }));
  const paint = t => shapes(a.p(t), o).forEach((x, i) => { nodes[i].setAttribute("d", x.d); if (x.t) nodes[i].setAttribute("transform", x.t); });
  const ghost = a.tempo ? s("g", { class: "schem-ghost", opacity: .13 }, ...silhouette(a.p(0), o).filter(x => x.fill !== "none").map(x => s("path", { d: x.d, fill: INK, transform: x.t }))) : null;
  const [k, cx] = a.z || [1, W / 2], tagW = a.tag ? a.tag.length * 6.7 + 18 : 0;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "schem", role: "img", "aria-label": `Il·lustració: ${label}` + (a.tag ? `. ${a.tag}` : "") },
    s("rect", { width: W, height: H, fill: "#E4EFED" }),
    a.top ? null : s("rect", { y: G, width: W, height: H - G, fill: "#C9DCD8" }),
    s("g", { transform: `translate(${W / 2} ${G}) scale(${k}) translate(${-cx} ${-G})` },
      ...(a.props || []).flatMap(f => f()), ghost, ...nodes, ...(a.over || []).flatMap(f => f()), a.arrow ? arrow(a.arrow) : null),
    a.tag ? s("g", { class: "schem-tag" }, s("rect", { x: 0, y: 0, width: tagW, height: 24, fill: INK }), s("text", { x: 9, y: 16.5, fill: "#fff", "font-size": 12.5, "font-weight": 800 }, a.tag)) : null);
  if (a.tempo) animate(svg, paint, a.tempo);
  return svg;
}
