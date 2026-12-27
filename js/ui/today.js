// RunTracker v2 — pantalla Avui: estat del dia, setmana, millor hora per córrer i proteïna.

import { h, say, fmtInt, fmtPace } from "./dom.js";
import { todaySummary, bestWindow } from "../engine/today.js";
import { proteinTarget, bodySummary } from "../engine/body.js";
import { loadBody, sexOf } from "../data/body.js";
import { dateStr } from "../engine/dates.js";
import { getForecast, setLocation, askPosition } from "../data/weather.js";
import { getSettings } from "../data/config.js";
import { loadWellness, pullWellness } from "../data/garmin.js";
import { loadHealth } from "../data/health.js";
import { healthSummary, activeEpisode, returnPlan } from "../engine/health.js";
import { healthCard, illCard, returnCard, episodeForm, wellnessError } from "./health.js";
import { loadStrength } from "../data/strength.js";
import { nextSession, strengthDaily, strengthContext, runTypeFor } from "../engine/schedule.js";
import { WXW } from "../engine/weather.js";
import { SESSIONS, fatigueState } from "../engine/strength.js";
import { activeZoneBounds } from "../engine/physio.js";
import { weekKey } from "../engine/dates.js";
import { routeMap, weekLap, profileWithStripe } from "./maps.js";
import { alerts, planWeek, planToICS, polarization } from "../engine/insights.js";

const TONE = { fresc: "ok", assimilant: "ok", carregat: "warn", sobrecarregat: "bad" };
const dec = (n, d = 1) => n == null ? "—" : n.toLocaleString("ca-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const sign = n => n == null ? "" : (n > 0 ? "+" : n < 0 ? "−" : "") + dec(Math.abs(n));
export { fmtPace } from "./dom.js";
const hh = h0 => String(h0).padStart(2, "0") + ":00";

/**
 * @param {HTMLElement} root
 * @param {{db, fetchImpl?, now?:()=>number, geo?}} app
 */
export async function renderToday(root, app) {
  const { db } = app;
  const now = (app.now || Date.now)();
  const fetchImpl = app.fetchImpl || ((...a) => fetch(...a));
  const dateLabel = new Date(now).toLocaleDateString("ca-ES", { weekday: "long", day: "numeric", month: "long" });
  root.replaceChildren(h("div.stack", h("p.eyebrow", dateLabel), h("h1", "Avui")));

  const acts = await db.getAll("activities");
  const settings = await getSettings(db);
  if (!acts.length) {
    root.append(h("section.card.empty", h("h2", "Encara no hi ha sortides"),
      h("p", "Connecta Strava o importa les dades de la v1 per veure com estàs avui."),
      h("p", h("a.btn.primary", { href: "#/perfil" }, "Ves al Perfil"))));
    return;
  }

  const { sessions } = await loadStrength(db);
  const s = todaySummary({ acts, settings, now, extraDaily: strengthDaily(sessions) });

  // Salut: si has dit que no et trobes bé, això mana sobre l'Estat, la sessió i el pla. Els senyals de Garmin sols, no.
  const episodes = await loadHealth(db);
  let wellness = await loadWellness(db);
  const ill = activeEpisode(episodes, now);
  const back = returnPlan(episodes, wellness, now);
  const again = () => renderToday(root, app);
  const illBox = h("div");
  const healthNote = h("p.verdict-note", { hidden: true });
  const illBtn = ill ? null : h("button.btn", { type: "button", onclick: () => {
    illBox.replaceChildren(h("section.card", { "aria-labelledby": "h-ill" }, h("h2", { id: "h-ill" }, "Què tens?"),
      episodeForm({ db, fetchImpl, now, onDone: again, onCancel: () => illBox.replaceChildren() })));
    if (illBox.scrollIntoView) illBox.scrollIntoView({ behavior: "smooth", block: "start" });
  } }, "No em trobo bé");

  // Mapa: les teves rutes i la darrera, pintada per zones si n'hi ha les dades segon a segon.
  const lastStreams = s.last ? await db.get("streams", s.last.id) : null;
  const bounds = activeZoneBounds({ acts, settings, now, streamCache: {} });
  const map = s.last ? routeMap({ acts, focus: acts.find(a => a.id === s.last.id), streams: lastStreams, bounds, W: 390, H: 300,
    label: "Les teves rutes; destacada, la darrera sortida" + (lastStreams ? ", pintada per zones de pulsacions" : "") }) : null;

  // ── Estat del dia ──
  if (s.status) {
    const st = s.status;
    const advice = st.phrase.split(" — ")[1] || "";
    root.append(h("section.card.verdict", { "aria-labelledby": "h-state", dataset: { tone: ill ? "bad" : back ? "warn" : TONE[st.key] || "" } },
      map ? h("div.hero-art", { style: "margin:-4px -20px 0" }, map) : null,
      h("div.card-head", h("p.eyebrow", { id: "h-state" }, "Estat"),
        s.recovery && s.recovery.remaining > 0 ? h("span.status.warn", `Recuperant ${s.recovery.remaining} h`) : h("span.status.ok", "Recuperat")),
      h("p.verdict-label", ill ? "Descansa" : back ? "Amb calma" : st.label),
      h("p", ill ? "Has dit que no et trobes bé: avui no entrenis, digui el que digui la càrrega."
        : back ? "Tornes d'uns dies malalt: res d'intensitat, encara que la càrrega digui que estàs fresc."
        : advice.charAt(0).toUpperCase() + advice.slice(1)),
      healthNote,
      h("div.stats",
        h("div.stat", h("b", sign(s.tsb) || "0"), h("span", "Forma (TSB)")),
        h("div.stat", h("b", st.acwr == null ? "—" : dec(st.acwr, 2)), h("span", "ACWR")),
        h("div.stat", h("b", dec(s.ctl)), h("span", "Fitness (CTL)"))),
      s.ctlDelta28 == null ? null : h("p.small.muted", `El fitness ${s.ctlDelta28 > 0 ? "puja" : s.ctlDelta28 < 0 ? "baixa" : "es manté"}: ${sign(s.ctlDelta28) || "0"} en les últimes 4 setmanes.`),
      illBtn ? h("div.row", illBtn) : null));
  } else if (illBtn) root.append(h("section.card", h("div.row", illBtn)));
  root.append(illBox);
  if (ill) illBox.append(illCard({ db, fetchImpl, now, ep: ill, onDone: again }));
  else if (back) illBox.append(returnCard({ db, fetchImpl, now, plan: back, onDone: again }));

  // ── Avisos ──
  const fcCache = await db.getKV("wxfc");
  const pain = acts.filter(a => Array.isArray(a.pain) && a.pain.length).map(a => ({ date: a.date, where: a.pain.join(", ") }))
    .sort((x, y) => y.date.localeCompare(x.date));
  const nsA = nextSession(sessions, settings, now);
  const al = alerts({ acts, now, settings, sessions, strengthDue: nsA.due && !nsA.doneToday, forecast: fcCache ? fcCache.hours : null, pain })
    .filter(x => !(ill || back) || !["gap", "strength", "rain"].includes(x.key)); // malalt o tornant, res que empenyi a sortir
  if (al.length) root.append(h("section.card", { "aria-labelledby": "h-alerts" },
    h("h2", { id: "h-alerts" }, al.length === 1 ? "Avís" : "Avisos"),
    h("ul.list", ...al.map(x => h("li", h("p", { class: "alert " + x.tone }, x.text))))));

  // ── Salut (Garmin) ──
  // Opcional: només surt si el Worker té dades de Garmin (o un error per explicar). Es pinta amb el que hi ha al mòbil i, en segon pla,
  // es baixa el més nou i es repinta. Mai bloqueja ni canvia l'Estat de dalt: com a molt hi afegeix una línia.
  const wellBox = h("div");
  root.append(wellBox);
  const paintWellness = error => {
    const hs = healthSummary(wellness, episodes, now), card = healthCard(hs, error);
    wellBox.replaceChildren(...(card ? [card] : []));
    const alarm = !ill && !back && hs && !hs.stale && ["acute", "drift", "both"].includes(hs.pattern);
    healthNote.hidden = !alarm;
    healthNote.textContent = alarm ? "Això surt només de la càrrega. Els teus senyals de salut no acompanyen: mira Salut abans de fer intensitat." : "";
  };
  paintWellness(null);
  pullWellness(db, { fetchImpl, now }).then(async r => {
    const error = wellnessError(r);
    if (r.changed) wellness = await loadWellness(db);
    if (r.changed || error) paintWellness(error);
  }).catch(e => console.warn("Salut (Garmin):", e));

  // ── Sessió fàcil ──
  if (s.easy && !ill) {
    const k = back ? back.frac : 1, r5 = x => x == null ? x : Math.round(x * k / 5) * 5;
    const e = k === 1 ? s.easy : { ...s.easy, lo: r5(s.easy.lo), hi: r5(s.easy.hi), minLo: r5(s.easy.minLo), minHi: r5(s.easy.minHi) };
    const rest = e.hi <= 0;
    const range = e.lo >= e.hi ? fmtInt(e.hi) : `${fmtInt(e.lo)}–${fmtInt(e.hi)}`;
    root.append(h("section.card", { "aria-labelledby": "h-easy" },
      h("div.card-head", h("h2", { id: "h-easy" }, "Sessió fàcil d'avui"), h("span.small.muted", "TRIMP recomanat")),
      rest ? h("p.big", h("b", "Millor descansar"))
        : h("p.big", h("b", range), e.minHi ? h("span.muted", ` · uns ${e.minLo === e.minHi ? e.minHi : e.minLo + "–" + e.minHi} min a Z2`) : null),
      h("p.small.muted",
        (e.doneToday ? `Avui ja portes ${fmtInt(e.doneToday)} de TRIMP. ` : "") +
        (rest && back ? "Encara ets a la tornada. " : rest ? "Amb la càrrega d'aquests dies, una sessió més deixaria l'ACWR per sobre d'1,3. "
          : e.capped ? "El límit és l'ACWR: passar-te'n el deixaria per sobre d'1,3. " : "") +
        (e.z2hi && !rest ? `Per sota de ${e.z2hi} ppm. ` : "") +
        `Surt d'una sessió teva mitjana (${fmtInt(e.session)}) segons com estàs avui${back && !rest ? ", reduïda per la tornada" : ""}.`)));
  }

  // ── Força ──
  const ns = nextSession(sessions, settings, now);
  if ((ns.due && !ill && !(back && back.frac < 0.75)) || ns.doneToday) {
    const sc = strengthContext({ acts, now, sessions });
    const fat = fatigueState(sc);
    root.append(h("section.card", { "aria-labelledby": "h-str" },
      h("div.today-strength",
        h("div", h("p.eyebrow", { id: "h-str" }, "Força"),
          h("h2", ns.doneToday ? `Sessió ${ns.doneToday.type} feta` : `Toca la sessió ${ns.type}`),
          h("p.small.muted", ns.doneToday ? `${ns.doneToday.minutes} min · càrrega ${ns.doneToday.load}` :
            SESSIONS[ns.type].name + (fat.high ? " · versió suau per la fatiga" : "") + (sc.dayBeforeLong && ns.type === "A" ? " · demà és la llarga" : ""))),
        ns.doneToday ? h("span.status.ok", "Fet") : h("a.btn.primary", { href: "#/forca" }, "Comença"))));
  }

  // ── Setmana ──
  const w = s.week;
  const pol = polarization({ acts, now }, 1)[0];
  const wk0 = weekKey(dateStr(new Date(now)));
  const weekRuns = acts.filter(a => a.date >= wk0 && a.date <= dateStr(new Date(now)))
    .sort((x, y) => (x.startTime || x.date).localeCompare(y.startTime || y.date)).map(a => a.distance || 0);
  root.append(h("section.card", { "aria-labelledby": "h-week" },
    h("div.card-head", h("h2", { id: "h-week" }, "Aquesta setmana"),
      h("span.small.muted", `${w.runs} ${w.runs === 1 ? "sortida" : "sortides"}`)),
    h("p.big", h("b", dec(w.km)), w.target ? h("span.muted", ` de ${fmtInt(w.target)} km`) : " km"),
    w.target ? h("div.lap",
      weekLap(weekRuns, w.target, { label: `Volta de la setmana: ${dec(w.km)} de ${fmtInt(w.target)} km` }),
      h("div.lap-left", h("b", w.km >= w.target ? "Feta" : dec(Math.round((w.target - w.km) * 10) / 10)),
        h("span.small", w.km >= w.target ? "objectiu de la setmana assolit" : "km per tancar la volta"))) : null,
    w.target ? h("div.progress", { role: "progressbar", "aria-valuenow": Math.min(100, w.pct), "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": "Quilòmetres de la setmana", hidden: true },
      h("i", { style: `width:${Math.min(100, w.pct)}%` })) : null,
    pol.pctEasy == null || pol.exactShare < 0.5 ? null : h("p.small", { class: "small " + (pol.ok ? "" : "warn-text") },
      `${pol.pctEasy} % del temps a Z1–Z2` + (pol.ok ? ", com toca (80/20)." : ": massa intensitat per a l'objectiu del 80 % fàcil.")),
    h("a.small", { href: "#/setmana" }, "Resum de la setmana")));

  // ── Planificador: la resta de la setmana ──
  const plan = planWeek({ acts, settings, now, sessions });
  if (!ill && !back && (plan.days.length || plan.strength.length)) {
    const TYPE = { long: "Llarga", quality: "Qualitat", easy: "Rodatge fàcil" };
    const dayName = ds => new Date(ds + "T12:00:00").toLocaleDateString("ca-ES", { weekday: "long" });
    const ics = h("button.btn", { type: "button" }, "Afegeix-ho al calendari");
    ics.onclick = () => {
      const url = URL.createObjectURL(new Blob([planToICS(plan, { now })], { type: "text/calendar" }));
      const a = h("a", { href: url, download: "runtracker-setmana.ics" }); document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
    root.append(h("section.card", { "aria-labelledby": "h-plan" },
      h("div.card-head", h("h2", { id: "h-plan" }, "La resta de la setmana"), plan.days.length ? h("span.small.muted", `falten ${dec(plan.remaining)} km`) : null),
      h("ul.list", ...[...plan.days.map(d => ({ date: d.date, run: d })), ...plan.strength.map(f => ({ date: f.date, f }))]
        .sort((x, y) => x.date.localeCompare(y.date) || (x.run ? -1 : 1))
        .map(({ date, run, f }) => h("li", h("div.li",
          h("div", h("b", dayName(date).replace(/^./, c => c.toUpperCase())),
            h("span.small.muted", run ? " " + TYPE[run.type] + (run.type === "quality" ? ": 4 × 4 min a Z4" : "") : ` Força ${f.type}`),
            f && f.warn ? h("p.small.warn-text", f.warn) : null),
          run ? h("b.num", `${dec(run.km)} km`) : h("a.small", { href: "#/forca" }, "Obre"))))),
      h("p.small.muted", "Repartit entre els dies que acostumes a córrer. La llarga, el seu dia; la qualitat, si toca pel pla de VO₂max. La força, els dies del Perfil."),
      h("div.row", ics)));
  }

  // ── Darrera sortida: perfil i franja de pulsacions ──
  if (s.last) {
    const prof = profileWithStripe(lastStreams, bounds);
    root.append(h("section.card.teal.bleed", { "aria-labelledby": "h-last" },
      h("a.pad", { href: `#/activitats/${encodeURIComponent(s.last.id)}`, style: "display:flex;justify-content:space-between;align-items:flex-end;gap:12px;color:inherit;text-decoration:none" },
        h("div", h("h2", { id: "h-last" }, s.last.daysAgo === 0 ? "Avui" : s.last.daysAgo === 1 ? "Ahir" : `Fa ${s.last.daysAgo} dies`),
          h("span.small.muted", s.last.ascent ? `${fmtInt(s.last.ascent)} m de pujada` : (s.last.title || ""))),
        h("div", { style: "text-align:right" }, h("p.big", h("b", dec(s.last.distance, 2)), " km"),
          h("span.small", { style: "color:#F5B53B;font-weight:800" }, `${fmtPace(s.last.pace)} el km` + (s.last.avgHR ? `, ${s.last.avgHR} ppm` : "")))),
      prof ? h("div.profile", { style: "margin:0" }, prof.svg) : null));
  }

  // ── Millor hora ──
  const wxBox = h("div.stack");
  const wxMsg = h("div.msg");
  root.append(h("section.card", { "aria-labelledby": "h-wx" },
    h("div.card-head", h("h2", { id: "h-wx" }, "Quan córrer"), h("a.small", { href: "#/clima" }, "Clima")),
    wxBox, wxMsg));

  // ── Proteïna ──
  // Pes: la mitjana de 7 dies del Cos; si no n'hi ha, el del Perfil.
  const bodyW = bodySummary(await loadBody(db), { height: settings.height, sex: sexOf(settings.sex) }, dateStr(new Date(now))).weight;
  const wUsed = bodyW || settings.weight;
  const p = proteinTarget(wUsed);
  root.append(h("section.card", { "aria-labelledby": "h-prot" },
    h("div.card-head", h("h2", { id: "h-prot" }, "Proteïna d'avui")),
    p ? [h("p.big", h("b", `${p.g} g`), h("span.muted", ` (${p.lo}–${p.hi} g)`)),
      h("p.small.muted", `1,6 g per kg amb ${dec(wUsed)} kg` + (bodyW ? " (mitjana de 7 dies del Cos)." : ". Registra el pes al Cos perquè segueixi la teva tendència."))]
      : h("p.small", "Registra el pes al ", h("a", { href: "#/cos" }, "Cos"), " per calcular-la.")));

  async function paintWx(force = false) {
    let fc;
    try { fc = await getForecast(db, { fetchImpl, now, force }); }
    catch (e) {
      wxBox.replaceChildren(h("button.btn", { type: "button", onclick: () => paintWx(true) }, "Torna-ho a provar"));
      return say(wxMsg, e.message, "bad");
    }
    say(wxMsg, "");
    if (!fc) {
      const b = h("button.btn.primary", { type: "button" }, "Fes servir la ubicació del mòbil");
      b.onclick = async () => {
        b.disabled = true; say(wxMsg, "Buscant la ubicació…");
        try { const pos = await askPosition(app.geo); await setLocation(db, pos.lat, pos.lng); await paintWx(true); }
        catch (e) { say(wxMsg, e.message, "bad"); b.disabled = false; }
      };
      wxBox.replaceChildren(h("p.small", "Per dir-te la millor hora cal saber on corres. La ubicació només s'envia a Open-Meteo per baixar la previsió."), h("div.row", b));
      return;
    }
    // Tipus de sortida: el que has triat avui, o el dels teus hàbits (la llarga el seu dia, la resta fàcil).
    const today = dateStr(new Date(now));
    const saved = await db.getKV("wxType");
    const manual = saved && saved.date === today ? saved.type : null;
    let type = manual || runTypeFor(acts, now, now);
    let b = bestWindow(fc.hours, now, type);
    if (b && b.day === "demà" && !manual) { const t2 = runTypeFor(acts, now, now + 864e5); if (t2 !== type) { type = t2; b = bestWindow(fc.hours, now, type); } }
    const picker = h("div.seg.wide", { role: "group", "aria-label": "Tipus de sortida" },
      ...[["easy", "Fàcil"], ["tempo", "Tempo"], ["quality", "Sèries"], ["long", "Llarga"]].map(([t, l]) =>
        h("button", { type: "button", "aria-pressed": String(t === type), onclick: async () => {
          await db.setKV("wxType", { date: today, type: t }); await paintWx();
        } }, l)));
    if (!b) { wxBox.replaceChildren(picker, h("p.small.muted", "La previsió no cobreix les pròximes hores.")); return; }
    const why = b.why.length ? `, amb ${b.why.join(" i ")}` : "";
    const w = WXW[type];
    const origin = manual ? "triat per tu" : type === "long" ? "és el teu dia habitual de llarga" : "per defecte";
    wxBox.replaceChildren(picker,
      h("div.best", { dataset: { tone: b.cat.tone } },
        h("div", h("p.eyebrow", b.day === "avui" ? "Millor hora avui" : "Avui ja no; demà"),
          h("p.best-time", hh(b.hour))),
        h("div.best-score", h("b", String(b.score)), h("span", b.cat.l))),
      h("p.small", `${dec(b.temp, 0)} °C per a ${w.n.toLowerCase()} de ${w.dur} min (${origin})${why}.` +
        (b.now && b.day === "avui" && b.hour !== new Date(now).getHours() ? ` Ara mateix: ${b.now.score} (${b.now.cat.l.toLowerCase()}), ${dec(b.now.temp, 0)} °C.` : "")));
  }
  if (ill) wxBox.replaceChildren(h("p.small.muted", "Quan et trobis bé."));
  else await paintWx();
}
