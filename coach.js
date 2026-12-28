// Valoració d'un entreno fet i consells de menjar. Regles fixes: cap servei extern.

export const MOMENTS = { mati: "Matí", mig: "Mig matí", tarda: "Tarda" };
export const momentOf = (hour) => (hour < 10 ? "mati" : hour < 14 ? "mig" : "tarda");

// Quin tipus de sessió és, segons el que diu el pla.
export function kindOfWorkout(p, races = []) {
  if (p.sport === "strength") return "strength";
  if (p.sport !== "run") return "easy";
  const text = `${p.title} ${p.description ?? ""}`;
  if (races.some((r) => r.race_date === p.day)) return "race";
  if (/s[èe]ries|\d\s*[×x]\s*\d|ritme viu|tempo/i.test(p.title)) return "hard";
  if (/llarg/i.test(p.title) || p.target_distance_km >= 16 || p.target_duration_min >= 80) return "long";
  return /ritme viu|\d\s*[×x]\s*\d/i.test(text) ? "hard" : "easy";
}

const RPE = { easy: [2, 4], long: [3, 6], hard: [6, 8], race: [7, 10], strength: [4, 7] };
const RPE_NAME = { easy: "un dia suau", long: "una tirada llarga", hard: "unes sèries", race: "una cursa", strength: "un dia de força" };
const secs = (t) => { const [m, s] = t.split(":").map(Number); return m * 60 + s; };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
const dec = (n) => Number(n).toLocaleString("ca-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const PACE = "([3-9]:[0-5]\\d)";

// Ritme previst, només quan val per a tota la sessió (suau o cursa).
function targetPace(p, kind) {
  const text = p.description ?? "";
  if (kind === "easy") {
    const m = text.match(new RegExp(`${PACE}\\s*[-–]\\s*${PACE}\\s*/km`));
    return m && { from: secs(m[1]), to: secs(m[2]), label: `${m[1]}–${m[2]}` };
  }
  if (kind === "race") {
    const m = text.match(new RegExp(`per sota de ${PACE}`));
    return m && { from: 0, to: secs(m[1]), label: `menys de ${m[1]}` };
  }
  return null;
}

// state: ok | eye (a vigilar) | none (falta la dada). gap: compta per al resultat.
export function assess(p, act, races = []) {
  if (!act || !["done", "modified"].includes(p.status)) return null;
  const kind = kindOfWorkout(p, races), rows = [], notes = [];
  const add = (name, value, plan, state, gap = state === "eye") => rows.push({ name, value, plan, state, gap });
  let ratio = 1;

  if (p.target_distance_km && act.distance_m > 0) {
    const km = act.distance_m / 1000;
    ratio = km / p.target_distance_km;
    const ok = ratio >= 0.9 && ratio <= 1.15;
    add("Distància", `${dec(km)} km`, `Pla: ${dec(p.target_distance_km)} km`, ok ? "ok" : "eye");
    if (ratio < 0.9) notes.push("Has fet menys quilòmetres dels previstos. No els recuperis un altre dia.");
    if (ratio > 1.15) notes.push("Has fet més quilòmetres dels previstos. Compta-ho com a càrrega de més.");
  } else if (p.target_duration_min) {
    const min = act.duration_s / 60;
    ratio = min / p.target_duration_min;
    add("Durada", `${Math.round(min)} min`, `Pla: ${p.target_duration_min} min`, ratio >= 0.85 && ratio <= 1.25 ? "ok" : "eye");
  }

  const goal = targetPace(p, kind);
  if (goal && act.avg_speed_ms > 0) {
    const s = Math.round(1000 / act.avg_speed_ms), fast = s < goal.from - 5, slow = s > goal.to + (kind === "race" ? 0 : 10);
    add("Ritme", `${mmss(s)} /km`, `Pla: ${goal.label}`, fast || slow ? "eye" : "ok");
    if (fast) notes.push("Has anat més de pressa del que tocava. Els dies suaus serveixen per arribar fresc als forts.");
    else if (slow) notes.push(kind === "race" ? "No has arribat al ritme que buscaves." : "Has anat més a poc a poc del previst. En un dia suau no passa res.");
    else notes.push("El ritme és el que tocava.");
  }

  if (p.rpe) {
    const [lo, hi] = RPE[kind];
    add("Esforç", `${p.rpe} de 10`, `Esperat en ${RPE_NAME[kind]}: ${lo}–${hi}`, p.rpe > hi ? "eye" : "ok");
    if (p.rpe > hi) notes.push("T'ha costat més del que s'esperava.");
  } else add("Esforç", "Sense apuntar", "Toca «Valorar» per posar-l'hi", "none");

  const zones = [act.z1, act.z2, act.z3, act.z4, act.z5].map((z) => Number(z) || 0), total = zones.reduce((a, b) => a + b, 0);
  if (act.avg_hr && kind !== "strength") {
    const high = total ? Math.round((100 * (zones[3] + zones[4])) / total) : null;
    const eye = kind === "easy" && high > 25;
    add("Pulsacions", `${act.avg_hr} de mitjana`, high === null ? "" : `${high} % del temps a les zones 4 i 5`, eye ? "eye" : "ok", false);
    if (eye) notes.push("Per ser un dia suau, has passat molta estona amb les pulsacions altes.");
  }
  if (kind === "hard") notes.push("Garmin encara no ens passa cada sèrie per separat. Els ritmes, mira'ls al rellotge.");

  const pain = painOf(p.feedback);
  if (pain > 3) notes.push(`Has apuntat una molèstia de ${pain} sobre 10. No facis la sessió següent sense parlar-ne i, si es repeteix, consulta un professional.`);

  const gaps = rows.filter((r) => r.gap).length;
  const title = ratio < 0.6 || gaps > 1 ? "Diferent del pla" : gaps ? "Complert, amb un matís" : "Complert";
  return { title, rows, notes, pain };
}

// Molèstia de 0 a 10 escrita a les sensacions: «molèstia 2», «dolor 4/10»…
export function painOf(text) {
  const s = String(text ?? "");
  const m = s.match(/(\d{1,2})\s*(?:\/|sobre)\s*10\b/) ?? s.match(/(?:mol[èe]sti\p{L}*|dolor|mal)[^\d.;\n]{0,20}(\d{1,2})(?![\d:.,]|\s*(?:km|min))/iu);
  return m && Number(m[1]) <= 10 ? Number(m[1]) : null;
}

// ---------------------------------------------------------------- Menjar
const DINNER = "Sopa amb hidrats i proteïna: arròs, pa o patata, amb ou, peix o llegum, i verdura";
const LUNCH = "Dina directament: arròs, pasta o patata, amb carn, peix, ou o llegum, i verdura";
const SNACK = "Si falta més d'1 h per dinar: iogurt amb plàtan i un grapat de fruits secs";
const LIGHT = "Poc greix i poca fibra abans de sortir: els fruits secs i l'integral, després.";
const FOOD = {
  easy: {
    why: "Sessió suau. No cal menjar res d'especial.", during: "Aigua, si tens set.",
    mati: { before: ["Un plàtan o una torrada amb mel, si tens gana", "Un got d'aigua, i cafè si en prens"], after: ["Esmorzar complet: torrades amb ou o formatge", "Una peça de fruita"] },
    mig: { before: ["2 h abans: torrades amb pernil dolç o formatge, i fruita", "Si fa més de 3 h que has menjat: un plàtan 30–45 min abans"], after: [LUNCH, SNACK] },
    tarda: { before: ["Dina normal, sense que sigui gaire pesat", "Si fa més de 3 h que has dinat: un plàtan o una torrada 45 min abans"], after: [DINNER] },
  },
  hard: {
    why: "Dia intens: arriba-hi amb hidrats i l'estómac lleuger.", during: "Aigua. No cal cap gel.", tip: LIGHT,
    mati: { before: ["1 h abans: dues torrades amb mel o melmelada i un plàtan", "Aigua, i cafè si en prens"], after: ["Durant la primera hora: iogurt amb plàtan, civada i fruits secs", "Dina amb una bona ració d'arròs, pasta o patata"] },
    mig: { before: ["2–3 h abans: torrades amb pernil dolç i mel, i fruita", "30–45 min abans: mig plàtan, si tens gana"], after: [LUNCH, SNACK] },
    tarda: { before: ["Dina 3 h abans: arròs o pasta amb pollastre o peix, sense fregits", "45–60 min abans: un plàtan o una torrada amb mel"], after: [DINNER, "Si has de tardar a sopar: un iogurt i un plàtan"] },
  },
  long: {
    why: "És dels dies que més energia gastes. No surtis en dejú.",
    during: "Aigua. A partir del minut 45, un gel o 3–4 dàtils: serveix per acostumar l'estómac a la marató.",
    mati: { before: ["El dia abans: sopa amb arròs, pasta o patata", "1 h–1 h 30 abans: dues torrades amb mel, un plàtan i un iogurt si et senta bé"], after: ["Si tardes a dinar: iogurt amb plàtan i fruits secs", "Dinar complet: hidrats, proteïna i verdura", "Aigua durant la resta del matí"] },
    mig: { before: ["2–3 h abans: civada amb llet o iogurt i plàtan, o torrades amb pernil dolç i mel", "30 min abans: mig plàtan"], after: [LUNCH, SNACK, "Aigua"] },
    tarda: { before: ["Dina 3 h abans: pasta o arròs amb proteïna", "45 min abans: un plàtan o una torrada amb mel"], after: [DINNER, "Aigua"] },
  },
  race: {
    why: "Dia de cursa: res de nou. Menja només el que ja has provat entrenant.", during: "En curses de menys d'1 h, res. En les més llargues, aigua i els gels que ja hagis provat.", tip: LIGHT,
    mati: { before: ["El dia abans: sopa d'arròs, pasta o patata, sense passar-te", "2 h–2 h 30 abans: torrades amb mel i un plàtan"], after: ["En acabar: aigua, un plàtan i un iogurt", LUNCH] },
    mig: { before: ["El dia abans: sopa d'arròs, pasta o patata, sense passar-te", "3 h abans: torrades amb pernil dolç i mel, i un plàtan", "45 min abans: mig plàtan, si tens gana"], after: ["En acabar: aigua i un plàtan", LUNCH] },
    tarda: { before: ["3–4 h abans: arròs o pasta amb pollastre o peix", "1 h abans: un plàtan o una torrada amb mel"], after: ["En acabar: aigua i un plàtan", DINNER] },
  },
  strength: {
    why: "L'important és repartir la proteïna durant el dia.", during: "Aigua.",
    mati: { before: ["Un plàtan o una torrada, si tens gana"], after: ["Esmorzar amb proteïna: ous, iogurt o formatge fresc, amb torrades i fruita"] },
    mig: { before: ["El teu esmorzar normal, 1 h 30–2 h abans"], after: [LUNCH] },
    tarda: { before: ["Dina normal; una fruita 45 min abans, si tens gana"], after: [DINNER, "Si has de tardar a sopar: un iogurt amb fruits secs"] },
  },
};
export function foodFor(p, moment, races = []) {
  const { why, during, tip, ...by } = FOOD[kindOfWorkout(p, races)];
  return { why, during, tip, ...by[moment] };
}
