// Accés a les dades: Supabase (real) o dades d'exemple desades al navegador.

export const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const parse = (s) => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
export const monday = (s) => addDays(s, -((parse(s).getDay() + 6) % 7));
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
export const today = () => iso(new Date());

const HISTORY_DAYS = 120;
const WELLNESS_DAYS = 45;

// Garmin ho envia en tres registres per dia; aquí queden junts en un de sol.
const WELLNESS_COLS = [
  "day",
  "sleep:data->sleepTimeSeconds", "deep:data->deepSleepSeconds", "rem:data->remSleepSeconds",
  "light:data->lightSleepSeconds", "awake:data->awakeSleepSeconds", "score:data->sleepScores->overall->value",
  "hrv:data->lastNightAvg", "hrv7:data->weeklyAvg", "low:data->baseline->balancedLow",
  "high:data->baseline->balancedUpper", "status:data->>status", "rhr:data->heartRate->restingValue",
].join(",");
function byDay(rows) {
  const days = new Map();
  for (const { day, ...r } of rows) {
    const d = days.get(day) ?? { day };
    for (const [k, v] of Object.entries(r)) if (v !== null) d[k] = v;
    days.set(day, d);
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

// ---------------------------------------------------------------- Supabase
export class AuthError extends Error {}

// Errors que no s'arreglen tornant-ho a provar al cap d'uns segons.
const SYNC_ERRORS = {
  no_token: "Falta posar la clau de GitHub a Supabase.",
  token_expired: "La clau de GitHub ha caducat o no és correcta. Cal posar-ne una de nova a Supabase.",
  token_scope: "La clau de GitHub no té el permís que cal.",
  owner: "Aquest usuari no pot sincronitzar.",
};
export class SyncError extends Error {}

export class Remote {
  constructor(url, key) {
    this.url = url.replace(/\/+$/, "");
    this.key = key;
    this.demo = false;
    this.session = JSON.parse(localStorage.getItem("entrenos.session") || "null");
  }
  get loggedIn() { return !!this.session; }

  #setSession(s) {
    this.session = s && {
      access: s.access_token, refresh: s.refresh_token, expires: Date.now() + (s.expires_in - 60) * 1000,
    };
    if (this.session) localStorage.setItem("entrenos.session", JSON.stringify(this.session));
    else localStorage.removeItem("entrenos.session");
  }
  async #token(grant, body) {
    const r = await fetch(`${this.url}/auth/v1/token?grant_type=${grant}`, {
      method: "POST",
      headers: { apikey: this.key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (r.status >= 500 || r.status === 429) throw new Error("Supabase no respon ara mateix. Torna-ho a provar.");
    if (!r.ok) throw new AuthError("Correu o contrasenya incorrectes.");
    this.#setSession(await r.json());
  }
  login(email, password) { return this.#token("password", { email, password }); }
  logout() { this.#setSession(null); }

  // Una sola renovació encara que hi hagi diverses peticions alhora.
  async #fresh() {
    if (!this.session) throw new AuthError("Cal entrar.");
    if (Date.now() < this.session.expires) return;
    this.refreshing ??= this.#token("refresh_token", { refresh_token: this.session.refresh })
      .catch((e) => { if (e instanceof AuthError) { this.#setSession(null); throw new AuthError("La sessió ha caducat. Torna a entrar."); } throw e; })
      .finally(() => { this.refreshing = null; });
    await this.refreshing;
  }
  async #rest(path, opts = {}) {
    await this.#fresh();
    const r = await fetch(`${this.url}/rest/v1/${path}`, {
      ...opts,
      headers: {
        apikey: this.key, Authorization: `Bearer ${this.session.access}`,
        "Content-Type": "application/json", Prefer: "return=representation",
      },
    });
    if (r.status === 401) { this.#setSession(null); throw new AuthError("La sessió ha caducat. Torna a entrar."); }
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || `Error ${r.status}`);
    return r.json();
  }
  // action: "start" engega la sincronització; "status" diu com va.
  async sync(body) {
    await this.#fresh();
    const r = await fetch(`${this.url}/functions/v1/sync-now`, {
      method: "POST",
      headers: { apikey: this.key, Authorization: `Bearer ${this.session.access}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = await r.json().catch(() => ({}));
    if (r.status === 401) { this.#setSession(null); throw new AuthError("La sessió ha caducat. Torna a entrar."); }
    if (SYNC_ERRORS[out.error]) throw new SyncError(SYNC_ERRORS[out.error]);
    if (!r.ok) throw new Error("No s'ha pogut sincronitzar. Torna-ho a provar.");
    return out;
  }
  async load() {
    const from = addDays(today(), -HISTORY_DAYS);
    const cols = "id,start_local,name,type,distance_m,duration_s,elevation_gain_m,avg_hr,avg_speed_ms,training_load," +
      [1, 2, 3, 4, 5].map((z) => `z${z}:raw->hrTimeInZone_${z}`).join(",");
    const [acts, plan, races, sync, wellness] = await Promise.all([
      this.#rest(`activities?select=${cols}&start_local=gte.${from}&order=start_local.desc`),
      this.#rest(`planned_workouts?day=gte.${from}&order=day.asc,created_at.asc`),
      this.#rest("races?order=race_date.asc"),
      this.#rest("sync_state?key=eq.last_sync_at&select=value"),
      this.#rest(`wellness_daily?select=${WELLNESS_COLS}&kind=in.(sleep,hrv,daily_summary)&day=gte.${addDays(today(), -WELLNESS_DAYS)}`),
    ]);
    return { acts, plan, races, wellness: byDay(wellness), syncedAt: sync[0]?.value ?? null };
  }
  async save(table, row) {
    const { id, ...body } = row;
    const rows = id
      ? await this.#rest(`${table}?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) })
      : await this.#rest(table, { method: "POST", body: JSON.stringify(body) });
    if (!rows.length) throw new Error("No s'ha desat: aquest usuari no hi té permís.");
    return rows[0];
  }
  async remove(table, id) {
    await this.#rest(`${table}?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
  }
}

// ---------------------------------------------------------------- Exemple
export class Demo {
  demo = true;
  loggedIn = true;
  async load() {
    // Es regeneren cada dia perquè l'exemple sempre sigui "d'aquesta setmana".
    const saved = JSON.parse(localStorage.getItem("entrenos.demo") || "null");
    this.db = saved?.day === today() ? saved : { day: today(), ...sample() };
    return { acts: this.db.acts, plan: this.db.planned_workouts, races: this.db.races, wellness: sampleWellness(), syncedAt: null };
  }
  #persist() { localStorage.setItem("entrenos.demo", JSON.stringify(this.db)); }
  async save(table, row) {
    const list = this.db[table];
    let out = row;
    if (row.id) out = Object.assign(list.find((x) => x.id === row.id), row);
    else list.push((out = { status: "planned", ...row, id: `demo-${Date.now()}` }));
    this.#persist();
    return out;
  }
  async remove(table, id) {
    this.db[table] = this.db[table].filter((x) => x.id !== id);
    this.#persist();
  }
}

function sampleWellness() {
  return Array.from({ length: 30 }, (_, i) => {
    const wave = Math.round(Math.sin(i / 2.3) * 6), sleep = 26400 + Math.round(Math.sin(i * 1.7) * 3000);
    return {
      day: addDays(today(), i - 29), sleep, deep: Math.round(sleep * 0.18), rem: Math.round(sleep * 0.22),
      light: Math.round(sleep * 0.6), awake: 1200, score: 74 + wave, hrv: 64 + wave, hrv7: 64 + Math.round(wave / 3),
      low: 58, high: 74, status: "BALANCED", rhr: 50 - Math.round(wave / 3),
    };
  });
}

function sample() {
  const now = today(), mon = monday(now), acts = [], plan = [];
  const weeks = [22, 26, 29, 20, 28, 32, 35, 24, 34, 38, 41, 30];
  let id = 1;
  const run = (day, km, name, type, hr, pace, up) => acts.push({
    id: id++, start_local: `${day}T08:10:00`, name, type, distance_m: km * 1000, duration_s: km * pace,
    elevation_gain_m: up, avg_hr: hr, avg_speed_ms: 1000 / pace, training_load: Math.round(km * hr / 14),
  });
  const gym = (day) => acts.push({
    id: id++, start_local: `${day}T19:00:00`, name: "Força", type: "strength_training", distance_m: 0,
    duration_s: 2700, elevation_gain_m: null, avg_hr: 108, avg_speed_ms: null, training_load: 38,
  });
  weeks.forEach((km, i) => {
    const w = addDays(mon, (i - 11) * 7);
    const past = (n) => addDays(w, n) < now;
    if (past(1)) run(addDays(w, 1), km * 0.25, "Rodatge suau", "running", 138, 345, 40);
    if (past(2)) gym(addDays(w, 2));
    if (past(3)) run(addDays(w, 3), km * 0.3, "Sèries", "running", 158, 300, 25);
    if (past(5)) run(addDays(w, 5), km * 0.45, "Llarg", "trail_running", 145, 370, 260);
  });
  const add = (n, sport, title, description, km, min, details = null) => {
    const day = addDays(mon, n);
    const act = acts.find((a) => a.start_local.startsWith(day));
    plan.push({
      id: `p${n}`, day, sport, title, description, target_distance_km: km, target_duration_min: min,
      status: day < now ? "done" : "planned", activity_id: act?.id ?? null, rpe: day < now ? 5 : null, feedback: null, race_id: null, details,
    });
  };
  for (const w of [0, 7]) {
    add(w + 1, "run", "Rodatge suau", "Ritme còmode, que puguis parlar.", 8, 45);
    add(w + 2, "strength", "Força de cames i core", "3 rondes: esquat, pont de gluti, bessons i planxa lateral.", null, 45, { rounds: 3, rest: 60, exercises: [{ id: "esquat", reps: 12 }, { id: "pont", reps: 12 }, { id: "bessons", reps: 15 }, { id: "planxa", secs: 20, sides: true }] });
    add(w + 3, "run", "Sèries 6 × 1000 m", "15 min d'escalfament. 6 × 1000 m forts amb 2 min suaus. 10 min per tornar a la calma.", 11, 60);
    add(w + 5, "run", "Llarg amb desnivell", "Suau tota l'estona. A les pujades fortes, camina.", 15, 100);
    add(w + 6, "rest", "Descans", null, null, null);
  }
  const race = (rid, name, days, km, up, terrain, priority, goal) =>
    ({ id: rid, name, race_date: addDays(now, days), distance_km: km, elevation_m: up, terrain, priority, goal, result: null, notes: null });
  return {
    acts: acts.sort((a, b) => b.start_local.localeCompare(a.start_local)), planned_workouts: plan,
    races: [
      race("r1", "10K d'exemple", 41, 10, 60, "asfalt", "B", "Provar el ritme"),
      race("r2", "Mitja d'exemple", 90, 21.1, 150, "asfalt", "A", "Baixar la meva marca"),
      race("r3", "Trail d'exemple", 168, 25, 1200, "trail", "B", "Acabar bé"),
    ],
  };
}
