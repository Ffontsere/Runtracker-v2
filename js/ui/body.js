// RunTracker v2 — pantalla Cos: pes com a tendència, cintura, greix i proteïna.

import { h, say } from "./dom.js";
import { lineChart } from "./chart.js";
import { bodySummary } from "../engine/body.js";
import { dateStr } from "../engine/dates.js";
import { loadBody, addEntry, deleteEntry, FIELDS, sexOf } from "../data/body.js";
import { getSettings } from "../data/config.js";
import { syncSoon } from "../data/sync.js";

const fmt = (v, n = 1) => v == null ? "—" : Number(v).toLocaleString("ca-ES", { minimumFractionDigits: n, maximumFractionDigits: n });
const short = ds => { const [, m, d] = ds.split("-"); return `${+d}/${+m}`; };

/** Pes dels últims 90 dies: cada pesada i la mitjana de 7 dies. */
function weightChart(entries, today) {
  const from = dateStr(new Date(Date.parse(today + "T12:00:00") - 90 * 864e5));
  const by = new Map(entries.filter(e => e.weight > 0 && e.date >= from && e.date <= today).map(e => [e.date, e.weight]));
  if (by.size < 2) return h("p.small.muted", "La línia del pes surt a partir de la segona pesada.");
  const first = [...by.keys()].sort()[0], last = [...by.keys()].sort().at(-1), labels = [];
  for (let t = Date.parse(first + "T12:00:00"); ; t += 864e5) { const d = dateStr(new Date(t)); labels.push(d); if (d >= last) break; }
  const values = labels.map(d => by.get(d) ?? null);
  const avg = labels.map((d, i) => { if (values[i] == null) return null; const w = values.slice(Math.max(0, i - 6), i + 1).filter(v => v != null); return w.reduce((x, y) => x + y, 0) / w.length; });
  const ys = [...by.values()], box = h("div");
  lineChart(box, { labels, height: 160, legend: false, xFmt: short, yFmt: v => fmt(v), label: `Pes del ${short(first)} al ${short(last)}: de ${fmt(by.get(first))} a ${fmt(by.get(last))} kg`,
    series: [{ key: "w", name: "pesada", cls: "night", values, dots: true }, { key: "a", name: "7 dies", cls: "s1", values: avg, join: true, endLabel: true }] });
  box.append(h("p.small.muted", `Punts, cada pesada (${fmt(Math.min(...ys))}–${fmt(Math.max(...ys))} kg); línia, mitjana de 7 dies.`));
  return box;
}

/**
 * @param {HTMLElement} root
 * @param {{db, now?:()=>number, win?:Window, noSync?:boolean}} app
 */
export async function renderBody(root, app) {
  const { db } = app;
  const win = app.win || window;
  const today = dateStr(new Date((app.now || Date.now)()));
  const settings = await getSettings(db);
  const entries = await loadBody(db);
  const height = settings.height || null;
  const sex = sexOf(settings.sex);
  const sync = () => { if (!app.noSync) syncSoon(db); };
  const again = () => renderBody(root, app);

  root.replaceChildren(h("div.stack", h("p.eyebrow", height ? `Alçada ${fmt(height)} cm` : "Cos"), h("h1", "Cos")));

  if (!entries.length) {
    root.append(h("section.card", { "aria-labelledby": "h-first" },
      h("h2", { id: "h-first" }, "Comença amb les teves mesures"),
      h("p", "Omple el formulari de sota amb el pes i, si vols, la cintura, el coll i el maluc.",
        height ? null : [" Posa també l'alçada al ", h("a", { href: "#/perfil" }, "Perfil"), "."]),
      h("p.small.muted", "Si ja en tenies en un altre mòbil, arriben soles amb la còpia.")));
  } else {
    // Registre ràpid: el pes d'avui, un sol camp. La resta de mesures, al formulari complet de sota.
    const qIn = h("input.input", { id: "q-weight", type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "72,0" });
    const qMsg = h("div.msg");
    const qBtn = h("button.btn.primary", { type: "submit" }, "Desa el pes");
    const already = entries.some(e => e.date === today && e.weight != null);
    root.append(h("form.card.quick", { novalidate: true, "aria-labelledby": "h-quick", onsubmit: async ev => {
      ev.preventDefault();
      const v = +qIn.value.replace(",", ".");
      if (!(v >= 30 && v <= 200)) return say(qMsg, "Escriu el pes en kg, entre 30 i 200.", "bad");
      qBtn.disabled = true;
      try { await addEntry(db, { date: today, weight: v }); sync(); await again(); }
      catch (e) { say(qMsg, e.message, "bad"); qBtn.disabled = false; }
    } },
      h("div.card-head", h("h2", { id: "h-quick" }, "Pes d'avui"), already ? h("span.status.ok", "Fet") : null),
      h("div.with-btn", h("div.unit", { style: "flex:1" }, qIn, h("span", "kg")), qBtn),
      h("label", { for: "q-weight", class: "small muted" }, "Al matí, en dejú."), qMsg));
    const r = bodySummary(entries, { height, sex }, today);
    if (r.signal) root.append(h("p.msg.warn", r.signal.text));
    const tr = r.trend;
    const tile = (label, value, unit, note, cls = "", wide = false) =>
      h("div", { class: "tile" + (wide ? " wide" : "") }, h("p.eyebrow", label), h("p.tile-v", value, unit ? h("small", unit) : null), note ? h("p", { class: "small " + (cls || "muted") }, note) : null);
    root.append(h("section.tiles", { "aria-label": "Resum del cos" },
      h("div.tile.wide", h("p.eyebrow", "Pes · mitjana de 7 dies"), h("p.tile-v", fmt(r.weight), h("small", "kg")),
        h("p.small.muted", tr ? `${tr.delta > 0 ? "+" : ""}${fmt(tr.delta)} kg en 4 setmanes (${tr.perWeek > 0 ? "+" : ""}${fmt(tr.perWeek, 2)} kg per setmana)`
          : `${r.weightN} ${r.weightN === 1 ? "pesada" : "pesades"} en 7 dies. La tendència surt quan hi hagi pesades de fa 4 setmanes.`),
        h("div.chart", weightChart(entries, today))),
      height ? tile("Cintura / alçada", fmt(r.waistHeight, 2), "", r.waistHeightRead ? r.waistHeightRead.text : "Falta la cintura", r.waistHeightRead ? r.waistHeightRead.level : "")
        : h("div.tile", h("p.eyebrow", "Cintura / alçada"), h("p.small", "Posa l'alçada al ", h("a", { href: "#/perfil" }, "Perfil"), ".")),
      tile("Cintura / maluc", fmt(r.waistHip, 2), "", r.waistHipRead ? r.waistHipRead.text : "Opcional: afegeix el maluc", r.waistHipRead ? r.waistHipRead.level : ""),
      tile("Greix · Marina", fmt(r.navyFat), "%", `Bàscula: ${r.scaleFat != null ? fmt(r.scaleFat) + " %" : "—"}`),
      tile("Massa magra", fmt(r.lean), "kg", "Pes × (1 − greix Marina)"),
      tile("Proteïna d'avui", r.protein ? String(r.protein.g) : "—", "g", r.protein ? `1,6 g per kg · ${r.protein.lo}–${r.protein.hi} g en 3–4 àpats` : "Registra el pes", "", true)));
  }

  // ── Nova mesura ──
  const msg = h("div.msg");
  const dateIn = h("input.input", { id: "b-date", type: "date", value: today, max: today });
  const inputs = Object.fromEntries(FIELDS.map(([k]) => [k, h("input.input", { id: "b-" + k, type: "text", inputmode: "decimal", autocomplete: "off" })]));
  const field = k => { const [, label, , , , unit] = FIELDS.find(f => f[0] === k); return h("div.field", h("label", { for: "b-" + k }, label), h("div.unit", inputs[k], h("span", unit))); };
  const saveBtn = h("button.btn.primary", { type: "submit" }, "Desa la mesura");
  const form = h("form.card", { novalidate: true, "aria-labelledby": "h-new", onsubmit: async ev => {
    ev.preventDefault();
    const input = { date: dateIn.value || today };
    for (const k of Object.keys(inputs)) { const v = inputs[k].value.replace(",", "."); input[k] = v === "" ? null : +v; }
    saveBtn.disabled = true;
    try { await addEntry(db, input); sync(); await again(); say(root.querySelector("#b-msg"), "Mesura desada.", "ok"); }
    catch (e) { say(msg, e.message, "bad"); saveBtn.disabled = false; }
  } },
    h("h2", { id: "h-new" }, "Nova mesura"),
    h("div.grid2", h("div.field", h("label", { for: "b-date" }, "Data"), dateIn), field("weight")),
    h("div.grid3", field("waist"), field("neck"), field("hip")),
    field("scaleFat"),
    h("p.small.muted", "Pesa't al matí, en dejú. La cintura, a l'altura del melic després d'expirar. Omple només el que hagis mesurat."),
    h("div", { id: "b-msg", class: "msg" }), msg, h("div.row", saveBtn));
  root.append(form);

  // ── Llista ──
  if (entries.length) {
    root.append(h("section.card", { "aria-labelledby": "h-list" },
      h("h2", { id: "h-list" }, "Mesures"),
      h("ul.list", ...entries.slice().reverse().slice(0, 30).map(e => h("li.li",
        h("div", h("b", short(e.date)), h("p.small.muted", [e.weight && fmt(e.weight) + " kg", e.waist && "cintura " + fmt(e.waist), e.neck && "coll " + fmt(e.neck), e.hip && "maluc " + fmt(e.hip), e.scaleFat && "bàscula " + fmt(e.scaleFat) + " %"].filter(Boolean).join(" · "))),
        h("button.btn.quiet.small", { type: "button", "aria-label": `Esborra la mesura del ${short(e.date)}`, onclick: async () => {
          if (!win.confirm(`Vols esborrar la mesura del ${short(e.date)}?`)) return;
          await deleteEntry(db, e.id); sync(); await again();
        } }, "Esborra"))))));
  }
}
