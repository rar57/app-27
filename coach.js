// Valoració d'un entreno fet i consells de menjar. Regles fixes: cap servei extern.

// Molèstia de 0 a 10: per sobre de PAIN_LIMIT cal afluixar; a partir de PAIN_STOP, parar i anar al fisioterapeuta.
export const PAIN_LIMIT = 5, PAIN_STOP = 8;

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

  const pain = painOf(p);
  add("Molèstia", pain == null ? "Sense apuntar" : `${pain} de 10`, pain == null ? "Toca «Valorar» per posar-la" : `Fins a ${PAIN_LIMIT}, cap problema`, pain == null ? "none" : pain > PAIN_LIMIT ? "eye" : "ok", false);
  if (pain > PAIN_LIMIT) notes.push(`Has apuntat una molèstia de ${pain} sobre 10. ${pain >= PAIN_STOP ? "No corris fins que baixi i consulta un fisioterapeuta o un metge." : "Si l'endemà encara hi és, no facis la sessió següent."}`);

  const gaps = rows.filter((r) => r.gap).length;
  const title = ratio < 0.6 || gaps > 1 ? "Diferent del pla" : gaps ? "Complert, amb un matís" : "Complert";
  return { title, rows, notes };
}

// Molèstia de 0 a 10: la dels botons o, als entrenos d'abans, l'escrita a les sensacions («molèstia 2», «dolor 4/10»…).
export function painOf(p) {
  if (p.details?.pain != null) return Number(p.details.pain);
  const s = String(p.feedback ?? "");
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

// ---------------------------------------------------------------- Molèstia i semàfor

// Colors del semàfor: verd fins a 3, groc fins al límit i vermell per sobre.
export const painLevel = (n) => (n > PAIN_LIMIT ? "stop" : n > 3 ? "slow" : "go");
export const painAdvice = (n) => (n == null ? "0 és res; 10, el pitjor dolor."
  : n === 0 ? "Cap molèstia. Segueix el pla."
  : n <= 3 ? "Lleu. Segueix el pla i torna-la a apuntar al pròxim entreno."
  : n <= PAIN_LIMIT ? "Moderada. Segueix el pla, però afluixa si va a més o si l'endemà encara hi és."
  : n < PAIN_STOP ? "Compte. Si l'endemà encara hi és, no facis la sessió següent."
  : "Para. No corris fins que baixi i consulta un fisioterapeuta o un metge.");

const hm = (s) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`; };
// night = dades de Garmin d'avui; low = mínim normal de VFC; rest = mitjana de pulsacions en repòs dels 28 dies d'abans.
export function readiness({ night = {}, low, rest, pain }) {
  const rows = [], why = [];
  let points = 0;
  const add = (name, value, note, bad, text, n = 1) => {
    if (bad) { points += n; why.push(text); }
    rows.push({ name, value, plan: note, state: value === "Sense dades" ? "blank" : bad ? "eye" : "ok" });
  };
  const { sleep, hrv, rhr } = night;
  add("Son", sleep ? hm(sleep) : "Sense dades", "Mínim: 5 h 30", sleep && sleep < 5.5 * 3600, "has dormit poc", sleep < 4 * 3600 ? 2 : 1);
  add("VFC", hrv ? String(hrv) : "Sense dades", low ? `Normal: a partir de ${low}` : "", hrv && low && hrv < low * 0.9, "la VFC és baixa");
  add("Pulsacions en repòs", rhr ? String(rhr) : "Sense dades", rest ? `La teva mitjana: ${Math.round(rest)}` : "", rhr && rest && rhr >= rest + 4, "les pulsacions en repòs són altes");
  const hurts = pain != null && pain > PAIN_LIMIT;
  add("Molèstia", pain == null ? "Sense dades" : `${pain} de 10`, pain == null ? "Apunta-la quan valoris l'entreno" : `Fins a ${PAIN_LIMIT}, cap problema`, hurts, "la molèstia passa del límit", 3);
  if (!sleep && !hrv && !hurts) return { state: "none", title: "Encara no ho sé", text: "Falten les dades d'aquesta nit. Sincronitza el rellotge i torna-ho a mirar.", rows };
  const state = points >= 3 ? "stop" : points === 2 ? "slow" : "go";
  const list = why.length > 1 ? `${why.slice(0, -1).join(", ")} i ${why.at(-1)}` : why[0];
  const text = !why.length ? "No hi ha cap senyal d'alerta." : `${list[0].toUpperCase()}${list.slice(1)}.${state === "go" ? " Un sol senyal no és motiu per parar." : ""}`;
  return { state, title: { go: "Endavant", slow: "Afluixa", stop: "Millor descansa" }[state], text, rows };
}

// Què fer amb l'entreno d'avui segons el semàfor.
export function dayAdvice(state, p, races = []) {
  if (!p) return "Avui no tens cap entreno pendent.";
  const kind = kindOfWorkout(p, races);
  if (state === "go") return `Fes l'entreno previst: ${p.title}.`;
  if (kind === "race") return "Avui tens cursa. Surt-hi sense objectiu de temps i, si et trobes malament, no la facis.";
  if (state === "stop") return `Deixa «${p.title}» per a un altre dia.`;
  return kind === "easy" || kind === "strength" ? `Si fas «${p.title}», que sigui curt i molt suau.` : `Avui no és dia de «${p.title}». Fes-lo suau o passa'l a un altre dia.`;
}

// ---------------------------------------------------------------- Resum de la setmana
// now i before: { km, sleep, rhr, pain }; usual = mitjana de km de les 4 setmanes d'abans.
export function weekNotes(now, before, usual) {
  const out = [];
  if (now.pain > PAIN_LIMIT) out.push(`La molèstia ha arribat a ${now.pain}. ${now.pain >= PAIN_STOP ? "No corris fins que baixi i consulta un fisioterapeuta o un metge." : "Baixa la càrrega abans de tornar a fer sèries."}`);
  else if (now.pain != null && before.pain != null && now.pain > before.pain) out.push(`La molèstia ha pujat de ${before.pain} a ${now.pain}. Vigila-la aquesta setmana que ve.`);
  if (usual >= 5 && now.km > usual * 1.3) out.push(`Has fet un ${Math.round((now.km / usual - 1) * 100)} % més de km que la mitjana de les quatre setmanes d'abans. No pugis més la setmana que ve.`);
  if (now.sleep && before.sleep && now.sleep < before.sleep - 1800) out.push(`Has dormit ${Math.round((before.sleep - now.sleep) / 60)} minuts menys cada nit que la setmana d'abans.`);
  if (now.rhr && before.rhr && now.rhr >= before.rhr + 3) out.push("Les pulsacions en repòs han pujat: que els dies suaus ho siguin de veritat.");
  return out.length ? out : ["Cap senyal d'alerta. Segueix el pla."];
}
