import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import * as rules from './scoring.js';
import * as publicClubs from './clubs-api.js';

const scrypt = promisify(scryptCb);
const DAY = 864e5;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS clubs(id INTEGER PRIMARY KEY, siren TEXT UNIQUE, name TEXT NOT NULL, city TEXT NOT NULL, postcode TEXT NOT NULL, key TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE, admin_pass TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), admin INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS players(id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), name TEXT NOT NULL, gender TEXT NOT NULL CHECK(gender IN ('F','H')), licence TEXT, cote_s INTEGER NOT NULL, cote_d INTEGER NOT NULL, cote_m INTEGER NOT NULL, verified INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, cote_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS players_club ON players(club_id);
CREATE TABLE IF NOT EXISTS matches(id INTEGER PRIMARY KEY, club_id INTEGER NOT NULL REFERENCES clubs(id), disc TEXT NOT NULL CHECK(disc IN ('S','D','M')), a1 INTEGER NOT NULL REFERENCES players(id), a2 INTEGER REFERENCES players(id), b1 INTEGER NOT NULL REFERENCES players(id), b2 INTEGER REFERENCES players(id), sets TEXT NOT NULL, target INTEGER NOT NULL, winner TEXT NOT NULL, prob_a REAL NOT NULL, author TEXT NOT NULL, session TEXT NOT NULL, played_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS matches_club ON matches(club_id);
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
  if (b.gender !== 'F' && b.gender !== 'H') fail(400, 'Choisissez le tableau : femme ou homme.');
  // Une cote manquante prend la plus basse des cotes connues, sinon le joueur passerait à tort pour un débutant.
  const given = [b.cote_s, b.cote_d, b.cote_m].filter((v) => v != null && v !== '').map(cote);
  const low = given.length ? Math.min(...given) : rules.COTE_MIN;
  const or = (v) => (v == null || v === '' ? low : cote(v));
  return { gender: b.gender, s: or(b.cote_s), d: or(b.cote_d), m: or(b.cote_m) };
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

export function createApp({ dbPath = 'data/smashboard.db', clubsApi = publicClubs, secureCookie = false } = {}) {
  if (dbPath !== ':memory:') mkdirSync('data', { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const tx = (fn) => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  const getClub = (id) => one('SELECT * FROM clubs WHERE id=?', id) || fail(404, 'Ce club n’a pas de leaderboard.');
  const getPlayer = (id, clubId) => one('SELECT * FROM players WHERE id=? AND club_id=? AND active=1', Number(id) || 0, clubId);
  const addPlayer = (clubId, name, p, licence, verified) =>
    Number(run('INSERT INTO players(club_id,name,gender,licence,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,?,?,?,?,?,?,?,?)',
      clubId, name, p.gender, licence, p.s, p.d, p.m, verified ? 1 : 0, Date.now()).lastInsertRowid);
  const nameTaken = (clubId, name) => one('SELECT 1 FROM players WHERE club_id=? AND active=1 AND lower(name)=lower(?)', clubId, name);

  const shapeMatch = (m) => ({
    id: m.id, disc: m.disc, a: [m.a1, m.a2].filter(Boolean), b: [m.b1, m.b2].filter(Boolean), sets: JSON.parse(m.sets),
    target: m.target, winner: m.winner, prob_a: m.prob_a, author: m.author, session: m.session, played_at: m.played_at,
  });

  function periodStart(period) {
    const now = new Date();
    if (period === 'month') return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    if (period === 'all') return 0;
    return new Date(now.getFullYear() - (now.getMonth() < 8 ? 1 : 0), 8, 1).getTime(); // saison : 1er septembre
  }

  // Compte les actions par clé. Pour les codes et mots de passe, seuls les échecs comptent :
  // tout un club partage souvent le même wifi.
  const hits = new Map();
  const recent = (key) => (hits.get(key) || []).filter((t) => Date.now() - t < 15 * 60e3);
  const hit = (key) => { if (hits.size > 5000) hits.clear(); hits.set(key, [...recent(key), Date.now()]); };
  const limit = (key, max) => { if (recent(key).length >= max) fail(429, 'Trop de tentatives. Réessayez dans 15 minutes.'); };

  // Un cookie par club : un appareil peut suivre plusieurs clubs.
  function openSession(clubId, admin, res) {
    const token = randomBytes(32).toString('hex');
    run('DELETE FROM sessions WHERE expires<?', Date.now());
    run('INSERT INTO sessions VALUES(?,?,?,?)', sha(token), clubId, admin ? 1 : 0, Date.now() + 365 * DAY);
    setCookie(res, clubId, token, 365 * 86400);
  }
  const setCookie = (res, clubId, token, age) =>
    res.setHeader('Set-Cookie', `club${clubId}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secureCookie ? '; Secure' : ''}`);
  const sessionFor = (req, clubId) => {
    const token = new RegExp(`(?:^|;\\s*)club${clubId}=([a-f0-9]{64})`).exec(req.headers.cookie || '')?.[1];
    return token ? one('SELECT * FROM sessions WHERE token=? AND club_id=? AND expires>?', sha(token), clubId, Date.now()) : null;
  };

  /** Vérifie et calcule un match ; `old` garde la probabilité d'origine si les joueurs n'ont pas changé. */
  function readMatch(club, body, old) {
    const disc = ['S', 'D', 'M'].includes(body.disc) ? body.disc : fail(400, 'Choisissez simple, double ou mixte.');
    const size = disc === 'S' ? 1 : 2;
    const side = (ids) => {
      if (!Array.isArray(ids) || ids.length !== size) fail(400, `Il faut ${size} joueur${size > 1 ? 's' : ''} de chaque côté.`);
      return ids.map((id) => getPlayer(id, club.id) || fail(400, 'Choisissez tous les joueurs.'));
    };
    const A = side(body.a), B = side(body.b), ids = [...A, ...B].map((p) => p.id);
    if (new Set(ids).size !== ids.length) fail(400, 'Un joueur ne peut apparaître qu’une fois.');
    if (disc === 'M' && ![A, B].every((s) => s[0].gender !== s[1].gender)) fail(400, 'En mixte, chaque paire réunit une femme et un homme.');
    const target = Number(body.target) === 15 ? 15 : 21;
    const winner = rules.matchWinner(body.sets, target) || fail(400, 'Ce score n’est pas celui d’un match terminé en 2 sets gagnants.');
    const played = Date.parse(body.played_at);
    if (!Number.isFinite(played) || played > Date.now() + DAY || played < Date.now() - 366 * DAY) fail(400, 'La date du match n’est pas valide.');
    const col = { S: 'cote_s', D: 'cote_d', M: 'cote_m' }[disc];
    const same = old && old.disc === disc && [old.a1, old.a2, old.b1, old.b2].filter(Boolean).join() === ids.join();
    const prob = same ? old.prob_a : rules.winProbability(rules.pairCote(A.map((p) => p[col])), rules.pairCote(B.map((p) => p[col])));
    return [disc, A[0].id, A[1]?.id ?? null, B[0].id, B[1]?.id ?? null, JSON.stringify(body.sets), target, winner, prob, played];
  }

  // [méthode, motif, accès, traitement] — accès : null, 'member' ou 'admin' du club dont l'id ouvre le chemin
  const routes = [
    ['GET', /^\/api\/me$/, null, ({ req }) => {
      const ids = [...(req.headers.cookie || '').matchAll(/(?:^|;\s*)club(\d+)=/g)].slice(0, 50).map((m) => Number(m[1]));
      return { clubs: ids.filter((id) => sessionFor(req, id)).map((id) => one('SELECT id,name,city FROM clubs WHERE id=?', id)), badges: rules.BADGES };
    }],

    ['GET', /^\/api\/search$/, null, async ({ query }) => {
      const q = str(query.get('q'), 'Recherche', 80, 2);
      const like = '%' + clubKey(q, '').replace(/ /g, '%') + '%';
      const local = all('SELECT id,siren,name,city,postcode FROM clubs WHERE key LIKE ? OR lower(city) LIKE ? LIMIT 20', like, '%' + q.toLowerCase() + '%');
      let found = [], apiDown = false;
      try { found = await clubsApi.searchClubs(q); } catch (e) { apiDown = true; console.error(e.message); }
      const results = local.map((c) => ({ ...c, club_id: c.id }));
      for (const c of found) {
        if (results.some((r) => r.siren === c.siren)) continue;
        const known = one('SELECT id FROM clubs WHERE siren=? OR key=?', c.siren, clubKey(c.name, c.postcode));
        if (known && results.some((r) => r.club_id === known.id)) continue;
        results.push({ ...c, club_id: known?.id ?? null });
      }
      return { results, apiDown };
    }],

    ['POST', /^\/api\/clubs$/, null, async ({ body, res, ip }) => {
      limit('create:' + ip, 10);
      const playerName = str(body.player, 'Votre nom', 60, 2);
      const me = profile(body);
      const pw = String(body.password || '');
      if (pw.length < 10 || pw.length > 200) fail(400, 'Le mot de passe doit faire au moins 10 caractères.');
      let info;
      if (body.siren) {
        if (!/^\d{9}$/.test(body.siren)) fail(400, 'Numéro de club invalide.');
        try { info = await clubsApi.clubBySiren(body.siren); } catch { fail(502, 'L’annuaire des clubs ne répond pas. Réessayez dans un instant.'); }
        if (!info) fail(404, 'Club introuvable dans l’annuaire.');
      } else {
        info = { siren: null, name: str(body.name, 'Nom du club', 120, 3), city: str(body.city, 'Ville', 80), postcode: str(body.postcode, 'Code postal', 5) };
        if (!/^\d{5}$/.test(info.postcode)) fail(400, 'Le code postal comporte 5 chiffres.');
      }
      const pass = await hashPassword(pw);
      const key = clubKey(info.name, info.postcode);
      const existing = one('SELECT id FROM clubs WHERE key=? OR (siren IS NOT NULL AND siren=?)', key, info.siren);
      if (existing) fail(409, 'Ce club a déjà un leaderboard.', { club_id: existing.id });
      hit('create:' + ip);
      return tx(() => {
        const id = Number(run('INSERT INTO clubs(siren,name,city,postcode,key,code,admin_pass,created_at) VALUES(?,?,?,?,?,?,?,?)',
          info.siren, info.name, info.city, info.postcode, key, newCode(), pass, Date.now()).lastInsertRowid);
        const player_id = addPlayer(id, playerName, me, null, true);
        openSession(id, true, res);
        return { id, player_id };
      });
    }],

    ['POST', /^\/api\/join$/, null, ({ body, req, res, ip }) => {
      limit('code:' + ip, 20);
      const club = one('SELECT id FROM clubs WHERE code=?', cleanCode(body.code));
      if (!club) { hit('code:' + ip); fail(404, 'Ce code ne correspond à aucun club.'); }
      if (!sessionFor(req, club.id)) openSession(club.id, false, res);
      return { id: club.id };
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/admin$/, null, async ({ params, body, res, ip }) => {
      const club = getClub(params[0]), key = `admin:${club.id}:${ip}`;
      limit(key, 10);
      if (!(await checkPassword(String(body.password || '').slice(0, 200), club.admin_pass))) { hit(key); fail(401, 'Mot de passe incorrect.'); }
      openSession(club.id, true, res);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/leave$/, 'member', ({ params, session, res }) => {
      run('DELETE FROM sessions WHERE token=?', session.token);
      setCookie(res, params[0], '', 0);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/contact$/, null, ({ params, body, ip }) => {
      const club = getClub(params[0]);
      limit('msg:' + ip, 5);
      run('INSERT INTO messages(club_id,name,contact,body,created_at) VALUES(?,?,?,?,?)', club.id,
        str(body.name, 'Votre nom', 60, 2), str(body.contact, 'E-mail ou téléphone', 120, 5), str(body.message, 'Message', 1000), Date.now());
      hit('msg:' + ip);
      return {};
    }],

    ['DELETE', /^\/api\/clubs\/(\d+)\/messages\/(\d+)$/, 'admin', ({ params }) => {
      run('DELETE FROM messages WHERE id=? AND club_id=?', params[1], params[0]);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/code$/, 'admin', ({ params }) => tx(() => {
      const code = newCode();
      run('UPDATE clubs SET code=? WHERE id=?', code, params[0]);
      run('DELETE FROM sessions WHERE club_id=? AND admin=0', params[0]);
      return { code };
    })],

    ['GET', /^\/api\/clubs\/(\d+)$/, null, ({ params, req, query }) => {
      const club = getClub(params[0]), session = sessionFor(req, club.id);
      const base = {
        id: club.id, name: club.name, city: club.city, postcode: club.postcode, member: !!session, admin: !!session?.admin,
        count: one('SELECT COUNT(*) n FROM players WHERE club_id=? AND active=1', club.id).n,
      };
      if (!session) return base; // les noms et résultats restent dans le club
      const scored = rules.scoreMatches(all('SELECT * FROM matches WHERE club_id=?', club.id).map(shapeMatch));
      const disc = query.get('disc'), from = periodStart(query.get('period'));
      const shown = scored.filter((m) => m.played_at >= from && (!disc || m.disc === disc));
      return {
        ...base, code: club.code,
        players: all('SELECT * FROM players WHERE club_id=? ORDER BY name COLLATE NOCASE', club.id).map((p) => ({
          id: p.id, name: p.name, gender: p.gender, cote_s: p.cote_s, cote_d: p.cote_d, cote_m: p.cote_m,
          verified: !!p.verified, cote_at: p.cote_at, active: !!p.active,
          stats: rules.playerStats(p.id, shown), badges: rules.playerStats(p.id, scored).badges,
        })),
        matches: scored.slice(-200).reverse().map(({ session: by, ...m }) => ({ ...m, canEdit: !!session.admin || by === session.token })),
        messages: session.admin ? all('SELECT id,name,contact,body,created_at FROM messages WHERE club_id=? ORDER BY id DESC', club.id) : [],
      };
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/players$/, 'member', ({ params, body }) => {
      const name = str(body.name, 'Nom', 60, 2);
      if (nameTaken(params[0], name)) fail(409, 'Ce nom est déjà dans la liste.');
      return { id: addPlayer(params[0], name, profile(body), null, false) };
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/import$/, 'admin', ({ params, body }) => {
      const clubId = params[0], list = Array.isArray(body.players) ? body.players : [];
      if (!list.length || list.length > 1000) fail(400, 'La liste doit contenir de 1 à 1000 joueurs.');
      return tx(() => {
        let added = 0, updated = 0;
        list.forEach((raw, i) => {
          try {
            const name = str(raw?.name, 'Nom', 60, 2), p = profile(raw);
            const licence = raw.licence ? String(raw.licence).trim() : null;
            if (licence && !/^\d{6,10}$/.test(licence)) fail(400, 'Le numéro de licence comporte 6 à 10 chiffres.');
            const same = (licence && one('SELECT id FROM players WHERE club_id=? AND active=1 AND licence=?', clubId, licence))
              || one('SELECT id FROM players WHERE club_id=? AND active=1 AND lower(name)=lower(?) AND (licence IS NULL OR ? IS NULL)', clubId, name, licence);
            if (same) {
              run('UPDATE players SET gender=?,licence=COALESCE(?,licence),cote_s=?,cote_d=?,cote_m=?,verified=1,cote_at=? WHERE id=?', p.gender, licence, p.s, p.d, p.m, Date.now(), same.id);
              updated++;
            } else { addPlayer(clubId, name, p, licence, true); added++; }
          } catch (e) { if (e.status) e.message = `Ligne ${i + 1} : ${e.message}`; throw e; }
        });
        return { added, updated };
      });
    }],

    ['PATCH', /^\/api\/clubs\/(\d+)\/players\/(\d+)$/, 'member', ({ params, body, session }) => {
      const p = getPlayer(params[1], params[0]) || fail(404, 'Joueur introuvable.');
      const n = profile(body);
      run('UPDATE players SET gender=?,cote_s=?,cote_d=?,cote_m=?,verified=?,cote_at=? WHERE id=?', n.gender, n.s, n.d, n.m, session.admin, Date.now(), p.id);
      return {};
    }],

    ['DELETE', /^\/api\/clubs\/(\d+)\/players\/(\d+)$/, 'admin', ({ params }) => {
      const p = getPlayer(params[1], params[0]) || fail(404, 'Joueur introuvable.');
      // les matchs joués restent, sans le nom
      run("UPDATE players SET active=0,licence=NULL,name='Ancien joueur' WHERE id=?", p.id);
      run("UPDATE matches SET author='Ancien joueur' WHERE club_id=? AND author=?", params[0], p.name);
      return {};
    }],

    ['POST', /^\/api\/clubs\/(\d+)\/matches$/, 'member', ({ params, body, session }) => {
      const club = getClub(params[0]);
      const author = getPlayer(body.me, club.id) || fail(400, 'Choisissez d’abord votre nom dans la liste.');
      const id = run('INSERT INTO matches(disc,a1,a2,b1,b2,sets,target,winner,prob_a,played_at,club_id,author,session,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        ...readMatch(club, body), club.id, author.name, session.token, Date.now()).lastInsertRowid;
      return { id: Number(id) };
    }],

    ['PATCH', /^\/api\/clubs\/(\d+)\/matches\/(\d+)$/, 'member', ({ params, body, session }) => {
      const old = editable(params, session);
      run('UPDATE matches SET disc=?,a1=?,a2=?,b1=?,b2=?,sets=?,target=?,winner=?,prob_a=?,played_at=? WHERE id=?', ...readMatch(getClub(params[0]), body, old), old.id);
      return { id: old.id };
    }],

    ['DELETE', /^\/api\/clubs\/(\d+)\/matches\/(\d+)$/, 'member', ({ params, session }) => {
      run('DELETE FROM matches WHERE id=?', editable(params, session).id);
      return {};
    }],
  ];

  function editable(params, session) {
    const m = one('SELECT * FROM matches WHERE id=? AND club_id=?', params[1], params[0]) || fail(404, 'Match introuvable.');
    if (!session.admin && m.session !== session.token) fail(403, 'Seuls l’appareil qui a déclaré ce match et le créateur peuvent le modifier.');
    return m;
  }

  const files = {
    '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
    '/scoring.js': ['../scoring.js', 'text/javascript'],
  };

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
        const session = access ? sessionFor(req, params[0]) : null;
        if (access && !session) fail(401, 'Entrez le code du club pour continuer.');
        if (access === 'admin' && !session.admin) fail(403, 'Réservé au créateur du leaderboard.');
        const body = method === 'GET' ? {} : await readBody(req);
        return send(200, await handler({ params, query: url.searchParams, body, session, req, res, ip: req.socket.remoteAddress }));
      }
      fail(404, 'Page introuvable.');
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) send(e.status || 500, { error: e.status ? e.message : 'Erreur du serveur. Réessayez.', ...e.extra });
    }
  });
  return { server, db };
}

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) {
  const port = Number(process.env.PORT) || 3000;
  createApp({ secureCookie: process.env.NODE_ENV === 'production' }).server.listen(port, () => console.log(`Smashboard : http://localhost:${port}`));
}
