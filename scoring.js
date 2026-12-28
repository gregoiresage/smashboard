// Règles du jeu : probabilités, points et badges. Aucun accès à la base ici.

// La FFBaD publie qu'un écart de 100 points de cote vaut 61 % de chances de gagner.
// On suppose une courbe logistique passant par ce point (la formule exacte est en annexe
// du règlement et n'a pas été consultée).
const SCALE = 100 / Math.log10(0.61 / 0.39);
export const COTE_MIN = 400;
export const COTE_MAX = 4000;

export const winProbability = (a, b) => 1 / (1 + 10 ** ((b - a) / SCALE));
export const pairCote = (cotes) => cotes.reduce((s, c) => s + c, 0) / cotes.length;

const FORMATS = { 21: 30, 15: 21 }; // points par set -> plafond

export function validSet([a, b], target = 21) {
  const cap = FORMATS[target];
  if (!cap || !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return false;
  const hi = Math.max(a, b), lo = Math.min(a, b);
  if (hi === target) return lo <= target - 2;
  if (hi > target && hi < cap) return hi - lo === 2;
  return hi === cap && (lo === cap - 1 || lo === cap - 2);
}

/** Renvoie 'A' ou 'B', ou null si le score n'est pas celui d'un match terminé. */
export function matchWinner(sets, target = 21) {
  if (!Array.isArray(sets) || sets.length < 2 || sets.length > 3) return null;
  if (!sets.every((s) => Array.isArray(s) && s.length === 2 && validSet(s, target))) return null;
  const w = sets.map(([a, b]) => (a > b ? 'A' : 'B'));
  if (sets.length === 2) return w[0] === w[1] ? w[0] : null;
  return w[0] !== w[1] ? w[2] : null;
}

/** Points d'une victoire selon la probabilité qu'avait le vainqueur de gagner. */
export const winPoints = (p) => 10 + Math.round(40 * (1 - p));
/** Points d'une défaite : 5, et 5 de plus si un set est pris. */
export const lossPoints = (tookSet) => (tookSet ? 10 : 5);

const WEEK = 7 * 864e5;
const sideKey = (ids) => [...ids].sort((x, y) => x - y).join('+');

/**
 * matches : [{id, disc, a:[ids], b:[ids], sets, winner, prob_a, played_at}] confirmés.
 * Ajoute ptsA / ptsB. À partir du 3e match identique en 7 jours, les points sont divisés par deux.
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
    return { ...m, halved, ptsA: m.winner === 'A' ? win : loss, ptsB: m.winner === 'B' ? win : loss };
  });
}

export const BADGES = [
  ['debut', 'Premier volant', 'Jouer son premier match'],
  ['geant', 'Tueur de géants', 'Gagner avec 30 % de chances ou moins'],
  ['feu', 'En feu', 'Gagner 3 matchs de suite'],
  ['mur', 'Le mur', 'Gagner 6 matchs de suite'],
  ['remontada', 'Remontada', 'Gagner après avoir perdu le premier set'],
  ['suspense', 'Sang-froid', 'Gagner le set décisif avec 2 points d’écart ou moins'],
  ['eclair', 'Éclair', 'Gagner un set en laissant 5 points ou moins'],
  ['complet', 'Touche-à-tout', 'Gagner en simple, en double et en mixte'],
  ['duo', 'Duo de choc', 'Gagner 5 matchs avec le même partenaire'],
  ['marathon', 'Marathonien', 'Jouer 25 matchs'],
].map(([id, name, how]) => ({ id, name, how }));

/** scored : résultat de scoreMatches (ordre chronologique). */
export function playerStats(playerId, scored) {
  const s = { played: 0, won: 0, points: 0, streak: 0, badges: [] };
  const got = new Set(), discs = new Set(), partners = new Map();
  for (const m of scored) {
    const side = m.a.includes(playerId) ? 'A' : m.b.includes(playerId) ? 'B' : null;
    if (!side) continue;
    const won = m.winner === side;
    s.played++;
    s.points += side === 'A' ? m.ptsA : m.ptsB;
    got.add('debut');
    if (s.played >= 25) got.add('marathon');
    const sets = m.sets.map(([a, b]) => (side === 'A' ? [a, b] : [b, a]));
    if (sets.some(([me, op]) => me > op && op <= 5)) got.add('eclair');
    if (!won) { s.streak = 0; continue; }
    s.won++;
    s.streak++;
    if (s.streak >= 3) got.add('feu');
    if (s.streak >= 6) got.add('mur');
    if ((side === 'A' ? m.prob_a : 1 - m.prob_a) <= 0.3) got.add('geant');
    if (sets[0][0] < sets[0][1]) got.add('remontada');
    if (sets.length === 3 && sets[2][0] - sets[2][1] <= 2) got.add('suspense');
    discs.add(m.disc);
    if (discs.size === 3) got.add('complet');
    const mate = (side === 'A' ? m.a : m.b).find((id) => id !== playerId);
    if (mate) {
      partners.set(mate, (partners.get(mate) || 0) + 1);
      if (partners.get(mate) >= 5) got.add('duo');
    }
  }
  s.badges = BADGES.filter((b) => got.has(b.id)).map((b) => b.id);
  return s;
}
