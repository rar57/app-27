import { AuthError, Demo, Remote, addDays, daysBetween, monday, parse, today } from "./data.js";

const cfg = window.ENTRENOS_CONFIG || {};
const store = cfg.supabaseUrl && cfg.supabaseKey ? new Remote(cfg.supabaseUrl, cfg.supabaseKey) : new Demo();
const $ = (s) => document.querySelector(s);
const app = $("#app"), tabs = $("#tabs"), dlg = $("#dlg");
const SPORTS = { run: "Córrer", strength: "Força", mobility: "Mobilitat", cross: "Altres", rest: "Descans" };
const STATUS = { planned: "Pendent", done: "Fet", skipped: "Saltat", modified: "Fet amb canvis" };

let db = { acts: [], plan: [], races: [], syncedAt: null };
let tab = "avui", week = monday(today()), picked = 11;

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

function weekStats(start) {
  const runs = between(start, addDays(start, 6)).filter(isRun);
  return { start, n: runs.length, km: sum(runs, "distance_m") / 1000, s: sum(runs, "duration_s"), up: sum(runs, "elevation_gain_m") };
}

// Activitat de Garmin que correspon a un entreno (la més llarga del dia, del mateix esport i sense assignar).
function matchActivity(p) {
  const used = new Set(db.plan.filter((x) => x.id !== p.id).map((x) => x.activity_id));
  const fits = { run: isRun, strength: (a) => a.type === "strength_training", cross: (a) => !isRun(a) && a.type !== "strength_training" }[p.sport];
  if (!fits) return null;
  return between(p.day, p.day).filter((a) => fits(a) && !used.has(a.id)).sort((a, b) => b.duration_s - a.duration_s)[0] ?? null;
}

// ---------------------------------------------------------------- Peces
function workout(p) {
  const act = db.acts.find((a) => a.id === p.activity_id);
  const goal = [p.target_distance_km && `${num(p.target_distance_km)} km`, p.target_duration_min && time(p.target_duration_min * 60)].filter(Boolean).join(" · ");
  const real = act && [act.distance_m > 0 && `${num(act.distance_m / 1000)} km`, time(act.duration_s), act.avg_hr && `${act.avg_hr} ppm`].filter(Boolean).join(" · ");
  return `<article class="workout ${esc(p.sport)} ${esc(p.status)}">
    <div class="row"><span class="kind">${esc(SPORTS[p.sport] ?? p.sport)}</span>${p.sport !== "rest" || p.status !== "planned" ? `<span class="state">${esc(STATUS[p.status])}</span>` : ""}</div>
    <h3>${esc(p.title)}</h3>
    ${goal ? `<p class="goal">${goal}</p>` : ""}
    ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ""}
    ${real ? `<p class="real">Real: ${real}</p>` : ""}
    ${p.rpe || p.feedback ? `<p class="real">${[p.rpe && `Esforç ${p.rpe}/10`, p.feedback && esc(p.feedback)].filter(Boolean).join(" · ")}</p>` : ""}
    <div class="actions">
      ${p.sport !== "rest" ? `<button class="${p.status === "planned" ? "main" : ""}" data-do="log" data-id="${esc(p.id)}">${p.status === "planned" ? "Marcar com a fet" : "Canviar valoració"}</button>` : ""}
      <button data-do="edit-workout" data-id="${esc(p.id)}">Editar</button>
    </div>
  </article>`;
}

function activity(a) {
  const bits = [a.distance_m > 0 && `${num(a.distance_m / 1000)} km`, time(a.duration_s), isRun(a) && a.avg_speed_ms > 0 && pace(a.avg_speed_ms), a.avg_hr && `${a.avg_hr} ppm`].filter(Boolean);
  return `<li><span><strong>${esc(a.name || a.type)}</strong><small>${bits.join(" · ")}</small></span><time>${shortDay(dayOf(a))}</time></li>`;
}

// ---------------------------------------------------------------- Pantalles
const views = {
  avui() {
    const t = today(), next = db.races.find((r) => r.race_date >= t);
    const w = monday(t), stats = weekStats(w);
    const goal = sum(db.plan.filter((p) => p.sport === "run" && p.day >= w && p.day <= addDays(w, 6)), "target_distance_km");
    const list = db.plan.filter((p) => p.day === t);
    const upcoming = db.plan.find((p) => p.day > t && p.status === "planned" && p.sport !== "rest");
    return `<header><h1>Avui</h1><p>${longDay(t)}</p></header>
      ${next ? `<section class="race-hero"><p>${esc(next.name)}</p><strong>${countdown(daysBetween(t, next.race_date))}</strong>
        <p>${[longDay(next.race_date), next.distance_km && `${num(next.distance_km)} km`, next.elevation_m && `${num(next.elevation_m, 0)} m+`].filter(Boolean).join(" · ")}</p>
        ${next.goal ? `<p class="aim">Objectiu: ${esc(next.goal)}</p>` : ""}</section>`
      : `<section class="race-hero"><p>Encara no hi ha cap cursa</p><button data-do="new-race">Afegir la primera cursa</button></section>`}
      <section><h2>Entreno d'avui</h2>
        ${list.map(workout).join("") || `<p class="empty">No hi ha res planificat per avui.</p>`}
        ${upcoming ? `<p class="next">Següent: <strong>${esc(upcoming.title)}</strong>, ${longDay(upcoming.day)}</p>` : ""}
      </section>
      <section><h2>Aquesta setmana</h2>
        <p class="big">${num(stats.km)} <span>${goal ? `de ${num(goal)} km` : "km"}</span></p>
        ${goal ? `<progress max="${goal}" value="${Math.min(stats.km, goal)}" aria-label="Quilòmetres de la setmana"></progress>` : ""}
        <p class="muted">${stats.n} ${stats.n === 1 ? "sortida" : "sortides"} · ${time(stats.s)} · ${num(stats.up, 0)} m+</p>
      </section>
      ${footer()}`;
  },

  pla() {
    const t = today(), days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
    return `<header><h1>Pla</h1><p>${shortDay(week)} – ${shortDay(days[6])}</p></header>
      <div class="weeknav"><button data-do="week" data-n="-7">Anterior</button><button data-do="week" data-n="0">Aquesta</button><button data-do="week" data-n="7">Següent</button></div>
      ${days.map((d) => {
        const race = db.races.filter((r) => r.race_date === d);
        return `<section class="day ${d === t ? "now" : ""}"><div class="row"><h2>${longDay(d)}</h2><button class="add" data-do="new-workout" data-day="${d}" aria-label="Afegir entreno, ${longDay(d)}">+</button></div>
          ${race.map((r) => `<p class="raceday">Cursa: ${esc(r.name)}</p>`).join("")}
          ${db.plan.filter((p) => p.day === d).map(workout).join("")}</section>`;
      }).join("")}`;
  },

  evolucio() {
    const t = today(), weeks = Array.from({ length: 12 }, (_, i) => weekStats(addDays(monday(t), (i - 11) * 7)));
    const l7 = sum(between(addDays(t, -6), t), "training_load"), l28 = sum(between(addDays(t, -27), t), "training_load") / 4;
    return `<header><h1>Evolució</h1><p>Últimes 12 setmanes corrent</p></header>
      <section>${chart(weeks)}
        <details><summary>Veure-ho en taula</summary><div class="scroll"><table><thead><tr><th>Setmana</th><th>km</th><th>Temps</th><th>m+</th></tr></thead>
        <tbody>${[...weeks].reverse().map((w) => `<tr><td>${shortDay(w.start)}</td><td>${num(w.km)}</td><td>${time(w.s)}</td><td>${num(w.up, 0)}</td></tr>`).join("")}</tbody></table></div></details>
      </section>
      ${l28 ? `<section><h2>Càrrega d'entrenament</h2><p class="big">${num(l7, 0)} <span>últims 7 dies</span></p>
        <p class="muted">La teva mitjana setmanal de les últimes 4 setmanes és ${num(l28, 0)}. Compta totes les activitats, segons Garmin.</p></section>` : ""}
      <section><h2>Últimes activitats</h2>${db.acts.length ? `<ul class="acts">${db.acts.slice(0, 12).map(activity).join("")}</ul>` : `<p class="empty">Encara no han arribat activitats de Garmin.</p>`}</section>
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

function footer() {
  if (store.demo) return "";
  const s = db.syncedAt && new Date(db.syncedAt).toLocaleString("ca-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `<p class="foot">${s ? `Garmin sincronitzat: ${s}` : "Garmin encara no s'ha sincronitzat."} <button data-do="logout">Sortir</button></p>`;
}

function chart(weeks) {
  const W = 340, H = 180, L = 26, B = 20, T = 8, w = weeks[picked];
  const top = Math.max(10, Math.ceil(Math.max(...weeks.map((x) => x.km)) / 10) * 10);
  const y = (v) => T + (H - T - B) * (1 - v / top), step = (W - L) / 12, bw = step - 8;
  const bar = (x, v) => {
    const h = y(0) - y(v), r = Math.min(4, h);
    return `M${x},${y(0)}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z`;
  };
  return `<p class="big">${num(w.km)} <span>km</span></p>
    <p class="muted" aria-live="polite">Setmana del ${shortDay(w.start)}${picked === 11 ? " (en curs)" : ""} · ${time(w.s)} · ${num(w.up, 0)} m+</p>
    <svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Quilòmetres per setmana">
      ${[0, top / 2, top].map((v) => `<line class="${v ? "grid" : "base"}" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("")}
      ${weeks.map((x, i) => `<g class="bar ${i === picked ? "on" : ""}" data-do="pick" data-i="${i}" tabindex="0" role="button" aria-pressed="${i === picked}" aria-label="Setmana del ${shortDay(x.start)}: ${num(x.km)} km">
        <rect x="${L + i * step}" y="0" width="${step}" height="${H - B}"/>${x.km > 0 ? `<path d="${bar(L + i * step + 4, x.km)}"/>` : ""}
        ${i % 4 === 3 ? `<text x="${L + (i + 0.5) * step}" y="${H - 4}" text-anchor="${i === 11 ? "end" : "middle"}" ${i === 11 ? `dx="${step / 2}"` : ""}>${shortDay(x.start)}</text>` : ""}</g>`).join("")}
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
  const act = db.acts.find((a) => a.id === p.activity_id) || matchActivity(p);
  openForm("Com ha anat?",
    `<p class="muted">${esc(p.title)}${act ? `. Garmin: ${esc(act.name || act.type)}, ${time(act.duration_s)}` : ""}</p>` +
    select("Resultat", "status", { done: "Fet", modified: "Fet amb canvis", skipped: "No l'he fet" }, p.status) +
    field("Esforç, d'1 (molt fàcil) a 10 (màxim)", "rpe", p.rpe, `type="number" min="1" max="10" step="1" inputmode="numeric"`) +
    area("Com t'has trobat?", "feedback", p.feedback),
    (v) => store.save("planned_workouts", { id: p.id, ...v, activity_id: v.status === "skipped" ? null : act?.id ?? null }));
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
const actions = {
  week: (d) => { week = d.n === "0" ? monday(today()) : addDays(week, Number(d.n)); render(); },
  pick: (d) => { picked = Number(d.i); render(); app.querySelector(".bar.on").focus({ preventScroll: true }); },
  log: (d) => logForm(db.plan.find((p) => p.id === d.id)),
  "edit-workout": (d) => workoutForm(db.plan.find((p) => p.id === d.id)),
  "new-workout": (d) => workoutForm({ day: d.day, sport: "run" }),
  "edit-race": (d) => raceForm(db.races.find((r) => r.id === d.id)),
  "new-race": () => raceForm({ priority: "B" }),
  logout: () => { store.logout(); db = { acts: [], plan: [], races: [], syncedAt: null }; render(); },
  retry: () => start(),
};
app.addEventListener("click", (e) => {
  const el = e.target.closest("[data-do]");
  if (el) actions[el.dataset.do](el.dataset);
});
app.addEventListener("keydown", (e) => {
  const el = e.target.closest(".bar");
  if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); actions.pick(el.dataset); }
});
app.addEventListener("pointerover", (e) => {
  const el = e.pointerType === "mouse" && e.target.closest(".bar");
  if (el && Number(el.dataset.i) !== picked) { picked = Number(el.dataset.i); render(); }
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
async function reload() {
  db = await store.load();
  db.plan.sort((a, b) => a.day.localeCompare(b.day));
  db.races.sort((a, b) => a.race_date.localeCompare(b.race_date));
  render();
}
async function start() {
  if (!store.loggedIn) return render();
  try { await reload(); } catch (e) { fail(e); }
}

// En tornar a obrir l'app, mostra els canvis que hagi fet Claude o Garmin.
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (Date.now() - hiddenAt > 60000 && !dlg.open) start();
});
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
start();
