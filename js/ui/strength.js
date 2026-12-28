// RunTracker v2 — pantalla de Força: sessió del dia, registre de sèries, cronòmetre, nivells i historial.

import { h, say } from "./dom.js";
import { LADDERS, PATTERNS, planSession, rangeLabel, strengthLoad, movementHistory, strengthAdherence } from "../engine/strength.js";
import { schematic } from "./schematics.js";
import { s as svg } from "./maps.js";
import { strengthContext, nextSession, DOW_NAMES } from "../engine/schedule.js";
import { dateStr } from "../engine/dates.js";
import { loadStrength, saveDraft, draftFor, finishSession, setLevel } from "../data/strength.js";
import { getSettings } from "../data/config.js";
import { syncSoon } from "../data/sync.js";

const dec = (n, d = 2) => n == null ? "—" : n.toLocaleString("ca-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const shortDate = ds => { const [, m, d] = ds.split("-"); return `${+d}/${+m}`; };
const UNIT = { s: "s", contactes: "contactes", reps: "reps" };

// ── Cronòmetre de les aguantades (un de sol a la vegada) ──
let timer = null, audio = null, wakeLock = null, rest = null;
function beep() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    audio = audio || new AC();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(audio.destination);
    o.start(); o.stop(audio.currentTime + 0.25);
  } catch { /* sense so, el cronòmetre funciona igual */ }
}
function stopTimer() {
  if (!timer) return null;
  clearInterval(timer.iv);
  const t = timer; timer = null;
  try { wakeLock && wakeLock.release(); } catch { /* ja alliberat */ }
  wakeLock = null;
  return t;
}

// ── Sessió guiada oberta: el botó enrere la tanca i, si es canvia de pantalla, no es queda a sobre ──
let guidedClose = null;
/** Tanca la sessió guiada si n'hi ha una d'oberta (en canviar de pantalla). El que has fet queda a l'esborrany. */
export function closeGuided() { if (guidedClose) guidedClose(); }

/**
 * @param {HTMLElement} root
 * @param {{db, now?:()=>number, chosen?:'A'|'B'}} app
 */
export async function renderStrength(root, app) {
  const { db } = app;
  const now = (app.now || Date.now)();
  const today = dateStr(new Date(now));
  stopTimer();

  const settings = await getSettings(db);
  const acts = await db.getAll("activities");
  let { state, sessions, draft } = await loadStrength(db);
  const ctx0 = strengthContext({ acts, now, sessions });
  const pctx = () => ({ ...ctx0, short: !!app.short });
  let next = nextSession(sessions, settings, now);
  let type = app.chosen || next.type;
  let lastSaved = null;

  let saveT = null;
  const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => saveDraft(db, draft).catch(e => say(finishMsg, "No s'ha pogut desar l'esborrany: " + e.message, "bad")), 250); };

  const finishMsg = h("div.msg");
  const minIn = h("input.input", { id: "f-min", type: "number", inputmode: "numeric", min: 5, max: 240 });
  const rpeIn = h("input.input", { id: "f-rpe", type: "number", inputmode: "numeric", min: 0, max: 10 });
  const loadOut = h("b");

  function paint() {
    const ctx = pctx();
    const plan = planSession(type, state, ctx);
    const head = h("div.stack",
      h("p.eyebrow", `${DOW_NAMES[new Date(now).getDay()]} ${shortDate(today)}`),
      h("div.sess-row",
        h("h1", "Força"),
        h("div.seg", { role: "group", "aria-label": "Sessió" },
          ...["A", "B"].map(t => h("button", { type: "button", "aria-pressed": String(t === type), onclick: () => { type = t; app.chosen = t; stopTimer(); paint(); } }, t)))));

    const notes = [];
    if (next.doneToday && !app.chosen) notes.push(["info", `Avui ja has fet la sessió ${next.doneToday.type}. Aquesta és la següent, per a un altre dia.`]);
    plan.notes.forEach(n => notes.push(["warn", n]));

    const kids = [head];
    if (lastSaved) kids.push(savedSummary(lastSaved));
    kids.push(h("section.stack.sess",
      h("h2", `Sessió ${type} · ${plan.name}`),
      h("div.row",
        h("span", { class: "status " + (plan.fatigued ? "warn" : "ok") }, plan.fatigued ? "Fatiga alta" : "Fatiga normal"),
        h("span.small.muted", [ctx.tsb != null ? `TSB ${ctx.tsb}` : null, ctx.acwr != null ? `ACWR ${dec(ctx.acwr)}` : null].filter(Boolean).join(" · "))),
      ...notes.map(([k, n]) => h("p", { class: "msg " + (k === "warn" ? "warn" : "") }, n)),
      h("p.small.muted", "Als dibuixos, en vermell els músculs que treballen i en ombra la posició inicial. Toca'n un per parar-lo.")));
    kids.push(h("div.row.tools",
      h("button.btn.primary", { type: "button", id: "go-guided", onclick: () => guided(plan) }, "Comença la sessió guiada"),
      h("button.btn", { type: "button", "aria-pressed": String(!!app.short), onclick: () => { app.short = !app.short; stopTimer(); paint(); } },
        app.short ? "Sessió curta: activada" : "Sessió curta (15 min)")));
    for (const ex of plan.exercises) kids.push(exerciseCard(ex, plan));
    kids.push(finishCard(plan), adherenceCard(), movementCard(), levelsCard(), historyCard());
    root.replaceChildren(...kids.filter(Boolean));
  }

  // L'última vegada que vas fer aquest moviment: data, nivell i el que vas fer a cada sèrie.
  function lastTime(ex) {
    const prev = [...(sessions || [])].filter(s => !s.deleted && Array.isArray(s.results))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt || 0) - (a.savedAt || 0))
      .map(s => ({ s, r: s.results.find(r => r.pattern === ex.pattern) })).find(x => x.r);
    if (!prev) return null;
    const [, m, dd] = prev.s.date.split("-");
    const what = prev.r.reps ? prev.r.reps.join(", ") + (prev.r.unit === "s" ? " s" : "") : prev.r.quality === "ok" ? "neta" : "amb molèstia";
    const lvl = prev.r.level !== ex.level ? `, nivell ${prev.r.level + 1}` : "";
    return h("p.small", h("b", `L'última vegada (${+dd}/${+m}${lvl}): `), what);
  }

  // Descans entre sèries: compte enrere, amb un avís sonor al final. Només un alhora.
  function restButton(ex) {
    const secs = ex.iso ? 60 : 90;
    const label = n => `Descans ${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
    const b = h("button.btn.rest", { type: "button" }, label(secs));
    b.onclick = () => {
      if (rest && rest.btn === b) { clearInterval(rest.iv); rest = null; b.textContent = label(secs); b.classList.remove("on"); return; }
      if (rest) { clearInterval(rest.iv); rest.btn.textContent = rest.label; rest.btn.classList.remove("on"); }
      const t0 = Date.now();
      rest = { btn: b, label: label(secs), iv: setInterval(() => {
        const left = secs - Math.floor((Date.now() - t0) / 1000);
        if (left <= 0) { clearInterval(rest.iv); rest = null; b.textContent = "Descans fet: següent sèrie"; b.classList.remove("on"); beep(); return; }
        b.textContent = label(left);
      }, 250) };
      b.classList.add("on");
    };
    return b;
  }

  function exerciseCard(ex) {
    const card = h("article.card.ex", { dataset: { pattern: ex.pattern } });
    const fill = () => {
      const d = draftFor(draft, type, ex);
      const lad = LADDERS[ex.pattern];
      const unit = UNIT[ex.unit] || "reps";
      const parts = [
        h("div.ex-head",
          h("div", h("p.eyebrow", `${ex.patternName} · ${ex.muscles}`), h("p.ex-name", ex.name),
            h("div.ladder", { "aria-hidden": "true" }, ...lad.levels.map((_, i) => h("i", { class: i < ex.level ? "done" : i === ex.level ? "now" : "" })))),
          h("span.lvl", `Nivell ${ex.level + 1} de ${ex.levels}`)),
        ex.swappedFrom ? h("p.msg.warn", `En lloc de ${ex.swappedFrom.toLowerCase()}, per la molèstia.`) : null,
        ex.noProgress ? h("p.msg.warn", "Versió suau per la molèstia: avui no compta per pujar de nivell.") : null,
        h("div.ex-body", schematic(ex.pattern, ex.level, ex.name), h("details", h("summary", "Com es fa"), h("p.small", ex.cue))),
        h("p.small.muted", `${ex.sets} sèries, rang `, h("b", rangeLabel(ex)),
          ex.rirTarget != null ? [", deixa'n ", h("b", ex.rirTarget === 3 ? "3" : "1 o 2"), " de marge"] : ", sense fracàs, tècnica neta"),
        lastTime(ex),
      ];
      if (ex.plyo) {
        parts.push(h("div.row", h("span.small.muted", "Com ha anat?"),
          h("div.seg", { role: "group", "aria-label": "Qualitat" },
            ...[["ok", "Neta"], ["pain", "Molèstia"]].map(([q, l]) => h("button", { type: "button", "aria-pressed": String(d.quality === q),
              onclick: () => { d.quality = d.quality === q ? null : q; persist(); fill(); } }, l)))));
      } else {
        const step = ex.unit === "s" ? 5 : 1, max = ex.unit === "s" ? 300 : 60;
        parts.push(h("div.sets", ...d.reps.map((r, i) => {
          const running = timer && timer.pattern === ex.pattern && timer.i === i;
          const out = h("output", { id: `o-${ex.pattern}-${i}` }, String(running ? timer.shown : r));
          return h("div", { class: "set" + (r >= ex.hi ? " hit" : "") },
            h("span.lab", `Sèrie ${i + 1}${ex.unit === "s" ? " · s" : ""}`),
            h("div.step",
              h("button", { type: "button", "aria-label": `Menys a la sèrie ${i + 1}`, onclick: () => { d.reps[i] = Math.max(0, d.reps[i] - step); persist(); fill(); } }, "−"),
              out,
              h("button", { type: "button", "aria-label": `Més a la sèrie ${i + 1}`, onclick: () => { d.reps[i] = Math.min(max, d.reps[i] + step); persist(); fill(); } }, "+")),
            ex.iso ? h("button", { type: "button", class: "timer" + (running ? " on" : ""), onclick: () => {
              if (running) { const t = stopTimer(); d.reps[i] = Math.min(300, t.shown); persist(); fill(); return; }
              const prev = stopTimer(); if (prev) { const pc = root.querySelector(`[data-pattern="${prev.pattern}"]`); pc && pc._fill && pc._fill(); }
              timer = { pattern: ex.pattern, i, target: ex.targets[i], t0: Date.now(), shown: 0, beeped: false };
              try { navigator.wakeLock && navigator.wakeLock.request("screen").then(l => { wakeLock = l; }).catch(() => {}); } catch { /* sense wake lock */ }
              beep();
              timer.iv = setInterval(() => {
                if (!timer) return;
                timer.shown = Math.floor((Date.now() - timer.t0) / 1000);
                const o = document.getElementById(`o-${timer.pattern}-${timer.i}`); if (o) o.textContent = timer.shown;
                if (!timer.beeped && timer.shown >= timer.target) { timer.beeped = true; beep(); }
              }, 250);
              fill();
            } }, running ? "Atura" : `Cronometra ${ex.targets[i]} s`) : null);
        })));
        parts.push(h("div.stack",
          h("span.small.muted", ex.iso ? "A l'última, quant més podies aguantar?" : "A l'última, quantes més en podies fer?"),
          h("div.seg.wide", { role: "group", "aria-label": "Marge a l'última sèrie" },
            ...[0, 1, 2, 3, 4].map(v => h("button", { type: "button", "aria-pressed": String(d.rir === v),
              onclick: () => { d.rir = d.rir === v ? null : v; persist(); fill(); } }, ex.iso ? ["Res", "5 s", "10 s", "15 s", "20 s+"][v] : v === 4 ? "4+" : String(v))))));
        parts.push(restButton(ex));
        parts.push(h("label.check", h("input", { type: "checkbox", checked: !!d.pain, onchange: e => { d.pain = e.target.checked; persist(); } }), " He notat molèstia"));
      }
      card.replaceChildren(...parts.filter(Boolean));
    };
    card._fill = fill;
    fill();
    return card;
  }

  function finishCard() {
    if (minIn.value === "") minIn.value = draft._min ?? 30;
    if (rpeIn.value === "") rpeIn.value = draft._rpe ?? 6;
    const upd = () => { draft._min = +minIn.value; draft._rpe = +rpeIn.value; loadOut.textContent = String(strengthLoad(+minIn.value, +rpeIn.value)); persist(); };
    minIn.oninput = rpeIn.oninput = upd;
    loadOut.textContent = String(strengthLoad(+minIn.value, +rpeIn.value));
    const btn = h("button.btn.primary", { type: "button" }, "Desa la sessió");
    btn.onclick = async () => {
      const t = stopTimer();
      if (t) { const ex = planSession(type, state, pctx()).exercises.find(e => e.pattern === t.pattern); if (ex) draftFor(draft, type, ex).reps[t.i] = t.shown; }
      btn.disabled = true;
      try {
        const r = await finishSession(db, { type, state, ctx: pctx(), draft, minutes: minIn.value, rpe: rpeIn.value, date: today, now: Date.now() });
        state = r.state; sessions = [r.session, ...sessions]; draft = {}; lastSaved = r.session; app.chosen = null;
        next = nextSession(sessions, settings, now); type = next.type;
        if (!app.noSync) syncSoon(db);
        minIn.value = ""; rpeIn.value = "";
        paint(); try { window.scrollTo(0, 0); } catch { /* sense scroll */ }
      } catch (e) { say(finishMsg, e.message, "bad"); btn.disabled = false; }
    };
    return h("section.card", { "aria-labelledby": "h-finish" },
      h("h2", { id: "h-finish" }, "Acabar la sessió"),
      h("div.grid2",
        h("div.field", h("label", { for: "f-min" }, "Durada"), h("div.unit", minIn, h("span", "min"))),
        h("div.field", h("label", { for: "f-rpe" }, "Esforç (0–10)"), rpeIn)),
      h("p.small.muted", "Càrrega estimada: ", loadOut, " (minuts × esforç × 0,5). Compta a la forma al costat del TRIMP de les curses."),
      finishMsg, h("div.row", btn));
  }

  function savedSummary(s) {
    const ups = s.results.filter(r => r.verdict.action === "up").length;
    return h("section.card", { "aria-labelledby": "h-saved", class: "saved" },
      h("div.card-head", h("h2", { id: "h-saved" }, "Sessió desada"), h("span.status.ok", `${s.minutes} min · càrrega ${s.load}`)),
      ups ? h("p.msg.ok", `Puges de nivell en ${ups} moviment${ups > 1 ? "s" : ""}.`) : null,
      h("ul.list", ...s.results.map(r => h("li", h("b", r.name), h("span.small.muted", " " + (r.reps ? r.reps.join(" · ") + (r.unit === "s" ? " s" : "") : r.quality === "ok" ? "neta" : "molèstia")),
        h("p", { class: "small verdict-" + r.verdict.action }, r.verdict.msg)))));
  }

  // ── Constància: sessions fetes contra les previstes (2 per setmana) ──
  function adherenceCard() {
    const a = strengthAdherence(sessions, now, { weeks: 8 });
    if (!sessions.length) return null;
    const wk = ds => { const [, m, d] = ds.split("-"); return `${+d}/${+m}`; };
    return h("section.card", { "aria-labelledby": "h-adh" },
      h("div.card-head", h("h2", { id: "h-adh" }, "Constància"),
        h("span.small.muted", a.pct == null ? "" : `${a.pct} % de les previstes`)),
      h("p.big-line", h("b", String(a.streak)), a.streak === 1 ? " setmana seguida amb les 2 sessions" : " setmanes seguides amb les 2 sessions"),
      h("div.adh", { role: "img", "aria-label": "Sessions per setmana, últimes 8: " + a.rows.map(r => `${wk(r.week)} ${r.done}`).join(", ") },
        ...a.rows.map((r, i) => h("div", { class: "adh-w" + (i === a.rows.length - 1 ? " now" : "") },
          h("i", { class: r.done >= 1 ? "on" : "" }), h("i", { class: r.done >= 2 ? "on" : "" }),
          h("span", i === a.rows.length - 1 ? "Ara" : wk(r.week))))),
      h("p.small.muted", "Cada columna és una setmana; cada quadre, una de les dues sessions."));
  }

  // ── Progrés d'un moviment: nivell i repeticions al llarg del temps ──
  function movementCard() {
    const withData = PATTERNS.filter(p => movementHistory(sessions, p).length);
    if (!withData.length) return null;
    if (!withData.includes(app.mvPattern)) app.mvPattern = withData[0];
    const box = h("div");
    const draw = () => {
      const p = app.mvPattern, lad = LADDERS[p], hist = movementHistory(sessions, p).slice(-24);
      const W = 340, L = 8, R = 14, T = 8, B = 24;
      const lo = Math.floor(Math.min(...hist.map(x => x.score))), hi = Math.max(lo + 1, Math.ceil(Math.max(...hist.map(x => x.score))));
      const H = T + B + Math.max(120, (hi - lo) * 46);
      const X = i => hist.length < 2 ? W / 2 : L + 8 + i * (W - L - R - 8) / (hist.length - 1);
      const Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
      const bands = [];
      for (let lv = lo; lv < hi; lv++) bands.push(
        svg("rect", { x: 0, y: Y(lv + 1), width: W, height: Y(lv) - Y(lv + 1) - 2, fill: lv - 1 === hist.at(-1).level ? "#DDEDEA" : "#EEF2F3" }),
        svg("text", { x: 8, y: Y(lv + 1) + 14, class: "mv-level" }, `${lv}. ${lad.levels[lv - 1] ? lad.levels[lv - 1].n : ""}`));
      const d = hist.map((x, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(x.score).toFixed(1)}`).join("");
      const last = hist.at(-1);
      box.replaceChildren(
        svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "mv-chart", role: "img", "aria-label": `${lad.name}: de nivell ${hist[0].level + 1} a nivell ${last.level + 1} en ${hist.length} sessions` },
          ...bands,
          svg("path", { d, class: "mv-line" }),
          ...hist.map((x, i) => svg("circle", { cx: X(i), cy: Y(x.score), r: i === hist.length - 1 ? 6 : 3.2, class: i === hist.length - 1 ? "mv-now" : "mv-dot" })),
          svg("text", { x: L, y: H - 7, class: "chart-axis" }, shortDate(hist[0].date)),
          svg("text", { x: W - 8, y: H - 7, class: "chart-axis", "text-anchor": "end" }, shortDate(last.date))),
        h("p.small", h("b", `Ara: nivell ${last.level + 1}, ${lad.levels[last.level].n}`),
          last.reps ? ` · darrera vegada ${last.reps.join(", ")}${unitOfRes(p, last.level)}` : ""),
        h("p.small.muted", "Cada franja és un nivell. Dins la franja, el punt puja a mesura que t'acostes al màxim del rang."));
    };
    const sel = h("select.input", { id: "mv-sel", onchange: e => { app.mvPattern = e.target.value; draw(); } },
      ...withData.map(p => h("option", { value: p, selected: p === app.mvPattern }, LADDERS[p].name)));
    draw();
    return h("section.card", { "aria-labelledby": "h-mv" },
      h("div.card-head", h("h2", { id: "h-mv" }, "Progrés per moviment")),
      h("div.field", h("label", { for: "mv-sel", class: "sr-only" }, "Moviment"), sel), box);
  }
  const unitOfRes = (p, lv) => (LADDERS[p].levels[lv].unit ?? LADDERS[p].unit) === "s" ? " s" : "";

  // ── Sessió guiada: una sèrie per pantalla, descans automàtic amb vibració ──
  function guided(plan) {
    stopTimer();
    const steps = [];
    for (const ex of plan.exercises) for (let i = 0; i < ex.sets; i++) steps.push({ ex, i, last: i === ex.sets - 1 });
    if (!steps.length) return;
    const gkey = `${type}:${plan.short ? "c" : "n"}`;
    let k = draft._g && draft._g.key === gkey ? Math.min(draft._g.k, steps.length - 1) : 0;
    let iv = null, lock = null;
    const prevFocus = document.activeElement;
    const ov = h("div.guided", { role: "dialog", "aria-modal": "true", "aria-labelledby": "g-title" });
    const buzz = () => { beep(); try { navigator.vibrate && navigator.vibrate([250, 120, 250]); } catch { /* sense vibració */ } };
    const clear = () => { clearInterval(iv); iv = null; };
    const onPop = () => close(false, true);
    const close = (done = false, gone = false) => {
      clear(); document.removeEventListener("keydown", onKey); window.removeEventListener("popstate", onPop);
      guidedClose = null;
      // Es treu l'entrada de l'historial que s'hi havia posat en obrir-la, si no s'ha sortit ja amb el botó enrere.
      if (!gone && window.history.state && window.history.state.guided) window.history.back();
      try { lock && lock.release(); } catch { /* ja alliberat */ }
      ov.remove(); document.body.classList.remove("noscroll");
      paint();
      if (done) {
        const fin = root.querySelector('[aria-labelledby="h-finish"]');
        if (fin) { say(fin.querySelector(".msg"), "Sessió completada. Posa la durada i l'esforç i desa-la.", "ok"); try { fin.scrollIntoView({ block: "center" }); } catch { /* sense scroll */ } }
      } else try { prevFocus && prevFocus.focus(); } catch { /* sense focus */ }
    };
    const onKey = e => { if (e.key === "Escape") close(); };
    const top = () => h("div.g-top",
      h("div.g-prog", { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": steps.length, "aria-valuenow": k, "aria-label": "Progrés de la sessió" },
        h("i", { style: `width:${Math.round(k / steps.length * 100)}%` })),
      h("button.g-x", { type: "button", onclick: () => close() }, "Surt"));

    function setScreen() {
      clear();
      const { ex, i, last } = steps[k];
      const d = draftFor(draft, type, ex);
      draft._g = { key: gkey, k }; persist();
      const unit = ex.unit === "s" ? "s" : ex.unit === "contactes" ? "contactes" : "reps";
      const kids = [top(),
        h("p.g-eyebrow", `${ex.patternName} · sèrie ${i + 1} de ${ex.sets}`),
        h("h2.g-name", { id: "g-title", tabindex: "-1" }, ex.name),
        h("div.g-fig", schematic(ex.pattern, ex.level, ex.name)),
        h("p.g-cue", ex.cue)];
      if (ex.plyo) {
        kids.push(h("p.g-target", h("b", String(ex.targets[i])), ` ${unit}${ex.uni ? " per cama" : ""}`));
        if (last) kids.push(h("div.stack", h("span.g-q", "Com ha anat?"),
          h("div.seg.wide", { role: "group", "aria-label": "Qualitat" },
            ...[["ok", "Neta"], ["pain", "Molèstia"]].map(([q, l]) => h("button", { type: "button", "aria-pressed": String(d.quality === q),
              onclick: () => { d.quality = q; persist(); setScreen(); } }, l)))));
      } else {
        const step = ex.unit === "s" ? 5 : 1;
        const out = h("output", { "aria-live": "polite" }, String(d.reps[i]));
        const set = v => { d.reps[i] = Math.max(0, Math.min(ex.unit === "s" ? 300 : 60, v)); out.textContent = String(d.reps[i]); persist(); };
        kids.push(h("div.g-step",
          h("button", { type: "button", "aria-label": "Menys", onclick: () => set(d.reps[i] - step) }, "−"),
          h("div", out, h("span", unit + (ex.uni ? (ex.pattern.startsWith("core") || ex.pattern === "empenta" || ex.pattern === "traccio" ? " per costat" : " per cama") : ""))),
          h("button", { type: "button", "aria-label": "Més", onclick: () => set(d.reps[i] + step) }, "+")),
          h("p.g-hint", `Objectiu ${ex.targets[i]}${ex.unit === "s" ? " s" : ""} · rang ${rangeLabel(ex)}` + (ex.rirTarget != null ? ` · deixa'n ${ex.rirTarget === 3 ? "3" : "1 o 2"} de marge` : "")));
        if (ex.iso) {
          const tb = h("button.btn.g-timer", { type: "button" }, `Cronometra ${ex.targets[i]} s`);
          tb.onclick = () => {
            if (iv) { clear(); tb.textContent = `Cronometra ${ex.targets[i]} s`; tb.classList.remove("on"); return; }
            const t0 = Date.now(); let beeped = false; buzz(); tb.classList.add("on"); tb.textContent = "Atura";
            iv = setInterval(() => { const n = Math.floor((Date.now() - t0) / 1000); set(n); if (!beeped && n >= ex.targets[i]) { beeped = true; buzz(); } }, 250);
          };
          kids.push(tb);
        }
        if (last) kids.push(h("div.stack",
          h("span.g-q", ex.iso ? "A l'última, quant més podies aguantar?" : "A l'última, quantes més en podies fer?"),
          h("div.seg.wide", { role: "group", "aria-label": "Marge a l'última sèrie" },
            ...[0, 1, 2, 3, 4].map(v => h("button", { type: "button", "aria-pressed": String(d.rir === v),
              onclick: () => { d.rir = v; persist(); setScreen(); } }, ex.iso ? ["Res", "5 s", "10 s", "15 s", "20 s+"][v] : v === 4 ? "4+" : String(v)))),
          h("label.check", h("input", { type: "checkbox", checked: !!d.pain, onchange: e => { d.pain = e.target.checked; persist(); } }), " He notat molèstia")));
      }
      const gmsg = h("p.g-msg", { role: "alert" });
      const done = h("button.btn.g-done", { type: "button" }, k === steps.length - 1 ? "Fet: acaba" : "Fet");
      done.onclick = () => {
        if (ex.plyo && last && !d.quality) { gmsg.textContent = "Marca si ha anat neta o amb molèstia."; return; }
        clear();
        if (k === steps.length - 1) { delete draft._g; persist(); close(true); return; }
        restScreen(ex.iso ? 60 : 90, steps[k + 1]);
      };
      kids.push(gmsg, done);
      ov.replaceChildren(...kids.filter(Boolean));
      ov.querySelector("#g-title").focus();
    }

    function restScreen(secs, nx) {
      const t0 = Date.now();
      const clock = h("p.g-clock", { "aria-live": "off" }, fmt(secs));
      const go = () => { clear(); k++; setScreen(); };
      ov.replaceChildren(top(),
        h("p.g-eyebrow", "Descans"),
        h("h2.g-name", { id: "g-title", tabindex: "-1" }, "Respira"),
        clock,
        h("p.g-cue", h("b", "Ara ve: "), `${nx.ex.name}, sèrie ${nx.i + 1} de ${nx.ex.sets}`),
        h("div.g-fig.small", schematic(nx.ex.pattern, nx.ex.level, nx.ex.name)),
        h("button.btn.g-done", { type: "button", onclick: go }, "Salta el descans"));
      ov.querySelector("#g-title").focus();
      iv = setInterval(() => {
        const left = secs - Math.floor((Date.now() - t0) / 1000);
        clock.textContent = fmt(Math.max(0, left));
        if (left <= 0) { buzz(); go(); }
      }, 250);
    }
    const fmt = n => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;

    document.body.append(ov); document.body.classList.add("noscroll");
    document.addEventListener("keydown", onKey);
    window.history.pushState({ guided: true }, "");
    window.addEventListener("popstate", onPop);
    guidedClose = () => close(false, true);
    try { navigator.wakeLock && navigator.wakeLock.request("screen").then(l => { lock = l; }).catch(() => {}); } catch { /* sense wake lock */ }
    setScreen();
  }

  function levelsCard() {
    const msg = h("div.msg");
    return h("section.card", { "aria-labelledby": "h-levels" },
      h("details", { id: "levels" }, h("summary", { id: "h-levels" }, "Nivell de cada moviment"),
        h("div.stack",
          h("p.small.muted", "El primer dia, tria a cada moviment el nivell on et costin les últimes repeticions del rang. Després l'app el puja i el baixa sola."),
          ...PATTERNS.map(p => {
            const lad = LADDERS[p];
            const sel = h("select.input", { id: `lvl-${p}`, onchange: async e => {
              try { state = await setLevel(db, state, p, +e.target.value); if (!app.noSync) syncSoon(db); say(msg, `${lad.name}: nivell ${+e.target.value + 1}.`, "ok"); stopTimer(); paint(); root.querySelector("#levels").open = true; }
              catch (err) { say(msg, "No s'ha pogut desar: " + err.message, "bad"); }
            } }, ...lad.levels.map((l, i) => h("option", { value: String(i), selected: i === state[p].level }, `${i + 1}. ${l.n}`)));
            return h("div.field", h("label", { for: `lvl-${p}` }, `${lad.name} `, h("span.muted", `· ${lad.muscles}`)), sel);
          }), msg)));
  }

  function historyCard() {
    if (!sessions.length) return h("p.small.muted", `Dies de força: ${DOW_NAMES[(settings.strengthDays || {}).A ?? 1]} (A) i ${DOW_NAMES[(settings.strengthDays || {}).B ?? 4]} (B). Es canvien al Perfil.`);
    return h("section.card", { "aria-labelledby": "h-hist" },
      h("h2", { id: "h-hist" }, "Historial"),
      h("ul.list", ...sessions.slice(0, 12).map(s => h("li.li",
        h("div", h("b", `${shortDate(s.date)} · sessió ${s.type}`), h("p.small.muted", `${s.minutes} min · esforç ${s.rpe}${s.short ? " · curta" : ""}${s.fatigued ? " · amb fatiga" : ""}`)),
        h("span.num", String(s.load))))));
  }

  paint();
}
