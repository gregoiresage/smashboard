import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createClient } from '@libsql/client';
import * as rules from './scoring.js';
import * as myffbad from './ffbad.js';
import { minorOf } from './ffbad.js';

const scrypt = promisify(scryptCb);
const DAY = 864e5, PAGE = 20; // matchs envoyés à la fois
const FIXED_CODE = 'Le code FFBaD du club est définitif.';
const NO_MINOR = 'Les joueurs mineurs ne peuvent pas être ajoutés.';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clubs(id INTEGER PRIMARY KEY, siren TEXT UNIQUE, name TEXT NOT NULL, city TEXT NOT NULL, postcode TEXT NOT NULL, key TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE, admin_pass TEXT NOT NULL, created_at INTEGER NOT NULL, ffbad_code TEXT, ffbad_num TEXT, roster_at INTEGER);
CREATE TABLE IF NOT EXISTS roster(club_id INTEGER NOT NULL REFERENCES clubs(id), ffbad_id TEXT NOT NULL, licence TEXT NOT NULL, name TEXT NOT NULL, gender TEXT NOT NULL, series TEXT NOT NULL, category TEXT, PRIMARY KEY(club_id,ffbad_id));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), admin INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS players(id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), name TEXT NOT NULL, gender TEXT NOT NULL CHECK(gender IN ('F','H')), licence TEXT, cote_s INTEGER NOT NULL, cote_d INTEGER NOT NULL, cote_m INTEGER NOT NULL, verified INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, cote_at INTEGER NOT NULL, at_s INTEGER, at_d INTEGER, at_m INTEGER, ffbad_id TEXT);
CREATE TABLE IF NOT EXISTS resets(token TEXT PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS support(id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), name TEXT NOT NULL, contact TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS players_club ON players(club_id);
CREATE TABLE IF NOT EXISTS matches(id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), disc TEXT NOT NULL CHECK(disc IN ('S','D','M')), a1 INTEGER NOT NULL REFERENCES players(id), a2 INTEGER REFERENCES players(id), b1 INTEGER NOT NULL REFERENCES players(id), b2 INTEGER REFERENCES players(id), sets TEXT NOT NULL, target INTEGER NOT NULL, winner TEXT NOT NULL, prob_a REAL NOT NULL, author TEXT NOT NULL, session TEXT NOT NULL, played_at INTEGER NOT NULL, created_at INTEGER NOT NULL, cotes TEXT);
CREATE INDEX IF NOT EXISTS matches_club ON matches(club_id);
CREATE TABLE IF NOT EXISTS reactions(match_id INTEGER NOT NULL REFERENCES matches(id), player_id INTEGER NOT NULL REFERENCES players(id), club_id INTEGER NOT NULL REFERENCES clubs(id), kind TEXT NOT NULL, PRIMARY KEY(match_id,player_id));
CREATE INDEX IF NOT EXISTS reactions_club ON reactions(club_id);
CREATE TABLE IF NOT EXISTS boosts(id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), player_id INTEGER NOT NULL REFERENCES players(id), kind TEXT NOT NULL, armed_at INTEGER NOT NULL, match_id INTEGER REFERENCES matches(id));
CREATE INDEX IF NOT EXISTS boosts_club ON boosts(club_id);
CREATE UNIQUE INDEX IF NOT EXISTS boosts_armed ON boosts(player_id) WHERE match_id IS NULL;
CREATE TABLE IF NOT EXISTS duels(id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), from_id INTEGER NOT NULL REFERENCES players(id), to_id INTEGER NOT NULL REFERENCES players(id), pairs INTEGER NOT NULL, mate_id INTEGER REFERENCES players(id), to_mate_id INTEGER REFERENCES players(id), answer TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS duels_club ON duels(club_id);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), name TEXT NOT NULL, contact TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
`;

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };

const str = (v, label, max, min = 1) => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (s.length < min) fail(400, `${label} : champ à remplir.`);
  if (s.length > max) fail(400, `${label} : ${max} caractères maximum.`);
  return s;
};
const cote = (v) => {
  const n = Math.round(Number(v));
  if (!(n >= rules.COTE_MIN && n <= rules.COTE_MAX)) fail(400, `Une cote va de ${rules.COTE_MIN} à ${rules.COTE_MAX}.`);
  return n;
};
const profile = (b) => {
  if (b.gender !== 'F' && b.gender !== 'H') fail(400, 'Choisis le tableau : femme ou homme.');
  // Une cote manquante prend la plus basse des cotes connues, sinon le joueur passerait à tort pour un débutant.
  const given = [b.cote_s, b.cote_d, b.cote_m].filter((v) => v != null && v !== '').map(cote);
  const low = given.length ? Math.min(...given) : rules.COTE_MIN;
  const or = (v) => (v == null || v === '' ? low : cote(v));
  return { gender: b.gender, s: or(b.cote_s), d: or(b.cote_d), m: or(b.cote_m) };
};
const ffbadCodeOf = (v) => {
  const s = v ? String(v).trim().toUpperCase() : '';
  if (s && !/^[A-Z0-9][A-Z0-9.\-]{1,19}$/.test(s)) fail(400, 'Le code FFBaD du club comporte 2 à 20 lettres, chiffres ou tirets.');
  return s || null;
};
const clubKey = (name, postcode) =>
  (name + ' ' + postcode).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sha = (t) => createHash('sha256').update(t).digest('hex');

// Sans 0/O, 1/I/L : le code se dicte au bord du terrain.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return salt.toString('hex') + ':' + (await scrypt(pw, salt, 32)).toString('hex');
}
async function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await scrypt(pw, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

/** Base : `url` désigne Turso (libsql://…) ou un fichier local (file:…). */
/**
 * Cotes des joueurs d'un match, dans l'ordre a1, a2, b1, b2 : { s: [...], d: [...], m: [...] }, null si inconnue.
 * Gardées avec le match pour pouvoir tout recalculer si les règles changent.
 * `before` : ne garder que les cotes connues à cette date ; sinon, celle de la discipline jouée est toujours gardée.
 */
function snapshot(A, B, disc, before) {
  return Object.fromEntries(['s', 'd', 'm'].map((k) => [k, [...A, ...B].map((p) => {
    const at = p['at_' + k] ?? p.cote_at;
    return (before ? at && at <= before : at || k === disc.toLowerCase()) ? p['cote_' + k] : null;
  })]));
}

/** Début d'une période, à l'heure de Paris. Un match est daté à minuit UTC de son jour : on compare des jours, pas des heures. */
const parisDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const parisDay = (now) => parisDate.format(now);
export function periodStart(period, now = Date.now()) {
  const [y, m, d] = parisDay(now).split('-').map(Number);
  if (period === 'all') return 0;
  if (period === 'week') return Date.UTC(y, m - 1, d - (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7); // lundi
  return Date.UTC(y, m - 1, 1); // mois
}

export const SEASON = ['09-01', '06-30']; // premier et dernier jour, réglables par club (MM-JJ)
/**
 * Dernière saison commencée à la date `now` : { from, last, over }, `last` étant son dernier jour, compris.
 * Entre deux saisons (l'été), c'est celle qui vient de finir : les matchs joués après `last` sont hors saison.
 */
export function seasonAt([start, end] = SEASON, now = Date.now()) {
  const today = parisDay(now), year = Number(today.slice(0, 4)) - (today.slice(5) < start ? 1 : 0);
  const from = Date.parse(`${year}-${start}`), last = Date.parse(`${year + (end < start ? 1 : 0)}-${end}`);
  return { from, last, over: Date.parse(today) > last };
}
/** Médailles des saisons terminées : Map joueur -> [{ season, place, points }], la plus récente d'abord. Rien n'est stocké. */
function seasonMedals(scored, dates, now = Date.now()) {
  const seasons = new Map(), current = seasonAt(dates, now);
  for (const m of scored) {
    const { from, last, over } = seasonAt(dates, m.played_at);
    if (over || (from === current.from && !current.over)) continue; // hors saison, ou saison en cours
    if (!seasons.has(from)) seasons.set(from, { last, matches: [] });
    seasons.get(from).matches.push(m);
  }
  const medals = new Map();
  for (const [from, { last, matches }] of [...seasons].sort((a, b) => b[0] - a[0])) {
    const season = [...new Set([from, last].map((t) => new Date(t).getUTCFullYear()))].join('-');
    for (const { id, place, points } of rules.podium(matches)) medals.set(id, [...(medals.get(id) || []), { season, place, points }]);
  }
  return medals;
}
/** Règle qui dit si un match est dans la période demandée. */
function inPeriod(period, dates) {
  if (period === 'season' || !['week', 'month', 'all'].includes(period)) { const { from, last } = seasonAt(dates); return (m) => m.played_at >= from && m.played_at < last + DAY; }
  const from = periodStart(period);
  return (m) => m.played_at >= from;
}

export async function createApp({ url = 'file:data/smashboard.db', authToken, client, ffbad = myffbad, production = false, superPassword = '' } = {}) {
  if (!client && url === 'file:data/smashboard.db') mkdirSync('data', { recursive: true });
  const db = client || createClient({ url, authToken });
  await db.executeMultiple(SCHEMA);
  // Bases plus anciennes : on ajoute les colonnes manquantes, sans toucher aux données.
  for (const [table, col, type] of [['clubs', 'season_start', 'TEXT'], ['clubs', 'season_end', 'TEXT'], ['players', 'at_s', 'INTEGER'], ['players', 'at_d', 'INTEGER'], ['players', 'at_m', 'INTEGER'], ['players', 'ffbad_id', 'TEXT'], ['clubs', 'ffbad_code', 'TEXT'], ['clubs', 'ffbad_num', 'TEXT'], ['clubs', 'roster_at', 'INTEGER'], ['roster', 'category', 'TEXT'], ['matches', 'cotes', 'TEXT'], ['matches', 'women', 'INTEGER']]) {
    const have = (await db.execute(`PRAGMA table_info(${table})`)).rows.map((r) => r.name);
    if (!have.includes(col)) await db.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
  const all = async (sql, ...args) => {
    const r = await db.execute({ sql, args });
    return r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])));
  };
  const one = async (sql, ...args) => (await all(sql, ...args))[0];
  const run = async (sql, ...args) => Number((await db.execute({ sql, args })).lastInsertRowid ?? 0);
  // Tout ou rien, en un seul envoi : Turso coupe les transactions interactives après 5 s.
  const batch = (list) => db.batch(list.map(([sql, ...args]) => ({ sql, args })), 'write');

  // Matchs d'avant la conservation des cotes : on les retrouve si elles n'ont pas changé depuis,
  // c'est-à-dire si elles sont antérieures au match et redonnent exactement ses chances de gagner.
  const bare = await all('SELECT * FROM matches WHERE cotes IS NULL');
  if (bare.length) {
    const byId = new Map((await all('SELECT * FROM players')).map((p) => [p.id, p])), found = [];
    for (const m of bare) {
      const [A, B] = [[m.a1, m.a2], [m.b1, m.b2]].map((ids) => ids.filter(Boolean).map((id) => byId.get(id)));
      const snap = snapshot(A, B, m.disc, m.created_at), k = m.disc.toLowerCase();
      if (snap[k].includes(null)) continue;
      const p = rules.winProbability(rules.pairCote(snap[k].slice(0, A.length)), rules.pairCote(snap[k].slice(A.length)));
      if (Math.abs(p - m.prob_a) < 1e-9) found.push(['UPDATE matches SET cotes=? WHERE id=?', JSON.stringify(snap), m.id]);
    }
    if (found.length) await batch(found);
    console.log(`Cotes retrouvées pour ${found.length} ancien(s) match(s) sur ${bare.length}.`);
  }

  // `women` : femmes du camp A moins femmes du camp B. `prob_a` est gardée sans le bonus, ajouté à la lecture : le changer recalcule tout.
  // Anciens « doubles » entre paires différentes : ils passent en mixte, avec les cotes de mixte gardées au moment du match.
  // S'il en manque une, l'écart est noté 0 : le match garde ses points.
  const older = await all('SELECT * FROM matches WHERE women IS NULL');
  if (older.length) {
    const gender = new Map((await all('SELECT id,gender FROM players')).map((p) => [p.id, p.gender]));
    await batch(older.map((m) => {
      const { women } = rules.matchKind(...[[m.a1, m.a2], [m.b1, m.b2]].map((ids) => ids.filter(Boolean).map((id) => gender.get(id))));
      if (m.disc !== 'D' || !women) return ['UPDATE matches SET women=0 WHERE id=?', m.id];
      const c = m.cotes && JSON.parse(m.cotes).m;
      if (!c || c.includes(null)) return ["UPDATE matches SET disc='M',women=0 WHERE id=?", m.id];
      return ["UPDATE matches SET disc='M',women=?,prob_a=? WHERE id=?", women, rules.winProbability(rules.pairCote(c.slice(0, 2)), rules.pairCote(c.slice(2))), m.id];
    }));
  }

  // Le bonus a d'abord été réservé au mixte : les simples plus anciens entre une femme et un homme le reçoivent ici, une seule fois.
  if (!(await one("SELECT 1 FROM meta WHERE key='single_bonus'"))) {
    const woman = (col) => `(SELECT gender='F' FROM players WHERE id=${col})`;
    await batch([[`UPDATE matches SET women=${woman('a1')}-${woman('b1')} WHERE disc='S' AND women=0`], ["INSERT INTO meta VALUES('single_bonus','1')"]]);
  }

  ffbad.useMemory?.({
    load: async () => (await one("SELECT value FROM meta WHERE key='ffbad_action'"))?.value,
    save: (id) => run("INSERT INTO meta VALUES('ffbad_action',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", id),
  });

  const getClub = async (id) => (await one('SELECT * FROM clubs WHERE id=?', id)) || fail(404, 'Ce club n’a pas de leaderboard.');
  const getPlayer = (id, clubId) => one('SELECT * FROM players WHERE id=? AND club_id=? AND active=1', Number(id) || 0, clubId);
  /** Lit les cotes officielles d'un joueur et renvoie la requête qui met sa fiche à jour. */
  async function officialUpdate(playerId, ref) {
    const r = await ffbad.ranking(ref);
    const known = [r?.s, r?.d, r?.m].filter(Boolean), low = known.length ? Math.min(...known) : rules.COTE_MIN;
    // datée du classement officiel, pour redemander dès qu'un nouveau est publié
    const at = r ? Math.min(Date.parse(r.date + 'T12:00:00Z') || Date.now(), Date.now()) : Date.now();
    return ['UPDATE players SET ffbad_id=?,cote_s=?,cote_d=?,cote_m=?,verified=1,cote_at=?,at_s=NULL,at_d=NULL,at_m=NULL WHERE id=?',
      ref.ffbad_id, r?.s || low, r?.d || low, r?.m || low, at, playerId];
  }
  const offline = (e) => { if (e.status) throw e; console.error('joueurs :', e.message); fail(502, 'MyFFBaD ne répond pas. Réessaie dans quelques minutes.'); };
  const nameKey = (n) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
  /** Relie les anciennes fiches sans licence dont le nom désigne une seule personne de la liste du club : la licence n'est jamais saisie. */
  async function linkByName(clubId) {
    const [players, list] = await Promise.all([
      all('SELECT id,name,licence FROM players WHERE club_id=? AND active=1', clubId),
      all('SELECT ffbad_id,licence,name,gender FROM roster WHERE club_id=?', clubId),
    ]);
    const taken = new Set(players.map((p) => p.licence).filter(Boolean)), queries = [];
    const free = players.filter((p) => !p.licence);
    for (const p of free) {
      const key = nameKey(p.name), found = list.filter((x) => nameKey(x.name) === key);
      if (found.length !== 1 || taken.has(found[0].licence) || free.some((q) => q !== p && nameKey(q.name) === key)) continue; // homonymes : à relier soi-même
      // cote_at 0 : les cotes officielles seront lues au prochain match
      queries.push(['UPDATE players SET licence=?,ffbad_id=?,gender=?,cote_at=0,at_s=NULL,at_d=NULL,at_m=NULL WHERE id=? AND licence IS NULL', found[0].licence, found[0].ffbad_id, found[0].gender, p.id]);
    }
    if (queries.length) await batch(queries);
  }
  // Liste MyFFBaD des joueurs d'un club : gardée en base, relue seulement à la demande du créateur.
  const syncing = new Map();
  function syncRoster(clubId, code) {
    const key = clubId + ':' + code;
    if (!syncing.has(key)) syncing.set(key, (async () => {
      const list = await ffbad.clubPlayers(code);
      // une réponse vide n'efface jamais la liste connue
      if (!list.length) fail(404, `Aucun joueur trouvé sur MyFFBaD pour le code ${code}.`);
      if ((await getClub(clubId))?.ffbad_code !== code) return; // code changé ou club supprimé entre-temps
      await batch([
        ['DELETE FROM roster WHERE club_id=?', clubId],
        ...list.map((p) => ['INSERT INTO roster(club_id,ffbad_id,licence,name,gender,series,category) VALUES(?,?,?,?,?,?,?)', clubId, p.ffbad_id, p.licence, p.name, p.gender, JSON.stringify(p.series), p.category || '']),
        ['UPDATE clubs SET roster_at=?,ffbad_num=COALESCE(?,ffbad_num) WHERE id=?', Date.now(), list[0].club_id ?? null, clubId],
      ]);
      await linkByName(clubId);
    })().finally(() => syncing.delete(key)));
    return syncing.get(key);
  }
  const preload = async (id) => { try { await syncRoster(Number(id), (await getClub(id)).ffbad_code); } catch (e) { console.error('liste du club :', e.message); } };
  async function roster(id) {
    let club = await getClub(id);
    if (!club.ffbad_code) fail(400, 'Le créateur doit d’abord enregistrer le code FFBaD du club.');
    if (!club.roster_at) { await syncRoster(Number(id), club.ffbad_code).catch(offline); club = await getClub(id); }
    const read = () => all('SELECT ffbad_id,licence,name,gender,category FROM roster WHERE club_id=?', id);
    let list = await read();
    // liste enregistrée avant l'ajout des catégories d'âge : relue une fois
    if (list.some((p) => p.category == null)) { await preload(id); [club, list] = await Promise.all([getClub(id), read()]); }
    return { at: club.roster_at, num: club.ffbad_num, list: list.sort((a, b) => a.name.localeCompare(b.name, 'fr')) };
  }

  const shapeMatch = (m) => ({
    id: m.id, disc: m.disc, a: [m.a1, m.a2].filter(Boolean), b: [m.b1, m.b2].filter(Boolean), sets: JSON.parse(m.sets),
    target: m.target, winner: m.winner, prob_a: rules.withBonus(m.prob_a, m.women), author: m.author, session: m.session, played_at: m.played_at,
    cotes: m.cotes && JSON.parse(m.cotes), women: m.women, created_at: m.created_at,
  });
  const allDuels = async (clubId) => (await all('SELECT * FROM duels WHERE club_id=? ORDER BY id', clubId)).map((d) => ({
    id: d.id, from: d.from_id, to: d.to_id, pairs: !!d.pairs, mate: d.mate_id, toMate: d.to_mate_id, answer: d.answer, at: d.created_at, day: Date.parse(parisDay(d.created_at)),
  }));
  /** Défis en cours : ni relevés, ni expirés, entre deux joueurs toujours au club. Les refusés y sont, avec answer 'no'. */
  async function openDuels(clubId, scored) {
    const [duels, active] = await Promise.all([allDuels(clubId), all('SELECT id FROM players WHERE club_id=? AND active=1', clubId)]);
    const met = new Set(scored.flatMap((m) => (m.duels || []).map((d) => d.id))), here = new Set(active.map((p) => p.id)), today = Date.parse(parisDay(Date.now()));
    return duels.filter((d) => !met.has(d.id) && here.has(d.from) && here.has(d.to)).map(({ day, at, ...d }) => ({ ...d, until: day + rules.DUEL_DAYS * DAY })).filter((d) => d.until >= today);
  }
  /** Matchs d'un club, comptés, dans l'ordre chronologique, avec les bonus joués, les défis relevés et les prises de couronne. */
  async function loadMatches(clubId) {
    const [club, gone, rows, duels, played] = await Promise.all([getClub(clubId), all('SELECT id FROM players WHERE club_id=? AND active=0', clubId), all('SELECT * FROM matches WHERE club_id=?', clubId), allDuels(clubId), all('SELECT match_id,player_id,kind FROM boosts WHERE club_id=? AND match_id IS NOT NULL', clubId)]);
    const byMatch = Map.groupBy(played, (b) => b.match_id);
    const list = rows.map(shapeMatch), met = rules.metDuels(duels, list);
    const scored = rules.scoreMatches(list.map((m) => ({ ...m, ...(met.has(m.id) && { duels: met.get(m.id).map(({ id, from, to }) => ({ id, from, to })) }), ...(byMatch.has(m.id) && { boosts: Object.fromEntries(byMatch.get(m.id).map((b) => [b.player_id, b.kind])) }) })));
    // une couronne par saison ; hors saison, elle n'est pas en jeu
    const dates = seasonOf(club), today = Date.parse(parisDay(Date.now())), left = new Set(gone.map((p) => p.id)), byId = new Map(scored.map((m) => [m.id, m]));
    for (const games of Map.groupBy(scored.filter((m) => !seasonAt(dates, m.played_at).over), (m) => seasonAt(dates, m.played_at).from).values()) {
      const { last } = seasonAt(dates, games[0].played_at);
      for (const { match, to, from, days, limit, open } of rules.reigns(games, (id) => !left.has(id), Math.min(today, last))) byId.get(match).crown = { to, from, days, limit, open: open && today <= last };
    }
    return scored;
  }
  /** Bonus d'un joueur cette saison : réserve, et celui qu'il a activé. Un bonus activé qui n'est plus en réserve est ignoré. */
  const boostsOf = (playerId, scored, armed, dates) => {
    const season = seasonAt(dates);
    if (season.over) return { stock: [], armed: null };
    const stock = rules.boostStock(playerId, scored.filter(inPeriod('season', dates)));
    const on = armed.find((b) => b.player_id === playerId && b.armed_at >= season.from && stock.includes(b.kind));
    return { stock, armed: on ? { kind: on.kind, at: on.armed_at } : null };
  };
  const findDuel = async ([clubId, id]) => (await openDuels(clubId, await loadMatches(clubId))).find((d) => d.id === Number(id)) || fail(404, 'Ce défi n’est plus en cours.');
  async function duelMate(id, clubId, others) {
    const p = (await getPlayer(id, clubId)) || fail(400, 'Partenaire introuvable.');
    if (others.includes(p.id)) fail(400, 'Ce partenaire joue déjà dans ce défi.');
    return p.id;
  }
  const armedIn = (clubId) => all('SELECT player_id,kind,armed_at FROM boosts WHERE club_id=? AND match_id IS NULL', clubId);
  /** Consomme les bonus activés avant ce match, qui vient d'être enregistré. */
  async function playBoosts(club, matchId) {
    const armed = await armedIn(club.id);
    if (!armed.length) return;
    const scored = await loadMatches(club.id), dates = seasonOf(club), m = scored.find((x) => x.id === matchId), others = scored.filter((x) => x !== m);
    if (m.halved || !inPeriod('season', dates)(m)) return; // le bonus reste pour le prochain
    const used = [...m.a, ...m.b].filter((id) => {
      const on = boostsOf(id, others, armed, dates).armed;
      return on && on.at <= Date.now() - rules.BOOST_LOCK && Date.parse(parisDay(on.at)) <= rules.midnight(m.played_at);
    });
    if (used.length) await batch(used.map((id) => ['UPDATE boosts SET match_id=? WHERE player_id=? AND match_id IS NULL', m.id, id]));
  }

  // Compte les actions par clé. Pour les codes et mots de passe, seuls les échecs comptent :
  // tout un club partage souvent le même wifi.
  const hits = new Map();
  const recent = (key) => (hits.get(key) || []).filter((t) => Date.now() - t < 15 * 60e3);
  const hit = (key) => { if (hits.size > 5000) hits.clear(); hits.set(key, [...recent(key), Date.now()]); };
  const unhit = (key) => hits.set(key, recent(key).slice(0, -1));
  const limit = (key, max) => { if (recent(key).length >= max) fail(429, 'Trop de tentatives. Réessaie dans 15 minutes.'); };

  async function needPassword(club, body, ip) {
    const key = `admin:${club.id}:${ip}`, total = `admin:${club.id}`;
    limit(key, 10); limit(total, 100);
    hit(key); hit(total);
    if (!(await checkPassword(String(body.password || '').slice(0, 200), club.admin_pass))) fail(401, 'Mot de passe incorrect.');
    unhit(key); unhit(total);
  }

  const seasonOf = (club) => [club.season_start || SEASON[0], club.season_end || SEASON[1]];
  const newPassword = (v) => {
    const pw = String(v || '');
    if (pw.length < 10 || pw.length > 200) fail(400, 'Le mot de passe doit faire au moins 10 caractères.');
    return hashPassword(pw);
  };
  const wipeClub = (id) => batch([
    ...['reactions', 'boosts', 'duels', 'matches', 'messages', 'sessions', 'players', 'roster', 'resets', 'support'].map((t) => [`DELETE FROM ${t} WHERE club_id=?`, id]),
    ['DELETE FROM clubs WHERE id=?', id],
  ]);

  // Super admin : le mot de passe vient de l'hébergeur (SUPERADMIN_PASSWORD). Absent ou trop court : fonction coupée.
  // Accès de 2 h, gardé en mémoire : un redémarrage déconnecte.
  const superOn = superPassword.length >= 16, supers = new Map();
  const superToken = (req) => /(?:^|;\s*)super=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
  const isSuper = (req) => { const t = superToken(req); return superOn && !!t && supers.get(sha(t)) > Date.now(); };
  const superCookie = (res, token, age) => res.setHeader('Set-Cookie', `super=${token}; HttpOnly; SameSite=Strict; Path=/api/super; Max-Age=${age}${production ? '; Secure' : ''}`);
  const findReset = async (token) => (await one('SELECT r.token,r.club_id,c.name FROM resets r JOIN clubs c ON c.id=r.club_id WHERE r.token=? AND r.expires>?', sha(String(token || '')), Date.now()))
    || fail(404, 'Ce lien n’est plus valable. Demandes-en un nouveau.');

  /** Numéro MyFFBaD du club qui porte ce sigle : le code étant définitif, on refuse une faute de frappe. */
  const ffbadNumOf = async (code) => {
    let list;
    try { list = await ffbad.searchClubs(code); } catch { fail(502, 'MyFFBaD ne répond pas : impossible de vérifier ce code. Réessaie plus tard.'); }
    return (list.find((c) => c.ffbad_code === code) || fail(404, `Aucun club ne porte le code ${code} sur MyFFBaD.`)).ffbad_id;
  };

  // Un cookie par club : un appareil peut suivre plusieurs clubs.
  async function openSession(clubId, admin, res) {
    const token = randomBytes(32).toString('hex');
    await batch([
      ['DELETE FROM sessions WHERE expires<?', Date.now()],
      ['INSERT INTO sessions VALUES(?,?,?,?)', sha(token), clubId, admin ? 1 : 0, Date.now() + 365 * DAY],
    ]);
    setCookie(res, clubId, token, 365 * 86400);
  }
  const setCookie = (res, clubId, token, age) =>
    res.setHeader('Set-Cookie', `club${clubId}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${production ? '; Secure' : ''}`);
  const sessionFor = (req, clubId) => {
    const token = new RegExp(`(?:^|;\\s*)club${clubId}=([a-f0-9]{64})`).exec(req.headers.cookie || '')?.[1];
    return token ? one('SELECT * FROM sessions WHERE token=? AND club_id=? AND expires>?', sha(token), clubId, Date.now()) : null;
  };

  /**
   * Vérifie et calcule un match. `body.cotes` ({id: cote}) porte les cotes vérifiées par le créateur pendant la déclaration :
   * elles servent au calcul et mettent à jour les fiches (requêtes `updates`, à jouer avec le match).
   * `old` garde la probabilité d'origine si ni les joueurs ni les cotes n'ont changé.
   */
  async function readMatch(club, body, session, old) {
    const size = body.a?.length === 2 ? 2 : 1; // la discipline n'est pas demandée : elle se déduit des joueurs
    const side = async (ids) => {
      if (!Array.isArray(ids) || ids.length !== size) fail(400, `Il faut ${size} joueur${size > 1 ? 's' : ''} de chaque côté.`);
      return Promise.all(ids.map(async (id) => (await getPlayer(id, club.id)) || fail(400, 'Choisis tous les joueurs.')));
    };
    const A = await side(body.a), B = await side(body.b), ids = [...A, ...B].map((p) => p.id);
    if (new Set(ids).size !== ids.length) fail(400, 'Un joueur ne peut apparaître qu’une fois.');
    const { disc, women } = rules.matchKind(...[A, B].map((s) => s.map((p) => p.gender)));
    const target = old?.target || 15; // sets de 15 ; un ancien match en 21 garde son format
    const winner = rules.matchWinner(body.sets, target) || fail(400, `Ce score n’est pas celui d’un match terminé en 2 sets gagnants de ${target} points.`);
    const played = Date.parse(body.played_at);
    if (!Number.isFinite(played) || played > Date.now() + DAY || played < Date.now() - 366 * DAY) fail(400, 'La date du match n’est pas valide.');
    const col = 'cote_' + disc.toLowerCase();
    const at = col.replace('cote', 'at'), updates = [];
    for (const p of [...A, ...B]) {
      const given = body.cotes?.[p.id];
      if (given == null || given === '') {
        if (!(p[at] ?? p.cote_at) && !old) fail(400, session.admin ? `La cote de ${rules.splitName(p.name)[0]} n’est pas encore connue : indique-la sur sa fiche.` : `La cote de ${rules.splitName(p.name)[0]} n’est pas encore connue. Le créateur du club doit l’indiquer sur sa fiche.`);
        continue;
      }
      if (!session.admin) fail(403, 'Seul le créateur du club peut modifier les cotes.');
      const value = cote(given), verified = 1;
      updates.push([`UPDATE players SET ${col}=?,${at}=?,verified=? WHERE id=?`, value, Date.now(), verified, p.id]);
      p[col] = value;
    }
    const same = old && !updates.length && old.disc === disc && [old.a1, old.a2, old.b1, old.b2].filter(Boolean).join() === ids.join();
    const cotes = same ? old.cotes : JSON.stringify(snapshot(A, B, disc));
    const prob = same ? old.prob_a : rules.winProbability(rules.pairCote(A.map((p) => p[col])), rules.pairCote(B.map((p) => p[col])));
    return { row: [disc, A[0].id, A[1]?.id ?? null, B[0].id, B[1]?.id ?? null, JSON.stringify(body.sets), target, winner, prob, played, cotes, same ? old.women : women], updates };
  }

  /** Match déjà déclaré ce jour-là avec les mêmes équipes et le même score, même si les côtés ou les partenaires sont inversés. */
  async function twinOf(clubId, [, a1, a2, b1, b2, sets, , , , played]) {
    const key = (a, b, s) => [[a, 0], [b, 1]].map(([side, i]) => [side.filter(Boolean).sort((x, y) => x - y).join('+'), s.map((x) => x[i]).join('-')].join(':')).sort().join(' ');
    const day = Math.floor(played / DAY) * DAY, mine = key([a1, a2], [b1, b2], JSON.parse(sets));
    const rows = await all('SELECT author,a1,a2,b1,b2,sets FROM matches WHERE club_id=? AND played_at>=? AND played_at<?', clubId, day, day + DAY);
    return rows.find((m) => key([m.a1, m.a2], [m.b1, m.b2], JSON.parse(m.sets)) === mine);
  }

  // [méthode, motif, accès, traitement] — accès : null, 'member' ou 'admin' du club dont l'id ouvre le chemin, ou 'super'
  const routes = [
    ['GET', /^\/api\/me$/, null, async ({ req }) => {
      const ids = [...(req.headers.cookie || '').matchAll(/(?:^|;\s*)club(\d+)=/g)].slice(0, 50).map((m) => Number(m[1]));
      const clubs = await Promise.all(ids.map(async (id) => (await sessionFor(req, id)) && one('SELECT id,name,city FROM clubs WHERE id=?', id)));
      return { clubs: clubs.filter(Boolean) };
    }],

    ['GET', /^\/api\/search$/, null, async ({ query }) => {
      const q = str(query.get('q'), 'Recherche', 80, 2);
      const like = '%' + clubKey(q, '').replace(/ /g, '%') + '%';
      const local = await all('SELECT id,ffbad_code,name,city,postcode FROM clubs WHERE key LIKE ? OR lower(city) LIKE ? OR ffbad_code=? LIMIT 20', like, '%' + q.toLowerCase() + '%', q.toUpperCase());
      let found = [], source = 'ffbad';
      try { found = await ffbad.searchClubs(q); } catch (e) {
        console.error('clubs :', e.message);
        source = null; // MyFFBaD ne répond pas : seulement les clubs déjà créés ici
      }
      const results = local.map((c) => ({ ...c, club_id: c.id }));
      const keys = found.map((c) => clubKey(c.name, c.postcode)), marks = found.map(() => '?').join();
      const known = found.length ? await all(`SELECT id,key,ffbad_code FROM clubs WHERE key IN (${marks}) OR ffbad_code IN (${marks})`, ...keys, ...found.map((c) => c.ffbad_code)) : [];
      found.forEach((c, i) => {
        const id = known.find((k) => k.ffbad_code === c.ffbad_code || k.key === keys[i])?.id ?? null;
        if (!id || !results.some((r) => r.club_id === id)) results.push({ ...c, club_id: id });
      });
      return { results, source };
    }],

    ['POST', /^\/api\/clubs$/, null, async ({ body, res, ip }) => {
      limit('create:' + ip, 10);
      const ffbadCode = ffbadCodeOf(body.ffbad_code) || fail(400, 'Choisis ton club dans les résultats de la recherche.');
      let list;
      try { list = await ffbad.searchClubs(ffbadCode); } catch { fail(502, 'MyFFBaD ne répond pas. Réessaie dans quelques minutes.'); }
      const info = list.find((c) => c.ffbad_code === ffbadCode) || fail(404, 'Club introuvable sur MyFFBaD.');
      const pass = await newPassword(body.password);
      const key = clubKey(info.name, info.postcode);
      const findClub = () => one('SELECT id FROM clubs WHERE key=? OR ffbad_code=?', key, ffbadCode);
      const refuse = (c) => fail(409, 'Ce club a déjà un leaderboard.', { club_id: c.id });
      const existing = await findClub();
      if (existing) refuse(existing);
      hit('create:' + ip);
      const code = newCode();
      let id;
      try {
        id = await run('INSERT INTO clubs(name,city,postcode,key,code,admin_pass,created_at,ffbad_code,ffbad_num) VALUES(?,?,?,?,?,?,?,?,?)', info.name, info.city, info.postcode, key, code, pass, Date.now(), ffbadCode, info.ffbad_id ?? null);
      } catch (e) {
        const twin = await findClub(); // créé au même instant par quelqu'un d'autre
        if (twin) refuse(twin);
        throw e;
      }
      await openSession(id, true, res);
      preload(id);
      return { id }; // le créateur choisit ensuite son nom dans la liste du club, comme tout le monde
    }],

    ['POST', /^\/api\/join$/, null, async ({ body, req, res, ip }) => {
      limit('code:' + ip, 20);
      hit('code:' + ip);
      const club = await one('SELECT id FROM clubs WHERE code=?', cleanCode(body.code));
      if (!club) fail(404, 'Ce code ne correspond à aucun club.');
      unhit('code:' + ip);
      if (!(await sessionFor(req, club.id))) await openSession(club.id, false, res);
      return { id: club.id };
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/admin$/, null, async ({ params, body, res, ip }) => {
      const club = await getClub(params[0]);
      await needPassword(club, body, ip);
      await openSession(club.id, true, res);
      return {};
    }],

    ['PATCH', /^\/api\/clubs\/(\d+)$/, 'admin', async ({ params, body }) => {
      // définitif : on ne peut que compléter un club créé sans code (MyFFBaD était en panne), une seule fois
      if ((await getClub(params[0])).ffbad_code) fail(403, FIXED_CODE);
      const code = ffbadCodeOf(body.ffbad_code) || fail(400, 'Indique le code FFBaD du club.');
      const num = await ffbadNumOf(code);
      if (await one('SELECT 1 FROM clubs WHERE ffbad_code=?', code)) fail(409, 'Un autre club utilise déjà ce code.');
      const set = await db.execute({ sql: 'UPDATE clubs SET ffbad_code=?,ffbad_num=?,roster_at=NULL WHERE id=? AND ffbad_code IS NULL', args: [code, num, params[0]] });
      if (!set.rowsAffected) fail(403, FIXED_CODE);
      preload(params[0]);
      return {};
    }],

    ['DELETE', /^\/api\/clubs\/(\d+)$/, 'admin', async ({ params, body, res, ip }) => {
      const club = await getClub(params[0]);
      await needPassword(club, body, ip); // un appareil oublié en accès créateur ne suffit pas
      await wipeClub(club.id);
      setCookie(res, club.id, '', 0);
      return {};
    }],

    // Dates de la saison (MM-JJ). Rien n'est recopié dans les matchs : le changement vaut aussi pour les saisons passées.
    ['POST', /^\/api\/clubs\/(\d+)\/season$/, 'admin', async ({ params, body }) => {
      const [start, end] = [body.start, body.end].map((v) => {
        const s = String(v || ''), d = new Date(`2025-${s}T00:00:00Z`); // année sans 29 février
        if (!/^\d\d-\d\d$/.test(s) || Number.isNaN(+d) || d.toISOString().slice(5, 10) !== s) fail(400, 'Cette date n’existe pas tous les ans. Vérifie le jour et le mois.');
        return s;
      });
      const days = (Date.parse(`${end < start ? 2026 : 2025}-${end}`) - Date.parse(`2025-${start}`)) / DAY + 1;
      if (days < 28) fail(400, 'La saison doit durer au moins 4 semaines.');
      await run('UPDATE clubs SET season_start=?,season_end=? WHERE id=?', start, end, params[0]);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/password$/, 'admin', async ({ params, body, session, ip }) => {
      const club = await getClub(params[0]);
      await needPassword(club, { password: body.current }, ip);
      const pass = await newPassword(body.password);
      await batch([
        ['UPDATE clubs SET admin_pass=? WHERE id=?', pass, club.id],
        ['DELETE FROM sessions WHERE club_id=? AND admin=1 AND token<>?', club.id, session.token],
        ['DELETE FROM resets WHERE club_id=?', club.id],
      ]);
      return {};
    }],

    // --- Mot de passe perdu : demande au super admin, puis lien à usage unique ---
    ['POST', /^\/api\/clubs\/(\d+)\/lost$/, null, async ({ params, body, ip }) => {
      const club = await getClub(params[0]);
      if (!superOn) fail(503, 'La récupération n’est pas encore activée sur ce site.');
      limit('lost:' + ip, 3);
      const row = [str(body.name, 'Ton nom', 60, 2), str(body.contact, 'E-mail ou téléphone', 120, 5), str(body.message, 'Message', 1000)];
      if ((await one('SELECT COUNT(*) n FROM support WHERE club_id=?', club.id)).n >= 10) fail(429, 'Des demandes sont déjà en attente pour ce club.');
      hit('lost:' + ip);
      await run('INSERT INTO support(club_id,name,contact,body,created_at) VALUES(?,?,?,?,?)', club.id, ...row, Date.now());
      return {};
    }],
    ['POST', /^\/api\/reset\/check$/, null, async ({ body, ip }) => {
      limit('reset:' + ip, 20); hit('reset:' + ip);
      return { name: (await findReset(body.token)).name };
    }],
    ['POST', /^\/api\/reset$/, null, async ({ body, res, ip }) => {
      limit('reset:' + ip, 20); hit('reset:' + ip);
      const reset = await findReset(body.token), pass = await newPassword(body.password);
      // usage unique, même si le lien est ouvert deux fois en même temps
      const used = await db.execute({ sql: 'DELETE FROM resets WHERE token=?', args: [reset.token] });
      if (!used.rowsAffected) fail(404, 'Ce lien a déjà servi. Demandes-en un nouveau.');
      await batch([
        ['UPDATE clubs SET admin_pass=? WHERE id=?', pass, reset.club_id],
        ['DELETE FROM sessions WHERE club_id=? AND admin=1', reset.club_id],
        ['DELETE FROM resets WHERE club_id=?', reset.club_id],
      ]);
      await openSession(reset.club_id, true, res);
      return { id: reset.club_id };
    }],

    // --- Super admin ---
    ['POST', /^\/api\/super\/login$/, null, async ({ body, res, ip }) => {
      if (!superOn) fail(503, 'Le super admin n’est pas activé : il manque SUPERADMIN_PASSWORD (16 caractères minimum) sur l’hébergeur.');
      limit('super:' + ip, 5); limit('super', 30);
      hit('super:' + ip); hit('super');
      if (!timingSafeEqual(Buffer.from(sha(String(body.password || ''))), Buffer.from(sha(superPassword)))) fail(401, 'Mot de passe incorrect.');
      unhit('super:' + ip); unhit('super');
      for (const [t, end] of supers) if (end < Date.now()) supers.delete(t);
      const token = randomBytes(32).toString('hex');
      supers.set(sha(token), Date.now() + 2 * 36e5);
      superCookie(res, token, 7200);
      return {};
    }],
    ['POST', /^\/api\/super\/logout$/, 'super', async ({ req, res }) => { supers.delete(sha(superToken(req))); superCookie(res, '', 0); return {}; }],
    // Aucun nom de joueur ni match ici : seulement de quoi dépanner un club.
    ['GET', /^\/api\/super\/clubs$/, 'super', async () => {
      const [clubs, requests] = await Promise.all([
        all(`SELECT id,name,city,postcode,ffbad_code,ffbad_num,created_at,
          (SELECT COUNT(*) FROM players p WHERE p.club_id=c.id AND p.active=1) players,
          (SELECT COUNT(*) FROM matches m WHERE m.club_id=c.id) matches,
          (SELECT MAX(played_at) FROM matches m WHERE m.club_id=c.id) last_match
          FROM clubs c ORDER BY created_at DESC`),
        all('SELECT s.id,s.club_id,c.name club,s.name,s.contact,s.body,s.created_at FROM support s JOIN clubs c ON c.id=s.club_id ORDER BY s.id DESC'),
      ]);
      return { clubs, requests };
    }],
    ['POST', /^\/api\/super\/clubs\/(\d+)\/reset$/, 'super', async ({ params }) => {
      const club = await getClub(params[0]), token = randomBytes(32).toString('hex');
      await batch([
        ['DELETE FROM resets WHERE club_id=? OR expires<?', club.id, Date.now()],
        ['INSERT INTO resets VALUES(?,?,?)', sha(token), club.id, Date.now() + DAY],
      ]);
      console.log(`Super admin : lien de réinitialisation créé pour le club ${club.id}.`);
      return { token };
    }],
    ['DELETE', /^\/api\/super\/clubs\/(\d+)$/, 'super', async ({ params, body }) => {
      const club = await getClub(params[0]);
      if (body.name !== club.name) fail(400, 'Le nom saisi ne correspond pas au club.');
      await wipeClub(club.id);
      console.log(`Super admin : club ${club.id} supprimé.`);
      return {};
    }],
    ['DELETE', /^\/api\/super\/requests\/(\d+)$/, 'super', async ({ params }) => { await run('DELETE FROM support WHERE id=?', params[0]); return {}; }],

    ['POST', /^\/api\/clubs\/(\d+)\/leave$/, 'member', async ({ params, session, res }) => {
      await run('DELETE FROM sessions WHERE token=?', session.token);
      setCookie(res, params[0], '', 0);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/contact$/, null, async ({ params, body, ip }) => {
      const club = await getClub(params[0]);
      limit('msg:' + ip, 5);
      await run('INSERT INTO messages(club_id,name,contact,body,created_at) VALUES(?,?,?,?,?)', club.id,
        str(body.name, 'Ton nom', 60, 2), str(body.contact, 'E-mail ou téléphone', 120, 5), str(body.message, 'Message', 1000), Date.now());
      hit('msg:' + ip);
      return {};
    }],

    ['DELETE', /^\/api\/clubs\/(\d+)\/messages\/(\d+)$/, 'admin', async ({ params }) => {
      await run('DELETE FROM messages WHERE id=? AND club_id=?', params[1], params[0]);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/code$/, 'admin', async ({ params }) => {
      const code = newCode();
      await batch([
        ['UPDATE clubs SET code=? WHERE id=?', code, params[0]],
        ['DELETE FROM sessions WHERE club_id=? AND admin=0', params[0]],
      ]);
      return { code };
    }],

    ['GET', /^\/api\/clubs\/(\d+)$/, null, async ({ params, req, query }) => {
      const club = await getClub(params[0]), session = await sessionFor(req, club.id);
      const base = {
        id: club.id, name: club.name, city: club.city, postcode: club.postcode, member: !!session, admin: !!session?.admin,
        count: (await one('SELECT COUNT(*) n FROM players WHERE club_id=? AND active=1', club.id)).n,
      };
      if (!session) return base; // les noms et résultats restent dans le club
      const [scored, players, messages, ages, armed] = await Promise.all([
        loadMatches(club.id),
        all('SELECT * FROM players WHERE club_id=? ORDER BY name COLLATE NOCASE', club.id),
        session.admin ? all('SELECT id,name,contact,body,created_at FROM messages WHERE club_id=? ORDER BY id DESC', club.id) : [],
        all('SELECT licence,category FROM roster WHERE club_id=?', club.id),
        armedIn(club.id),
      ]);
      const age = new Map(ages.map((r) => [r.licence, minorOf(r.category)]));
      const disc = query.get('disc'), dates = seasonOf(club), wanted = inPeriod(query.get('period'), dates);
      const shown = scored.filter((m) => wanted(m) && (!disc || m.disc === disc));
      const season = scored.filter(inPeriod('season', dates)); // les titres ne dépendent pas des filtres
      const medals = seasonMedals(scored, dates), crown = scored.findLast((m) => m.crown)?.crown;
      return {
        ...base, season: { start: dates[0], end: dates[1], ...seasonAt(dates) }, code: club.code, ffbad_code: club.ffbad_code, ffbad_num: club.ffbad_num,
        players: players.map((p) => ({
          id: p.id, name: p.name, gender: p.gender, cote_s: p.cote_s, cote_d: p.cote_d, cote_m: p.cote_m,
          verified: !!p.verified, at_s: p.at_s ?? p.cote_at, at_d: p.at_d ?? p.cote_at, at_m: p.at_m ?? p.cote_at, linked: !!p.licence, licence: p.licence, minor: (p.licence && age.get(p.licence)) || null, active: !!p.active,
          stats: rules.playerStats(p.id, shown), season: rules.playerStats(p.id, season).points, medals: medals.get(p.id) || [], boosts: p.active ? boostsOf(p.id, scored, armed, dates) : { stock: [], armed: null }, badges: rules.playerStats(p.id, scored).badges,
        })),
        king: crown?.open ? { id: crown.to, days: crown.days, limit: crown.limit } : null, // roi du terrain
        duels: await openDuels(club.id, scored), messages,
      };
    }],

    // --- MyFFBaD ---
    // Ajoute un joueur de la liste du club, ou relie une fiche existante (player_id). Les données viennent de MyFFBaD, pas du navigateur.
    ['POST', /^\/api\/clubs\/(\d+)\/ffbad\/players$/, 'member', async ({ params, body, session }) => {
      const clubId = params[0], key = 'ffbad:' + session.token;
      limit(key, 40); hit(key);
      const found = (await roster(clubId)).list.find((p) => p.ffbad_id === String(body.ffbad_id)) || fail(404, 'Ce joueur n’est pas dans la liste du club.');
      const { licence } = found, same = await one('SELECT id FROM players WHERE club_id=? AND active=1 AND licence=?', clubId, licence);
      let id = body.player_id ? (await getPlayer(body.player_id, clubId))?.id ?? fail(404, 'Joueur introuvable.') : same?.id;
      if (same && same.id !== id) fail(409, 'Cette licence est déjà celle d’un autre joueur du club.');
      id ??= (await one('SELECT id FROM players WHERE club_id=? AND active=1 AND licence IS NULL AND lower(name)=lower(?)', clubId, found.name))?.id;
      if (id) await run('UPDATE players SET licence=?,ffbad_id=?,gender=? WHERE id=?', licence, found.ffbad_id, found.gender, id);
      else {
        if (minorOf(found.category) === 'yes') fail(403, NO_MINOR);
        id = await run('INSERT INTO players(club_id,name,gender,licence,ffbad_id,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,?,?,?,?,400,400,400,1,0)', clubId, found.name, found.gender, licence, found.ffbad_id);
      }
      let cotes = true; // si la lecture échoue, elles seront lues au premier match
      try { await run(...(await officialUpdate(id, found))); } catch (e) { cotes = false; console.error('cotes :', e.message); }
      return { id, name: found.name, cotes };
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/ffbad\/refresh\/(\d+)$/, 'member', async ({ params, session }) => {
      const key = 'cote:' + session.token;
      limit(key, 60); hit(key);
      const p = (await getPlayer(params[1], params[0])) || fail(404, 'Joueur introuvable.');
      if (!p.licence) fail(400, 'Ce joueur n’est pas relié à MyFFBaD.');
      try {
        const ref = p.ffbad_id ? p : (await ffbad.searchPlayers(p.licence)).find((x) => x.licence === p.licence) || fail(404, 'Licence introuvable sur MyFFBaD.');
        const update = await officialUpdate(p.id, { ffbad_id: ref.ffbad_id, licence: p.licence });
        await run(...update);
        return { cote_s: update[2], cote_d: update[3], cote_m: update[4], at: update[5] };
      } catch (e) { return offline(e); }
    }],

    // Liste du club, sans les licences : elles restent côté serveur.
    ['GET', /^\/api\/clubs\/(\d+)\/ffbad\/roster$/, 'member', async ({ params }) => {
      const { at, num, list } = await roster(params[0]);
      await linkByName(params[0]);
      const have = new Set((await all('SELECT licence FROM players WHERE club_id=? AND active=1 AND licence IS NOT NULL', params[0])).map((p) => p.licence));
      return { at, num, players: list.map(({ ffbad_id, licence, name, category }) => ({ ffbad_id, name, minor: minorOf(category), known: have.has(licence) })).sort((a, b) => (a.minor === 'yes') - (b.minor === 'yes')) }; // les mineurs, qu'on ne peut pas ajouter, à la fin
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/ffbad\/sync$/, 'admin', async ({ params }) => {
      const key = 'sync:' + params[0], code = (await getClub(params[0])).ffbad_code || fail(400, 'Enregistre d’abord le code FFBaD du club.');
      limit(key, 6); hit(key);
      await syncRoster(Number(params[0]), code).catch(offline);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/ffbad\/import$/, 'admin', async ({ params, body }) => {
      const clubId = params[0], wanted = new Set(Array.isArray(body.ids) ? body.ids.map(String) : []);
      const list = (await roster(clubId)).list.filter((p) => wanted.has(p.ffbad_id));
      if (!list.length) fail(400, 'Coche au moins un joueur.');
      const known = await all('SELECT id,name,licence FROM players WHERE club_id=? AND active=1', clubId);
      const queries = [];
      for (const p of list) {
        if (known.some((k) => k.licence === p.licence)) continue;
        const same = known.find((k) => !k.licence && k.name.toLowerCase() === p.name.toLowerCase());
        if (same) { same.licence = p.licence; queries.push(['UPDATE players SET licence=?,ffbad_id=?,gender=? WHERE id=?', p.licence, p.ffbad_id, p.gender, same.id]); }
        else if (minorOf(p.category) === 'yes') continue; // un mineur n'est jamais ajouté
        // cote_at 0 : cotes pas encore lues, elles le seront au premier match
        else queries.push(['INSERT INTO players(club_id,name,gender,licence,ffbad_id,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,?,?,?,?,400,400,400,1,0)', clubId, p.name, p.gender, p.licence, p.ffbad_id]);
      }
      if (queries.length) await batch(queries);
      return { added: queries.length };
    }],

    ['PATCH', /^\/api\/clubs\/(\d+)\/players\/(\d+)$/, 'admin', async ({ params, body, session }) => {
      const p = (await getPlayer(params[1], params[0])) || fail(404, 'Joueur introuvable.');
      const n = profile(body);
      await run('UPDATE players SET gender=?,cote_s=?,cote_d=?,cote_m=?,verified=?,cote_at=?,at_s=NULL,at_d=NULL,at_m=NULL WHERE id=?', n.gender, n.s, n.d, n.m, session.admin, Date.now(), p.id);
      return {};
    }],

    ['DELETE', /^\/api\/clubs\/(\d+)\/players\/(\d+)$/, 'admin', async ({ params }) => {
      const p = (await getPlayer(params[1], params[0])) || fail(404, 'Joueur introuvable.');
      // les matchs joués restent, sans le nom
      await batch([
        ["UPDATE players SET active=0,licence=NULL,ffbad_id=NULL,name='Ancien joueur' WHERE id=?", p.id],
        ["UPDATE matches SET author='Ancien joueur' WHERE club_id=? AND author=?", params[0], p.name],
        ['DELETE FROM reactions WHERE player_id=?', p.id],
        ['DELETE FROM boosts WHERE player_id=? AND match_id IS NULL', p.id],
        ['UPDATE duels SET mate_id=NULL WHERE mate_id=?', p.id],
        ['UPDATE duels SET to_mate_id=NULL WHERE to_mate_id=?', p.id],
      ]);
      return {};
    }],

    // Matchs du plus récent au plus ancien, PAGE à la fois. `after` (date.id du dernier reçu) donne la suite ; `id` un seul match.
    ['GET', /^\/api\/clubs\/(\d+)\/matches$/, 'member', async ({ params, query, session }) => {
      const scored = (await loadMatches(params[0])).reverse();
      const dates = seasonOf(await getClub(params[0])), wanted = inPeriod(query.get('period'), dates), player = Number(query.get('player')), disc = query.get('disc'), only = Number(query.get('id'));
      const inScope = only ? scored.filter((m) => m.id === only) : scored.filter((m) => wanted(m) && (!player || m.a.includes(player) || m.b.includes(player)));
      const counts = { S: 0, D: 0, M: 0 };
      for (const m of inScope) counts[m.disc]++;
      const list = disc ? inScope.filter((m) => m.disc === disc) : inScope;
      const [day, id] = (query.get('after') || '').split('.').map(Number);
      const rest = id ? list.filter((m) => m.played_at < day || (m.played_at === day && m.id < id)) : list;
      const page = rest.slice(0, PAGE), ids = page.map((m) => m.id);
      const reacted = Map.groupBy(ids.length ? await all(`SELECT match_id,player_id,kind FROM reactions WHERE match_id IN (${ids.map(() => '?')}) ORDER BY rowid`, ...ids) : [], (r) => r.match_id);
      return {
        total: list.length, counts, more: rest.length > page.length,
        matches: page.map(({ session: by, cotes, created_at, ...m }) => ({ ...m, canEdit: !!session.admin || by === session.token, off: seasonAt(dates, m.played_at).over, reactions: (reacted.get(m.id) || []).map((r) => [r.player_id, r.kind]) })),
      };
    }],

    // Page « Stats » : la période choisie, et le calendrier des 53 dernières semaines.
    ['GET', /^\/api\/clubs\/(\d+)\/stats$/, 'member', async ({ params, query }) => {
      const list = await loadMatches(params[0]);
      const shown = list.filter(inPeriod(query.get('period'), seasonOf(await getClub(params[0]))));
      const { upset, tight, ...stats } = rules.clubStats(shown);
      const reign = shown.filter((m) => m.crown?.days).sort((x, y) => y.crown.days - x.crown.days)[0]; // plus long règne commencé pendant la période
      const brief = (m) => ({ id: m.id, a: m.a, b: m.b, sets: m.sets, winner: m.winner, played_at: m.played_at });
      const today = Date.parse(parisDay(Date.now())), from = periodStart('week') - 52 * 7 * DAY, calendar = {};
      for (const day of list.map((m) => rules.midnight(m.played_at))) if (day >= from && day <= today) calendar[day] = (calendar[day] || 0) + 1;
      return { ...stats, reign: reign && { id: reign.crown.to, days: reign.crown.days, from: reign.played_at, open: reign.crown.open }, upset: upset && { ...brief(upset.match), chance: upset.chance }, tight: tight && brief(tight), calendar: { from, today, days: calendar } };
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/matches$/, 'member', async ({ params, body, session }) => {
      const club = await getClub(params[0]);
      const author = (await getPlayer(body.me, club.id)) || fail(400, 'Choisis d’abord ton nom dans la liste.');
      const { row, updates } = await readMatch(club, body, session);
      const twin = body.again === true ? null : await twinOf(club.id, row);
      if (twin) fail(409, 'Ce match est déjà déclaré.', { twin: { author: twin.author } }); // l'app demande confirmation, puis renvoie avec `again`
      const [saved] = await batch([['INSERT INTO matches(disc,a1,a2,b1,b2,sets,target,winner,prob_a,played_at,cotes,women,club_id,author,session,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        ...row, club.id, author.name, session.token, Date.now()], ...updates]);
      const id = Number(saved.lastInsertRowid);
      try { await playBoosts(club, id); } catch (e) { console.error('bonus :', e.message); } // le match est enregistré : le bonus reste activé
      return { id };
    }],

    // Active un bonus de la réserve pour le prochain match ; `kind` vide l'annule. Après BOOST_LOCK, seul le créateur peut l'enlever.
    ['POST', /^\/api\/clubs\/(\d+)\/boost$/, 'member', async ({ params, body, session }) => {
      const key = 'boost:' + session.token;
      limit(key, 40); hit(key);
      const club = await getClub(params[0]), dates = seasonOf(club);
      const me = (await getPlayer(body.me, club.id)) || fail(400, 'Choisis d’abord ton nom dans la liste.');
      if (seasonAt(dates).over) fail(400, 'La saison est terminée : les bonus reviennent à la prochaine.');
      const mine = boostsOf(me.id, await loadMatches(club.id), await armedIn(club.id), dates);
      if (mine.armed && mine.armed.at <= Date.now() - rules.BOOST_LOCK && !session.admin) fail(403, 'Ce bonus est activé depuis plus de 10 minutes : il sera joué au prochain match.');
      if (body.kind && !mine.stock.includes(body.kind)) fail(400, 'Ce bonus n’est pas dans la réserve.');
      await batch([
        ['DELETE FROM boosts WHERE player_id=? AND match_id IS NULL', me.id],
        ...(body.kind ? [['INSERT INTO boosts(club_id,player_id,kind,armed_at) VALUES(?,?,?,?)', club.id, me.id, body.kind, Date.now()]] : []),
      ]);
      return {};
    }],

    // --- Défis --- entre deux joueurs ; à 2 contre 2, chacun amène son partenaire, connu ou non.
    ['POST', /^\/api\/clubs\/(\d+)\/duels$/, 'member', async ({ params, body, session }) => {
      const key = 'duel:' + session.token;
      limit(key, 30); hit(key);
      const me = (await getPlayer(body.me, params[0])) || fail(400, 'Choisis d’abord ton nom dans la liste.');
      const to = (await getPlayer(body.to, params[0])) || fail(400, 'Joueur introuvable.');
      if (to.id === me.id) fail(400, 'Tu ne peux pas te défier toi-même.');
      const pairs = !!body.pairs, mate = pairs && body.mate ? await duelMate(body.mate, params[0], [me.id, to.id]) : null;
      const open = await openDuels(params[0], await loadMatches(params[0])), between = open.filter((d) => d.pairs === pairs && [d.from, d.to].includes(me.id) && [d.from, d.to].includes(to.id));
      if (between.some((d) => d.answer !== 'no')) fail(400, 'Il y a déjà un défi en cours entre vous dans ce format.');
      if (open.filter((d) => d.from === me.id && d.answer !== 'no').length >= rules.DUEL_MAX) fail(400, `Tu as déjà ${rules.DUEL_MAX} défis en cours. Joues-en un ou annule-le.`);
      await batch([
        ...between.map((d) => ['DELETE FROM duels WHERE id=?', d.id]), // un refus précédent
        ['INSERT INTO duels(club_id,from_id,to_id,pairs,mate_id,created_at) VALUES(?,?,?,?,?,?)', params[0], me.id, to.id, pairs ? 1 : 0, mate, Date.now()],
      ]);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/duels\/(\d+)$/, 'member', async ({ params, body }) => {
      const d = await findDuel(params);
      if (Number(body.me) !== d.to) fail(403, 'Seule la personne défiée peut répondre.');
      if (!['yes', 'no'].includes(body.answer)) fail(400, 'Réponse inconnue.');
      const mate = body.answer === 'yes' && d.pairs && body.mate ? await duelMate(body.mate, params[0], [d.from, d.to, d.mate]) : null;
      await run('UPDATE duels SET answer=?,to_mate_id=? WHERE id=?', body.answer, mate, d.id);
      return {};
    }],

    ['DELETE', /^\/api\/clubs\/(\d+)\/duels\/(\d+)$/, 'member', async ({ params, body, session }) => {
      const d = await findDuel(params);
      if (Number(body.me) !== d.from && !session.admin) fail(403, 'Seule la personne qui a lancé le défi peut l’annuler.');
      await run('DELETE FROM duels WHERE id=?', d.id);
      return {};
    }],

    ['PATCH', /^\/api\/clubs\/(\d+)\/matches\/(\d+)$/, 'member', async ({ params, body, session }) => {
      const old = await editable(params, session);
      const { row, updates } = await readMatch(await getClub(params[0]), body, session, old);
      await batch([['UPDATE matches SET disc=?,a1=?,a2=?,b1=?,b2=?,sets=?,target=?,winner=?,prob_a=?,played_at=?,cotes=?,women=? WHERE id=?', ...row, old.id], ...updates,
        ['DELETE FROM boosts WHERE match_id=? AND player_id NOT IN (?,?,?,?)', old.id, ...row.slice(1, 5).map((x) => x ?? 0)]]); // le bonus d'un joueur retiré du match lui revient
      return { id: old.id };
    }],

    ['DELETE', /^\/api\/clubs\/(\d+)\/matches\/(\d+)$/, 'member', async ({ params, session }) => {
      const { id } = await editable(params, session);
      await batch([['DELETE FROM reactions WHERE match_id=?', id], ['DELETE FROM boosts WHERE match_id=?', id], ['DELETE FROM matches WHERE id=?', id]]);
      return {};
    }],

    // Une réaction par joueur et par match ; `kind` vide l'enlève.
    ['POST', /^\/api\/clubs\/(\d+)\/matches\/(\d+)\/reaction$/, 'member', async ({ params, body, session }) => {
      const key = 'react:' + session.token;
      limit(key, 100); hit(key);
      const me = (await getPlayer(body.me, params[0])) || fail(400, 'Choisis d’abord ton nom dans la liste.');
      const m = (await one('SELECT id FROM matches WHERE id=? AND club_id=?', params[1], params[0])) || fail(404, 'Match introuvable.');
      if (body.kind && !rules.REACTIONS.some(([id]) => id === body.kind)) fail(400, 'Réaction inconnue.');
      await batch([
        ['DELETE FROM reactions WHERE match_id=? AND player_id=?', m.id, me.id],
        ...(body.kind ? [['INSERT INTO reactions(match_id,player_id,club_id,kind) VALUES(?,?,?,?)', m.id, me.id, params[0], body.kind]] : []),
      ]);
      return { reactions: (await all('SELECT player_id,kind FROM reactions WHERE match_id=? ORDER BY rowid', m.id)).map((r) => [r.player_id, r.kind]) };
    }],
  ];

  async function editable(params, session) {
    const m = (await one('SELECT * FROM matches WHERE id=? AND club_id=?', params[1], params[0])) || fail(404, 'Match introuvable.');
    if (!session.admin && m.session !== session.token) fail(403, 'Seuls l’appareil qui a déclaré ce match et le créateur peuvent le modifier.');
    return m;
  }

  const files = {
    '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
    '/scoring.js': ['../scoring.js', 'text/javascript'],
    '/art.js': ['art.js', 'text/javascript'], '/podium.js': ['podium.js', 'text/javascript'], '/stats.js': ['stats.js', 'text/javascript'], '/fredoka.woff2': ['fredoka.woff2', 'font/woff2'],
    '/favicon.svg': ['favicon.svg', 'image/svg+xml'], '/icon-180.png': ['icon-180.png', 'image/png'],
  };

  // Render passe par Cloudflare, qui impose cf-connecting-ip ; x-forwarded-for peut être falsifié par le visiteur.
  const clientIp = (req) => (production && req.headers['cf-connecting-ip']) || req.socket.remoteAddress;

  async function readBody(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) fail(415, 'Format JSON attendu.');
    let size = 0; const chunks = [];
    for await (const c of req) { if ((size += c.length) > 512e3) fail(413, 'Envoi trop volumineux.'); chunks.push(c); }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { fail(400, 'JSON invalide.'); }
    return body && typeof body === 'object' ? body : {};
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://local');
      const file = req.method === 'GET' && files[url.pathname];
      if (file) {
        res.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(readFileSync(new URL('./public/' + file[0], import.meta.url)));
      }
      for (const [method, re, access, handler] of routes) {
        const m = method === req.method && re.exec(url.pathname);
        if (!m) continue;
        const params = m.slice(1).map(Number);
        if (access === 'super' && !isSuper(req)) fail(401, 'Connecte-toi en super admin.');
        const session = access && access !== 'super' ? await sessionFor(req, params[0]) : null;
        if (access && access !== 'super' && !session) fail(401, 'Entre le code du club pour continuer.');
        if (access === 'admin' && !session.admin) fail(403, 'Réservé au créateur du leaderboard.');
        const body = method === 'GET' ? {} : await readBody(req);
        return send(200, await handler({ params, query: url.searchParams, body, session, req, res, ip: clientIp(req) }));
      }
      fail(404, 'Page introuvable.');
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) send(e.status || 500, { error: e.status ? e.message : 'Erreur du serveur. Réessaie.', ...e.extra });
    }
  });
  return { server, db };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PORT = 3000, NODE_ENV, TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: authToken, SUPERADMIN_PASSWORD: superPassword } = process.env;
  const production = NODE_ENV === 'production';
  // Sans Turso, un hébergeur gratuit effacerait la base à chaque mise en veille : mieux vaut refuser de démarrer.
  if (production && !(url && authToken)) {
    console.error('Définissez TURSO_DATABASE_URL et TURSO_AUTH_TOKEN.');
    process.exit(1);
  }
  const { server } = await createApp({ url, authToken, production, superPassword });
  server.listen(PORT, () => console.log(`Smashboard : http://localhost:${PORT}`));
}
