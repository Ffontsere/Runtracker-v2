// RunTracker v2 — gràfics SVG petits, sense llibreries.
// Un sol eix per gràfic, línies de 2 px, graella discreta, cursor vertical amb etiqueta (línies)
// i etiqueta per barra (barres). Els textos van amb textContent, mai com a HTML.

const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v); return el; };
const d = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };

/** Valors "rodons" per a l'eix. */
function ticks(lo, hi, n = 4) {
  const span = hi - lo || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(st => span / st <= n) || 10 * mag;
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const MONTHS = ["gen.", "febr.", "març", "abr.", "maig", "juny", "jul.", "ag.", "set.", "oct.", "nov.", "des."];
let uid = 0;
const label = (svg, x, y, cls, anchor, text) => { const tx = s("text", { x, y, class: cls, "text-anchor": anchor }); tx.textContent = text; svg.append(tx); };

/** Etiquetes de l'eix de dates: el nom de cada mes on comença, o la primera, la del mig i l'última si el període és curt. */
function dateAxis(svg, labels, X, H, fx, fromX = 0) {
  const n = labels.length;
  let marks = labels.map((l, i) => ({ l, i })).filter(({ l, i }) => /^\d{4}-\d{2}-\d{2}$/.test(l) && i && l.slice(0, 7) !== labels[i - 1].slice(0, 7));
  if (marks.length < 3) { for (const i of [...new Set([0, Math.floor((n - 1) / 2), n - 1])]) label(svg, X(i), H - 6, "chart-axis", i === 0 ? "start" : i === n - 1 ? "end" : "middle", fx(labels[i])); return; }
  const every = Math.ceil(marks.length / 7);
  marks = marks.filter((_, k) => k % every === 0);
  for (const { l, i } of marks) {
    const x = Math.max(X(i), fromX), name = MONTHS[+l.slice(5, 7) - 1];
    svg.append(s("line", { x1: x, x2: x, y1: H - 24, y2: H - 19, class: "chart-tick" }));
    label(svg, Math.min(x, 334 - name.length * 5), H - 6, "chart-axis", "start", name);
  }
}

function frame(root, { height, label }) {
  const W = 340, H = height, pad = { l: 32, r: 10, t: 16, b: 24 };
  const wrap = d("div", "chart-wrap");
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart-svg", role: "img", "aria-label": label });
  const tip = d("div", "chart-tip"); tip.hidden = true;
  wrap.append(svg, tip);
  root.append(wrap);
  return { W, H, pad, svg, tip, wrap };
}

/**
 * Gràfic de línies.
 * @param {HTMLElement} root
 * @param {{labels:string[], series:{key:string,name:string,cls:string,values:(number|null)[],dashFrom?:number,dots?:boolean,area?:boolean,join?:boolean,endLabel?:boolean}[],
 *          yFmt?:(v:number)=>string, xFmt?:(l:string)=>string, zero?:boolean, height?:number, label:string, band?:[number,number],
 *          spans?:[number,number][], legend?:boolean, signed?:boolean, bad?:number}} o  spans: trams de dies marcats, per índex;
 *          signed: verd per sobre de zero i taronja per sota; bad: 1|−1, cap on un punt fora de la banda és dolent;
 *          area: omple sota la línia; join: uneix els punts encara que hi hagi dies buits
 */
export function lineChart(root, o) {
  const { W, H, pad, svg, tip, wrap } = frame(root, { height: o.height || 200, label: o.label });
  const all = o.series.flatMap(x => x.values).filter(v => v != null);
  if (!all.length) { wrap.remove(); return; }
  let lo = Math.min(...all), hi = Math.max(...all);
  if (o.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (o.band) { lo = Math.min(lo, o.band[0]); hi = Math.max(hi, o.band[1]); }
  const m = (hi - lo) * 0.08 || 1; lo -= m; hi += m;
  const n = o.labels.length;
  const X = i => pad.l + (n === 1 ? 0 : i / (n - 1)) * (W - pad.l - pad.r);
  const Y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const fy = o.yFmt || (v => String(Math.round(v)));
  const fx = o.xFmt || (l => l);
  // banda (p. ex. zona òptima del TSB)
  if (o.band) svg.append(s("rect", { x: pad.l, y: Y(o.band[1]), width: W - pad.l - pad.r, height: Y(o.band[0]) - Y(o.band[1]), class: "chart-band" }));
  const half = n > 1 ? (W - pad.l - pad.r) / (n - 1) / 2 : 4;
  for (const [a, b] of o.spans || []) {
    const x1 = Math.max(pad.l, X(a) - half), x2 = Math.min(W - pad.r, X(b) + half);
    svg.append(s("rect", { x: x1, y: pad.t, width: x2 - x1, height: H - pad.t - pad.b, class: "chart-span" }), s("rect", { x: x1, y: H - pad.b, width: x2 - x1, height: 3, class: "chart-span-key" }));
  }
  // de l'últim dia real endavant és projecció
  const cut = o.series.map(x => x.dashFrom).find(x => x != null);
  if (cut != null && cut < n - 1) {
    svg.append(s("rect", { x: X(cut), y: pad.t, width: W - pad.r - X(cut), height: H - pad.t - pad.b, class: "chart-future" }), s("line", { x1: X(cut), x2: X(cut), y1: pad.t - 4, y2: H - pad.b, class: "chart-today" }));
    label(svg, X(cut), pad.t - 7, "chart-now", "middle", "Avui");
  }
  for (const t of ticks(lo, hi)) {
    svg.append(s("line", { x1: pad.l, x2: W - pad.r, y1: Y(t), y2: Y(t), class: t === 0 && o.zero ? "chart-zero" : "chart-grid" }));
    const tx = s("text", { x: pad.l - 5, y: Y(t) + 3, class: "chart-axis", "text-anchor": "end" }); tx.textContent = fy(t); svg.append(tx);
  }
  dateAxis(svg, o.labels, X, H, fx);
  for (const se of o.series) {
    if (se.dots) { se.values.forEach((v, i) => { if (v == null) return;
      const out = o.band && o.bad && (o.bad > 0 ? v > o.band[1] : v < o.band[0]);
      svg.append(s("circle", { cx: X(i).toFixed(1), cy: Y(v).toFixed(1), r: out ? 2.6 : n > 200 ? 1.4 : 1.9, class: "chart-night" + (out ? " out" : "") })); }); continue; }
    if (se.area || o.signed) {
      const solid = se.dashFrom ?? n - 1, id = "ch" + (++uid), y0 = o.signed ? Y(0) : H - pad.b;
      const pts = se.values.slice(0, solid + 1).map((v, i) => v == null ? null : `${X(i).toFixed(1)} ${Y(v).toFixed(1)}`), first = pts.findIndex(p => p), last = pts.findLastIndex(p => p);
      const area = `M${X(first).toFixed(1)} ${y0}L${pts.filter(Boolean).join("L")}L${X(last).toFixed(1)} ${y0}Z`;
      if (o.signed) for (const [k, y, hh, cls] of [["p", 0, y0, "pos"], ["n", y0, H - y0, "neg"]]) {
        const cp = s("clipPath", { id: id + k }); cp.append(s("rect", { x: 0, y, width: W, height: Math.max(0, hh) }));
        svg.append(cp, s("path", { d: area, class: "chart-area " + cls, "clip-path": `url(#${id}${k})` }));
      } else {
        const g = s("linearGradient", { id, x1: 0, x2: 0, y1: 0, y2: 1 });
        g.append(s("stop", { offset: 0, class: "stop " + se.cls, "stop-opacity": .32 }), s("stop", { offset: 1, class: "stop " + se.cls, "stop-opacity": .03 }));
        svg.append(g, s("path", { d: area, fill: `url(#${id})` }));
      }
    }
    const seg = (from, to, dashed) => {
      let p = "", pen = false;
      for (let i = from; i <= to; i++) { const v = se.values[i]; if (v == null) { if (!se.join) pen = false; continue; } p += `${pen ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true; }
      if (p) svg.append(s("path", { d: p, class: `chart-line ${se.cls}${dashed ? " dashed" : ""}` }));
    };
    if (se.dashFrom != null) { seg(0, se.dashFrom, false); seg(se.dashFrom, n - 1, true); } else seg(0, n - 1, false);
    // punt final de la part sòlida
    const li = se.dashFrom != null ? se.dashFrom : se.values.map((v, i) => v != null ? i : -1).filter(i => i >= 0).at(-1);
    if (li != null && li >= 0 && se.values[li] != null) svg.append(s("circle", { cx: X(li), cy: Y(se.values[li]), r: 4.5, class: `chart-dot ${se.cls}` }));
    if (se.endLabel && li >= 0) label(svg, Math.min(X(li) + 4, W - 2), Y(se.values[li]) > pad.t + 16 ? Y(se.values[li]) - 9 : Y(se.values[li]) + 17, "chart-end", "end", fy(se.values[li]));
  }
  // cursor vertical i etiqueta
  const hair = s("line", { y1: pad.t, y2: H - pad.b, class: "chart-hair", visibility: "hidden" });
  const hit = s("rect", { x: pad.l, y: 0, width: W - pad.l - pad.r, height: H, fill: "transparent", tabindex: 0 });
  svg.append(hair, hit);
  const show = i => {
    hair.setAttribute("x1", X(i)); hair.setAttribute("x2", X(i)); hair.setAttribute("visibility", "visible");
    tip.replaceChildren(d("div", "tip-x", fx(o.labels[i])), ...o.series.filter(se => se.values[i] != null).map(se => {
      const r = d("div", "tip-row"); r.append(d("span", `tip-key ${se.cls}`), d("b", null, fy(se.values[i])), d("span", null, " " + se.name)); return r;
    }));
    tip.hidden = false;
    const left = X(i) / W * 100;
    tip.style.left = left > 55 ? "" : `calc(${left}% + 10px)`;
    tip.style.right = left > 55 ? `calc(${100 - left}% + 10px)` : "";
  };
  const at = ev => { const r = svg.getBoundingClientRect(); const x = (ev.clientX - r.left) / r.width * W; return Math.max(0, Math.min(n - 1, Math.round((x - pad.l) / (W - pad.l - pad.r) * (n - 1)))); };
  let cur = n - 1;
  hit.addEventListener("pointermove", ev => { cur = at(ev); show(cur); });
  hit.addEventListener("pointerleave", () => { hair.setAttribute("visibility", "hidden"); tip.hidden = true; });
  hit.addEventListener("focus", () => show(cur));
  hit.addEventListener("blur", () => { hair.setAttribute("visibility", "hidden"); tip.hidden = true; });
  hit.addEventListener("keydown", ev => { if (ev.key === "ArrowLeft") { cur = Math.max(0, cur - 1); show(cur); } if (ev.key === "ArrowRight") { cur = Math.min(n - 1, cur + 1); show(cur); } });
  // llegenda per a 2 o més sèries
  if (o.series.length > 1 && o.legend !== false) {
    const lg = d("div", "chart-legend");
    for (const se of o.series) { const it = d("span", "lg-item"); it.append(d("span", `lg-key ${se.cls}`), document.createTextNode(se.name)); lg.append(it); }
    wrap.append(lg);
  }
}

/**
 * Efectes amb el seu interval, al voltant del zero. Una fila per efecte.
 * @param {{rows:{label:string,sub?:string,eff:number,lo:number,hi:number,cls:string,first?:boolean}[], fmt:(v:number)=>string, label:string}} o
 */
export function effectChart(root, o) {
  const W = 340, rowH = 26, top = 6, H = top + o.rows.length * rowH + 20, L = 112, Rr = 44;
  const lim = Math.max(1, ...o.rows.map(r => Math.max(Math.abs(r.lo), Math.abs(r.hi)))) * 1.05;
  const X = v => L + (v + lim) / (2 * lim) * (W - L - Rr);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart-svg", role: "img", "aria-label": o.label });
  for (const t of ticks(-lim, lim, 4)) {
    svg.append(s("line", { x1: X(t), x2: X(t), y1: top, y2: H - 18, class: t === 0 ? "eff-zero" : "chart-grid" }));
    const tx = s("text", { x: X(t), y: H - 5, class: "chart-axis", "text-anchor": "middle" }); tx.textContent = o.fmt(t); svg.append(tx);
  }
  o.rows.forEach((r, i) => {
    const y = top + i * rowH + rowH / 2;
    if (r.first && i) svg.append(s("line", { x1: 0, x2: W, y1: y - rowH / 2, y2: y - rowH / 2, class: "chart-grid" }));
    const text = (x, str, cls, anchor) => { const tx = s("text", { x, y: y + 4, class: cls, "text-anchor": anchor }); tx.textContent = str; svg.append(tx); };
    if (r.first) text(0, r.label, "eff-label", "start");
    if (r.sub) text(L - 8, r.sub, "chart-axis", "end");
    svg.append(s("line", { x1: X(r.lo), x2: X(r.hi), y1: y, y2: y, class: "eff-ci " + r.cls }), s("circle", { cx: X(r.eff), cy: y, r: 5, class: "eff-dot " + r.cls }));
    text(W, o.fmt(r.eff), "eff-value " + r.cls, "end");
  });
  root.append(svg);
}

/**
 * Gràfic de barres verticals. Cada barra té la seva etiqueta en passar-hi el dit o amb el teclat.
 * @param {{items:{label:string,value:number,strong?:boolean}[], fmt?:(v)=>string, xFmt?:(l)=>string, target?:number, height?:number, label:string}} o
 */
export function barChart(root, o) {
  const { W, H, pad, svg, tip } = frame(root, { height: o.height || 180, label: o.label });
  const n = o.items.length;
  const hi = Math.max(1, ...o.items.map(x => x.value), o.target || 0) * 1.1;
  const Y = v => pad.t + (1 - v / hi) * (H - pad.t - pad.b);
  const slot = (W - pad.l - pad.r) / n, bw = Math.max(4, slot - 4);
  const top = o.items.reduce((m, it, i) => it.value > o.items[m].value ? i : m, 0);
  const fy = o.fmt || (v => String(Math.round(v)));
  const fx = o.xFmt || (l => l);
  for (const t of ticks(0, hi)) {
    svg.append(s("line", { x1: pad.l, x2: W - pad.r, y1: Y(t), y2: Y(t), class: t === 0 ? "chart-zero" : "chart-grid" }));
    const tx = s("text", { x: pad.l - 5, y: Y(t) + 3, class: "chart-axis", "text-anchor": "end" }); tx.textContent = fy(t); svg.append(tx);
  }
  o.items.forEach((it, i) => {
    const x = pad.l + i * slot + 2, y = Y(it.value), h = Math.max(0, Y(0) - y);
    const r = Math.min(3, bw / 2, h);
    // extrem arrodonit a dalt, recte a la base
    const p = h > 0 ? `M${x} ${Y(0)}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + bw - r}Q${x + bw} ${y} ${x + bw} ${y + r}V${Y(0)}Z` : "";
    const bar = s("path", { d: p, class: "chart-bar s1" + (it.strong ? " strong" : o.target && it.value < o.target ? " under" : "") });
    const hit = s("rect", { x: pad.l + i * slot, y: pad.t, width: slot, height: H - pad.t - pad.b, fill: "transparent", tabindex: 0 });
    const show = () => {
      bar.classList.add("hover");
      tip.replaceChildren(d("div", "tip-x", fx(it.label)), (() => { const rr = d("div", "tip-row"); rr.append(d("b", null, fy(it.value))); return rr; })());
      tip.hidden = false;
      const left = (x + bw / 2) / W * 100;
      tip.style.left = left > 55 ? "" : `calc(${left}% + 8px)`;
      tip.style.right = left > 55 ? `calc(${100 - left}% + 8px)` : "";
    };
    const hide = () => { bar.classList.remove("hover"); tip.hidden = true; };
    hit.addEventListener("pointerenter", show); hit.addEventListener("pointerleave", hide);
    hit.addEventListener("focus", show); hit.addEventListener("blur", hide);
    svg.append(bar);
    if (h > 0 && (it.strong || i === top)) label(svg, x + bw / 2, y - 5, "chart-end", "middle", fy(Math.round(it.value)));
    svg.append(hit);
  });
  // l'objectiu va per davant de les barres perquè es vegi quines hi arriben
  if (o.target) svg.append(s("line", { x1: pad.l, x2: W - pad.r, y1: Y(o.target), y2: Y(o.target), class: "chart-target" }));
  dateAxis(svg, o.items.map(it => it.label), i => pad.l + i * slot + 2, H, fx);
}
