import { AuthError, Demo, Remote, SyncError, addDays, daysBetween, iso, monday, parse, today } from "./data.js";
import { MOMENTS, PAIN_LIMIT, assess, dayAdvice, foodFor, momentOf, painAdvice, painLevel, painOf, readiness, weekNotes } from "./coach.js";
import { advance, back, drawing, sessionOf } from "./gym.js";

const cfg = window.ENTRENOS_CONFIG || {};
const store = cfg.supabaseUrl && cfg.supabaseKey ? new Remote(cfg.supabaseUrl, cfg.supabaseKey) : new Demo();
const $ = (s) => document.querySelector(s);
const app = $("#app"), tabs = $("#tabs"), dlg = $("#dlg");
const SPORTS = { run: "Córrer", strength: "Força", mobility: "Mobilitat", cross: "Altres", rest: "Descans" };
const HRV = { BALANCED: "Equilibrada", UNBALANCED: "Desequilibrada", LOW: "Baixa", POOR: "Molt baixa" };
const STATUS = { planned: "Pendent", done: "Fet", skipped: "Saltat", modified: "Fet amb canvis" };

const EMPTY = { acts: [], plan: [], races: [], wellness: [], syncedAt: null };
const WEEKS = 12, NIGHTS = 14, HRV_DAYS = 28;
let db = EMPTY;
let tab = "avui";
// Pantalla Pla: cursor = dia que marca la setmana o el mes que es veu; open = dia desplegat.
let mode = localStorage.getItem("entrenos.mode") === "mes" ? "mes" : "setmana", cursor = today(), open = today(), lastDay = today();
// Sincronització a mà: busy mentre corre; note = com ha acabat l'última.
const sync = { busy: false, note: "" };
const picked = { km: WEEKS - 1, pain: WEEKS - 1, sleep: NIGHTS - 1, hrv: HRV_DAYS - 1 };

// ---------------------------------------------------------------- Format
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n, dec = 1) => Number(n).toLocaleString("ca-ES", { maximumFractionDigits: dec });
const date = (s, o) => parse(s).toLocaleDateString("ca-ES", o);
const longDay = (s) => date(s, { weekday: "long", day: "numeric", month: "long" });
const shortDay = (s) => date(s, { day: "numeric", month: "short" });
const time = (sec) => {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
};
const pace = (ms) => {
  const s = Math.round(1000 / ms);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} /km`;
};
const countdown = (n) => (n === 0 ? "avui" : n === 1 ? "demà" : `${n} dies`);

// ---------------------------------------------------------------- Càlculs
const isRun = (a) => (a.type || "").includes("running");
const dayOf = (a) => (a.start_local || "").slice(0, 10);
const between = (from, to) => db.acts.filter((a) => dayOf(a) >= from && dayOf(a) <= to);
const sum = (list, k) => list.reduce((t, x) => t + (Number(x[k]) || 0), 0);
const doneState = (p) => p.status === "done" || p.status === "modified";
const unrated = (p) => doneState(p) && !p.rpe && !p.feedback && painOf(p) == null;

function weekStats(start) {
  const runs = between(start, addDays(start, 6)).filter(isRun);
  return { start, n: runs.length, km: sum(runs, "distance_m") / 1000, s: sum(runs, "duration_s"), up: sum(runs, "elevation_gain_m") };
}

// Els últims n dies del calendari, amb forats on Garmin no té dades.
const lastDays = (n) => Array.from({ length: n }, (_, i) => {
  const day = addDays(today(), i - n + 1);
  return db.wellness.find((w) => w.day === day) ?? { day };
});
const latest = (k) => db.wellness.findLast((w) => w[k] != null);
const mean = (list, k) => { const v = list.map((x) => x[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const when = (d) => (d === today() ? "avui" : d === addDays(today(), -1) ? "ahir" : shortDay(d));

// Activitat de Garmin que correspon a un entreno (la més llarga del dia, del mateix esport i sense assignar).
function matchActivity(p) {
  const used = new Set(db.plan.filter((x) => x.id !== p.id).map((x) => x.activity_id));
  const fits = { run: isRun, strength: (a) => a.type === "strength_training", cross: (a) => !isRun(a) && a.type !== "strength_training" }[p.sport];
  if (!fits) return null;
  return between(p.day, p.day).filter((a) => fits(a) && !used.has(a.id)).sort((a, b) => b.duration_s - a.duration_s)[0] ?? null;
}

// ---------------------------------------------------------------- Peces
// Desplegables oberts (es mantenen en tornar a pintar) i a quina hora se sol sortir (es recorda).
const unfolded = new Set();
let moment = localStorage.getItem("entrenos.moment") in MOMENTS ? localStorage.getItem("entrenos.moment") : "mati";

const MARK = { ok: "✓ Bé", eye: "A vigilar", none: "Falta", blank: "" };
const checks = (rows) => `<dl class="checks">${rows.map((r) => `<div><dt>${r.name}</dt><dd><b>${r.value}</b><small>${r.plan}</small></dd><dd class="${r.state ?? ""}">${MARK[r.state] ?? ""}</dd></div>`).join("")}</dl>`;

const more = (id, title, note, body) => `<details class="more" data-fold="${esc(id)}" ${unfolded.has(id) ? "open" : ""}><summary><span><strong>${title}</strong>${note ? `<small>${note}</small>` : ""}</span></summary><div>${body}</div></details>`;
const tiles = (list, cls = "") => `<div class="tiles ${cls}">${list.map(([v, t, tone]) => `<div class="${tone ?? ""}"><b>${v}</b><small>${t}</small></div>`).join("")}</div>`;

function verdict(p, act) {
  const v = assess(p, act, db.races);
  if (!v) return "";
  const next = db.plan.find((x) => x.day > p.day && x.day >= today() && x.status === "planned" && x.sport !== "rest");
  return `<div class="verdict"><h4>${v.title}</h4>
    ${checks(v.rows)}
    ${v.notes.length ? `<p>${v.notes.join(" ")}</p>` : ""}
    ${next && p.day >= addDays(today(), -2) ? `<p class="then"><b>Següent:</b> ${esc(next.title)}, ${longDay(next.day)}.</p>` : ""}</div>`;
}

function food(p, act) {
  if (p.sport === "rest" || p.status === "skipped" || p.day < today()) return "";
  const done = p.status !== "planned", list = (a) => `<ul class="eat">${a.map((x) => `<li>${x}</li>`).join("")}</ul>`;
  const at = done && act ? momentOf(Number(act.start_local.slice(11, 13))) : moment;
  const f = foodFor(p, at, db.races);
  return `<details class="food" data-fold="${esc(p.id)}" ${unfolded.has(p.id) ? "open" : ""}><summary>${done ? "Què menjo ara?" : "Què menjo?"}</summary><div>
    <p class="muted">${f.why}</p>
    ${done && act ? "" : `<div class="seg" role="group" aria-label="Quan surts">${Object.entries(MOMENTS).map(([k, t]) => `<button data-do="moment" data-m="${k}" data-id="${esc(p.id)}" aria-pressed="${k === at}">${t}</button>`).join("")}</div>`}
    ${done ? "" : `<h4>Abans</h4>${list(f.before)}${f.tip ? `<p class="muted">${f.tip}</p>` : ""}<h4>Durant</h4><p>${f.during}</p>`}
    <h4>Després</h4>${list(f.after)}
    <small>Consells generals. Tria coses que ja saps que et senten bé.</small></div></details>`;
}

const workoutActions = (p, edit = true) => `<div class="actions">
      ${p.sport !== "rest" ? `<button class="${p.status === "planned" || unrated(p) ? "main" : ""}" data-do="log" data-id="${esc(p.id)}">${p.status === "planned" ? "Marcar com a fet" : unrated(p) ? "Valorar" : "Canviar valoració"}</button>` : ""}
      ${edit ? `<button data-do="edit-workout" data-id="${esc(p.id)}">Editar</button>` : ""}
    </div>`;

function workout(p) {
  const act = db.acts.find((a) => a.id === p.activity_id);
  const goal = [p.target_distance_km && `${num(p.target_distance_km)} km`, p.target_duration_min && time(p.target_duration_min * 60)].filter(Boolean).join(" · ");
  const real = act && [act.distance_m > 0 && `${num(act.distance_m / 1000)} km`, time(act.duration_s), act.avg_hr && `${act.avg_hr} ppm`].filter(Boolean).join(" · ");
  return `<article class="workout ${esc(p.sport)} ${esc(p.status)}">
    <div class="row"><span class="kind">${esc(SPORTS[p.sport] ?? p.sport)}</span>${p.sport !== "rest" || p.status !== "planned" ? `<span class="state">${esc(STATUS[p.status])}</span>` : ""}</div>
    <h3>${esc(p.title)}</h3>
    ${goal ? `<p class="goal">${goal}</p>` : ""}
    ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ""}
    ${route(p)}
    ${gymStart(p)}
    ${gymList(p)}
    ${real ? `<p class="real">Real: ${real}</p>` : ""}
    ${p.rpe || p.feedback || p.details?.pain != null ? `<p class="real">${[p.rpe && `Esforç ${p.rpe}/10`, p.details?.pain != null && `Molèstia ${Number(p.details.pain)}/10`, p.feedback && esc(p.feedback)].filter(Boolean).join(" · ")}</p>` : ""}
    ${verdict(p, act)}
    ${food(p, act)}
    ${workoutActions(p)}
  </article>`;
}

// L'entreno a la pantalla Avui: xifres a la vista i la resta plegada.
// Un cop fet i valorat, només es pot canviar des de Pla.
function todayWorkout(p) {
  const act = db.acts.find((a) => a.id === p.activity_id), done = doneState(p), v = assess(p, act, db.races);
  const target = (p.description ?? "").match(/(\d:\d\d)\s*[-–]\s*(\d:\d\d)\s*\/km/);
  const facts = act
    ? [act.distance_m > 0 && [num(act.distance_m / 1000), "km"], isRun(act) && act.avg_speed_ms > 0 ? [pace(act.avg_speed_ms).replace(" /km", ""), "per km"] : [time(act.duration_s), "durada"], act.avg_hr && [act.avg_hr, "ppm"]]
    : [p.target_distance_km && [num(p.target_distance_km), "km"], p.target_duration_min && [time(p.target_duration_min * 60), "durada"], target && [`${target[1]}–${target[2]}`, "ritme"]];
  const desc = p.description ? `<p class="desc">${esc(p.description)}</p>` : "";
  const felt = [p.rpe && `Esforç ${p.rpe}`, painOf(p) != null && `Molèstia ${painOf(p)}`].filter(Boolean).join(" · ");
  const notes = p.feedback ? `<p class="real">${esc(p.feedback)}</p>` : "";
  const chip = p.sport === "rest" ? "" : v ? `${v.title === "Complert" ? "✓ " : ""}${v.title}` : `${done ? "✓ " : ""}${esc(STATUS[p.status])}`;
  return `<article class="workout ${esc(p.sport)} ${p.status === "skipped" ? "skipped" : ""}">
    <div class="row"><span class="kind">${esc(SPORTS[p.sport] ?? p.sport)}</span>${chip ? `<span class="chip ${chip.startsWith("✓") ? "good" : ""}">${chip}</span>` : ""}</div>
    <h3>${esc(p.title)}</h3>
    ${facts.some(Boolean) ? tiles(facts.filter(Boolean)) : ""}
    ${done ? "" : desc}
    ${done ? more(`val-${p.id}`, v ? "La valoració" : "Els detalls", felt || "Encara no l'has valorat", desc + notes + verdict(p, act)) : ""}
    ${routeOf(p) ? more(`ruta-${p.id}`, "La ruta", `${num(routeOf(p).km)} km · ${num(routeOf(p).up, 0)} m+`, route(p)) : ""}
    ${gymStart(p)}
    ${sessionOf(p) ? more(`gym-${p.id}`, "Els exercicis", gymNote(sessionOf(p)), gymList(p)) : ""}
    ${food(p, act)}
    ${p.status === "planned" || unrated(p) ? workoutActions(p, p.status === "planned") : ""}
  </article>`;
}

// ---------------------------------------------------------------- Exercicis de força
const GYM = "entrenos.gym";
// On s'havia quedat el pas a pas, si és d'avui i d'aquest entreno.
function gymSaved(p) {
  try { const x = JSON.parse(localStorage.getItem(GYM)); return x?.id === p.id && x.day === today() ? x.at : null; } catch { return null; }
}
const gymNote = (s) => `${s.rounds} ${s.rounds === 1 ? "ronda" : "rondes"} · ${s.items.length} ${s.items.length === 1 ? "exercici" : "exercicis"}`;
const gymHow = (x) => `${x.how.length ? `<ul class="eat">${x.how.map((t) => `<li>${t}</li>`).join("")}</ul>` : ""}${x.care ? `<p><b>Vigila:</b> ${x.care}</p>` : ""}${x.gym ? `<p class="then"><b>Al gimnàs:</b> ${x.gym}</p>` : ""}`;
const gymStart = (p) => (sessionOf(p) && p.status === "planned" ? `<button class="wide" data-do="gym" data-id="${esc(p.id)}">${gymSaved(p) ? "Continua el pas a pas" : "Comença pas a pas"}</button>` : "");
function gymList(p) {
  const s = sessionOf(p);
  if (!s) return "";
  return `<ul class="exs">${s.items.map((x, i) => {
    const id = `ex-${p.id}-${i}`;
    return `<li><details data-fold="${esc(id)}" ${unfolded.has(id) ? "open" : ""}><summary>${drawing(x.id, esc(x.name))}<span><strong>${esc(x.name)}</strong><small>${x.n ? `${x.n} ${x.unit}` : ""}</small></span><i class="chev"></i></summary><div class="how">${gymHow(x)}</div></details></li>`;
  }).join("")}</ul>`;
}
// Qui té el moviment reduït activat al mòbil veu els dibuixos quiets.
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const still = (el) => { if (calm.matches) el.querySelectorAll(".fig").forEach((f) => f.pauseAnimations()); };

// Pas a pas: un exercici per pantalla, amb temps i descansos. El compte va amb l'hora real: si el mòbil es bloqueja, no es perd.
function gymGuide(p) {
  const s = sessionOf(p);
  let at = gymSaved(p) ?? { i: 0, r: 1, side: 0 }, tick, lock;
  if (!s.items[at.i]) at = { i: 0, r: 1, side: 0 };
  const awake = async () => { try { const l = await navigator.wakeLock?.request("screen"); if (dlg.open) lock = l; else l?.release(); } catch { /* Sense permís, la pantalla s'apaga com sempre. */ } };
  const wake = () => { if (!document.hidden) awake(); };
  const count = (secs) => {
    const until = Date.now() + secs * 1000, el = dlg.querySelector("#left");
    clearInterval(tick);
    const paint = () => {
      const n = Math.ceil((until - Date.now()) / 1000);
      el.textContent = n > 0 ? `${n} s` : "Temps!";
      if (n <= 0) clearInterval(tick);
    };
    paint();
    tick = setInterval(paint, 250);
  };
  const draw = () => {
    clearInterval(tick);
    const x = s.items[at.i], after = at.rest ? null : advance(s, at);
    const head = (t, sub) => `<div><h2 id="dlg-title" tabindex="-1">${t}</h2><p class="muted">${sub}</p></div>`;
    const steps = `<div class="steps" aria-hidden="true">${s.items.map((_, k) => `<i class="${!at.rest && k <= at.i ? "on" : ""}"></i>`).join("")}</div>`;
    const foot = `<div class="actions"><button data-g="back" ${at.i || at.side || at.r > 1 ? "" : "disabled"}>Enrere</button><button data-g="out">Surt</button></div>`;
    dlg.innerHTML = `<div class="guide">${at.end
      ? `${head("Fet!", gymNote(s))}<p>Ara digues com ha anat.</p><button class="main wide" data-g="log">Valorar</button><div class="actions"><button data-g="out">Més tard</button></div>`
      : at.rest
      ? `${head("Descansa", `Ronda ${at.r} de ${s.rounds}`)}${steps}<p class="big" id="left"></p><p class="center muted">Després: ${esc(x.name)}</p><button class="main wide" data-g="next">Ja estic a punt</button>${foot}`
      : `${head(esc(x.name), `Ronda ${at.r} de ${s.rounds} · ${at.i + 1} de ${s.items.length}`)}${steps}${drawing(x.id, esc(x.name))}
        <p class="big" id="left">${x.n ? `${x.n} <span>${x.unit}</span>` : ""}</p>${x.secs && x.sides ? `<p class="center goal">${at.side ? "Segon costat" : "Primer costat"}</p>` : ""}
        ${x.secs ? `<button class="main wide" data-g="time">Engega el temps</button>` : ""}<button class="${x.secs ? "" : "main"} wide" data-g="next">Fet, següent</button>
        <details class="more"><summary>Com es fa</summary><div>${gymHow(x)}</div></details>
        <p class="center muted">${after.end ? "És l'últim" : after.rest ? `Després: descans de ${s.rest} s` : after.side ? "Després: l'altre costat" : `Després: ${esc(s.items[after.i].name)}`}</p>${foot}`}</div>`;
    if (at.rest) count(s.rest);
    still(dlg);
    dlg.scrollTop = 0;
    dlg.querySelector("#dlg-title").focus({ preventScroll: true });
  };
  const go = (next) => {
    at = next;
    if (at.end) localStorage.removeItem(GYM);
    else localStorage.setItem(GYM, JSON.stringify({ id: p.id, day: today(), at }));
    draw();
  };
  const click = (e) => {
    const b = e.target.closest("[data-g]"), a = b?.dataset.g;
    if (a === "next") go(advance(s, at));
    if (a === "back") go(back(s, at));
    if (a === "time") { count(s.items[at.i].secs); b.hidden = true; }
    if (a === "out" || a === "log") dlg.close();
    if (a === "log") logForm(db.plan.find((x) => x.id === p.id) ?? p);
  };
  dlg.addEventListener("click", click);
  document.addEventListener("visibilitychange", wake);
  dlg.addEventListener("close", () => {
    clearInterval(tick);
    lock?.release();
    dlg.removeEventListener("click", click);
    document.removeEventListener("visibilitychange", wake);
    if (!dlg.open) render();
  }, { once: true });
  draw();
  dlg.showModal();
  awake();
}

// Ruta proposada: details.route = { name, km, up, points: [[lat, lon, altitud], …] }
const routeOf = (p) => (p.details?.route?.points?.length > 1 ? p.details.route : null);
function route(p) {
  const r = routeOf(p);
  if (!r) return "";
  const pts = r.points.map((q) => q.map(Number)), W = 340, H = 190, M = 12;
  const kx = Math.cos((pts[0][0] * Math.PI) / 180), xs = pts.map((q) => q[1] * kx), ys = pts.map((q) => -q[0]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const k = Math.min((W - 2 * M) / w, (H - 2 * M) / h), ox = (W - w * k) / 2, oy = (H - h * k) / 2;
  const xy = pts.map((_, i) => [(ox + (xs[i] - x0) * k).toFixed(1), (oy + (ys[i] - y0) * k).toFixed(1)]);
  return `<div class="route"><p class="goal">Ruta: ${num(r.km)} km · ${num(r.up, 0)} m+</p>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Dibuix de la ruta ${esc(r.name)}"><polyline points="${xy.map((q) => q.join()).join(" ")}"/><circle cx="${xy[0][0]}" cy="${xy[0][1]}" r="6"/></svg>
    <div class="actions">${canShare(r) ? `<button data-do="share-route" data-id="${esc(p.id)}">Compartir ruta</button>` : ""}<button data-do="save-route" data-id="${esc(p.id)}">Baixar GPX</button></div></div>`;
}
function gpxFile(r) {
  const pts = r.points.map(([lat, lon, ele]) => `<trkpt lat="${Number(lat)}" lon="${Number(lon)}"><ele>${Number(ele)}</ele></trkpt>`).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Entrenos 2027" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><copyright author="OpenStreetMap contributors"/></metadata>
<trk><name>${esc(r.name)}</name><trkseg>
${pts}
</trkseg></trk>
</gpx>`;
  const file = r.name.normalize("NFD").replace(/[^\w ]/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "ruta";
  return new File([xml], `${file}.gpx`, { type: "application/gpx+xml" });
}
const canShare = (r) => !!navigator.canShare?.({ files: [gpxFile(r)] });

function activity(a) {
  const bits = [a.distance_m > 0 && `${num(a.distance_m / 1000)} km`, time(a.duration_s), isRun(a) && a.avg_speed_ms > 0 && pace(a.avg_speed_ms), a.avg_hr && `${a.avg_hr} ppm`].filter(Boolean);
  return `<li><span><strong>${esc(a.name || a.type)}</strong><small>${bits.join(" · ")}</small></span><time>${shortDay(dayOf(a))}</time></li>`;
}

// ---------------------------------------------------------------- Dies del pla
const range = (from, n) => Array.from({ length: n }, (_, i) => addDays(from, i));
const nextMonth = (s, n) => { const d = parse(s); return iso(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
const kindOf = (a) => (isRun(a) ? "run" : a.type === "strength_training" ? "strength" : "cross");
function dayData(d) {
  const plan = db.plan.filter((p) => p.day === d), linked = new Set(db.plan.map((p) => p.activity_id));
  return { plan, races: db.races.filter((r) => r.race_date === d), extra: between(d, d).filter((a) => !linked.has(a.id)) };
}
// Marques d'un dia: forma segons l'esport, plena si està fet.
const marks = ({ plan, extra }) => [
  ...plan.filter((p) => p.sport !== "rest" && p.status !== "skipped").map((p) => [p.sport, doneState(p)]),
  ...extra.map((a) => [kindOf(a), true]),
].slice(0, 3).map(([s, full]) => `<i class="m ${s === "run" || s === "strength" ? s : "cross"} ${full ? "full" : ""}"></i>`).join("");
const summary = ({ plan, races, extra }) => [
  ...races.map((r) => `Cursa: ${r.name}`),
  ...plan.filter((p) => !races.some((r) => r.name === p.title)).map((p) => p.title),
  ...(plan.length ? [] : extra.map((a) => a.name || a.type)),
];

function dayDetail(d) {
  const x = dayData(d);
  return `${x.races.map((r) => `<p class="raceday">Cursa: ${esc(r.name)}</p>`).join("")}
    ${x.plan.map(workout).join("")}
    ${x.extra.length ? `<div><h3 class="sub">Fet segons Garmin</h3><ul class="acts">${x.extra.map(activity).join("")}</ul></div>` : ""}
    ${x.plan.length || x.races.length || x.extra.length ? "" : `<p class="empty">No hi ha res planificat.</p>`}
    <button class="add" data-do="new-workout" data-day="${d}">+ Afegir entreno</button>`;
}

function dayRow(d) {
  const x = dayData(d), on = d === open, names = summary(x), first = x.plan[0];
  const act = !first && x.extra[0];
  const goal = act ? [act.distance_m > 0 && `${num(act.distance_m / 1000)} km`, time(act.duration_s)].filter(Boolean).join(" · ") : first && [first.target_distance_km && `${num(first.target_distance_km)} km`, first.target_duration_min && time(first.target_duration_min * 60)].filter(Boolean).join(" · ");
  const state = first && first.status !== "planned" ? STATUS[first.status] : "";
  return `<div class="day ${on ? "open" : ""} ${d === today() ? "now" : ""}">
    <button class="dayrow" data-do="day" data-day="${d}" aria-expanded="${on}">
      <span class="date"><small>${date(d, { weekday: "short" }).replace(".", "")}</small><b>${parse(d).getDate()}</b></span>
      <span class="what">${on ? `<strong>${longDay(d)}</strong>` : `<strong class="${names.length ? "" : "none"}">${names.map(esc).join(" + ") || "Lliure"}</strong>${goal || state ? `<small>${[goal, state].filter(Boolean).join(" · ")}</small>` : ""}`}</span>
      <span class="marks">${marks(x)}</span><span class="chev" aria-hidden="true"></span>
    </button>${on ? `<div class="detail">${dayDetail(d)}</div>` : ""}</div>`;
}

function monthView(from, to) {
  const start = monday(from), n = Math.ceil((daysBetween(start, to) + 1) / 7) * 7;
  return `<section class="month"><div class="grid7 names" aria-hidden="true">${range(start, 7).map((d) => `<span>${date(d, { weekday: "short" }).replace(".", "")}</span>`).join("")}</div>
      <div class="grid7">${range(start, n).map((d) => {
        if (d < from || d > to) return "<span></span>";
        const x = dayData(d);
        return `<button class="cell ${x.races.length ? "race" : ""} ${d === today() ? "now" : ""}" data-do="day" data-day="${d}" aria-pressed="${d === open}" aria-label="${longDay(d)}: ${summary(x).map(esc).join(", ") || "lliure"}"><b>${parse(d).getDate()}</b><span class="marks">${marks(x)}</span></button>`;
      }).join("")}</div>
      <p class="key"><span><i class="m run"></i>Córrer</span><span><i class="m strength"></i>Força</span><span><i class="m cross"></i>Altres</span><span><i class="m run full"></i>Fet</span><span><i class="m race"></i>Cursa</span></p></section>
    ${open && open >= from && open <= to ? `<section class="detail"><h2 class="cap">${longDay(open)}</h2>${dayDetail(open)}</section>` : `<p class="empty center">Toca un dia per veure l'entreno.</p>`}`;
}

// ---------------------------------------------------------------- Pantalles
const views = {
  avui() {
    const t = today(), next = db.races.find((r) => r.race_date >= t);
    const w = monday(t), stats = weekStats(w);
    const goal = sum(db.plan.filter((p) => p.sport === "run" && p.day >= w && p.day <= addDays(w, 6)), "target_distance_km");
    const list = db.plan.filter((p) => p.day === t);
    const upcoming = db.plan.find((p) => p.day > t && p.status === "planned" && p.sport !== "rest");
    const seven = range(w, 7).map((d) => {
      const x = dayData(d), p = x.plan.find((q) => q.sport !== "rest" && q.status !== "skipped"), full = p ? doneState(p) : x.extra.length > 0;
      const k = p ? p.sport : full ? kindOf(x.extra[0]) : "";
      return `<li class="${d === t ? "today" : ""}"><small>${date(d, { weekday: "short" }).replace(".", "")}</small><i class="k ${k && k !== "run" && k !== "strength" ? "cross" : k} ${full ? "full" : ""}">${full ? "✓" : ""}</i><b>${parse(d).getDate()}</b><span class="sr">${summary(x).map(esc).join(", ") || "lliure"}${full ? ", fet" : ""}</span></li>`;
    }).join("");
    const due = reviewDue(), recap = due && review(due, false);
    return `${syncBar()}
      ${next ? `<section class="strap"><div><strong>${esc(next.name)}</strong><small>${[date(next.race_date, { weekday: "long", day: "numeric", month: "long" }), next.distance_km && `${num(next.distance_km)} km`].filter(Boolean).join(" · ")}</small>${next.goal ? `<small>Objectiu: ${esc(next.goal)}</small>` : ""}</div><b>${countdown(daysBetween(t, next.race_date))}</b></section>`
      : `<section class="strap"><strong>Encara no hi ha cap cursa</strong><button data-do="new-race">Afegir</button></section>`}
      <section class="now-work"><h2 class="sr">Entreno d'avui</h2>${list.map(todayWorkout).join("") || `<p class="empty">No hi ha res planificat per avui.</p>`}</section>
      ${trafficLight()}
      ${nightIn() ? "" : bodySummary()}
      <section><div class="row"><h2>Aquesta setmana</h2><p><b>${num(stats.km)}</b> <span class="muted">${goal ? `de ${num(goal)} km` : "km"}</span></p></div>
        ${goal ? `<progress max="${goal}" value="${Math.min(stats.km, goal)}" aria-label="Quilòmetres de la setmana"></progress>` : ""}
        <ul class="strip">${seven}</ul>
        <p class="muted">${stats.n} ${stats.n === 1 ? "sortida" : "sortides"} · ${time(stats.s)} · ${num(stats.up, 0)} m+</p>
        ${upcoming ? `<p class="next">Següent: <strong>${esc(upcoming.title)}</strong>, ${longDay(upcoming.day)}</p>` : ""}
      </section>
      ${recap ? `<section class="only">${more("resum", due < w ? "La setmana passada" : "Resum de la setmana", reviewLine(due), recap)}</section>` : ""}
      ${footer()}`;
  },

  pla() {
    const t = today(), month = mode === "mes";
    const from = month ? `${cursor.slice(0, 7)}-01` : monday(cursor), to = month ? addDays(nextMonth(from, 1), -1) : addDays(from, 6);
    const title = month ? date(from, { month: "long", year: "numeric" }) : `${shortDay(from)} – ${shortDay(to)}`;
    const goal = sum(db.plan.filter((p) => p.sport === "run" && p.day >= from && p.day <= to), "target_distance_km");
    const km = sum(between(from, to).filter(isRun), "distance_m") / 1000;
    const tab = (id, name) => `<button data-do="mode" data-mode="${id}" aria-pressed="${mode === id}">${name}</button>`;
    return `<header><h1>Pla</h1><div class="seg">${tab("setmana", "Setmana")}${tab("mes", "Mes")}</div></header>
      <div class="period"><button data-do="move" data-n="-1" aria-label="${month ? "Mes" : "Setmana"} anterior">‹</button>
        <p aria-live="polite"><strong>${title}</strong><small>${num(km)} km fets${goal ? ` · ${num(goal)} al pla` : ""}</small></p>
        <button data-do="move" data-n="1" aria-label="${month ? "Mes" : "Setmana"} següent">›</button></div>
      ${t < from || t > to ? `<button class="wide" data-do="now">Tornar a avui</button>` : ""}
      ${month ? monthView(from, to) : `<section class="week">${range(from, 7).map(dayRow).join("")}</section>${to < t ? review(from) : ""}`}`;
  },

  evolucio() {
    const t = today(), weeks = lastWeeks();
    const l7 = sum(between(addDays(t, -6), t), "training_load"), l28 = sum(between(addDays(t, -27), t), "training_load") / 4;
    return `<header><h1>Evolució</h1><p>Últimes 12 setmanes corrent</p></header>
      <section>${figure("km")}
        <details><summary>Veure-ho en taula</summary><div class="scroll"><table><thead><tr><th>Setmana</th><th>km</th><th>Temps</th><th>m+</th></tr></thead>
        <tbody>${[...weeks].reverse().map((w) => `<tr><td>${shortDay(w.start)}</td><td>${num(w.km)}</td><td>${time(w.s)}</td><td>${num(w.up, 0)}</td></tr>`).join("")}</tbody></table></div></details>
      </section>
      <section><h2>Molèstia</h2>${db.plan.some((p) => painOf(p) != null) ? figure("pain") : `<p class="empty">Quan valoris un entreno, apunta-hi la molèstia i aquí veuràs com evoluciona.</p>`}</section>
      ${l28 ? `<section><h2>Càrrega d'entrenament</h2><p class="big">${num(l7, 0)} <span>últims 7 dies</span></p>
        <p class="muted">La teva mitjana setmanal de les últimes 4 setmanes és ${num(l28, 0)}. Compta totes les activitats, segons Garmin.</p></section>` : ""}
      <section><h2>Últimes activitats</h2>${db.acts.length ? `<ul class="acts">${db.acts.slice(0, 12).map(activity).join("")}</ul>` : `<p class="empty">Encara no han arribat activitats de Garmin.</p>`}</section>
      ${footer()}`;
  },

  descans() {
    const s = latest("sleep"), h = latest("hrv"), r = latest("rhr"), r28 = mean(lastDays(28), "rhr");
    return `<header><h1>Descans</h1><p>Son, VFC i pulsacions en repòs</p></header>
      <section><h2>Son</h2>${s ? figure("sleep") : `<p class="empty">Garmin encara no ha enviat dades de son.</p>`}</section>
      <section><h2>VFC (variabilitat cardíaca)</h2>${h ? figure("hrv") : `<p class="empty">Garmin encara no ha enviat dades de VFC.</p>`}</section>
      ${r ? `<section><h2>Pulsacions en repòs</h2><p class="big">${r.rhr} <span>ppm, ${when(r.day)}</span></p>
        <p class="muted">La teva mitjana dels últims 28 dies és ${num(r28, 0)}.</p></section>` : ""}
      ${footer()}`;
  },

  curses() {
    const t = today(), item = (r) => `<li><button data-do="edit-race" data-id="${esc(r.id)}">
      <span><strong>${esc(r.name)}</strong><small>${[date(r.race_date, { day: "numeric", month: "long", year: "numeric" }), r.distance_km && `${num(r.distance_km)} km`, r.elevation_m && `${num(r.elevation_m, 0)} m+`, r.terrain && esc(r.terrain)].filter(Boolean).join(" · ")}</small>
      ${r.result || r.goal ? `<small>${r.result ? `Resultat: ${esc(r.result)}` : `Objectiu: ${esc(r.goal)}`}</small>` : ""}</span>
      <span class="prio"><b>${esc(r.priority)}</b>${r.race_date >= t ? `<small>${countdown(daysBetween(t, r.race_date))}</small>` : ""}</span></button></li>`;
    const next = db.races.filter((r) => r.race_date >= t), past = db.races.filter((r) => r.race_date < t).reverse();
    return `<header><h1>Curses</h1><p>A és la principal, B important, C per entrenar</p></header>
      <section>${next.length ? `<ul class="races">${next.map(item).join("")}</ul>` : `<p class="empty">Afegeix les teves curses del 2027 i el pla s'hi podrà ajustar.</p>`}
        <button class="main wide" data-do="new-race">Afegir cursa</button></section>
      ${past.length ? `<section><h2>Fetes</h2><ul class="races">${past.map(item).join("")}</ul></section>` : ""}`;
  },
};

const syncedAt = () => {
  const s = db.syncedAt && new Date(db.syncedAt).toLocaleString("ca-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return s ? `Garmin: ${s}` : "Garmin encara no s'ha sincronitzat.";
};
const syncHour = () => {
  if (!db.syncedAt) return "Sincronitza";
  const d = new Date(db.syncedAt);
  return d.toLocaleString("ca-ES", iso(d) === today() ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" });
};
// Capçalera d'Avui: el botó de sincronitzar i, si cal, com va.
const syncBar = () => `<header id="sync"><div><h1>Avui</h1><p>${longDay(today())}</p></div>
  ${store.demo ? "" : `<button data-do="sync" class="${sync.busy ? "busy" : ""}" aria-label="Sincronitza amb Garmin. ${esc(syncedAt())}" ${sync.busy ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5"/></svg><small>${sync.busy ? "Un moment…" : syncHour()}</small></button>
  <p role="status" class="${sync.busy || sync.note ? "msg" : ""}">${sync.busy ? "Sincronitzant amb Garmin… Pot trigar un parell de minuts." : esc(sync.note)}</p>`}</header>`;

function footer() {
  if (store.demo) return "";
  return `<p class="foot">${tab === "avui" ? "" : syncedAt()} <button data-do="logout">Sortir</button></p>`;
}

// ---------------------------------------------------------------- Semàfor i resum
const nightIn = () => { const n = db.wellness.find((w) => w.day === today()); return !!(n?.sleep || n?.hrv); };
const LIGHT = { go: "M5 13l5 5 9-11", slow: "M6 9l6 6 6-6", stop: "M8 6v12M16 6v12", none: "M6 12h12" };
function trafficLight() {
  if (!db.wellness.length) return "";
  const t = today(), night = db.wellness.find((w) => w.day === t) ?? {};
  const before = db.wellness.filter((w) => w.day < t && w.day >= addDays(t, -28) && w.rhr);
  // L'última molèstia apuntada, si és dels tres últims dies.
  const last = db.plan.findLast((p) => p.day <= t && p.day >= addDays(t, -2) && painOf(p) != null);
  const x = readiness({ night, low: night.low ?? latest("low")?.low, rest: before.length > 6 ? mean(before, "rhr") : null, pain: last ? painOf(last) : null });
  const list = db.plan.filter((p) => p.day === t && p.sport !== "rest"), todo = list.find((p) => p.status === "planned");
  const advice = x.state === "none" ? "" : !todo && list.some(doneState) ? "L'entreno d'avui ja està fet." : dayAdvice(x.state, todo, db.races);
  return `<section class="light ${x.state}"><div class="lh"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${LIGHT[x.state]}"/></svg><div><h2>${x.title}</h2><p>${x.text}</p></div></div>
    ${advice ? `<p><b>${esc(advice)}</b></p>` : ""}
    ${tiles(x.rows.map((r) => [r.value === "Sense dades" ? "–" : r.value.replace(" de 10", ""), r.name.replace("Pulsacions en repòs", "Repòs"), r.state === "eye" ? "bad" : ""]), "four")}
    ${more("semafor", "Per què?", "", `${checks(x.rows)}<ul class="eat"><li>Cap senyal o un: endavant.</li><li>Dos senyals: afluixa.</li><li>Tres o més, o una molèstia de més de ${PAIN_LIMIT}: millor descansa.</li><li>Dormir menys de 4 h compta com dos senyals.</li></ul>
      <p class="muted">És un consell i el pla no canvia sol. El rellotge es pot equivocar: si et trobes malament, compta més això.</p>`)}</section>`;
}

// Dilluns, el resum de la setmana passada; diumenge, el d'aquesta quan ja no queda res pendent o al vespre.
function reviewDue() {
  const t = today(), w = monday(t);
  if (t === w) return addDays(w, -7);
  if (t !== addDays(w, 6)) return null;
  const list = db.plan.filter((p) => p.day === t && p.sport !== "rest");
  return new Date().getHours() >= 18 || (list.length && list.every((p) => p.status !== "planned")) ? w : null;
}
const top = (list, f) => list.filter((p) => f(p) != null).reduce((a, p) => (a && f(a) >= f(p) ? a : p), null);
function weekFacts(start) {
  const end = addDays(start, 6), plan = db.plan.filter((p) => p.day >= start && p.day <= end && p.sport !== "rest");
  const nights = db.wellness.filter((w) => w.day >= start && w.day <= end), worst = top(plan, painOf);
  return { ...weekStats(start), plan, worst, pain: worst && painOf(worst), hard: top(plan, (p) => p.rpe), sleep: mean(nights, "sleep"), rhr: mean(nights, "rhr") };
}
const reviewLine = (start) => { const w = weekFacts(start); return [`${num(w.km)} km`, w.sleep && `${time(w.sleep)} de son`].filter(Boolean).join(" · "); };
function review(start, card = true) {
  const w = weekFacts(start), b = weekFacts(addDays(start, -7)), n = w.plan.filter(doneState).length, all = w.plan.length;
  if (!w.n && !all) return "";
  const goal = sum(w.plan.filter((p) => p.sport === "run"), "target_distance_km");
  // Sense quatre setmanes d'historial carregades, la mitjana enganyaria.
  const usual = !db.acts.some((x) => dayOf(x) < addDays(start, -21)) ? 0 : [1, 2, 3, 4].reduce((s, i) => s + weekStats(addDays(start, -7 * i)).km, 0) / 4;
  const wd = (p) => date(p.day, { weekday: "long", day: "numeric" });
  const title = !all ? "Setmana sense pla" : n === all ? "Setmana complerta" : n / all >= 0.6 ? "Setmana gairebé complerta" : "Setmana a mitges";
  const rows = [
    all ? ["Entrenos", `${n} de ${all}`, `${w.n} ${w.n === 1 ? "sortida" : "sortides"} corrent`] : ["Sortides", w.n, "Corrent"],
    w.sleep && ["Son", time(w.sleep), b.sleep ? `La setmana d'abans: ${time(b.sleep)}` : "Mitjana per nit"],
    w.rhr && ["Pulsacions en repòs", num(w.rhr, 0), b.rhr ? `La setmana d'abans: ${num(b.rhr, 0)}` : "Mitjana"],
    w.worst && ["Molèstia més alta", `${w.pain} de 10`, wd(w.worst)],
    w.hard && ["Esforç més alt", `${w.hard.rpe} de 10`, wd(w.hard)],
  ].filter(Boolean).map(([name, value, plan]) => ({ name, value, plan }));
  const from = addDays(start, 7), next = db.plan.filter((p) => p.day >= from && p.day <= addDays(from, 6) && p.sport !== "rest");
  const body = `<h3>${title}</h3>
    <p class="big">${num(w.km)} <span>${goal ? `de ${num(goal)} km` : "km"}</span></p>
    ${goal ? `<progress max="${goal}" value="${Math.min(w.km, goal)}" aria-label="Quilòmetres fets del pla"></progress>` : ""}
    ${checks(rows)}
    <p>${weekNotes(w, b, usual).join(" ")}</p>
    ${from >= monday(today()) ? `<h3>Què ve ara</h3>${next.length ? `<ul class="eat">${next.map((p) => `<li>${date(p.day, { weekday: "short", day: "numeric" })}: ${esc(p.title)}</li>`).join("")}</ul>` : `<p class="muted">Encara no hi ha res planificat.</p>`}` : ""}`;
  return card ? `<section class="review"><h2>Resum: ${shortDay(start)} – ${shortDay(addDays(start, 6))}</h2>${body}</section>` : body;
}

function bodySummary() {
  const s = latest("sleep"), h = latest("hrv"), r = latest("rhr");
  if (!s && !h && !r) return "";
  return `<section><h2>Com has descansat</h2><dl class="facts">
    ${s ? `<div><dt>Son</dt><dd>${time(s.sleep)}</dd><dd>${s.score != null ? `${s.score} de 100, ` : ""}${when(s.day)}</dd></div>` : ""}
    ${h ? `<div><dt>VFC</dt><dd>${h.hrv} ms</dd><dd>${HRV[h.status] ? `${HRV[h.status]}, ` : ""}${when(h.day)}</dd></div>` : ""}
    ${r ? `<div><dt>Repòs</dt><dd>${r.rhr} ppm</dd><dd>${when(r.day)}</dd></div>` : ""}</dl></section>`;
}

// ---------------------------------------------------------------- Gràfics
const lastWeeks = () => Array.from({ length: WEEKS }, (_, i) => weekStats(addDays(monday(today()), (i - WEEKS + 1) * 7)));
const figure = (id) => `<div class="figure" data-fig="${id}">${figures[id]()}</div>`;

const figures = {
  km() {
    const weeks = lastWeeks(), w = weeks[picked.km];
    return `<p class="big">${num(w.km)} <span>km</span></p>
      <p class="muted" aria-live="polite">Setmana del ${shortDay(w.start)}${picked.km === WEEKS - 1 ? " (en curs)" : ""} · ${time(w.s)} · ${num(w.up, 0)} m+</p>
      ${bars("km", "Quilòmetres per setmana", weeks.map((x) => ({ v: x.km, day: x.start, label: `Setmana del ${shortDay(x.start)}: ${num(x.km)} km` })), 10, 4)}`;
  },
  pain() {
    const weeks = lastWeeks().map((w) => ({ ...w, pain: weekFacts(w.start).pain })), w = weeks[picked.pain];
    return `<p class="big">${w.pain ?? "Sense dades"} ${w.pain != null ? "<span>de 10</span>" : ""}</p>
      <p class="muted" aria-live="polite">La més alta de la setmana del ${shortDay(w.start)}, amb ${num(w.km)} km.</p>
      ${bars("pain", "Molèstia més alta de cada setmana", weeks.map((x) => ({ v: x.pain ?? 0, tone: painLevel(x.pain ?? 0), day: x.start, label: `Setmana del ${shortDay(x.start)}: ${x.pain != null ? `${x.pain} de 10` : "sense dades"}` })), 10, 4, PAIN_LIMIT)}
      <p class="key"><span><i class="tone go"></i>Fins a 3</span><span><i class="tone slow"></i>4 i ${PAIN_LIMIT}</span><span><i class="tone stop"></i>Més de ${PAIN_LIMIT}: afluixa</span></p>`;
  },
  sleep() {
    const nights = lastDays(NIGHTS), n = nights[picked.sleep], avg = mean(nights, "sleep");
    const phases = [["Profund", n.deep], ["REM", n.rem], ["Lleuger", n.light], ["Despert", n.awake]].filter(([, v]) => v != null);
    return `<p class="big">${n.sleep ? time(n.sleep) : "Sense dades"} ${n.score != null ? `<span>puntuació ${n.score} de 100</span>` : ""}</p>
      <p class="muted" aria-live="polite">Nit que acaba ${n.day === today() ? "avui" : `el ${longDay(n.day)}`}. Mitjana de 14 nits: ${time(avg ?? 0)}.</p>
      ${phases.length ? `<dl class="facts">${phases.map(([k, v]) => `<div><dt>${k}</dt><dd>${time(v)}</dd></div>`).join("")}</dl>` : ""}
      ${bars("sleep", "Hores de son per nit", nights.map((x) => ({ v: (x.sleep ?? 0) / 3600, day: x.day, label: `${longDay(x.day)}: ${x.sleep ? time(x.sleep) : "sense dades"}` })), 2, 5)}`;
  },
  hrv() {
    const days = lastDays(HRV_DAYS), d = days[picked.hrv], base = d.low != null ? d : latest("low");
    return `<p class="big">${d.hrv != null ? `${d.hrv} <span>ms${HRV[d.status] ? `, ${HRV[d.status].toLowerCase()}` : ""}</span>` : "Sense dades"}</p>
      <p class="muted" aria-live="polite">Nit que acaba ${d.day === today() ? "avui" : `el ${longDay(d.day)}`}.${d.hrv7 != null ? ` Mitjana de 7 dies: ${d.hrv7}.` : ""}${base ? ` El teu rang normal: ${base.low}–${base.high}.` : ""}</p>
      ${hrvChart(days)}
      <ul class="legend"><li class="k-line">Mitjana de 7 dies</li><li class="k-dot">Cada nit</li><li class="k-band">Rang normal</li></ul>`;
  },
};

const axis = (ticks, y, L, W) => ticks.map((v, i) => `<line class="${i ? "grid" : "base"}" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("");
const hit = (id, i, x, w, h, label, inner = "") => `<g class="hit ${i === picked[id] ? "on" : ""}" data-do="pick" data-chart="${id}" data-i="${i}" tabindex="0" role="button" aria-pressed="${i === picked[id]}" aria-label="${label}"><rect x="${x}" y="0" width="${w}" height="${h}"/>${inner}</g>`;
const dayLabel = (day, x, step, H, last) => `<text x="${last ? x + step : x + step / 2}" y="${H - 4}" text-anchor="${last ? "end" : "middle"}">${shortDay(day)}</text>`;

function hrvChart(days) {
  const W = 340, H = 180, L = 26, B = 20, T = 8, n = days.length, step = (W - L) / n;
  const all = days.flatMap((d) => [d.hrv, d.hrv7, d.low, d.high]).filter((v) => v != null);
  const lo = Math.floor((Math.min(...all) - 2) / 10) * 10, hi = Math.ceil((Math.max(...all) + 2) / 10) * 10;
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo)), x = (i) => L + (i + 0.5) * step;
  // La línia es talla on falten dades.
  const line = days.map((d, i) => (d.hrv7 == null ? "" : `${days[i - 1]?.hrv7 == null ? "M" : "L"}${x(i)},${y(d.hrv7)}`)).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="VFC de les últimes 4 setmanes">
    ${days.map((d, i) => (d.low == null ? "" : `<rect class="band" x="${L + i * step}" y="${y(d.high)}" width="${step + 0.3}" height="${y(d.low) - y(d.high)}"/>`)).join("")}
    ${axis([lo, (lo + hi) / 2, hi], y, L, W)}
    <path class="line" d="${line}"/>
    ${days.map((d, i) => hit("hrv", i, L + i * step, step, H - B, `${longDay(d.day)}: ${d.hrv != null ? `${d.hrv} ms` : "sense dades"}`, d.hrv == null ? "" : `<circle cx="${x(i)}" cy="${y(d.hrv)}" r="${i === picked.hrv ? 5 : 3}"/>`)).join("")}
    ${days.map((d, i) => (i % 9 === 0 ? dayLabel(d.day, L + i * step - (i ? 0 : -step * 1.5), step, H, i === n - 1) : "")).join("")}
  </svg>`;
}

function bars(id, title, items, unit, every, limit) {
  const W = 340, H = 180, L = 26, B = 20, T = 8, n = items.length;
  const top = Math.max(unit, Math.ceil(Math.max(...items.map((x) => x.v)) / unit) * unit);
  const y = (v) => T + (H - T - B) * (1 - v / top), step = (W - L) / n, bw = step - 8;
  const bar = (x, v) => {
    const h = y(0) - y(v), r = Math.min(4, h);
    return `M${x},${y(0)}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z`;
  };
  return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${title}">
    ${axis([0, top / 2, top], y, L, W)}
    ${items.map((x, i) => hit(id, i, L + i * step, step, H - B, x.label, x.v > 0 ? `<path class="${x.tone ?? ""}" d="${bar(L + i * step + 4, x.v)}"/>` : "")).join("")}
    ${limit ? `<line class="limit" x1="${L}" x2="${W}" y1="${y(limit)}" y2="${y(limit)}"/>` : ""}
    ${items.map((x, i) => ((n - 1 - i) % every === 0 ? dayLabel(x.day, L + i * step, step, H, i === n - 1) : "")).join("")}
  </svg>`;
}

function render() {
  tabs.hidden = !store.loggedIn;
  for (const b of tabs.children) b.setAttribute("aria-current", b.dataset.tab === tab ? "page" : "false");
  app.innerHTML = store.loggedIn
    ? (store.demo ? `<p class="demo">Dades d'exemple. Quan connectis Supabase hi veuràs les teves.</p>` : "") + views[tab]()
    : `<form id="login"><h1>Entrenos 2027</h1>
        <label>Correu<input name="email" type="email" autocomplete="username" required></label>
        <label>Contrasenya<input name="password" type="password" autocomplete="current-password" required></label>
        <p class="error" role="alert"></p><button class="main wide">Entrar</button></form>`;
  still(app);
}

// ---------------------------------------------------------------- Formularis
const field = (label, name, v, attrs = "") => `<label>${label}<input name="${name}" value="${esc(v)}" ${attrs}></label>`;
const area = (label, name, v) => `<label>${label}<textarea name="${name}" rows="3">${esc(v)}</textarea></label>`;
const select = (label, name, opts, v) => `<label>${label}<select name="${name}">${Object.entries(opts).map(([k, t]) => `<option value="${esc(k)}" ${k === String(v ?? "") ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;

function openForm(title, body, onSave, onDelete) {
  dlg.innerHTML = `<form method="dialog"><h2 id="dlg-title">${title}</h2>${body}<p class="error" role="alert"></p>
    <div class="actions"><button class="main" value="save">Desar</button><button type="button" data-x="close">Cancel·lar</button>
    ${onDelete ? `<button type="button" class="danger" data-x="delete">Esborrar</button>` : ""}</div></form>`;
  const form = dlg.firstElementChild;
  const run = async (fn, msg) => {
    const buttons = form.querySelectorAll("button");
    buttons.forEach((b) => (b.disabled = true));
    try {
      await fn();
      await reload();
      dlg.close();
      toast(msg);
    } catch (e) {
      if (e instanceof AuthError) { dlg.close(); return fail(e); }
      form.querySelector(".error").textContent = e.message;
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries([...new FormData(form)].map(([k, x]) => [k, x.trim() === "" ? null : x.trim()]));
    run(() => onSave(v), "Desat");
  };
  form.querySelector("[data-x=close]").onclick = () => dlg.close();
  const del = form.querySelector("[data-x=delete]");
  if (del) del.onclick = () => {
    if (del.dataset.sure) return run(onDelete, "Esborrat");
    del.dataset.sure = "1";
    del.textContent = "Segur? Toca per esborrar";
  };
  dlg.showModal();
}

function workoutForm(p) {
  const races = { "": "Cap", ...Object.fromEntries(db.races.map((r) => [r.id, r.name])) };
  openForm(p.id ? "Editar entreno" : "Nou entreno",
    field("Dia", "day", p.day, `type="date" required`) + select("Tipus", "sport", SPORTS, p.sport) +
    field("Títol", "title", p.title, `required maxlength="120" placeholder="Sèries 6 × 1000 m"`) + area("Explicació", "description", p.description) +
    `<div class="two">${field("Distància (km)", "target_distance_km", p.target_distance_km, `type="number" step="any" min="0" inputmode="decimal"`)}${field("Durada (min)", "target_duration_min", p.target_duration_min, `type="number" step="1" min="0" inputmode="numeric"`)}</div>` +
    select("Prepara la cursa", "race_id", races, p.race_id) + (p.id ? select("Estat", "status", STATUS, p.status) : ""),
    (v) => {
      // Si es mou de dia o es torna a pendent, l'activitat enllaçada ja no li correspon.
      const unlink = p.id && (v.day !== p.day || v.sport !== p.sport || v.status === "planned" || v.status === "skipped");
      return store.save("planned_workouts", { ...(p.id && { id: p.id }), ...v, ...(unlink && { activity_id: null }) });
    },
    p.id && (() => store.remove("planned_workouts", p.id)));
}

function logForm(p) {
  const act = db.acts.find((a) => a.id === p.activity_id) || matchActivity(p), pain = painOf(p);
  openForm("Com ha anat?",
    `<p class="muted">${esc(p.title)}${act ? `. Garmin: ${esc(act.name || act.type)}, ${time(act.duration_s)}` : ""}</p>` +
    select("Resultat", "status", { done: "Fet", modified: "Fet amb canvis", skipped: "No l'he fet" }, p.status) +
    field("Esforç, d'1 (molt fàcil) a 10 (màxim)", "rpe", p.rpe, `type="number" min="1" max="10" step="1" inputmode="numeric"`) +
    `<fieldset class="ten"><legend>Molèstia, de 0 a 10</legend>${Array.from({ length: 11 }, (_, i) => `<label class="${painLevel(i)}"><input type="radio" name="pain" value="${i}" ${i === pain ? "checked" : ""}><span>${i}</span></label>`).join("")}</fieldset>
    <p class="muted" id="pain-say" aria-live="polite">${painAdvice(pain)}</p>` +
    area("Com t'has trobat?", "feedback", p.feedback),
    ({ pain: n, ...v }) => store.save("planned_workouts", {
      id: p.id, ...v, activity_id: v.status === "skipped" ? null : act?.id ?? null,
      // La resta de «details» (la ruta, per exemple) no es toca.
      ...(n != null && { details: { ...p.details, pain: Number(n) } }),
    }));
  dlg.querySelector(".ten").onchange = (e) => (dlg.querySelector("#pain-say").textContent = painAdvice(Number(e.target.value)));
}

function raceForm(r) {
  openForm(r.id ? "Editar cursa" : "Nova cursa",
    field("Nom", "name", r.name, `required maxlength="120"`) + field("Data", "race_date", r.race_date, `type="date" required`) +
    `<div class="two">${field("Distància (km)", "distance_km", r.distance_km, `type="number" step="any" min="0" inputmode="decimal"`)}${field("Desnivell (m+)", "elevation_m", r.elevation_m, `type="number" step="1" min="0" inputmode="numeric"`)}</div>` +
    select("Terreny", "terrain", { "": "Sense indicar", asfalt: "Asfalt", trail: "Trail", pista: "Pista", mixt: "Mixt" }, r.terrain) +
    select("Prioritat", "priority", { A: "A · Principal", B: "B · Important", C: "C · Per entrenar" }, r.priority) +
    field("Objectiu", "goal", r.goal, `placeholder="Sub 1:35, acabar bé…"`) + (r.id ? field("Resultat", "result", r.result) : "") + area("Notes", "notes", r.notes),
    (v) => store.save("races", { ...(r.id && { id: r.id }), ...v }),
    r.id && (() => store.remove("races", r.id)));
}

// ---------------------------------------------------------------- Accions
// Només es torna a pintar el gràfic tocat, no tota la pantalla.
function pick({ chart, i }) {
  picked[chart] = Number(i);
  app.querySelector(`[data-fig="${chart}"]`).innerHTML = figures[chart]();
}
function paintSync() {
  const el = $("#sync");
  if (el) el.outerHTML = syncBar();
}
async function runSync() {
  if (sync.busy) return;
  sync.busy = true;
  paintSync();
  const known = new Set(db.acts.map((a) => a.id)), limit = Date.now() + 10 * 60000;
  try {
    const { after } = await store.sync({ action: "start" });
    let state = "running";
    while (state === "running" && Date.now() < limit) {
      await new Promise((ok) => setTimeout(ok, 5000));
      // Un tall de connexió (o el mòbil bloquejat) no atura l'espera.
      try { ({ state } = await store.sync({ action: "status", after })); } catch (e) { if (e instanceof AuthError || e instanceof SyncError) throw e; }
    }
    const fresh = await store.load();
    const n = fresh.acts.filter((a) => !known.has(a.id)).length;
    const news = n ? `${n} ${n === 1 ? "activitat nova" : "activitats noves"}.` : "Cap activitat nova.";
    sync.note = state === "done" ? `Fet. ${news}` : state === "failed" ? `No ha acabat bé i poden faltar dades. ${news}` : "Triga més del normal. Mira-ho d'aquí a una estona.";
    sync.busy = false;
    show(fresh);
  } catch (e) {
    sync.busy = false;
    if (e instanceof AuthError) { sync.note = ""; fail(e); return; }
    sync.note = navigator.onLine ? (e instanceof TypeError ? "No s'ha pogut connectar. Torna-ho a provar." : e.message) : "No hi ha connexió a internet.";
    paintSync();
  }
}
const actions = {
  sync: runSync,
  "share-route": async (d) => {
    const file = gpxFile(routeOf(db.plan.find((p) => p.id === d.id)));
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== "AbortError") toast("No s'ha pogut compartir. Prova «Baixar GPX»."); }
  },
  "save-route": (d) => {
    const file = gpxFile(routeOf(db.plan.find((p) => p.id === d.id)));
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  },
  mode: (d) => {
    mode = d.mode;
    localStorage.setItem("entrenos.mode", mode);
    cursor = open ?? cursor;
    render();
    app.querySelector(`[data-mode="${mode}"]`).focus({ preventScroll: true });
  },
  move: (d) => {
    cursor = mode === "mes" ? nextMonth(cursor, Number(d.n)) : addDays(monday(cursor), 7 * Number(d.n));
    const t = today();
    open = (mode === "mes" ? cursor.slice(0, 7) === t.slice(0, 7) : cursor === monday(t)) ? openToday() : null;
    render();
    app.querySelector(`[data-do="move"][data-n="${d.n}"]`).focus({ preventScroll: true });
  },
  now: () => { goToday(); render(); },
  day: (d) => {
    // El dia tocat no es mou de lloc encara que se'n plegui un altre més amunt.
    const find = () => app.querySelector(`[data-do="day"][data-day="${d.day}"]`), top = find().getBoundingClientRect().top;
    open = open === d.day && mode === "setmana" ? null : d.day;
    render();
    scrollBy(0, find().getBoundingClientRect().top - top);
    find().focus({ preventScroll: true });
  },
  pick: (d) => { pick(d); app.querySelector(`[data-fig="${d.chart}"] .on`).focus({ preventScroll: true }); },
  moment: (d) => {
    moment = d.m;
    localStorage.setItem("entrenos.moment", moment);
    render();
    app.querySelector(`[data-fold="${d.id}"] [data-m="${d.m}"]`).focus({ preventScroll: true });
  },
  gym: (d) => gymGuide(db.plan.find((p) => p.id === d.id)),
  log: (d) => logForm(db.plan.find((p) => p.id === d.id)),
  "edit-workout": (d) => workoutForm(db.plan.find((p) => p.id === d.id)),
  "new-workout": (d) => workoutForm({ day: d.day, sport: "run" }),
  "edit-race": (d) => raceForm(db.races.find((r) => r.id === d.id)),
  "new-race": () => raceForm({ priority: "B" }),
  logout: () => { store.logout(); db = EMPTY; sync.note = ""; render(); },
  retry: () => start(),
};
app.addEventListener("click", (e) => {
  const el = e.target.closest("[data-do]");
  if (el) actions[el.dataset.do](el.dataset);
});
// «toggle» no puja pel DOM: cal escoltar-lo en captura.
app.addEventListener("toggle", (e) => {
  const id = e.target.dataset?.fold;
  if (id) unfolded[e.target.open ? "add" : "delete"](id);
}, true);
app.addEventListener("keydown", (e) => {
  const el = e.target.closest(".hit");
  if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); actions.pick(el.dataset); }
});
app.addEventListener("pointerover", (e) => {
  const el = e.pointerType === "mouse" && e.target.closest(".hit");
  if (el && Number(el.dataset.i) !== picked[el.dataset.chart]) pick(el.dataset);
});
app.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, b = f.querySelector("button");
  b.disabled = true;
  try { await store.login(f.email.value.trim(), f.password.value); } catch (err) {
    f.querySelector(".error").textContent = err.message;
    b.disabled = false;
    return;
  }
  start();
});
tabs.addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab]");
  if (!b) return;
  tab = b.dataset.tab;
  if (tab === "pla") goToday();
  render();
  scrollTo(0, 0);
  app.focus({ preventScroll: true });
});

let toastTimer;
function toast(msg) {
  $("#toast").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").textContent = ""), 2500);
}
function fail(e) {
  if (e instanceof AuthError) { render(); app.querySelector(".error").textContent = e.message; return; }
  app.innerHTML = `<section><h1>No s'han pogut carregar les dades</h1><p class="muted">${esc(navigator.onLine ? e.message : "No hi ha connexió a internet.")}</p><button class="main" data-do="retry">Tornar-ho a provar</button></section>`;
}
async function reload() { show(await store.load()); }
function show(data) {
  db = data;
  db.plan.sort((a, b) => a.day.localeCompare(b.day));
  db.races.sort((a, b) => a.race_date.localeCompare(b.race_date));
  render();
}
async function start() {
  if (!store.loggedIn) return render();
  try { await reload(); } catch (e) { fail(e); }
}

// Per defecte es desplega avui, però no si l'entreno ja està fet.
function openToday() {
  const t = today(), list = db.plan.filter((p) => p.day === t && p.sport !== "rest");
  return list.some(doneState) && !list.some((p) => p.status === "planned") ? null : t;
}
function goToday() { cursor = lastDay = today(); open = openToday(); }

// En tornar a obrir l'app, mostra els canvis que hagi fet Claude o Garmin.
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (Date.now() - hiddenAt > 60000 && !dlg.open) { if (lastDay !== today()) goToday(); start(); }
});
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
start();
