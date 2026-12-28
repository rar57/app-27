// Exercicis de força: dibuixos en moviment i explicacions. Quins toquen i quantes repeticions
// ve del pla: details = { rounds, rest, exercises: [{ id, reps | secs, sides, name }] }.
// Cada dibuix es calcula: es donen maluc i peu, i el genoll surt de la llargada de la cama.
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function joint(a, b, l1, l2, side) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.min(Math.hypot(dx, dy), l1 + l2 - .01);
  const u = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - u * u)), k = Math.hypot(dx, dy);
  return [a[0] + dx / k * u - side * dy / k * h, a[1] + dy / k * u + side * dx / k * h];
}
const from = (p, len, deg) => [p[0] + len * Math.cos(deg * Math.PI / 180), p[1] + len * Math.sin(deg * Math.PI / 180)];
const FIGS = {
  pont: [3, (t) => {
    const sh = [58, 139], hip = from(sh, 46, mix([3], [-29], t)[0]), foot = [140, 146], knee = joint(hip, foot, 40, 40, -1);
    return [["g", [[14, 152], [186, 152]]], ["b", [sh, [98, 147]]], ["b", [sh, hip]], ["b", [knee, foot, [152, 147]]], ["w", [hip, knee]], ["h", [40, 137]]];
  }],
  esquat: [3, (t) => {
    const an = [98, 146], hip = mix([97, 82], [70, 112], t), knee = joint(hip, an, 33, 33, -1), sh = from(hip, 40, mix([-90], [-58], t)[0]);
    const hand = mix([sh[0] + 3, sh[1] + 36], [sh[0] + 35, sh[1] + 12], t), el = joint(sh, hand, 19, 19, -1);
    return [["g", [[14, 152], [186, 152]]], ["b", [knee, an, [110, 147]]], ["b", [hip, sh]], ["w", [hip, knee]], ["b", [sh, el, hand]], ["h", from(sh, 18, mix([-88], [-65], t)[0])]];
  }],
  lateral: [4, (t) => {
    const s = t * 2, L = [s < 1 ? 70 : 70 + 30 * (s - 1), 146], R = [s < 1 ? 98 + 30 * s : 128, 146], c = (L[0] + R[0]) / 2, y = 92;
    const hl = [c - 7, y], hr = [c + 7, y], kl = joint(hl, L, 30, 30, 1), kr = joint(hr, R, 30, 30, -1);
    return [["g", [[14, 152], [186, 152]]], ["b", [kl, L]], ["b", [kr, R]], ["band", [mix(kl, L, .25), mix(kr, R, .25)]], ["w", [hl, kl]], ["w", [hr, kr]], ["b", [[c, y - 3], [c, y - 38]]],
      ["b", [[c, y - 37], [c - 17, y - 22], [c - 5, y - 8]]], ["b", [[c, y - 37], [c + 17, y - 22], [c + 5, y - 8]]], ["h", [c, y - 56]]];
  }],
  coixi: [2.4, (t) => {
    const k = 20 - 5 * t, a = 8 * t;
    return [["g", [[14, 152], [186, 152]]], ["t", [[68, 104], [132, 104]]], ["t", [[72, 104], [72, 150]]], ["t", [[128, 104], [128, 150]]], ["b", [[100, 98], [100, 58]]],
      ["b", [[100, 60], [79, 76], [76, 98]]], ["b", [[100, 60], [121, 76], [124, 98]]], ["p", [100 - k + 4, 103, 2 * k - 8, 22]],
      ["b", [[100 - k, 114], [88, 146]]], ["b", [[100 + k, 114], [112, 146]]], ["w", [[94, 98], [100 - k, 114]]], ["w", [[106, 98], [100 + k, 114]]],
      ["band", [[44 + a, 114], [60 + a, 114]]], ["band", [[54 + a, 108], [60 + a, 114], [54 + a, 120]]], ["band", [[156 - a, 114], [140 - a, 114]]], ["band", [[146 - a, 108], [140 - a, 114], [146 - a, 120]]], ["h", [100, 39]]];
  }],
  planxa: [4, (t) => {
    const ft = [170, 145], sh = mix([62, 120], [62, 110], t), hip = mix([106, 143], [106, 124.5], t);
    return [["g", [[14, 152], [186, 152]]], ["b", [sh, [62, 146], [80, 147]]], ["b", [hip, ft]], ["w", [sh, hip]], ["b", [sh, [sh[0] + 2, sh[1] - 42]]], ["h", from(sh, 19, mix([-160], [-158], t)[0])]];
  }],
  bessons: [2.6, (t) => {
    const toe = [100, 147], heel = mix([87, 147], [90, 134], t), up = heel[1] - 147, hip = [91.5, 81.2 + up], knee = joint(hip, heel, 33, 33, -1), sh = [93, 43 + up];
    return [["g", [[14, 152], [186, 152]]], ["t", [[138, 24], [138, 150]]], ["b", [hip, sh]], ["b", [hip, knee]], ["b", [heel, toe]], ["w", [knee, heel]], ["b", [sh, joint(sh, [133, 62], 24, 24, -1), [133, 62]]], ["h", [94, 24 + up]]];
  }],
};
const pts = (a) => a.map((q) => q.map((v) => v.toFixed(1)).join()).join(" ");
// Atributs de cada peça: cap (h), coixí (p) o línia.
const attrs = ([c, q]) => (c === "h" ? { cx: q[0].toFixed(1), cy: q[1].toFixed(1) } : c === "p" ? { x: q[0].toFixed(1), y: q[1].toFixed(1), width: q[2].toFixed(1), height: q[3].toFixed(1) } : { points: pts(q) });
export function drawing(id, name) {
  if (!Object.hasOwn(FIGS, id)) return "";
  return `<svg class="fig" data-fig-id="${id}" viewBox="${id === "pont" || id === "planxa" ? "0 56 200 104" : "0 0 200 160"}" role="img" aria-label="Dibuix en moviment: ${name}">${FIGS[id][1](1).map((x) => {
    const at = Object.entries(attrs(x)).map(([k, v]) => `${k}="${v}"`).join(" ");
    return x[0] === "h" ? `<circle class="h" r="10" ${at}/>` : x[0] === "p" ? `<rect class="p" rx="6" ${at}/>` : `<polyline class="${x[0]}" ${at}/>`;
  }).join("")}</svg>`;
}
// Mou tots els dibuixos que hi ha a la pantalla i s'atura quan no en queda cap.
// Es mouen també amb «reduir el moviment» activat: el moviment és l'explicació, i és lent i petit.
let moving = false;
export function move() {
  if (moving) return;
  moving = true;
  const frame = (ms) => {
    const figs = document.querySelectorAll(".fig");
    if (!figs.length) { moving = false; return; }
    for (const f of figs) {
      const [secs, pose] = FIGS[f.dataset.figId], c = (ms / 1000 / secs) % 1;
      // Anada, pausa curta, tornada, pausa curta.
      const k = c < 0.42 ? c / 0.42 : c < 0.54 ? 1 : c < 0.96 ? (0.96 - c) / 0.42 : 0;
      pose((1 - Math.cos(Math.PI * k)) / 2).forEach((x, i) => { for (const [a, v] of Object.entries(attrs(x))) f.children[i].setAttribute(a, v); });
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

const CATALOG = {
  pont: { name: "Pont de gluti", how: ["Estira't panxa amunt, amb els genolls doblegats.", "Puja el maluc fins que quedi en línia amb l'esquena.", "Aguanta 1 segon a dalt i baixa a poc a poc."], care: "No arquegis l'esquena a dalt.", gym: "Amb un disc o una manuella sobre el maluc." },
  esquat: { name: "Esquat", how: ["Peus a l'amplada de les espatlles.", "Tira el maluc enrere, com si t'asseguessis.", "Puja empenyent amb tot el peu."], care: "Que els genolls no se'n vagin cap endins.", gym: "Amb una manuella agafada davant del pit." },
  lateral: { name: "Passes laterals amb goma", unit: "passes", how: ["Posa la goma just per sota dels genolls.", "Flexiona una mica les cames.", "Fes un pas al costat i acosta l'altre peu a poc a poc."], care: "Mantén la goma tensa tota l'estona.", gym: "Igual, amb una goma més dura." },
  coixi: { name: "Estrènyer el coixí", how: ["Seu amb els peus a terra i el coixí entre els genolls.", "Estreny a poc a poc, sense cop.", "Aguanta la mateixa força i respira."], care: "Estreny només fins on no et molesti.", gym: "Igual, amb una pilota tova." },
  planxa: { name: "Planxa lateral", how: ["Recolza't sobre l'avantbraç, amb el colze sota l'espatlla.", "Puja el maluc fins a quedar ben recte.", "Aguanta i respira. Després, l'altre costat."], care: "Si costa massa, recolza els genolls.", gym: "Igual, sobre una estoreta." },
  bessons: { name: "Bessons", how: ["Recolza les mans a la paret.", "Puja els talons tan amunt com puguis.", "Baixa a poc a poc, en 3 segons."], care: "No et deixis caure a la baixada.", gym: "Amb una manuella a la mà o a la màquina." },
};
// Sessió d'un entreno del pla, o null si no porta exercicis.
export function sessionOf(p) {
  const d = p.details, list = Array.isArray(d?.exercises) ? d.exercises : [];
  const items = list.map((x) => {
    const c = Object.hasOwn(CATALOG, x.id) ? CATALOG[x.id] : { how: [] }, secs = Number(x.secs) || 0, reps = Number(x.reps) || 0;
    return { ...c, id: x.id, name: x.name ?? c.name ?? "Exercici", secs, sides: !!x.sides, n: secs || reps, unit: `${secs ? "segons" : c.unit ?? "repeticions"}${x.sides ? " per costat" : ""}` };
  });
  return items.length ? { items, rounds: Number(d.rounds) || 1, rest: Number(d.rest) || 60 } : null;
}
// Un pas endavant o enrere. at = { i: exercici, r: ronda, side: segon costat, rest: descansant, end }.
export function advance(s, at) {
  if (at.rest) return { ...at, rest: false };
  if (s.items[at.i].secs && s.items[at.i].sides && !at.side) return { ...at, side: 1 };
  if (at.i + 1 < s.items.length) return { i: at.i + 1, r: at.r, side: 0 };
  return at.r < s.rounds ? { i: 0, r: at.r + 1, side: 0, rest: true } : { ...at, end: true };
}
export function back(s, at) {
  if (at.side) return { ...at, side: 0 };
  if (at.i) return { i: at.i - 1, r: at.r, side: 0 };
  return at.r > 1 ? { i: s.items.length - 1, r: at.r - 1, side: 0 } : at;
}
