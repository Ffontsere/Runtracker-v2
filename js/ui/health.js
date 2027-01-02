// RunTracker v2 — Salut: la targeta d'Avui, el formulari de «No em trobo bé» i la pestanya amb els 90 dies (#/salut).

import { h, say, fmtInt } from "./dom.js";
import { lineChart, effectChart } from "./chart.js";
import { dateStr } from "../engine/dates.js";
import { HEALTH, SYMPTOMS, healthSummary, healthAdvice, healthSeries, activeEpisode, episodeDays, episodeWarning, calibration } from "../engine/health.js";
import { trainingCost, costFindings } from "../engine/cost.js";
import { sleepSummary, lastSleepDay, clock } from "../engine/sleep.js";
import { loadStrength } from "../data/strength.js";
import { loadHealth, saveEpisode, closeEpisode, removeEpisode } from "../data/health.js";
import { loadWellness, pullWellness, pullHistory } from "../data/garmin.js";
import { syncSoon } from "../data/sync.js";

const num = (v, d = 0) => v.toLocaleString("ca-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const dm = ds => { const [, m, d] = ds.split("-"); return `${+d}/${+m}`; };
const hm = sec => { const t = Math.round(sec / 60); return `${Math.floor(t / 60)} h ${String(t % 60).padStart(2, "0")}`; };
const range = s => `${num(s.base.lo, s.dec)}–${num(s.base.hi, s.dec)}`;

/** Còpia al Worker després d'un canvi. Si falla, el Perfil ho diu i es torna a provar en obrir l'app. */
const backup = (db, fetchImpl) => { syncSoon(db, fetchImpl ? { fetchImpl } : {}).then(r => { if (!r.ok && !r.skipped) console.warn("Còpia de Salut:", (r.errors || []).join("; ")); }); };

/** Formulari d'un episodi: nou, obert o tancat. */
export function episodeForm({ db, fetchImpl, now, ep = null, past = false, onDone, onCancel }) {
  const today = dateStr(new Date(now)), picked = new Set(ep ? ep.symptoms : []);
  const from = h("input.input", { type: "date", id: "ill-from", max: today, value: ep ? ep.date : past ? "" : today });
  const to = past || (ep && ep.end) ? h("input.input", { type: "date", id: "ill-to", max: today, value: ep ? ep.end : "" }) : null;
  const msg = h("div.msg", { role: "status" });
  const save = h("button.btn.primary", { type: "button" }, "Desa");
  save.onclick = async () => {
    if (to && !to.value) return say(msg, "Falta l'últim dia.", "bad");
    save.disabled = true;
    try {
      await saveEpisode(db, { ...(ep ? { id: ep.id } : {}), date: from.value, ...(to ? { end: to.value } : {}), symptoms: [...picked] }, now);
      backup(db, fetchImpl);
      await onDone();
    } catch (e) { say(msg, e.message, "bad"); save.disabled = false; }
  };
  return h("div.ill-form",
    h("div.chips", { role: "group", "aria-label": "Símptomes" }, ...SYMPTOMS.map(x => h("button", { type: "button", "aria-pressed": String(picked.has(x)), onclick: ev => {
      if (picked.has(x)) picked.delete(x); else picked.add(x);
      ev.currentTarget.setAttribute("aria-pressed", String(picked.has(x)));
    } }, x))),
    h("div.row", h("div.field", h("label", { for: "ill-from" }, "Des del dia"), from), to ? h("div.field", h("label", { for: "ill-to" }, "Últim dia"), to) : null),
    msg, h("div.row", save, h("button.btn.quiet", { type: "button", onclick: onCancel }, "Cancel·la")));
}

/** Targeta d'un episodi obert. */
export function illCard({ db, fetchImpl, now, ep, onDone }) {
  const n = episodeDays(ep, now), warn = episodeWarning(ep, now), msg = h("div.msg", { role: "status" }), body = h("div.stack");
  const paint = () => {
    const done = h("button.btn.primary", { type: "button" }, "Ja em trobo bé");
    done.onclick = async () => {
      done.disabled = true;
      try { await closeEpisode(db, ep, now); backup(db, fetchImpl); await onDone(); }
      catch (e) { say(msg, e.message, "bad"); done.disabled = false; }
    };
    body.replaceChildren(
      h("p", `Des del ${dm(ep.date)}${n > 1 ? ` (${n} dies)` : ""}` + (ep.symptoms.length ? `: ${ep.symptoms.join(", ").toLowerCase()}.` : ".")),
      warn ? h("p.alert.bad", warn) : null,
      h("p.small.muted", (ep.symptoms.includes("Febre") ? "Espera a passar 24 hores sense febre, i sense medicació que la baixi, abans de tancar-ho. " : "") + "Mentrestant, el pla de la setmana i la força queden en pausa."),
      h("div.row", done, h("button.btn", { type: "button", onclick: () => body.replaceChildren(episodeForm({ db, fetchImpl, now, ep, onDone, onCancel: paint })) }, "Canvia")), msg);
  };
  paint();
  return h("section.card", { "aria-labelledby": "h-ill" }, h("h2", { id: "h-ill" }, "No et trobes bé"), body);
}

/** Targeta de la tornada progressiva. */
export function returnCard({ db, fetchImpl, now, plan, onDone }) {
  const msg = h("div.msg", { role: "status" });
  const skip = h("button.btn", { type: "button" }, "Acaba la tornada");
  skip.onclick = async () => {
    skip.disabled = true;
    try { await saveEpisode(db, { id: plan.ep.id, skipReturn: true }, now); backup(db, fetchImpl); await onDone(); }
    catch (e) { say(msg, e.message, "bad"); skip.disabled = false; }
  };
  const what = plan.frac === 0 ? "Avui, encara descans: un dia bo abans de tornar a córrer." : `Avui, com a molt el ${Math.round(plan.frac * 100)} % d'una sessió fàcil. Res d'intensitat.`;
  return h("section.card", { "aria-labelledby": "h-ret" },
    h("div.card-head", h("h2", { id: "h-ret" }, "Tornada"), h("span.small.muted", `dia ${plan.step} de ${plan.total}`)),
    h("div.steps", { role: "img", "aria-label": `Dia ${plan.step} de ${plan.total}` }, ...Array.from({ length: plan.total }, (_, i) => h("i", { class: i < plan.step - 1 ? "done" : i === plan.step - 1 ? "now" : "" }))),
    h("p", what),
    plan.hold ? h("p.alert.warn", "L'última nit hi ha 2 senyals o més fora del teu habitual: avui el pla no avança.") : null,
    h("p.small.muted", "Si tornen els símptomes, atura't i marca-ho. El pla de la setmana torna quan acabis."),
    h("div.row", skip), msg);
}

/** Targeta dels senyals de Garmin. null si no hi ha ni dades ni cap error per explicar. */
export function healthCard(s, error, { link = true } = {}) {
  const err = error ? h("p.small.alert.warn", error) : null;
  const head = right => h("div.card-head", h("h2", { id: "h-well" }, link ? "Salut" : "Els teus senyals"), right);
  if (!s) return err ? h("section.card", { "aria-labelledby": "h-well" }, head(null), err) : null;
  const tile = x => {
    const word = x.out ? x.off : x.drift ? x.off + " fa dies" : null;
    return h("div.stat", { dataset: { tone: word ? "warn" : "ok" } }, h("b", num(x.value, x.dec), x.unit ? h("small", " " + x.unit) : null),
      h("span", x.label, word ? h("em", ` ${word}`) : null), x.base ? h("span.usual", `habitual ${range(x)}`) : null);
  };
  const n = s.signals.length;
  return h("section.card", { "aria-labelledby": "h-well", dataset: { tone: s.stale ? "" : s.tone } },
    head(h("span.small.muted", s.stale ? `Dades de fa ${s.ageDays} dies` : s.ageDays ? `Nit del ${dm(s.date)}` : "Aquesta nit")),
    s.hasBase && n ? h("p.big", h("b", String(s.nOut)), h("span.muted", ` de ${n} ${n === 1 ? "senyal" : "senyals"} fora de l'habitual`)) : null,
    h("div.stats.pairs", ...s.signals.map(tile),
      s.sleep ? h("div.stat", { dataset: { tone: s.sleep.level ? "warn" : "ok" } }, h("b", hm(s.sleep.sec)), h("span", "Son", s.sleep.level ? h("em", " " + s.sleep.level) : null), s.sleep.score != null ? h("span.usual", `puntuació ${s.sleep.score}`) : null) : null,
      s.bb != null ? h("div.stat", h("b", fmtInt(s.bb)), h("span", "Body Battery"), h("span.usual", "en despertar")) : null),
    s.waiting ? h("p.small.muted", "La nit d'avui encara no ha arribat de Garmin: això és de l'última que hi ha.") : null,
    h("p", s.stale ? "Les últimes dades de Garmin són velles: sincronitza el rellotge amb Garmin Connect." : healthAdvice(s)),
    err,
    link ? h("a.small", { href: "#/salut" }, "Obre Salut") : null);
}

/** Son: deute de 7 dies i horari. null si no hi ha prou nits. */
export function sleepCard(w, now) {
  const day = lastSleepDay(w, now), s = day && sleepSummary(w, day);
  if (!s) return null;
  const adv = s.debtMin == null ? "Garmin no ha donat la teva necessitat de son: no es pot calcular el deute."
    : s.tone === "ok" ? "Vas al dia de son." : s.tone === "warn" ? "Vas acumulant son: un parell de nits més llargues ho arreglen." : "Portes molt son endarrerit. Prioritza dormir abans que afegir entrenament.";
  return h("section.card", { "aria-labelledby": "h-sleep" },
    h("div.card-head", h("h2", { id: "h-sleep" }, "Son"), h("span.small.muted", `últimes ${s.nights} nits`)),
    s.debtMin == null ? null : h("p.big", h("b", hm(s.debtMin * 60)), h("span.muted", " de deute")),
    h("div.stats.pairs",
      h("div.stat", h("b", hm(s.avgSec)), h("span", "Mitjana per nit"), s.needMin ? h("span.usual", `en necessites ${hm(s.needMin * 60)}`) : null),
      s.bed != null ? h("div.stat", { dataset: { tone: s.irregular ? "warn" : "ok" } }, h("b", clock(s.bed)), h("span", "Hora d'anar a dormir", s.irregular ? h("em", " irregular") : null), h("span.usual", `±${Math.round(s.bedSd)} min, 14 nits`)) : null),
    h("p", adv),
    s.needNext ? h("p.small.muted", `Per a la nit vinent, Garmin et demana ${hm(s.needNext * 60)}.`) : null);
}

/** Què et passa factura. */
export function costCard(c) {
  const card = (...kids) => h("section.card", { "aria-labelledby": "h-cost" }, h("h2", { id: "h-cost" }, "Què et passa factura"), ...kids);
  if (c.nights < c.need) return c.nights ? card(h("p", `Calen ${c.need} nits comparables i n'hi ha ${c.nights}. Sortirà quan s'hagi baixat més historial.`)) : null;
  const found = costFindings(c);
  const sg = (v, d = 1) => { const t = num(Math.abs(v), d); return (/[1-9]/.test(t) ? (v > 0 ? "+" : "−") : "") + t; };
  return card(
    found.length ? h("ul.list", ...found.map(t => h("li", t))) : h("p", "Cap efecte clar: el que canvia després de cada sessió no es distingeix de la variació normal entre nits."),
    ...c.signals.filter(x => x.rows.length).map(x => {
      const box = h("div.health-chart", h("div.card-head", h("h3", x.label), h("span.small.muted", `canvi en ${x.unit}, ${x.nights} nits`)));
      effectChart(box, { fmt: v => sg(v, Number.isInteger(v) ? 0 : 1), label: `Efecte sobre ${x.label}`,
        rows: x.rows.map(r => ({ label: r.label, first: r.lag === 1, sub: x.rows.some(q => q.key === r.key && q.lag > 1) ? `nit ${r.lag}` : "", eff: r.eff, lo: r.lo, hi: r.hi, cls: !r.clear ? "unsure" : r.bad ? "bad" : "good" })) });
      return box;
    }),
    h("div.health-key", h("span", h("i.k-ill.full"), "Pitjor, clar"), h("span", h("i.k-good"), "Millor, clar"), h("span", h("i.k-unsure"), "No es distingeix de l'atzar")),
    c.few.length ? h("p.small.muted", `Encara sense prou casos: ${c.few.map(f => `${f.label.toLowerCase()} (${f.n})`).join(", ")}. En calen 8.`) : null,
    h("p.small.muted", "Compara cada nit amb les de les 3 setmanes d'abans i de després. La barra és el marge del 99 %. Diu què va junt, no què ho causa."));
}

/** Pantalla Salut. */
export async function renderHealth(root, app) {
  const { db, fetchImpl } = app, now = (app.now || Date.now)();
  const again = () => renderHealth(root, app);
  const histMsg = h("p.small.muted", { role: "status" });
  let span = 90;
  const paint = async error => {
    const [w, eps, acts, str] = [await loadWellness(db), await loadHealth(db), await db.getAll("activities"), await loadStrength(db)];
    const s = healthSummary(w, eps, now), act = activeEpisode(eps, now), ser = healthSeries(w, eps, now, span);
    const add = h("div.stack");
    const closed = () => add.replaceChildren(h("button.btn", { type: "button", onclick: () => add.replaceChildren(episodeForm({ db, fetchImpl, now, onDone: again, onCancel: closed })) }, "No em trobo bé"));
    closed();
    root.replaceChildren(
      h("div.stack", h("p.eyebrow", new Date(now).toLocaleDateString("ca-ES", { weekday: "long", day: "numeric", month: "long" })), h("h1", "Salut")),
      ...[act ? illCard({ db, fetchImpl, now, ep: act, onDone: again }) : null, healthCard(s, error, { link: false })].filter(Boolean));
    if (!act) root.append(h("section.card", { "aria-label": "No em trobo bé" }, add));
    if (!s && !error) root.append(h("section.card.empty", h("h2", "Encara no hi ha dades de Garmin"), h("p", "Sincronitza el rellotge amb Garmin Connect. Si no has connectat mai Garmin, cal posar-ne la clau al Worker.")));
    const sleep = sleepCard(w, now), cost = costCard(trainingCost({ wellness: w, eps, acts, sessions: str.sessions }));
    if (sleep) root.append(sleep);
    if (cost) root.append(cost);
    const chartBox = h("section.card", { "aria-labelledby": "h-90" });
    const withData = ser.signals.filter(x => x.nightly.some(v => v != null));
    if (withData.length) root.append(chartBox);
    const paintCharts = ser => chartBox.replaceChildren(h("h2", { id: "h-90" }, "Evolució"),
      h("div.seg.wide", { role: "group", "aria-label": "Període" }, ...[[90, "90 dies"], [365, "1 any"]].map(([n, l]) => h("button", { type: "button", "aria-pressed": String(span === n), onclick: () => { span = n; paintCharts(healthSeries(w, eps, now, n)); } }, l))),
      histMsg,
      h("div.health-key",
        h("span", h("i.k-line"), "Mitjana de 7 dies"), h("span", h("i.k-dot"), "Cada nit"), h("span", h("i.k-dot.out"), "Nit fora, cap al costat dolent"), h("span", h("i.k-band"), "El teu habitual"), h("span", h("i.k-ill"), "Malalt")),
      ...ser.signals.filter(x => x.nightly.some(v => v != null)).map(x => {
        const box = h("div.health-chart"), last = x.avg7.at(-1);
        box.append(h("div.card-head", h("h3", x.label), h("span.small.muted", (last == null ? "" : `7 dies: ${num(last, x.dec ?? 0)}${x.unit ? " " + x.unit : ""}`) + (x.base ? ` · habitual ${range(x)}` : ""))));
        lineChart(box, { labels: ser.labels, height: 165, legend: false, bad: x.dir, spans: ser.ill, band: x.base ? [x.base.lo, x.base.hi] : undefined, xFmt: dm, yFmt: v => num(v, x.dec ?? (Number.isInteger(v) ? 0 : 1)),
          label: `${x.label}, ${span === 90 ? "últims 90 dies" : "últim any"}`, series: [{ key: "n", name: "nit", cls: "night", values: x.nightly, dots: true }, { key: "a", name: "7 dies", cls: "s1", values: x.avg7, endLabel: true }] });
        return box;
      }),
      h("p.small.muted", `L'habitual és la mediana de ${HEALTH.baselineDays} dies, sense l'última setmana ni els dies malalt. Un senyal és fora quan se'n separa ${num(HEALTH.out, 1)} desviacions cap al costat dolent. No és un diagnòstic.`));
    if (withData.length) paintCharts(ser);
    const cal = calibration(w, eps, now), hits = new Map(cal.episodes.map(x => [x.ep.id, x]));
    const fired = e => { const x = hits.get(e.id); return !x || x.hit == null ? "Sense prou dades per saber si hauria saltat l'avís." : !x.hit ? "L'avís no hauria saltat."
      : `L'avís hauria saltat ${x.day === 0 ? "el primer dia" : x.day < 0 ? `${-x.day} ${x.day === -1 ? "dia" : "dies"} abans` : `${x.day} ${x.day === 1 ? "dia" : "dies"} després`}.`; };
    const addPast = h("div.stack");
    const pastClosed = () => addPast.replaceChildren(h("button.btn", { type: "button", onclick: () => addPast.replaceChildren(episodeForm({ db, fetchImpl, now, past: true, onDone: again, onCancel: pastClosed })) }, "Afegeix una malaltia passada"));
    pastClosed();
    const past = eps.filter(e => !e.deleted && e.end).sort((a, b) => b.date.localeCompare(a.date));
    root.append(h("section.card", { "aria-labelledby": "h-eps" }, h("h2", { id: "h-eps" }, "Dies malalt"),
      past.length ? h("ul.list", ...past.map(e => {
        const li = h("li"), msg = h("div.msg", { role: "status" });
        const row = () => {
          let sure = false;
          const del = h("button.btn.small.danger", { type: "button" }, "Esborra");
          del.onclick = async () => {
            if (!sure) { sure = true; del.textContent = "Segur?"; return; }
            try { await removeEpisode(db, e, now); backup(db, fetchImpl); await again(); } catch (err) { say(msg, err.message, "bad"); }
          };
          li.replaceChildren(h("div.li", h("div", h("b", e.date === e.end ? dm(e.date) : `${dm(e.date)} – ${dm(e.end)}`), h("p.small.muted", e.symptoms.join(", ") || "Sense símptomes anotats"), h("p.small", fired(e))),
            h("div.row", h("button.btn.small", { type: "button", onclick: () => li.replaceChildren(episodeForm({ db, fetchImpl, now, ep: e, onDone: again, onCancel: row })) }, "Canvia"), del)), msg);
        };
        row(); return li;
      })) : h("p.small.muted", "Cap anotat. Si recordes quan vas estar malalt aquest any, afegeix-ho: servirà per veure si els avisos haurien saltat."),
      cal.nights >= 60 ? h("p.small.muted", `En ${fmtInt(cal.nights)} nits sense estar malalt, l'avís hauria saltat ${fmtInt(cal.alarms)} vegades (${num(cal.alarms / cal.nights * 100)} %).`) : null, addPast));
  };
  await paint(null);
  const net = { now, ...(fetchImpl ? { fetchImpl } : {}) }, r0 = await pullWellness(db, net);
  // L'historial d'un any arriba per trams. Si surts de la pestanya s'atura i continua la pròxima vegada.
  const r = await pullHistory(db, r0, { ...net, sleep: app.sleep, alive: () => root.isConnected, onStep: d => { histMsg.textContent = `Baixant l'historial de Garmin: ja és al mòbil des del ${d ? dm(d) : "—"}.`; } });
  histMsg.textContent = "";
  const error = wellnessError(r);
  // Si has començat a omplir un formulari, no es repinta a sobre.
  if ((r0.changed || r.changed || error) && root.isConnected && !root.querySelector(".ill-form")) await paint(error);
}

/** Error de la baixada que val la pena ensenyar. Sense clau o amb un Worker antic no hi ha res a dir. */
export const wellnessError = r => r.ok ? r.warning || null : r.reason === "garmin" || r.reason === "auth" ? r.message : null;
