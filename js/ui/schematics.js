// RunTracker v2 — esquemes dels exercicis: figures de traç amb el moble que fan servir i la direcció del moviment.
// Un dibuix per moviment, i per nivell quan la posició canvia del tot (sentadilla → búlgara → pistol).

import { s } from "./maps.js";

const INK = "#0F1E26", PROP = "#17635F", MOVE = "#E8622C";
const P = pts => pts.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");

// Cada figura: segments del cos (polilínies), cap [x,y], mobles, fletxa [[x1,y1],[x2,y2], doble?].
const FIG = {
  squat: { body: [[[70, 58], [78, 37]], [[70, 58], [92, 62], [88, 90], [98, 90]], [[77, 40], [100, 44]]], head: [79, 29], arrow: [[124, 44], [124, 76], true] },
  bulgarian: { props: ["chair"], body: [[[82, 56], [83, 34]], [[82, 56], [104, 62], [106, 90], [116, 90]], [[82, 56], [70, 82], [46, 66]], [[83, 37], [86, 58]]], head: [84, 26], arrow: [[132, 44], [132, 76], true] },
  pistol: { body: [[[70, 72], [84, 46]], [[70, 72], [90, 66], [84, 90], [94, 90]], [[70, 72], [122, 70]], [[84, 49], [114, 54]]], head: [88, 38], arrow: [[140, 40], [140, 72], true] },
  bridge: { body: [[[30, 86], [72, 66]], [[72, 66], [96, 58], [104, 90]], [[32, 88], [60, 90]]], head: [22, 83], arrow: [[72, 30], [72, 54], false, true] },
  thrust: { props: ["sofa"], body: [[[40, 62], [78, 66]], [[78, 66], [102, 62], [106, 90]], [[78, 66], [98, 46], [116, 40]]], head: [32, 56], arrow: [[78, 30], [78, 54], false, true] },
  nordic: { props: ["low"], body: [[[60, 90], [34, 86]], [[60, 90], [72, 66], [88, 40]], [[86, 44], [104, 60]]], head: [92, 32], arrow: [[104, 30], [128, 70]] },
  calf: { props: ["step", "wall"], body: [[[66, 44], [66, 18]], [[66, 44], [66, 60], [64, 74], [76, 78]], [[64, 74], [58, 78]], [[66, 21], [86, 32]]], head: [66, 10], arrow: [[44, 84], [44, 60], true] },
  pushup: { body: [[[52, 64], [96, 72], [132, 86], [136, 90]], [[52, 64], [54, 90]]], head: [42, 61], arrow: [[24, 50], [24, 82], true] },
  row: { props: ["table"], body: [[[56, 58], [98, 72], [140, 88]], [[56, 58], [48, 37]]], head: [46, 57], arrow: [[78, 84], [66, 64]] },
  deadbug: { body: [[[40, 86], [86, 86]], [[86, 86], [96, 64], [116, 64]], [[86, 86], [136, 80]], [[44, 86], [44, 58]]], head: [30, 84] },
  plank: { body: [[[52, 72], [100, 76], [140, 88]], [[52, 72], [52, 90], [72, 90]]], head: [42, 70] },
  side: { body: [[[50, 70], [96, 78], [140, 90]], [[50, 70], [50, 90], [66, 90]], [[50, 70], [54, 42]]], head: [40, 64] },
  copen: { props: ["sofa"], body: [[[64, 70], [104, 72], [36, 66]], [[104, 72], [122, 90]], [[64, 70], [64, 90], [80, 90]]], head: [54, 64] },
  wallsit: { props: ["wallL"], body: [[[40, 40], [40, 66]], [[40, 66], [70, 66], [70, 90], [80, 90]], [[40, 43], [58, 54]]], head: [40, 31] },
  wallsit1: { props: ["wallL"], body: [[[40, 40], [40, 66]], [[40, 66], [70, 66], [70, 90], [80, 90]], [[40, 66], [72, 58], [96, 62]], [[40, 43], [58, 54]]], head: [40, 31] },
  calfhold: { props: ["step", "wall"], body: [[[66, 44], [66, 18]], [[66, 44], [66, 60], [64, 72], [76, 76]], [[64, 72], [60, 74]], [[66, 44], [76, 56], [72, 66]], [[66, 21], [86, 32]]], head: [66, 10] },
  soleus: { props: ["chairL", "tableR"], body: [[[44, 64], [44, 36]], [[44, 64], [80, 54], [84, 84], [94, 90]], [[44, 40], [72, 52]]], head: [44, 27], arrow: [[104, 76], [104, 58]] },
  jump: { body: [[[80, 40], [80, 18]], [[80, 40], [84, 56], [80, 76], [90, 78]], [[80, 40], [74, 58], [76, 76]], [[80, 21], [96, 6]], [[80, 21], [64, 6]]], head: [80, 10], arrow: [[116, 52], [116, 86], true] },
  lateral: { body: [[[78, 40], [76, 18]], [[78, 40], [84, 60], [80, 76], [90, 78]], [[78, 40], [66, 52], [60, 64]], [[76, 21], [96, 34]]], head: [76, 10], arrow: [[100, 86], [140, 86], true] },
  bound: { body: [[[72, 40], [80, 18]], [[72, 40], [98, 52], [112, 66]], [[72, 40], [62, 60], [44, 62]], [[79, 21], [64, 36]], [[79, 21], [98, 28]]], head: [82, 10], arrow: [[30, 86], [136, 86]] },
  balance: { body: [[[80, 46], [80, 22]], [[80, 46], [81, 66], [80, 90], [90, 90]], [[80, 46], [96, 58], [92, 74]], [[80, 26], [60, 40]], [[80, 26], [100, 40]]], head: [80, 13] },
  balancePad: { props: ["pad"], body: [[[80, 42], [80, 18]], [[80, 42], [81, 62], [80, 84], [90, 84]], [[80, 42], [96, 54], [92, 70]], [[80, 22], [60, 36]], [[80, 22], [100, 36]]], head: [80, 9] },
};

const PICK = {
  genoll: l => l === 0 ? "squat" : l <= 2 ? "bulgarian" : "pistol",
  maluc: l => l === 0 ? "bridge" : l <= 2 ? "thrust" : "nordic",
  panxell: () => "calf",
  empenta: () => "pushup",
  traccio: () => "row",
  coreFrontal: l => l === 0 || l === 2 ? "deadbug" : "plank",
  coreLateral: l => l === 0 ? "side" : "copen",
  isoGenoll: l => l === 0 ? "wallsit" : l === 1 ? "wallsit1" : "bulgarian",
  isoPanxell: l => l === 0 ? "calfhold" : "soleus",
  pliometria: l => l <= 2 ? "jump" : l === 3 ? "lateral" : "bound",
  peuTurmell: l => l <= 1 ? "balance" : "balancePad",
};

function prop(k) {
  const st = { fill: "#D6E6E3", stroke: PROP, "stroke-width": 2.5 };
  switch (k) {
    case "chair": return s("g", {}, s("rect", { x: 18, y: 64, width: 32, height: 6, ...st }), s("path", { d: "M22 70V92M46 70V92", stroke: PROP, "stroke-width": 3 }));
    case "chairL": return s("g", {}, s("rect", { x: 22, y: 64, width: 32, height: 6, ...st }), s("path", { d: "M26 70V92M50 70V92M24 64V34", stroke: PROP, "stroke-width": 3 }));
    case "sofa": return s("rect", { x: 6, y: 58, width: 34, height: 34, ...st });
    case "low": return s("rect", { x: 8, y: 74, width: 30, height: 18, ...st });
    case "step": return s("rect", { x: 60, y: 78, width: 48, height: 14, ...st });
    case "wall": return s("rect", { x: 90, y: 2, width: 6, height: 90, ...st });
    case "wallL": return s("rect", { x: 28, y: 2, width: 6, height: 90, ...st });
    case "table": return s("g", {}, s("rect", { x: 28, y: 32, width: 86, height: 6, ...st }), s("path", { d: "M34 38V92M108 38V92", stroke: PROP, "stroke-width": 3 }));
    case "tableR": return s("g", {}, s("rect", { x: 62, y: 44, width: 90, height: 6, ...st }), s("path", { d: "M146 50V92", stroke: PROP, "stroke-width": 3 }));
    case "pad": return s("ellipse", { cx: 84, cy: 88, rx: 22, ry: 4, ...st });
    default: return null;
  }
}

function arrow([[x1, y1], [x2, y2], both = false, up = false]) {
  const head = (ax, ay, bx, by) => {
    const a = Math.atan2(by - ay, bx - ax), L = 7;
    return `M${bx} ${by}L${bx - L * Math.cos(a - 0.5)} ${by - L * Math.sin(a - 0.5)}M${bx} ${by}L${bx - L * Math.cos(a + 0.5)} ${by - L * Math.sin(a + 0.5)}`;
  };
  // up: la fletxa apunta cap al primer punt (empènyer amunt).
  const [ax, ay, bx, by] = up ? [x2, y2, x1, y1] : [x1, y1, x2, y2];
  return s("path", { d: `M${ax} ${ay}L${bx} ${by}` + head(ax, ay, bx, by) + (both ? head(bx, by, ax, ay) : ""),
    stroke: MOVE, "stroke-width": 3, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" });
}

/** Clau de la figura d'un moviment i nivell (per a les proves). */
export const figureKey = (pattern, level = 0) => (PICK[pattern] || (() => null))(level);

/** SVG de l'exercici, amb una etiqueta accessible. */
export function schematic(pattern, level, label) {
  const f = FIG[figureKey(pattern, level)];
  if (!f) return null;
  return s("svg", { viewBox: "0 0 160 100", class: "schem", role: "img", "aria-label": `Esquema: ${label}` },
    s("path", { d: "M2 92H158", stroke: "#B8C6CA", "stroke-width": 2 }),
    ...(f.props || []).map(prop),
    ...f.body.map(pts => s("path", { d: P(pts), stroke: INK, "stroke-width": 5, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" })),
    s("circle", { cx: f.head[0], cy: f.head[1], r: 7, fill: INK }),
    f.arrow ? arrow(f.arrow) : null);
}
