// RunTracker v2 — resum d'una setmana (#/setmana o #/setmana/AAAA-MM-DD): km, sortides, força, 80/20,
// la més llarga i la més ràpida, i comparació amb les 4 setmanes anteriors. S'hi va des d'Avui.

import { h, fmtInt, fmtPace, fmtDur } from "./dom.js";
import { weekSummary } from "../engine/insights.js";
import { weekKey, dateStr } from "../engine/dates.js";
import { loadStrength } from "../data/strength.js";
import { loadWellness } from "../data/garmin.js";
import { loadHealth } from "../data/health.js";
import { weekHealth } from "../engine/health.js";
import { sleepSummary } from "../engine/sleep.js";

const dec = (n, d = 1) => n == null ? "—" : Number(n).toLocaleString("ca-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const dm = ds => { const [, m, d] = ds.split("-"); return `${+d}/${+m}`; };
const addDays = (ds, n) => { const d = new Date(ds + "T12:00:00"); d.setDate(d.getDate() + n); return dateStr(d); };
const isoWeek = ds => { const d = new Date(ds + "T12:00:00"); d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7); const y = new Date(d.getFullYear(), 0, 4); return 1 + Math.round(((d - y) / 864e5 - 3 + (y.getDay() + 6) % 7) / 7); };

const join = xs => xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " i " + xs.at(-1);
const hm = min => `${Math.floor(Math.round(min) / 60)} h ${String(Math.round(min) % 60).padStart(2, "0")}`;
const LINK = {
  "up-bad": ["bad", "Has carregat més i la recuperació no acompanya: afluixa la setmana vinent."],
  "up-ok": ["", "Has carregat més i els senyals ho aguanten."],
  "down-bad": ["warn", "Has carregat menys i els senyals tot i així no acompanyen: segurament no és l'entrenament. Mira el son, l'estrès o si estàs covant alguna cosa."],
  "same-bad": ["warn", "Amb la càrrega de sempre, els senyals no acompanyen: vigila el son i l'estrès abans de pujar."],
  ok: ["", "La càrrega i la recuperació van juntes."],
};
/** Tres línies de salut de la setmana. null sense dades de Garmin. */
function healthLines(w, eps, acts, week, now) {
  const x = weekHealth(w, eps, acts, week, now);
  if (!x) return null;
  const s = sleepSummary(w, x.day), [tone, text] = LINK[x.link];
  const pct = x.ratio == null ? "" : ` Càrrega: ${fmtInt(x.load)}, ${x.ratio >= 1 ? "+" : "−"}${fmtInt(Math.round(Math.abs(x.ratio - 1) * 100))} % sobre les 4 setmanes anteriors.`;
  const row = (t, k, v) => h("li", h("p", { class: "alert " + t }, h("span", h("b", k + ". "), v)));
  return h("section.card", { "aria-labelledby": "h-wh" }, h("div.card-head", h("h2", { id: "h-wh" }, "Salut"), h("span.small.muted", "7 dies fins al " + dm(x.day))),
    h("ul.list",
      row(x.drift.length >= 2 ? "bad" : x.drift.length ? "warn" : "", "Senyals", !x.hasBase ? "encara no hi ha prou nits per comparar." : x.drift.length ? `lluny del teu habitual: ${join(x.drift)}.` : "al teu habitual."),
      s ? row(s.tone === "ok" ? "" : s.tone, "Son", `${hm(s.avgSec / 60)} de mitjana` + (s.debtMin == null ? "." : s.debtMin ? `, ${hm(s.debtMin)} de deute.` : ", sense deute.")) : null,
      x.illDays ? row("warn", "Malalt", `${x.illDays} ${x.illDays === 1 ? "dia" : "dies"}. La càrrega no es compara.`) : x.hasBase ? row(tone, "Càrrega i recuperació", text + pct) : null),
    h("a.small", { href: "#/salut" }, "Obre Salut"));
}

export async function renderWeek(root, app, param) {
  const { db } = app;
  const now = (app.now || Date.now)();
  const acts = await db.getAll("activities");
  const { sessions } = await loadStrength(db);
  const wellness = await loadWellness(db), episodes = await loadHealth(db);
  const cur = weekKey(dateStr(new Date(now)));
  // Per defecte, la setmana passada si avui és dilluns o dimarts (la d'ara encara diu poc); si no, la d'ara.
  const dow = new Date(now).getDay();
  const week = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? weekKey(param) : (dow === 1 || dow === 2 ? addDays(cur, -7) : cur);
  const s = weekSummary({ acts, now, sessions }, week);
  const link = (a, label) => a ? h("a.hl", { href: `#/activitats/${encodeURIComponent(a.id)}` },
    h("span.small.muted", label), h("b", label === "Més ràpida" ? `${fmtPace(a.pace)}/km` : `${dec(a.distance)} km`), h("span.small.muted", dm(a.date))) : null;
  const pol = s.pol;
  root.replaceChildren(
    h("div.stack",
      h("a.back", { href: "#/avui" }, "← Avui"),
      h("p.eyebrow", `Setmana ${isoWeek(week)}, del ${dm(week)} al ${dm(s.end)}${s.open ? ", encara oberta" : ""}`),
      h("h1", `${dec(s.km)} km`),
      s.deltaPct == null ? null : h("p", { style: "font-weight:800;color:var(--gold)" },
        `${s.deltaPct > 0 ? "+" : ""}${s.deltaPct} % sobre la mitjana de les 4 setmanes anteriors (${dec(s.prevAvg)} km)`)),
    h("section.stats", { "aria-label": "Xifres de la setmana" },
      h("div.stat", h("b", String(s.runs)), h("span", s.runs === 1 ? "sortida" : "sortides")),
      h("div.stat", h("b", fmtDur(s.duration)), h("span", "temps")),
      h("div.stat", h("b", fmtInt(s.ascent)), h("span", "m de pujada")),
      h("div.stat", h("b", fmtInt(s.load)), h("span", "càrrega (TRIMP)")),
      h("div.stat", h("b", String(s.strength)), h("span", s.strength === 1 ? "sessió de força" : "sessions de força")),
      h("div.stat", h("b", pol.pctEasy == null ? "—" : pol.pctEasy + " %"), h("span", "temps fàcil"))),
    ...[healthLines(wellness, episodes, acts, week, now)].filter(Boolean),
    s.runs ? h("section.card", { "aria-labelledby": "h-best" }, h("h2", { id: "h-best" }, "Les millors"),
      h("div.hls", link(s.longest, "Més llarga"), link(s.fastest, "Més ràpida"))) : h("section.card.empty", h("h2", "Cap sortida aquesta setmana")),
    pol.pctEasy == null ? null : h("section.card", { "aria-labelledby": "h-pol" },
      h("div.card-head", h("h2", { id: "h-pol" }, "Fàcil i intens"), h("span.small.muted", "objectiu: 80 % fàcil")),
      h("div.zbar", { role: "img", "aria-label": `${pol.easy} min fàcils i ${pol.hard} min intensos` },
        h("i", { style: `flex:${pol.easy || 0.0001};background:var(--z2)` }), h("i", { style: `flex:${pol.hard || 0.0001};background:var(--z4)` })),
      h("p.small", `${fmtInt(pol.easy)} min a Z1–Z2 i ${fmtInt(pol.hard)} min a Z3 o més. ` +
        (pol.exactShare < 0.5 ? "Estimat amb la FC mitjana de cada sortida: falten dades segon a segon." : pol.ok ? "Bona distribució." : "Massa temps intens: el rodatge fàcil ha de ser fàcil de debò."))),
    h("nav.row.prevnext", { "aria-label": "Altres setmanes" },
      h("a.btn", { href: `#/setmana/${addDays(week, -7)}` }, `← ${dm(addDays(week, -7))}`),
      week < cur ? h("a.btn", { href: `#/setmana/${addDays(week, 7)}` }, `${dm(addDays(week, 7))} →`) : h("span")));
}
