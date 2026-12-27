// RunTracker v2 — Salut: la targeta d'Avui, el formulari de «No em trobo bé» i la pestanya amb els 90 dies (#/salut).

import { h, say, fmtInt } from "./dom.js";
import { lineChart } from "./chart.js";
import { dateStr } from "../engine/dates.js";
import { HEALTH, SYMPTOMS, healthSummary, healthAdvice, healthSeries, activeEpisode, episodeDays, episodeWarning } from "../engine/health.js";
import { loadHealth, saveEpisode, closeEpisode, removeEpisode } from "../data/health.js";
import { loadWellness, pullWellness } from "../data/garmin.js";
import { syncSoon } from "../data/sync.js";

const num = (v, d = 0) => v.toLocaleString("ca-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const dm = ds => { const [, m, d] = ds.split("-"); return `${+d}/${+m}`; };
const hm = sec => { const t = Math.round(sec / 60); return `${Math.floor(t / 60)} h ${String(t % 60).padStart(2, "0")}`; };
const range = s => `${num(s.base.lo, s.dec)}–${num(s.base.hi, s.dec)}`;

/** Còpia al Worker després d'un canvi. Si falla, el Perfil ho diu i es torna a provar en obrir l'app. */
const backup = (db, fetchImpl) => { syncSoon(db, fetchImpl ? { fetchImpl } : {}).then(r => { if (!r.ok && !r.skipped) console.warn("Còpia de Salut:", (r.errors || []).join("; ")); }); };

/** Formulari d'un episodi: nou, obert o tancat. */
export function episodeForm({ db, fetchImpl, now, ep = null, onDone, onCancel }) {
  const today = dateStr(new Date(now)), picked = new Set(ep ? ep.symptoms : []);
  const from = h("input.input", { type: "date", id: "ill-from", max: today, value: ep ? ep.date : today });
  const to = ep && ep.end ? h("input.input", { type: "date", id: "ill-to", max: today, value: ep.end }) : null;
  const msg = h("div.msg", { role: "status" });
  const save = h("button.btn.primary", { type: "button" }, "Desa");
  save.onclick = async () => {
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
    const word = x.out ? x.off : x.drift ? "7 dies " + (x.off === "alt" ? "alt" : x.off) : null;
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
    h("p", s.stale ? "Les últimes dades de Garmin són velles: sincronitza el rellotge amb Garmin Connect." : healthAdvice(s)),
    err,
    link ? h("a.small", { href: "#/salut" }, "Obre Salut") : null);
}

/** Pantalla Salut. */
export async function renderHealth(root, app) {
  const { db, fetchImpl } = app, now = (app.now || Date.now)();
  const again = () => renderHealth(root, app);
  const paint = async error => {
    const [w, eps] = [await loadWellness(db), await loadHealth(db)];
    const s = healthSummary(w, eps, now), act = activeEpisode(eps, now), ser = healthSeries(w, eps, now);
    const add = h("div.stack");
    const closed = () => add.replaceChildren(h("button.btn", { type: "button", onclick: () => add.replaceChildren(episodeForm({ db, fetchImpl, now, onDone: again, onCancel: closed })) }, "No em trobo bé"));
    closed();
    root.replaceChildren(
      h("div.stack", h("p.eyebrow", new Date(now).toLocaleDateString("ca-ES", { weekday: "long", day: "numeric", month: "long" })), h("h1", "Salut")),
      ...[act ? illCard({ db, fetchImpl, now, ep: act, onDone: again }) : null, healthCard(s, error, { link: false })].filter(Boolean));
    if (!act) root.append(h("section.card", { "aria-label": "No em trobo bé" }, add));
    if (!s && !error) root.append(h("section.card.empty", h("h2", "Encara no hi ha dades de Garmin"), h("p", "Sincronitza el rellotge amb Garmin Connect. Si no has connectat mai Garmin, cal posar-ne la clau al Worker.")));
    const withData = ser.signals.filter(x => x.nightly.some(v => v != null));
    if (withData.length) root.append(h("section.card", { "aria-labelledby": "h-90" }, h("h2", { id: "h-90" }, "Els últims 90 dies"),
      h("div.health-key",
        h("span", h("i.k-line"), "Mitjana de 7 dies"), h("span", h("i.k-dot"), "Cada nit"), h("span", h("i.k-band"), "El teu habitual"), h("span", h("i.k-ill"), "Malalt")),
      ...withData.map(x => {
        const box = h("div.health-chart"), last = x.avg7.at(-1);
        box.append(h("div.card-head", h("h3", x.label), h("span.small.muted", (last == null ? "" : `7 dies: ${num(last, x.dec ?? 0)}${x.unit ? " " + x.unit : ""}`) + (x.base ? ` · habitual ${range(x)}` : ""))));
        lineChart(box, { labels: ser.labels, height: 130, legend: false, spans: ser.ill, band: x.base ? [x.base.lo, x.base.hi] : undefined, xFmt: dm, yFmt: v => num(v, x.dec ?? (Number.isInteger(v) ? 0 : 1)),
          label: `${x.label}, últims 90 dies`, series: [{ key: "n", name: "nit", cls: "night", values: x.nightly, dots: true }, { key: "a", name: "7 dies", cls: "s1", values: x.avg7 }] });
        return box;
      }),
      h("p.small.muted", `L'habitual és la mediana de ${HEALTH.baselineDays} dies, sense l'última setmana ni els dies malalt. Un senyal és fora quan se'n separa ${num(HEALTH.out, 1)} desviacions cap al costat dolent. No és un diagnòstic.`)));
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
          li.replaceChildren(h("div.li", h("div", h("b", e.date === e.end ? dm(e.date) : `${dm(e.date)} – ${dm(e.end)}`), h("p.small.muted", e.symptoms.join(", ") || "Sense símptomes anotats")),
            h("div.row", h("button.btn.small", { type: "button", onclick: () => li.replaceChildren(episodeForm({ db, fetchImpl, now, ep: e, onDone: again, onCancel: row })) }, "Canvia"), del)), msg);
        };
        row(); return li;
      })) : h("p.small.muted", "Cap anotat.")));
  };
  await paint(null);
  const r = await pullWellness(db, { now, ...(fetchImpl ? { fetchImpl } : {}) });
  const error = wellnessError(r);
  // Si has començat a omplir un formulari, no es repinta a sobre.
  if ((r.changed || error) && !root.querySelector(".ill-form")) await paint(error);
}

/** Error de la baixada que val la pena ensenyar. Sense clau o amb un Worker antic no hi ha res a dir. */
export const wellnessError = r => r.ok ? r.warning || null : r.reason === "garmin" || r.reason === "auth" ? r.message : null;
