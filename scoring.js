// Règles du jeu : probabilités, points et badges. Aucun accès à la base ici.

// La FFBaD publie qu'un écart de 100 points de cote vaut 61 % de chances de gagner.
// On suppose une courbe logistique passant par ce point (la formule exacte est en annexe
// du règlement et n'a pas été consultée).
const SCALE = 100 / Math.log10(0.61 / 0.39);
export const COTE_MIN = 400;
export const COTE_MAX = 4000;

export const winProbability = (a, b) => 1 / (1 + 10 ** ((b - a) / SCALE));
export const pairCote = (cotes) => cotes.reduce((s, c) => s + c, 0) / cotes.length;

/** Cote retirée à un camp, dans le calcul des chances, pour chaque femme de plus que dans le camp d'en face. */
export const WOMAN_BONUS = 100;
/** Chances du camp A corrigées ; `women` : femmes du camp A moins femmes du camp B. */
export const withBonus = (p, women) => {
  if (!women) return p;
  const odds = p / (1 - p) / 10 ** (women * WOMAN_BONUS / SCALE);
  return odds / (1 + odds);
};
/**
 * Discipline et écart de femmes, d'après le tableau (F ou H) des joueurs de chaque camp. À 2 contre 2, c'est un double
 * si les quatre joueurs sont du même tableau, sinon un mixte. Un écart de femmes, en simple comme en mixte, fait un match intergenre.
 */
export function matchKind(a, b) {
  const [x, y] = [a, b].map((side) => side.filter((g) => g === 'F').length);
  return { disc: a.length === 1 ? 'S' : x === y && x !== 1 ? 'D' : 'M', women: x - y };
}

const FORMATS = { 21: 30, 15: 21 }; // points par set -> plafond

export function validSet([a, b], target = 21) {
  const cap = FORMATS[target];
  if (!cap || !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return false;
  const hi = Math.max(a, b), lo = Math.min(a, b);
  if (hi === target) return lo <= target - 2;
  if (hi > target && hi < cap) return hi - lo === 2;
  return hi === cap && (lo === cap - 1 || lo === cap - 2);
}

/** Explique pourquoi un score de set est impossible ; '' s'il est valide. */
export function setError([a, b], target = 21) {
  if (validSet([a, b], target)) return '';
  const cap = FORMATS[target], hi = Math.max(a, b), lo = Math.min(a, b);
  if (!Number.isInteger(a) || !Number.isInteger(b) || lo < 0) return 'Indique des nombres entiers.';
  if (hi < target) return `Le vainqueur du set doit avoir au moins ${target} points.`;
  if (hi > cap) return `Un set s’arrête à ${cap} points au maximum.`;
  if (hi - lo < 2) return `Il faut 2 points d’écart, sauf à ${cap}-${cap - 1}.`;
  return `Au-delà de ${target}, le set s’arrête dès 2 points d’écart : ${hi}-${hi - 2}, ou ${target}-${Math.min(lo, target - 2)} ?`;
}

/** Renvoie 'A' ou 'B', ou null si le score n'est pas celui d'un match terminé. */
export function matchWinner(sets, target = 21) {
  if (!Array.isArray(sets) || sets.length < 2 || sets.length > 3) return null;
  if (!sets.every((s) => Array.isArray(s) && s.length === 2 && validSet(s, target))) return null;
  const w = sets.map(([a, b]) => (a > b ? 'A' : 'B'));
  if (sets.length === 2) return w[0] === w[1] ? w[0] : null;
  return w[0] !== w[1] ? w[2] : null;
}

/**
 * Points d'une victoire, inversement proportionnels à la probabilité qu'avait le vainqueur de gagner :
 * 30 à chances égales, le double avec deux fois moins de chances. Plafond atteint à 10 % de chances.
 */
export const WIN_MAX = 150;
export const winPoints = (p) => Math.min(WIN_MAX, Math.round(15 / p));
/** Points d'une défaite : 5, et 5 de plus si un set est pris. */
export const lossPoints = (tookSet) => (tookSet ? 10 : 5);

/**
 * Bonus d'un joueur : gagnés en jouant, activés avant un match, consommés par ce match même en cas de défaite.
 * Ils ne changent que les points de ce joueur, et n'ont pas d'effet sur un match compté à moitié.
 */
export const BOOSTS = [
  { id: 'feu', icon: '🔥', name: 'Volant en feu', effect: 'Points doublés si tu gagnes.', gain: 'Jouer 3 semaines de suite' },
  { id: 'quitte', icon: '🎲', name: 'Quitte ou double', effect: 'Points triplés si tu gagnes, zéro si tu perds.', gain: 'Gagner avec 30 % de chances ou moins' },
  { id: 'filet', icon: '🛡️', name: 'Filet de sécurité', effect: 'Si tu perds, tu marques comme pour une victoire, avec 30 points au maximum.', gain: 'Perdre 3 matchs de suite' },
];
export const BOOST_MAX = 200; // points d'un match, bonus compris
export const BOOST_STOCK = 2; // bonus en réserve
export const BOOST_LOCK = 10 * 6e4; // délai avant qu'un bonus activé compte, et ne puisse plus être annulé
const boostExtra = (kind, won, base, p) => {
  if (kind === 'feu') return won ? Math.min(BOOST_MAX, 2 * base) - base : 0;
  if (kind === 'quitte') return won ? Math.min(BOOST_MAX, 3 * base) - base : -base;
  // jamais plus que ce qu'aurait rapporté la victoire : perdre exprès ne doit rien valoir de plus
  if (kind === 'filet') return won ? 0 : Math.max(0, Math.min(winPoints(0.5), winPoints(p)) - base);
  return 0;
};
/** Points d'un joueur dans un match compté, bonus compris. */
export const pointsOf = (m, id) => (m.a.includes(id) ? m.ptsA : m.ptsB) + (m.extra?.[id] || 0);

const WEEK = 7 * 864e5;
const sideKey = (ids) => [...ids].sort((x, y) => x - y).join('+');

/**
 * matches : [{id, disc, a:[ids], b:[ids], sets, winner, prob_a, played_at}] confirmés.
 * Ajoute ptsA / ptsB, et extra ({ joueur: points en plus ou en moins }) si des bonus ont été joués (boosts : { joueur: bonus }). À partir du 3e match identique en 7 jours, les points sont divisés par deux.
 */
export function scoreMatches(matches) {
  const seen = new Map();
  return [...matches].sort((x, y) => x.played_at - y.played_at || x.id - y.id).map((m) => {
    const key = m.disc + ':' + [sideKey(m.a), sideKey(m.b)].sort().join('/');
    const recent = (seen.get(key) || []).filter((t) => m.played_at - t < WEEK);
    const halved = recent.length >= 2;
    seen.set(key, [...recent, m.played_at]);
    const pWinner = m.winner === 'A' ? m.prob_a : 1 - m.prob_a;
    const k = halved ? 0.5 : 1;
    const win = Math.round(winPoints(pWinner) * k);
    const loss = Math.round(lossPoints(m.sets.length === 3) * k);
    const out = { ...m, halved, ptsA: m.winner === 'A' ? win : loss, ptsB: m.winner === 'B' ? win : loss };
    if (m.boosts && !halved) out.extra = Object.fromEntries(Object.entries(m.boosts).map(([id, kind]) => {
      const side = m.a.includes(Number(id)) ? 'A' : 'B', won = m.winner === side;
      return [id, boostExtra(kind, won, won ? win : loss, side === 'A' ? m.prob_a : 1 - m.prob_a)];
    }));
    return out;
  });
}

// [id, nom, règle, paliers] ; # est remplacé par le nombre du palier. Sans palier : badge à décrocher une fois.
/** Réactions possibles sur un match : [identifiant gardé en base, emoji, nom]. */
export const REACTIONS = [['bravo', '👏', 'Bravo'], ['feu', '🔥', 'En feu'], ['sourire', '😊', 'Beau match'], ['rire', '😂', 'Mort de rire'], ['sueur', '😅', 'Eu chaud'], ['choc', '😱', 'Incroyable'], ['revanche', '😤', 'Revanche !'], ['caca', '💩', 'Match pourri']];

export const DUEL_DAYS = 14; // durée d'un défi
export const DUEL_MAX = 2; // défis lancés en même temps par un joueur
/**
 * Défis relevés : Map(match → [défis]). Rien n'est stocké, une correction de match est donc prise en compte.
 * Un défi est relevé par le premier match déclaré après lui, au bon format, où les deux joueurs sont adversaires,
 * et joué dans les délais. Les partenaires ne comptent pas. `day` : jour du défi, à minuit UTC comme played_at.
 */
export function metDuels(duels, matches) {
  const met = new Map(), order = [...matches].sort((x, y) => x.created_at - y.created_at || x.id - y.id);
  for (const d of duels) {
    const m = order.find((x) => x.created_at >= d.at && x.a.length === (d.pairs ? 2 : 1) && midnight(x.played_at) >= d.day && midnight(x.played_at) <= d.day + DUEL_DAYS * 864e5
      && ((x.a.includes(d.from) && x.b.includes(d.to)) || (x.a.includes(d.to) && x.b.includes(d.from))));
    if (m) met.set(m.id, [...(met.get(m.id) || []), d]);
  }
  return met;
}

export const CROWN_DAYS = 7; // sans jouer pendant ce délai, le roi du terrain perd la couronne
/**
 * Règnes d'une saison, dans l'ordre : [{ match, to, from, days, limit, open }]. Rien n'est stocké.
 * Qui bat le roi prend la couronne ; à 2 contre 2, c'est le moins bien coté des deux vainqueurs, puis celui qui l'a portée le moins longtemps.
 * scored : matchs de la saison, dans l'ordre. here(id) : joueur toujours au club. until : aujourd'hui, ou le dernier jour de la saison terminée.
 * limit : dernier jour où le roi garde la couronne sans rejouer. open : il la porte encore à la date until.
 */
export function reigns(scored, here, until) {
  const out = [], worn = new Map(), DAY = 864e5;
  let king = null;
  const end = (day) => { king.days = Math.round((day - king.start) / DAY); worn.set(king.to, (worn.get(king.to) || 0) + king.days); king = null; };
  for (const m of scored) {
    const day = midnight(m.played_at), winners = m.winner === 'A' ? m.a : m.b, all = [...m.a, ...m.b];
    if (king && day > king.limit) end(king.limit);
    if (king && !all.includes(king.to)) continue;
    if (king && winners.includes(king.to)) { king.limit = day + CROWN_DAYS * DAY; continue; }
    const from = king?.to ?? null, cotes = m.cotes?.[m.disc.toLowerCase()] || [], cote = (id) => cotes[all.indexOf(id)] ?? 0;
    if (king) end(day);
    const [to] = winners.filter(here).sort((x, y) => cote(x) - cote(y) || (worn.get(x) || 0) - (worn.get(y) || 0) || x - y);
    if (to) out.push(king = { match: m.id, to, from, start: day, limit: day + CROWN_DAYS * DAY, days: 0, open: false });
  }
  if (king) { const last = king, open = until <= king.limit; end(Math.min(until, king.limit)); last.open = open; }
  return out;
}

export const TIERS = ['Bronze', 'Argent', 'Or', 'Diamant'];
export const BADGES = [
  ['debut', 'Premier volant', 'Jouer son premier match'],
  ['marathon', 'Marathonien', 'Jouer # matchs', [25, 50, 100, 200]],
  ['fidele', 'Fidèle au poste', 'Jouer # semaines de suite', [3, 6, 10, 20]],
  ['machine', 'Machine de guerre', 'Gagner au moins un match # semaines de suite', [3, 6, 10, 20]],
  ['papillon', 'Papillon', 'Jouer avec # partenaires différents', [5, 10, 15, 20]],
  ['tour', 'Tour du club', 'Affronter # adversaires différents', [5, 10, 20, 30]],
  ['chasseur', 'Chasseur de têtes', 'Battre # adversaires différents', [5, 10, 20, 30]],
  ['geant', 'Tueur de géants', 'Gagner # fois avec 30 % de chances ou moins', [1, 5, 10, 25]],
  ['defi', 'Relève le gant', 'Jouer # défis', [1, 5, 15, 30]],
  ['duel', 'Fine raquette', 'Gagner # défis', [1, 5, 10, 20]],
  ['couronne', 'Tête couronnée', 'Prendre # fois la couronne du terrain', [1, 3, 10, 25]],
  ['serieS', 'As du simple', 'Gagner # simples de suite', [3, 5, 8, 12]],
  ['serieD', 'As du double', 'Gagner # doubles de suite', [3, 5, 8, 12]],
  ['serieM', 'As du mixte', 'Gagner # mixtes de suite', [3, 5, 8, 12]],
  ['feu', 'En feu', 'Gagner 3 matchs de suite'],
  ['mur', 'Le mur', 'Gagner 6 matchs de suite'],
  ['remontada', 'Remontada', 'Gagner après avoir perdu le premier set'],
  ['suspense', 'Sang-froid', 'Gagner le set décisif avec 2 points d’écart ou moins'],
  ['bout', 'Au bout du suspense', 'Gagner un set 21-20, le score maximal'],
  ['eclair', 'Éclair', 'Gagner un set en laissant 5 points ou moins'],
  ['roue', 'Roue de vélo', 'Gagner un set 15-0'],
  ['revanche', 'La revanche', 'Battre un joueur qui t’avait battu la fois d’avant'],
  ['bete', 'Bête noire vaincue', 'Battre un joueur après 3 défaites de suite contre lui'],
  ['gloire', 'Jour de gloire', 'Gagner 3 matchs le même jour'],
  ['triathlon', 'Triathlon', 'Jouer un simple, un double et un mixte le même jour'],
  ['complet', 'Touche-à-tout', 'Gagner en simple, en double et en mixte'],
  ['duo', 'Duo de choc', 'Gagner 5 matchs avec le même partenaire'],
  ['rois', 'Faiseur de rois', 'Gagner avec 5 partenaires différents'],
  ['ascenseur', 'Ascenseur', 'Gagner en paire avec un partenaire coté au moins 300 points de moins que toi'],
  ['coeur', 'Cœur vaillant', 'Perdre 5 matchs de suite et revenir jouer'],
  ['presque', 'Si près du but', 'Perdre 20-21 au set décisif'],
].map(([id, name, how, tiers]) => ({ id, name, how, tiers }));

const dayOf = (t) => Math.floor(t / 864e5);
const weekOf = (t) => Math.floor((dayOf(t) + 3) / 7); // semaines du lundi au dimanche
/** Plus longue suite de semaines, parmi celles où le club a joué : une semaine sans aucun match ne casse rien. */
function longestRun(weeks, clubWeeks) {
  let best = 0, run = 0;
  for (const w of clubWeeks) best = Math.max(best, run = weeks.has(w) ? run + 1 : 0);
  return best;
}

/**
 * scored : résultat de scoreMatches (ordre chronologique).
 * badges : [{ id, n, level }] ; n est l'avancement d'un badge à paliers, level 0 s'il n'est pas encore gagné.
 */
export function playerStats(playerId, scored) {
  const s = { played: 0, won: 0, points: 0, streak: 0, badges: [] };
  const got = new Set(), discs = new Set(), partners = new Map(), faced = new Set(), beaten = new Set();
  const losses = new Map(), days = new Map(), weeks = new Set(), wonWeeks = new Set();
  const run = { S: 0, D: 0, M: 0 }, best = { ...run };
  let lost = 0, giants = 0, duels = 0, duelsWon = 0, crowns = 0;
  for (const m of scored) {
    const side = m.a.includes(playerId) ? 'A' : m.b.includes(playerId) ? 'B' : null;
    if (!side) continue;
    const won = m.winner === side, [mine, others] = side === 'A' ? [m.a, m.b] : [m.b, m.a];
    const mate = mine.find((id) => id !== playerId), cap = FORMATS[m.target] ?? FORMATS[15];
    s.played++;
    if (m.duels?.some((d) => d.from === playerId || d.to === playerId)) { duels++; if (won) duelsWon++; }
    if (m.crown?.to === playerId) crowns++;
    s.points += pointsOf(m, playerId);
    got.add('debut');
    if (lost >= 5) got.add('coeur');
    lost = won ? 0 : lost + 1;
    others.forEach((id) => faced.add(id));
    if (mate && !partners.has(mate)) partners.set(mate, 0);
    weeks.add(weekOf(m.played_at));
    const day = days.get(dayOf(m.played_at)) || { won: 0, discs: new Set() };
    days.set(dayOf(m.played_at), day);
    day.discs.add(m.disc);
    if (day.discs.size === 3) got.add('triathlon');
    const sets = m.sets.map(([a, b]) => (side === 'A' ? [a, b] : [b, a]));
    if (sets.some(([me, op]) => me > op && op <= 5)) got.add('eclair');
    if (sets.some(([me, op]) => me > op && op === 0)) got.add('roue');
    if (sets.some(([me, op]) => me === cap && op === cap - 1)) got.add('bout');
    if (sets.length === 3 && sets[2][0] === cap - 1 && sets[2][1] === cap) got.add('presque');
    if (!won) {
      s.streak = 0;
      run[m.disc] = 0;
      others.forEach((id) => losses.set(id, (losses.get(id) || 0) + 1));
      continue;
    }
    s.won++;
    s.streak++;
    best[m.disc] = Math.max(best[m.disc], ++run[m.disc]);
    wonWeeks.add(weekOf(m.played_at));
    if (++day.won >= 3) got.add('gloire');
    if (s.streak >= 3) got.add('feu');
    if (s.streak >= 6) got.add('mur');
    if ((side === 'A' ? m.prob_a : 1 - m.prob_a) <= 0.3) giants++;
    if (sets[0][0] < sets[0][1]) got.add('remontada');
    if (sets.length === 3 && sets[2][0] - sets[2][1] <= 2) got.add('suspense');
    for (const id of others) {
      beaten.add(id);
      if (losses.get(id) >= 1) got.add('revanche');
      if (losses.get(id) >= 3) got.add('bete');
      losses.set(id, 0);
    }
    discs.add(m.disc);
    if (discs.size === 3) got.add('complet');
    if (mate) {
      partners.set(mate, partners.get(mate) + 1);
      if (partners.get(mate) >= 5) got.add('duo');
      const cotes = m.cotes?.[m.disc.toLowerCase()], ids = [...m.a, ...m.b];
      const [me, his] = cotes ? [cotes[ids.indexOf(playerId)], cotes[ids.indexOf(mate)]] : [];
      if (me && his && me - his >= 300) got.add('ascenseur');
    }
  }
  if ([...partners.values()].filter(Boolean).length >= 5) got.add('rois');
  const clubWeeks = weeks.size ? [...new Set(scored.map((m) => weekOf(m.played_at)))].sort((x, y) => x - y) : [];
  const count = {
    marathon: s.played, fidele: longestRun(weeks, clubWeeks), machine: longestRun(wonWeeks, clubWeeks),
    papillon: partners.size, tour: faced.size, chasseur: beaten.size, geant: giants, defi: duels, duel: duelsWon, couronne: crowns, serieS: best.S, serieD: best.D, serieM: best.M,
  };
  for (const { id, tiers } of BADGES) {
    if (!tiers) { if (got.has(id)) s.badges.push({ id, level: 1 }); } else if (count[id]) s.badges.push({ id, n: count[id], level: tiers.filter((t) => count[id] >= t).length });
  }
  return s;
}

/**
 * Podium d'une saison terminée : [{ id, place, points }], places 1 à 3, à partir des matchs déjà comptés (ptsA / ptsB).
 * À égalité de points, même place, et la suivante est sautée. Il faut au moins 3 joueurs.
 */
export function podium(scored) {
  const total = new Map();
  for (const m of scored) for (const id of [...m.a, ...m.b]) total.set(id, (total.get(id) || 0) + pointsOf(m, id));
  if (total.size < 3) return [];
  const all = [...total.values()];
  return [...total].map(([id, points]) => ({ id, points, place: 1 + all.filter((x) => x > points).length })).filter((x) => x.place <= 3);
}

/** Minuit UTC du jour d'un match. */
export const midnight = (t) => t - (t % 864e5);
/** Les plus grandes valeurs d'une Map, sous la forme [clé, valeur] ; à égalité, l'ordre d'arrivée. */
const topOf = (map, size) => [...map].sort((x, y) => y[1] - x[1]).slice(0, size);
/**
 * Statistiques d'un club sur les matchs donnés (déjà triés par date). Les joueurs sont des identifiants.
 * top : [[joueur, matchs]] ; boosters : [[joueur, bonus joués]], kinds : { bonus: fois joué } ; partners et rivals : paires vues au moins deux fois ; upset, tight : matchs marquants, ou null.
 */
export function clubStats(matches) {
  const discs = { S: 0, D: 0, M: 0 }, weekdays = Array(7).fill(0);
  const played = new Map(), days = new Map(), partners = new Map(), rivals = new Map(), boosters = new Map(), kinds = {};
  const add = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  let mixed = 0, long = 0, upset = null, tight = null, chance = 0.5, gap = Infinity;
  for (const m of matches) {
    discs[m.disc]++;
    if (m.women) mixed++;
    if (m.sets.length === 3) long++;
    weekdays[(new Date(m.played_at).getUTCDay() + 6) % 7]++; // lundi d'abord
    add(days, midnight(m.played_at));
    for (const id of [...m.a, ...m.b]) add(played, id);
    for (const id of Object.keys(m.extra || {})) { add(boosters, Number(id)); kinds[m.boosts[id]] = (kinds[m.boosts[id]] || 0) + 1; }
    for (const side of [m.a, m.b]) if (side.length === 2) add(partners, sideKey(side));
    if (m.a.length === 1) add(rivals, sideKey([...m.a, ...m.b]));
    const p = m.winner === 'A' ? m.prob_a : 1 - m.prob_a;
    if (p < chance) { chance = p; upset = m; }
    const g = m.sets.reduce((n, [x, y]) => n + Math.abs(x - y), 0) / m.sets.length; // écart moyen par set
    if (g < gap || (g === gap && m.sets.length >= tight.sets.length)) { gap = g; tight = m; }
  }
  const pairs = (map) => topOf(map, 3).filter(([, n]) => n > 1).map(([key, n]) => ({ ids: key.split('+').map(Number), n }));
  const wins = ([x, y]) => matches.filter((m) => m.a.length === 1 && [m.a[0], m.b[0]].includes(x) && [m.a[0], m.b[0]].includes(y)).reduce((w, m) => { w[(m.winner === 'A' ? m.a : m.b)[0] === x ? 0 : 1]++; return w; }, [0, 0]);
  const [best] = topOf(days, 1);
  return {
    total: matches.length, discs, mixed, long, weekdays, players: played.size, days: days.size, top: topOf(played, 10), boosters: topOf(boosters, 5), kinds,
    partners: pairs(partners), rivals: pairs(rivals).map((r) => ({ ...r, wins: wins(r.ids) })),
    upset: upset && { match: upset, chance }, tight, busiest: best ? { day: best[0], n: best[1] } : null,
  };
}

/** « Marie Claire LE BIHAN » (MyFFBaD écrit le nom en majuscules) ou « Inès Marchal » -> [prénom, nom]. */
export function splitName(name) {
  const words = name.trim().split(/\s+/), caps = words.findIndex((w, i) => i && w.length > 1 && w === w.toUpperCase() && w !== w.toLowerCase());
  const at = caps < 0 ? 1 : caps;
  return [words.slice(0, at).join(' '), words.slice(at).join(' ')];
}
/** Noms affichés : Map nom complet -> prénom, suivi du début du nom (« Thomas D. ») si le prénom est porté par plusieurs joueurs. */
export function shortNames(fullNames) {
  const fold = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const all = [...new Set(fullNames)].map((full) => { const [first, last] = splitName(full); return { full, first, last, key: fold(first), tail: fold(last) }; });
  return new Map(all.map((p) => {
    const others = all.filter((o) => o !== p && o.key === p.key && o.tail !== p.tail);
    if (!others.length || !p.last) return [p.full, p.first];
    let n = 1;
    while (n < p.tail.length && others.some((o) => o.tail.startsWith(p.tail.slice(0, n)))) n++; // Thomas Du. et Thomas Da.
    return [p.full, `${p.first} ${p.last[0].toUpperCase()}${p.last.slice(1, n).toLowerCase()}${n < p.last.length ? '.' : ''}`];
  }));
}

/**
 * Bonus en réserve d'un joueur après les matchs d'une saison (scored, dans l'ordre), y compris celui qu'il a activé.
 * Rien n'est stocké : chaque match retire le bonus qu'il a consommé, puis ajoute ceux qu'il fait gagner, s'il reste de la place.
 */
export function boostStock(playerId, scored) {
  const clubWeeks = [...new Set(scored.map((m) => weekOf(m.played_at)))].sort((x, y) => x - y);
  let stock = [], week = null, run = 0, lost = 0;
  const win = (kind) => { if (stock.length < BOOST_STOCK) stock.push(kind); };
  for (const m of scored) {
    const side = m.a.includes(playerId) ? 'A' : m.b.includes(playerId) ? 'B' : null;
    if (!side) continue;
    const used = stock.indexOf(m.boosts?.[playerId]);
    if (used >= 0) stock.splice(used, 1);
    const w = weekOf(m.played_at);
    if (w !== week) { // une semaine où le club n'a pas joué ne casse pas la série
      run = week !== null && clubWeeks[clubWeeks.indexOf(w) - 1] === week ? run + 1 : 1;
      week = w;
      if (run % 3 === 0) win('feu');
    }
    if (m.halved) continue; // toujours le même match : ni exploit ni consolation
    if (m.winner === side) {
      lost = 0;
      if ((side === 'A' ? m.prob_a : 1 - m.prob_a) <= 0.3) win('quitte');
    } else if (++lost === 3) { lost = 0; win('filet'); }
  }
  return stock;
}
