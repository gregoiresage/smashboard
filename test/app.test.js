import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { createApp, periodStart, seasonAt } from '../server.js';
import { minorOf, readArray, toRanking } from '../ffbad.js';
import * as r from '../scoring.js';

test('probabilité et points', () => {
  assert.equal(r.winProbability(1000, 1000), 0.5);
  assert.ok(Math.abs(r.winProbability(1100, 1000) - 0.61) < 1e-9);
  assert.equal(r.winPoints(0.5), 30);
  assert.deepEqual([1, 0.8, 0.5, 0.25, 0.1, 0.01, 0].map(r.winPoints), [15, 19, 30, 60, 150, 150, 150], 'proportionnels, plafonnés');
});

test('périodes à l’heure de Paris', () => {
  const start = (period, now) => new Date(periodStart(period, Date.parse(now))).toISOString().slice(0, 16);
  assert.equal(start('week', '2026-12-29T10:00Z'), '2026-12-28T00:00', 'mardi');
  assert.equal(start('week', '2026-12-28T00:30Z'), '2026-12-28T00:00', 'lundi');
  assert.equal(start('week', '2027-01-03T22:30Z'), '2026-12-28T00:00', 'dimanche 23 h 30, année suivante');
  assert.equal(start('week', '2027-01-03T23:30Z'), '2027-01-04T00:00', 'lundi 0 h 30 à Paris');
  assert.equal(start('week', '2026-07-05T22:30Z'), '2026-07-06T00:00', 'heure d’été');
  assert.equal(start('month', '2026-08-31T22:30Z'), '2026-09-01T00:00');
  assert.equal(periodStart('all'), 0);
});

test('discipline déduite des joueurs et bonus féminin', () => {
  const d = (a, b) => { const { disc, women } = r.matchKind([...a], [...b]); return disc + women; };
  assert.deepEqual([d('H', 'H'), d('F', 'F'), d('F', 'H'), d('H', 'F')], ['S0', 'S0', 'S1', 'S-1']);
  assert.deepEqual([d('HH', 'HH'), d('FF', 'FF')], ['D0', 'D0']);
  assert.deepEqual([d('HF', 'FH'), d('HF', 'HH'), d('HF', 'FF'), d('FF', 'HH'), d('HH', 'FF')], ['M0', 'M1', 'M-1', 'M2', 'M-2']);
  assert.equal(r.withBonus(0.3, 0), 0.3);
  for (const n of [-2, 1, 2]) assert.ok(Math.abs(r.withBonus(r.winProbability(1000, 1200), n) - r.winProbability(1000 - 100 * n, 1200)) < 1e-12, 'une femme de plus = 100 points de cote en moins');
  assert.deepEqual([1, -1, 2, -2].map((n) => r.winPoints(r.withBonus(0.5, n))), [38, 25, 52, 21]);
});

test('podium de saison', () => {
  const m = (a, b, ptsA, ptsB) => ({ a, b, ptsA, ptsB });
  const places = (ms) => Object.fromEntries(r.podium(ms).map((x) => [x.id, x.place]));
  assert.deepEqual(places([m([1], [2], 30, 5), m([3], [4], 20, 10)]), { 1: 1, 3: 2, 4: 3 });
  assert.deepEqual(places([m([1, 2], [3, 4], 30, 5)]), { 1: 1, 2: 1, 3: 3, 4: 3 }, 'égalités');
  assert.deepEqual(places([m([1], [2], 30, 5)]), {}, 'deux joueurs : pas de podium');
});

test('saison réglable, été hors saison', () => {
  const at = (now, dates) => { const { from, last, over } = seasonAt(dates, Date.parse(now)); return [...[from, last].map((t) => new Date(t).toISOString().slice(0, 10)), over]; };
  assert.deepEqual(at('2026-12-29T10:00Z'), ['2026-09-01', '2027-06-30', false]);
  assert.deepEqual(at('2027-06-30T21:30Z'), ['2026-09-01', '2027-06-30', false], 'dernier soir');
  assert.deepEqual(at('2027-06-30T22:30Z'), ['2026-09-01', '2027-06-30', true], '1er juillet à Paris');
  assert.deepEqual(at('2027-08-31T21:30Z'), ['2026-09-01', '2027-06-30', true]);
  assert.deepEqual(at('2027-08-31T22:30Z'), ['2027-09-01', '2028-06-30', false]);
  assert.deepEqual(at('2027-08-15T10:00Z', ['09-01', '08-31']), ['2026-09-01', '2027-08-31', false], 'toute l’année');
  assert.deepEqual(at('2026-12-29T10:00Z', ['01-15', '11-30']), ['2026-01-15', '2026-11-30', true], 'dans la même année');
});

test('scores de sets', () => {
  for (const s of [[21, 19], [22, 20], [30, 29], [30, 28], [0, 21]]) assert.ok(r.validSet(s), s.join('-'));
  for (const s of [[21, 20], [23, 20], [31, 29], [30, 27], [20, 18]]) assert.ok(!r.validSet(s), s.join('-'));
  assert.ok(r.validSet([15, 13], 15) && r.validSet([21, 20], 15) && !r.validSet([15, 14], 15));
  // sets de 15 : la liste complète des scores possibles, et une explication pour tous les autres
  const possible = [...Array.from({ length: 14 }, (_, i) => `15-${i}`), '16-14', '17-15', '18-16', '19-17', '20-18', '21-19', '21-20'];
  for (let a = 0; a <= 32; a++) for (let b = 0; b <= 32; b++) {
    const good = possible.includes(`${Math.max(a, b)}-${Math.min(a, b)}`);
    assert.equal(r.validSet([a, b], 15), good, `${a}-${b}`);
    assert.equal(r.setError([a, b], 15) === '', good, `${a}-${b}`);
  }
  assert.match(r.setError([18, 3], 15), /18-16, ou 15-3/);
  assert.match(r.setError([15, 14], 15), /2 points d’écart/);
  for (const s of [[[15, 3]], [[15, 3], [3, 15]], [[15, 3], [15, 3], [15, 3]], [[15, 3], [15, 14]], [[15.5, 3], [15, 3]], [['15', 3], [15, 3]], [[15, -1], [15, 3]], 'x', null]) assert.equal(r.matchWinner(s, 15), null, JSON.stringify(s));
  assert.equal(r.matchWinner([[21, 3], [10, 21], [21, 5]]), 'A');
  assert.equal(r.matchWinner([[21, 3], [21, 5], [21, 5]]), null);
  assert.equal(r.matchWinner([[21, 3], [3, 21]]), null);
});

test('3e match identique en 7 jours : points divisés par deux', () => {
  const m = (id) => ({ id, disc: 'S', a: [1], b: [2], sets: [[21, 1], [21, 1]], winner: 'A', prob_a: 0.5, played_at: id * 1000 });
  assert.deepEqual(r.scoreMatches([m(1), m(2), m(3)]).map((x) => x.ptsA), [30, 30, 15]);
});

test('prénoms affichés', () => {
  const short = (...names) => [...r.shortNames(names).values()];
  assert.deepEqual(short('Zoé TEST', 'Marie Claire LE BIHAN', 'Inès Marchal', 'Jean-Luc DUPONT', 'Léo'), ['Zoé', 'Marie Claire', 'Inès', 'Jean-Luc', 'Léo']);
  assert.deepEqual(short('Thomas DUPONT', 'thomas Martin', 'Léa ROUX', 'Lea BLANC'), ['Thomas D.', 'thomas M.', 'Léa R.', 'Lea B.']);
  assert.deepEqual(short('Thomas DURAND', 'Thomas DAVID', 'Thomas DU'), ['Thomas Dur.', 'Thomas Da.', 'Thomas Du'], 'même initiale');
  assert.deepEqual(short('Thomas ROUX', 'Thomas ROUX', 'Thomas'), ['Thomas R.', 'Thomas']);
});

test('bonus : effets et réserve', () => {
  const day = Date.parse('2026-12-07'), W = 7 * 864e5; // un lundi
  let id = 0;
  const g = (winner, { p = 0.5, at = 0, boosts, a = [1], b = [2 + id] } = {}) => ({ id: ++id, disc: 'S', a, b, sets: [[15, 3], [15, 3]], winner, prob_a: p, boosts, played_at: day + at });
  const pts = (...x) => { const [m] = r.scoreMatches([g(...x)]); return [r.pointsOf(m, 1), r.pointsOf(m, m.b[0])]; };
  assert.deepEqual([pts('A'), pts('A', { boosts: { 1: 'feu' } }), pts('B', { boosts: { 1: 'feu' } })], [[30, 5], [60, 5], [5, 30]]);
  assert.deepEqual([pts('A', { boosts: { 1: 'quitte' } }), pts('B', { boosts: { 1: 'quitte' } })], [[90, 5], [0, 30]]);
  assert.deepEqual([pts('A', { p: 0.1, boosts: { 1: 'feu' } })[0], pts('A', { p: 0.1, boosts: { 1: 'quitte' } })[0]], [200, 200], 'plafond');
  assert.deepEqual([pts('B', { boosts: { 1: 'filet' } })[0], pts('B', { p: 0.1, boosts: { 1: 'filet' } })[0], pts('B', { p: 0.9, boosts: { 1: 'filet' } })[0], pts('A', { boosts: { 1: 'filet' } })[0]], [30, 30, 17, 30], 'jamais mieux que gagner');
  const same = r.scoreMatches([0, 1, 2].map((i) => g('A', { b: [2], at: i, boosts: i === 2 ? { 1: 'feu' } : undefined })));
  assert.deepEqual([same[2].halved, r.pointsOf(same[2], 1)], [true, 15], 'sans effet sur un match compté à moitié');
  assert.equal(r.playerStats(1, r.scoreMatches([g('A', { boosts: { 1: 'feu' } })])).points, 60);

  const stock = (...list) => r.boostStock(1, r.scoreMatches(list));
  assert.deepEqual(stock(g('A'), g('A', { at: W }), g('A', { at: 2 * W })), ['feu'], '3 semaines');
  assert.deepEqual(stock(g('A'), g('A', { at: 5 * W }), g('A', { at: 9 * W })), ['feu'], 'semaines sans match du club');
  assert.deepEqual(stock(g('A'), g('A', { at: W, a: [98], b: [99] }), g('A', { at: 2 * W }), g('A', { at: 3 * W })), [], 'série cassée');
  assert.deepEqual(stock(g('A', { p: 0.3 })), ['quitte']);
  assert.deepEqual(stock(g('B'), g('B'), g('B')), ['filet']);
  assert.deepEqual(stock(g('B'), g('B'), g('A'), g('B')), []);
  assert.deepEqual(stock(g('A', { p: 0.2 }), g('A', { p: 0.2 }), g('A', { p: 0.2 })), ['quitte', 'quitte'], 'deux au plus');
  assert.deepEqual(stock(g('A', { p: 0.2 }), g('B', { boosts: { 1: 'quitte' } })), [], 'consommé');
});

test('bonus : activation et match', async (t) => {
  const ffbad = { searchClubs: async (q) => [{ ffbad_id: '9', ffbad_code: q, name: 'Club ' + q, city: 'BREST', postcode: '29200' }], clubPlayers: async () => [] };
  const { server, db } = await createApp({ url: ':memory:', ffbad });
  await new Promise((ok) => server.listen(0, ok));
  t.after(() => server.close());
  const device = () => { let jar = ''; return async (method, path, body) => {
    const res = await fetch(`http://localhost:${server.address().port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: jar }, body: body && JSON.stringify(body) });
    jar = res.headers.get('set-cookie')?.split(';')[0] ?? jar;
    return { status: res.status, ...(await res.json()) };
  }; };
  const owner = device(), member = device();
  const { id } = await owner('POST', '/clubs', { ffbad_code: 'AAA29', password: 'motdepasse-test' }), at = `/clubs/${id}`;
  await owner('POST', at + '/season', { start: '01-01', end: '12-31' });
  await member('POST', '/join', { code: (await owner('GET', at)).code });
  const add = async (name) => Number((await db.execute({ sql: "INSERT INTO players(club_id,name,gender,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,?,'F',1000,1000,1000,1,1)", args: [id, name] })).lastInsertRowid);
  const [ana, bea, cam] = [await add('Ana A'), await add('Bea B'), await add('Cam C')];
  const day = (ago = 0) => new Date(Date.now() - ago * 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
  const play = async (b, sets = [[15, 3], [15, 3]], played_at = day()) => (await member('POST', at + '/matches', { again: true, me: ana, a: [ana], b: [b], sets, played_at })).id;
  const boosts = async (who = ana) => (await member('GET', at)).players.find((p) => p.id === who).boosts;
  const points = async (mid) => { const m = (await member('GET', `${at}/matches?period=all&id=${mid}`)).matches[0]; return [r.pointsOf(m, ana), m.boosts?.[ana]]; };
  const arm = async (kind, who = member) => (await who('POST', at + '/boost', { me: ana, kind })).status;
  const age = (min) => db.execute(`UPDATE boosts SET armed_at=armed_at-${min * 6e4} WHERE match_id IS NULL`);
  const loses = [[3, 15], [3, 15]];

  assert.deepEqual([await arm('filet'), (await device()('POST', at + '/boost', { me: ana, kind: 'feu' })).status, await boosts()], [400, 401, { stock: [], armed: null }]);
  const first = [await play(bea, loses), await play(cam, loses), await play(bea, loses)];
  assert.deepEqual([(await boosts()).stock, (await boosts(bea)).stock], [['filet'], []]);
  assert.deepEqual([await arm('feu'), await arm('filet')], [400, 200]);
  assert.equal((await boosts()).armed.kind, 'filet');
  const early = await play(cam, loses);
  assert.deepEqual([await points(early), !!(await boosts()).armed], [[5, undefined], true], 'activé depuis moins de 10 minutes');
  assert.deepEqual([await arm(''), (await boosts()).armed, await arm('filet')], [200, null, 200], 'annulé puis réactivé');
  await age(11);
  assert.equal(await arm(''), 403, 'verrouillé');
  const past = await play(await add('Eva E'), loses, day(2));
  assert.deepEqual(await points(past), [5, undefined], 'match joué avant l’activation');
  const dee = await add('Dee D'), used = await play(dee, loses);
  assert.deepEqual([await points(used), (await boosts()).armed], [[30, 'filet'], null]);
  assert.ok(!(await boosts()).stock.includes('filet') || (await boosts()).stock.length <= 2);
  // correction : le bonus suit le résultat ; il revient si le joueur quitte le match ou si le match est supprimé
  const fix = (a, b, sets) => member('PATCH', `${at}/matches/${used}`, { me: ana, a: [a], b: [b], sets, played_at: day() });
  await fix(ana, dee, [[15, 3], [15, 3]]);
  assert.deepEqual(await points(used), [30, 'filet'], 'victoire : 30 points, filet inutile');
  await fix(bea, dee, loses);
  assert.equal((await db.execute(`SELECT * FROM boosts WHERE match_id=${used}`)).rows.length, 0);
  assert.equal(await arm('filet'), 200);
  await age(11);
  assert.equal(await arm('', owner), 200, 'le créateur peut annuler');
  assert.equal(await arm('filet'), 200);
  await age(11);
  const again = await play(await add('Fay F'), loses);
  assert.deepEqual(await points(again), [30, 'filet']);
  assert.equal((await member('DELETE', `${at}/matches/${again}`)).status, 200);
  assert.ok((await boosts()).stock.includes('filet'));
  // hors saison
  await arm('filet');
  const [y, m] = [new Date().getUTCMonth(), new Date().getUTCDate()], iso = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(5, 10);
  if (y > 1 || m > 1) { // saison finie il y a 2 jours
    assert.equal((await owner('POST', at + '/season', { start: iso(-60), end: iso(-2) })).status, 200);
    assert.deepEqual([await boosts(), await arm('filet')], [{ stock: [], armed: null }, 400]);
  }
  assert.equal((await owner('DELETE', `${at}/players/${ana}`)).status, 200);
  assert.equal((await owner('DELETE', at, { password: 'motdepasse-test' })).status, 200, 'club supprimé avec ses bonus');
  assert.equal((await db.execute('SELECT * FROM boosts')).rows.length, 0);
  assert.equal(first.length, 3);
});

test('défis : quel match les relève', () => {
  const day = Date.parse('2026-12-07'), D = 864e5;
  const duel = { id: 1, from: 1, to: 2, pairs: false, at: 1000, day };
  const g = (id, a, b, { at = 2000, played = 0, winner = 'A' } = {}) => ({ id, disc: 'S', a, b, sets: [[15, 3], [15, 3]], winner, prob_a: 0.5, created_at: at, played_at: day + played * D });
  const met = (d, ...ms) => [...r.metDuels([d], ms)].map(([id]) => id);
  assert.deepEqual([met(duel, g(1, [1], [2])), met(duel, g(1, [2], [1]))], [[1], [1]], 'dans les deux sens');
  assert.deepEqual([met(duel, g(1, [1], [3])), met(duel, g(1, [1, 3], [2, 4])), met(duel, g(1, [1], [2], { at: 999 }))], [[], [], []], 'autre adversaire, autre format, déclaré avant');
  assert.deepEqual([met(duel, g(1, [1], [2], { played: -1 })), met(duel, g(1, [1], [2], { played: 14 })), met(duel, g(1, [1], [2], { played: 15 }))], [[], [1], []], 'délai');
  const two = { ...duel, pairs: true };
  assert.deepEqual([met(two, g(1, [1, 3], [4, 2])), met(two, g(1, [1, 2], [3, 4])), met(two, g(1, [1], [2]))], [[1], [], []], 'adversaires, pas partenaires');
  assert.deepEqual(met(duel, g(2, [1], [2], { at: 3000 }), g(1, [1], [2])), [1], 'le premier déclaré');
  const badges = (id, winner) => r.playerStats(id, r.scoreMatches([{ ...g(1, [1, 3], [2, 4], { winner }), duels: [two] }])).badges.filter((b) => ['defi', 'duel'].includes(b.id)).map((b) => b.id);
  assert.deepEqual([badges(1, 'A'), badges(2, 'A'), badges(3, 'A')], [['defi', 'duel'], ['defi'], []], 'pas les partenaires');
});

test('défis : lancer, répondre, jouer', async (t) => {
  const ffbad = { searchClubs: async (q) => [{ ffbad_id: '9', ffbad_code: q, name: 'Club ' + q, city: 'BREST', postcode: '29200' }], clubPlayers: async () => [] };
  const { server, db } = await createApp({ url: ':memory:', ffbad });
  await new Promise((ok) => server.listen(0, ok));
  t.after(() => server.close());
  const device = () => { let jar = ''; return async (method, path, body) => {
    const res = await fetch(`http://localhost:${server.address().port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: jar }, body: body && JSON.stringify(body) });
    jar = res.headers.get('set-cookie')?.split(';')[0] ?? jar;
    return { status: res.status, ...(await res.json()) };
  }; };
  const owner = device(), member = device();
  const { id } = await owner('POST', '/clubs', { ffbad_code: 'AAA29', password: 'motdepasse-test' }), at = `/clubs/${id}`;
  await member('POST', '/join', { code: (await owner('GET', at)).code });
  const [ana, bea, cam, dee, eva] = await Promise.all(['Ana A', 'Bea B', 'Cam C', 'Dee D', 'Eva E'].map(async (name) => Number((await db.execute({ sql: "INSERT INTO players(club_id,name,gender,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,?,'F',1000,1000,1000,1,1)", args: [id, name] })).lastInsertRowid)));
  const defy = async (me, to, more = {}, who = member) => (await who('POST', at + '/duels', { me, to, ...more })).status;
  const open = async () => (await member('GET', at)).duels;
  const play = async (a, b) => (await member('POST', at + '/matches', { again: true, me: a[0], a, b, sets: [[15, 3], [15, 3]], played_at: new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' }) })).id;
  const answer = async (d, me, a, mate) => (await member('POST', `${at}/duels/${d}`, { me, answer: a, mate })).status;

  assert.deepEqual([await defy(ana, bea, {}, device()), await defy(ana, ana), await defy(ana, 999), await defy(ana, bea, { pairs: true, mate: bea })], [401, 400, 400, 400]);
  assert.deepEqual([await defy(ana, bea), await defy(ana, bea), await defy(bea, ana), await defy(ana, bea, { pairs: true, mate: cam }), await defy(ana, dee)], [200, 400, 400, 200, 400], 'un par format entre deux joueurs, deux au plus');
  const [single, pair] = await open();
  assert.deepEqual([single.pairs, pair.pairs, pair.mate, pair.toMate, pair.answer], [false, true, cam, null, null]);
  assert.deepEqual([await answer(pair.id, ana, 'yes'), await answer(pair.id, bea, 'peut-être'), await answer(pair.id, bea, 'yes', cam), await answer(pair.id, bea, 'yes', dee)], [403, 400, 400, 200]);
  assert.deepEqual((await open()).map((d) => [d.answer, d.toMate]), [[null, null], ['yes', dee]]);

  // d'autres partenaires que prévu
  const mid = await play([ana, eva], [dee, bea]);
  assert.deepEqual((await open()).map((d) => d.id), [single.id]);
  const seen = (await member('GET', `${at}/matches?period=all&id=${mid}`)).matches[0];
  assert.deepEqual([seen.duels, 'created_at' in seen], [[{ id: pair.id, from: ana, to: bea }], false]);
  const badge = async (who, b) => (await member('GET', at)).players.find((p) => p.id === who).badges.find((x) => x.id === b)?.n;
  assert.deepEqual([await badge(ana, 'duel'), await badge(bea, 'defi'), await badge(bea, 'duel'), await badge(eva, 'defi')], [1, 1, undefined, undefined]);
  assert.equal((await member('DELETE', `${at}/matches/${mid}`)).status, 200);
  assert.equal((await open()).length, 2, 'match supprimé : le défi est de nouveau en cours');

  // refus, puis annulation
  assert.equal(await answer(single.id, bea, 'no'), 200);
  assert.equal(await defy(ana, bea), 200, 'un refus n’empêche pas de redemander');
  const again = (await open()).find((d) => !d.pairs);
  assert.deepEqual([(await open()).length, again.answer], [2, null]);
  assert.deepEqual([(await member('DELETE', `${at}/duels/${again.id}`, { me: bea })).status, (await member('DELETE', `${at}/duels/${again.id}`, { me: ana })).status, (await owner('DELETE', `${at}/duels/${pair.id}`, {})).status, (await open()).length], [403, 200, 200, 0]);

  // expiration, départ d'un joueur, suppression du club
  assert.deepEqual([await defy(ana, bea), await defy(cam, dee, { pairs: true, mate: eva })], [200, 200]);
  await db.execute(`UPDATE duels SET created_at=created_at-${15 * 864e5} WHERE from_id=${ana}`);
  assert.deepEqual((await open()).map((d) => d.from), [cam]);
  await owner('DELETE', `${at}/players/${eva}`);
  assert.equal((await open())[0].mate, null);
  await owner('DELETE', `${at}/players/${dee}`);
  assert.equal((await open()).length, 0);
  assert.equal((await owner('DELETE', at, { password: 'motdepasse-test' })).status, 200);
  assert.equal((await db.execute('SELECT * FROM duels')).rows.length, 0);
});

test('roi du terrain', () => {
  const day = Date.parse('2026-12-01'), D = 864e5;
  let id = 0;
  const g = (a, b, at = 0, cotes) => ({ id: ++id, disc: a.length > 1 ? 'D' : 'S', a, b, winner: 'A', sets: [[15, 3], [15, 3]], prob_a: 0.5, played_at: day + at * D, cotes });
  const run = (games, until = 0, here = () => true) => r.reigns(games, here, day + until * D).map((x) => [x.to, x.from, x.days, x.open]);
  assert.deepEqual(run([]), []);
  assert.deepEqual(run([g([1], [2]), g([3], [4], 1), g([1], [3], 2), g([3], [1], 5)], 7), [[1, null, 5, false], [3, 1, 2, true]], 'on ne la prend qu’au roi');
  const d = (list) => ({ s: [], d: list, m: [] });
  assert.deepEqual(run([g([1], [2]), g([3, 4], [1, 5], 1, d([1620, 940, 1580, 1000]))], 1).at(-1), [4, 1, 0, true], 'le moins bien coté');
  assert.deepEqual(run([g([1], [2]), g([1, 3], [4, 5], 1, d([1500, 900, 900, 900]))], 2), [[1, null, 2, true]], 'gagner en paire la garde');
  assert.deepEqual(run([g([3], [2]), g([1], [3], 2), g([3, 4], [1, 5], 3, d([1000, 1000, 1000, 1000]))], 3).at(-1), [4, 1, 0, true], 'à cote égale, portée le moins longtemps');
  assert.deepEqual([run([g([1], [2])], 7), run([g([1], [2])], 8)], [[[1, null, 7, true]], [[1, null, 7, false]]], 'délai');
  assert.deepEqual(run([g([1], [2]), g([3], [4], 7), g([3], [4], 8)], 9), [[1, null, 7, false], [3, null, 1, true]], 'couronne libre');
  assert.deepEqual(run([g([1], [2]), g([1], [2], 5), g([3], [4], 10)], 10), [[1, null, 10, true]], 'rejouer prolonge');
  assert.deepEqual(run([g([1], [2]), g([3], [1], 1), g([4], [5], 2)], 2, (x) => x !== 3), [[1, null, 1, false], [4, null, 0, true]], 'joueur parti');
  const [m] = r.scoreMatches([{ ...g([1], [2]), crown: { to: 1 } }]), badge = (p) => r.playerStats(p, [m]).badges.find((b) => b.id === 'couronne')?.level;
  assert.deepEqual([badge(1), badge(2)], [1, undefined]);
});

test('roi du terrain : dans le club', async (t) => {
  const ffbad = { searchClubs: async (q) => [{ ffbad_id: '9', ffbad_code: q, name: 'Club ' + q, city: 'BREST', postcode: '29200' }], clubPlayers: async () => [] };
  const { server, db } = await createApp({ url: ':memory:', ffbad });
  await new Promise((ok) => server.listen(0, ok));
  t.after(() => server.close());
  let jar = '';
  const call = async (method, path, body) => {
    const res = await fetch(`http://localhost:${server.address().port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: jar }, body: body && JSON.stringify(body) });
    jar = res.headers.get('set-cookie')?.split(';')[0] ?? jar;
    return { status: res.status, ...(await res.json()) };
  };
  const { id } = await call('POST', '/clubs', { ffbad_code: 'AAA29', password: 'motdepasse-test' }), at = `/clubs/${id}`, D = 864e5;
  const paris = (ago) => new Date(Date.parse(new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' })) - ago * D).toISOString().slice(0, 10);
  // saison ouverte il y a 60 jours, pour 300 jours : elle contient toujours les matchs ci-dessous
  const season = (start, end) => call('POST', at + '/season', { start: paris(start).slice(5), end: paris(end).slice(5) });
  assert.equal((await season(60, -200)).status, 200);
  const [ana, bea, cam] = await Promise.all(['Ana A', 'Bea B', 'Cam C'].map(async (name) => Number((await db.execute({ sql: "INSERT INTO players(club_id,name,gender,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,?,'F',1000,1000,1000,1,1)", args: [id, name] })).lastInsertRowid)));
  const play = async (a, b, ago) => (await call('POST', at + '/matches', { again: true, me: a, a: [a], b: [b], sets: [[15, 3], [15, 3]], played_at: paris(ago) })).id;
  const king = async () => { const k = (await call('GET', at)).king; return k && [k.id, k.days]; };
  assert.equal(await king(), null);
  await play(ana, bea, 5);
  const last = await play(cam, ana, 2);
  assert.deepEqual(await king(), [cam, 2]);
  const seen = (await call('GET', `${at}/matches?period=all&id=${last}`)).matches[0];
  assert.deepEqual([seen.crown.to, seen.crown.from], [cam, ana]);
  assert.deepEqual((({ id: who, days, open }) => [who, days, open])((await call('GET', at + '/stats?period=all')).reign), [ana, 3, false]);
  await call('DELETE', `${at}/players/${cam}`);
  assert.equal(await king(), null, 'le roi a quitté le club');
  await call('DELETE', `${at}/matches/${last}`);
  assert.deepEqual(await king(), [ana, 5], 'match supprimé : elle revient');
  assert.equal((await season(60, 1)).status, 200);
  assert.equal(await king(), null, 'saison terminée');
});

test('statistiques du club', () => {
  const day = Date.parse('2026-12-28'); // un lundi
  const g = (id, disc, a, b, sets, winner, prob_a, ago = 0, women = 0) => ({ id, disc, a, b, sets, winner, prob_a, women, played_at: day - ago * 864e5 });
  const s = r.clubStats([
    g(1, 'S', [1], [2], [[15, 13], [15, 13]], 'A', 0.5, 7), g(2, 'S', [2], [1], [[15, 3], [15, 3]], 'A', 0.2, 0, 1),
    g(3, 'D', [1, 2], [3, 4], [[15, 5], [5, 15], [15, 5]], 'A', 0.7), g(4, 'M', [3, 4], [2, 5], [[5, 15], [5, 15]], 'B', 0.6),
  ]);
  assert.deepEqual([s.total, s.discs, s.mixed, s.long, s.players, s.days], [4, { S: 2, D: 1, M: 1 }, 1, 1, 5, 2]);
  assert.deepEqual(s.weekdays, [4, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(s.top.slice(0, 2), [[2, 4], [1, 3]]);
  assert.deepEqual(s.rivals, [{ ids: [1, 2], n: 2, wins: [1, 1] }]);
  assert.deepEqual(s.partners, [{ ids: [3, 4], n: 2 }]);
  assert.deepEqual([s.upset.match.id, s.upset.chance, s.tight.id, s.busiest], [2, 0.2, 1, { day, n: 3 }]);
  const boosted = r.clubStats(r.scoreMatches([{ 1: 'feu', 2: 'filet' }, { 2: 'feu' }, undefined].map((boosts, i) => ({ ...g(i + 1, 'S', [1], [2], [[15, 3], [15, 3]], 'A', 0.5, 20 - 10 * i), boosts }))));
  assert.deepEqual([boosted.boosters, boosted.kinds, s.boosters], [[[2, 2], [1, 1]], { feu: 2, filet: 1 }, []]);
  const none = r.clubStats([]);
  assert.deepEqual([none.total, none.upset, none.tight, none.busiest, none.top], [0, null, null, null, []]);
});

test('parcours complet', async (t) => {
  let ffbadDown = false;
  const clubs = [['BAD29', 'BAD TEST'], ['JUM29', 'Club Jumeau'], ['ROB56', 'Club Robot'], ['AB13-29', 'Autre nom']].map(([ffbad_code, name]) => ({ ffbad_id: '9', ffbad_code, name, city: 'BREST', postcode: '29200' }));
  const ffbad = { searchClubs: async (q) => { if (ffbadDown) throw new Error('en panne (voulu)'); const hit = clubs.filter((c) => c.ffbad_code === q); return hit.length ? hit : [{ ffbad_id: '9', ffbad_code: 'TST29', name: 'CLUB FFBAD', city: 'QUIMPER', postcode: '29000' }]; } };
  const people = [{ ffbad_id: '70', licence: '07000070', name: 'Zoé TEST', gender: 'F', club: 'TST29', club_id: '9', category: 'Sen', series: ['D9', null, null] }, { ffbad_id: '71', licence: '07000071', name: 'Luc TEST', gender: 'H', club: 'TST29', club_id: '9', category: 'Jun2', series: ['D9', 'D9', 'D9'] }];
  let official = { date: new Date().toISOString().slice(0, 10), s: 1000, d: null, m: 900 };
  ffbad.searchPlayers = async (q) => people.filter((p) => p.licence === q || p.name.includes(q));
  ffbad.clubPlayers = async () => people;
  ffbad.ranking = async () => { if (ffbadDown) throw new Error('en panne (voulu)'); return official; };
  const { server, db } = await createApp({ url: ':memory:', ffbad, superPassword: 'super-mot-de-passe' });
  await new Promise((ok) => server.listen(0, ok));
  t.after(() => server.close());
  const device = () => {
    const jar = {};
    return async (method, path, body) => {
      const res = await fetch(`http://localhost:${server.address().port}/api${path}`, {
        method, headers: { 'Content-Type': 'application/json', Cookie: Object.entries(jar).map((e) => e.join('=')).join('; ') }, body: body && JSON.stringify(body),
      });
      const c = res.headers.get('set-cookie')?.split(';')[0].split('=');
      if (c) jar[c[0]] = c[1];
      return { status: res.status, ...(await res.json()) };
    };
  };
  const insert = async (clubId, name, gender, cote) => Number((await db.execute({ sql: 'INSERT INTO players(club_id,name,gender,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,?,?,?,?,?,?,?)', args: [clubId, name, gender, ...Array(3).fill(cote || 400), cote ? 1 : 0, cote ? Date.now() : 0] })).lastInsertRowid);
  const race = await Promise.all([device(), device()].map((d) => d('POST', '/clubs', { ffbad_code: 'JUM29', password: 'motdepasse-test' })));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409], 'créations simultanées');
  await insert(race.find((r) => r.id).id, 'Jo', 'H');

  const owner = device(), ana = device(), bob = device(), stranger = device();
  const form = { ffbad_code: 'BAD29', password: 'motdepasse-test' };
  const { id } = await owner('POST', '/clubs', form);
  assert.deepEqual((await owner('GET', `/clubs/${id}`)).players, [], 'le créateur choisit son nom ensuite');
  assert.equal((await stranger('POST', '/clubs', { ffbad_code: 'BAD29', password: 'court' })).status, 400);
  const lea = await insert(id, 'Léa', 'F', 1000);
  // ce club sert ensuite de club ancien, créé sans code FFBaD : on attend la fin du chargement de sa liste, puis on l'enlève
  for (let i = 0; i < 100 && !(await db.execute(`SELECT roster_at FROM clubs WHERE id=${id}`)).rows[0].roster_at; i++) await new Promise((ok) => setTimeout(ok, 10));
  await db.batch([`UPDATE clubs SET ffbad_code=NULL,ffbad_num=NULL,roster_at=NULL WHERE id=${id}`, `DELETE FROM roster WHERE club_id=${id}`], 'write');
  assert.equal((await stranger('POST', '/clubs', form)).club_id, id, 'doublon signalé');
  assert.equal((await stranger('POST', '/clubs', { ...form, ffbad_code: undefined, siren: '123456789', name: 'Club inventé', city: 'Brest', postcode: '29200' })).status, 400, 'pas de création à la main');
  assert.equal((await stranger('GET', '/search?q=bad')).results[0].club_id, id);
  assert.equal((await stranger('GET', `/clubs/${id}`)).players, undefined, 'noms cachés sans code');
  for (const who of [stranger, owner]) assert.equal((await who('POST', `/clubs/${id}/players`, { name: 'X Y', gender: 'F' })).status, 404, 'pas de joueur à la main');
  assert.equal((await stranger('POST', `/clubs/${id}/ffbad/players`, { ffbad_id: '70' })).status, 401);

  ffbadDown = true;
  const down = await stranger('GET', '/search?q=bad');
  assert.deepEqual([down.source, down.results.map((c) => c.club_id)], [null, [id]], 'MyFFBaD en panne : clubs déjà créés seulement');
  assert.equal((await stranger('POST', '/clubs', { ...form, ffbad_code: 'TST29' })).status, 502);
  ffbadDown = false;
  assert.equal((await stranger('POST', '/clubs', { ...form, ffbad_code: 'ZZZ99' })).status, 404, 'code inconnu');
  const hit = await stranger('GET', '/search?q=quimper');
  assert.deepEqual([hit.source, hit.results[0].ffbad_code, hit.results[0].club_id], ['ffbad', 'TST29', null]);
  const quimper = await device()('POST', '/clubs', { ffbad_code: 'TST29', password: 'motdepasse-test' });
  assert.equal(quimper.status, 200);
  assert.equal((await stranger('GET', '/search?q=quimper')).results[0].club_id, quimper.id);

  // joueurs et cotes depuis MyFFBaD
  const yann = device();
  const q2 = await yann('POST', '/clubs', { ffbad_code: 'ROB56', password: 'motdepasse-test' });
  q2.player_id = await insert(q2.id, 'Yann', 'H', 400);
  const at = `/clubs/${q2.id}`;
  assert.equal((await stranger('GET', at + '/ffbad/roster')).status, 401);
  // ancienne fiche sans licence : reliée toute seule, sans tenir compte des accents ni de l'ordre
  const typed = { id: await insert(q2.id, 'test zoe', 'F') };
  await yann('GET', at + '/ffbad/roster');
  const auto = (await yann('GET', at)).players.find((p) => p.id === typed.id);
  assert.deepEqual([auto.licence, auto.linked, auto.at_s], ['07000070', true, 0]);
  assert.equal((await yann('DELETE', `${at}/players/${typed.id}`)).status, 200);
  const listed = await yann('GET', at + '/ffbad/roster');
  assert.deepEqual([listed.players.map((p) => p.name), !!listed.at, 'licence' in listed.players[0]], [['Luc TEST', 'Zoé TEST'], true, false]);
  assert.equal((await yann('POST', at + '/ffbad/players', { ffbad_id: '99' })).status, 404, 'hors du club');
  const zoe = await yann('POST', at + '/ffbad/players', { ffbad_id: '70' });
  assert.equal((await yann('POST', at + '/ffbad/players', { ffbad_id: '70' })).id, zoe.id, 'pas de doublon');
  people[0].category = 'Cad1'; // déjà dans le club : elle y reste
  people.push({ ffbad_id: '72', licence: '07000072', name: 'Eva TEST', gender: 'F', club: 'TST29', series: [null, null, null] });
  assert.equal((await yann('GET', at + '/ffbad/roster')).players.length, 2, 'liste gardée');
  const guest = device();
  await guest('POST', '/join', { code: (await yann('GET', at)).code });
  assert.equal((await guest('POST', at + '/ffbad/sync')).status, 403);
  assert.ok(!(await stranger('GET', at)).players, 'rien sans le code');
  assert.equal((await yann('POST', at + '/ffbad/sync')).status, 200);
  assert.equal((await guest('GET', at + '/ffbad/roster')).players.length, 3, 'liste resynchronisée');
  const gone = people.splice(0);
  assert.equal((await yann('POST', at + '/ffbad/sync')).status, 404);
  assert.equal((await yann('GET', at + '/ffbad/roster')).players.length, 3, 'une réponse vide n’efface rien');
  people.push(...gone);
  let sheet = (await yann('GET', at)).players.find((p) => p.id === zoe.id);
  assert.deepEqual([sheet.name, sheet.cote_s, sheet.cote_d, sheet.cote_m, sheet.linked, sheet.licence], ['Zoé TEST', 1000, 900, 900, true, '07000070']);
  assert.deepEqual((await yann('GET', at + '/ffbad/roster')).players.map((p) => p.known), [false, false, true]);
  assert.equal((await yann('POST', at + '/ffbad/import', { ids: ['70', '71', '99'] })).added, 1);
  assert.deepEqual((await yann('GET', at + '/ffbad/roster')).players.map((p) => p.minor), [null, 'maybe', 'yes']);
  assert.equal((await yann('GET', at)).players.find((p) => p.id === zoe.id).minor, 'yes');
  assert.equal((await yann('GET', at)).ffbad_num, '9', 'numéro lu avec la liste');
  await db.execute('UPDATE roster SET category=NULL');
  assert.equal((await yann('GET', at + '/ffbad/roster')).players[2].minor, 'yes', 'ancienne liste relue');
  // un mineur ne peut être ajouté d'aucune façon, même par le créateur
  await db.execute("UPDATE roster SET category='Min2' WHERE ffbad_id='72'");
  assert.deepEqual((await yann('GET', at + '/ffbad/roster')).players.map((p) => p.name), ['Luc TEST', 'Eva TEST', 'Zoé TEST'], 'mineurs en fin de liste');
  const count = async () => (await yann('GET', at)).players.length, before72 = await count();
  assert.equal((await yann('POST', at + '/ffbad/players', { ffbad_id: '72' })).status, 403);
  assert.equal((await guest('POST', at + '/ffbad/players', { ffbad_id: '72' })).status, 403);
  assert.equal((await yann('POST', at + '/ffbad/import', { ids: ['72'] })).added, 0);
  assert.equal(await count(), before72);
  assert.equal((await yann('POST', at + '/ffbad/players', { ffbad_id: '70' })).id, zoe.id, 'fiche existante gardée');
  const luc = (await yann('GET', at)).players.find((p) => p.name === 'Luc TEST');
  assert.equal(luc.at_s, 0, 'cotes pas encore lues');
  const game = { me: q2.player_id, disc: 'S', a: [q2.player_id], b: [luc.id], sets: [[15, 1], [15, 1]], played_at: new Date().toISOString().slice(0, 10) };
  assert.equal((await yann('POST', at + '/matches', game)).status, 400, 'cote inconnue');
  ffbadDown = true;
  assert.equal((await yann('POST', `${at}/ffbad/refresh/${luc.id}`)).status, 502);
  ffbadDown = false;
  official = { ...official, s: 1234 };
  assert.equal((await yann('POST', `${at}/ffbad/refresh/${luc.id}`)).cote_s, 1234);
  assert.equal((await yann('POST', at + '/matches', game)).status, 200);

  const { code } = await owner('GET', `/clubs/${id}`);
  assert.equal((await ana('POST', '/join', { code: 'ZZZZZZZZ' })).status, 404);
  assert.equal((await ana('POST', '/join', { code: code.slice(0, 4).toLowerCase() + '-' + code.slice(4) })).id, id);
  await bob('POST', '/join', { code });
  const anaId = await insert(id, 'Ana', 'F');
  assert.deepEqual((({ cote_s, at_s }) => [cote_s, at_s])((await ana('GET', `/clubs/${id}`)).players.find((p) => p.id === anaId)), [400, 0], 'cotes inconnues');
  assert.equal((await owner('POST', `/clubs/${id}/import`, { players: [] })).status, 404, 'import CSV retiré');
  assert.equal((await owner('PATCH', `/clubs/${id}/players/${anaId}`, { gender: 'F', cote_s: 1500 })).status, 200);
  const maxId = await insert(id, 'Max', 'H');
  assert.equal((await owner('PATCH', `/clubs/${id}/players/${maxId}`, { gender: 'H' })).status, 200);

  const max = (await ana('GET', `/clubs/${id}`)).players;
  assert.equal(max.find((p) => p.name === 'ana' || p.name === 'Ana').cote_d, 1500, 'cote vide : la plus basse connue');
  assert.equal(max.find((p) => p.name === 'Max').cote_s, 400);

  const match = { me: anaId, disc: 'S', a: [lea], b: [anaId], sets: [[15, 10], [15, 12]], played_at: new Date().toISOString().slice(0, 10) };
  const { id: mid } = await ana('POST', `/clubs/${id}/matches`, match);
  assert.equal((await bob('DELETE', `/clubs/${id}/matches/${mid}`)).status, 403, 'autre appareil');
  // saison sur toute l'année : le test donne le même résultat en été
  assert.equal((await ana('POST', `/clubs/${id}/season`, { start: '01-01', end: '12-31' })).status, 403);
  for (const [start, end] of [['02-29', '06-30'], ['09-31', '06-30'], ['9-1', '06-30'], ['09-01', '09-10'], ['09-01', '']]) assert.equal((await owner('POST', `/clubs/${id}/season`, { start, end })).status, 400, start + ' ' + end);
  assert.deepEqual((({ start, end }) => [start, end])((await owner('GET', `/clubs/${id}`)).season), ['09-01', '06-30'], 'par défaut');
  assert.equal((await owner('POST', `/clubs/${id}/season`, { start: '01-01', end: '12-31' })).status, 200);
  const feed = (who, q = 'period=all') => who('GET', `/clubs/${id}/matches?${q}`);
  let view = await bob('GET', `/clubs/${id}?period=season`);
  assert.equal((await feed(bob)).matches[0].session, undefined, 'session jamais exposée');
  assert.equal((await feed(stranger)).status, 401);
  assert.ok(view.players.find((p) => p.id === lea).badges.some((b) => b.id === 'geant' && b.level === 1));
  assert.ok(view.players.find((p) => p.id === lea).stats.points > 40);
  const seasonOf = async (q) => (({ stats, season }) => [stats.points, season])((await bob('GET', `/clubs/${id}?${q}`)).players.find((p) => p.id === lea));
  const [total, title] = await seasonOf('period=season');
  assert.equal(title, total);
  assert.deepEqual(await seasonOf('period=season&disc=M'), [0, total], 'titre indépendant du filtre');
  assert.equal((await ana('PATCH', `/clubs/${id}/matches/${mid}`, { ...match, sets: [[10, 15], [12, 15]] })).status, 200);
  // sets de 15 seulement, sauf pour corriger un ancien match en 21
  assert.equal((await ana('POST', `/clubs/${id}/matches`, { ...match, target: 21, sets: [[21, 10], [21, 12]] })).status, 400);
  await db.execute(`UPDATE matches SET target=21 WHERE id=${mid}`);
  assert.equal((await ana('PATCH', `/clubs/${id}/matches/${mid}`, { ...match, sets: [[10, 21], [12, 21]] })).status, 200, 'ancien format gardé');
  assert.equal((await feed(bob)).matches[0].winner, 'B');
  assert.equal((await ana('POST', `/clubs/${id}/matches`, { ...match, disc: 'M', a: [lea, anaId], b: [anaId, lea] })).status, 400);

  // discipline trouvée par le serveur, même si l'appareil en annonce une autre
  await db.execute(`INSERT INTO players(id,club_id,name,gender,cote_s,cote_d,cote_m,verified,cote_at) VALUES ${[[901, 'F'], [902, 'F'], [903, 'H'], [904, 'H'], [905, 'H'], [906, 'H']].map(([p, g]) => `(${p},${id},'T${p}','${g}',900,1000,600,1,5)`)}`);
  const kindOf = async (a, b, who = owner) => {
    const { id: made, status } = await who('POST', `/clubs/${id}/matches`, { ...match, disc: 'S', a, b });
    if (!made) return status;
    const [m] = (await feed(bob, `id=${made}`)).matches;
    return { made, disc: m.disc, prob: m.prob_a };
  };
  const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-12, `${x} ${y}`);
  const inter = await kindOf([903, 904], [901, 902]);
  assert.equal(inter.disc, 'M');
  near(inter.prob, r.winProbability(800, 600)); // cotes égales : deux femmes en face valent 200 points
  assert.deepEqual([(await feed(bob, 'period=all&disc=M')).total, (await feed(bob)).counts], [1, { S: 1, D: 0, M: 1 }]);
  const others = [await kindOf([903, 901], [904, 902]), await kindOf([904, 905], [903, 901]), await kindOf([903], [901]), await kindOf([904, 905], [903, 906])];
  assert.deepEqual(others.map((x) => x.disc), ['M', 'M', 'S', 'D']);
  near(others[2].prob, r.winProbability(1000, 900)); // simple entre un homme et une femme de même cote
  // un score corrigé garde le bonus ; de nouveaux joueurs le recalculent
  assert.equal((await owner('PATCH', `/clubs/${id}/matches/${inter.made}`, { ...match, a: [903, 904], b: [901, 902], sets: [[15, 3], [15, 3]] })).status, 200);
  near((await feed(bob, `id=${inter.made}`)).matches[0].prob_a, inter.prob);
  assert.equal((await owner('PATCH', `/clubs/${id}/matches/${inter.made}`, { ...match, a: [903, 901], b: [902, 904] })).status, 200);
  assert.equal((await feed(bob, `id=${inter.made}`)).matches[0].prob_a, 0.5);
  assert.equal(await kindOf([903, 904], [901]), 400);
  for (const [a, b] of [[[903, 903], [901, 902]], [[903, 904], [901, 901]], [[903, 904], [904, 901]], [[903], [903]], [[903, '903'], [901, 902]]]) assert.equal(await kindOf(a, b), 400, `joueur en double : ${a} contre ${b}`);
  assert.equal(await kindOf([903], [901, 902]), 400);
  for (const x of [inter, ...others]) assert.equal((await owner('DELETE', `/clubs/${id}/matches/${x.made}`)).status, 200);
  await db.execute('DELETE FROM players WHERE id>900');

  // cotes vérifiées pendant la déclaration
  const before = (await bob('GET', `/clubs/${id}`)).players;
  assert.equal((await bob('POST', `/clubs/${id}/matches`, { ...match, cotes: { [lea]: 1500 } })).status, 403, 'cote : créateur seulement');
  assert.equal((await ana('PATCH', `/clubs/${id}/matches/${mid}`, { ...match, sets: [[10, 21], [12, 21]], cotes: { [lea]: 1500 } })).status, 403);
  assert.equal((await bob('PATCH', `/clubs/${id}/players/${anaId}`, { gender: 'F', cote_s: 3000 })).status, 403);
  assert.deepEqual((await bob('GET', `/clubs/${id}`)).players, before, 'rien changé');
  const { id: m2 } = await owner('POST', `/clubs/${id}/matches`, { ...match, cotes: { [lea]: 1500, [anaId]: before.find((p) => p.id === anaId).cote_s } });
  view = await bob('GET', `/clubs/${id}`);
  const now = (pid) => view.players.find((p) => p.id === pid);
  assert.equal(now(lea).cote_s, 1500);
  assert.equal(now(lea).verified, true, 'fixée par le créateur');
  assert.equal(now(anaId).verified, true, 'confirmée sans changement');
  assert.ok(now(lea).at_s > now(lea).at_d, 'seule la discipline jouée est datée');
  assert.equal((await feed(bob)).matches.find((m) => m.id === m2).prob_a, 0.5);
  assert.equal((await owner('POST', `/clubs/${id}/matches`, { ...match, cotes: { [lea]: 99999 } })).status, 400);
  assert.equal((await feed(bob)).matches.length, 2, 'cote invalide : rien enregistré');
  await owner('PATCH', `/clubs/${id}/matches/${m2}`, { ...match, cotes: { [lea]: 1400 } });
  assert.ok((await feed(bob)).matches.find((m) => m.id === m2).prob_a < 0.5, 'recalcul à la correction');
  await owner('DELETE', `/clubs/${id}/matches/${m2}`);

  // chaque match garde les cotes de ses joueurs : on peut tout recalculer
  const kept = (await db.execute('SELECT * FROM matches ORDER BY id')).rows;
  assert.ok(kept.length >= 2);
  for (const m of kept) {
    const c = JSON.parse(m.cotes)[m.disc.toLowerCase()], half = c.length / 2;
    assert.ok(Math.abs(r.winProbability(r.pairCote(c.slice(0, half)), r.pairCote(c.slice(half))) - m.prob_a) < 1e-9);
  }
  // match d'avant : cotes retrouvées si elles n'ont pas changé, laissées vides sinon
  const last = kept.at(-1);
  await db.execute(`UPDATE matches SET cotes=NULL WHERE id=${last.id}`);
  await db.execute(`UPDATE players SET at_s=1,at_d=1,at_m=1 WHERE id IN (${last.a1},${last.b1})`);
  await db.execute(`UPDATE players SET cote_s=cote_s+7 WHERE id=${last.a1}`);
  const again = async () => { await createApp({ client: db, ffbad }); return (await db.execute(`SELECT cotes FROM matches WHERE id=${last.id}`)).rows[0].cotes; };
  assert.equal(await again(), null, 'cote changée depuis : inconnue');
  const [ca, cb] = JSON.parse(last.cotes).s;
  await db.execute(`UPDATE players SET cote_s=${ca} WHERE id=${last.a1}`);
  await db.execute(`UPDATE players SET cote_s=${cb} WHERE id=${last.b1}`);
  const [found, stored] = [JSON.parse(await again())?.s, JSON.parse(last.cotes).s];
  assert.deepEqual(found, stored, 'cotes retrouvées');

  // code FFBaD du club
  assert.equal((await ana('PATCH', `/clubs/${id}`, { ffbad_code: 'AB13' })).status, 403);
  assert.equal((await owner('PATCH', `/clubs/${id}`, { ffbad_code: 'FAUX99' })).status, 404, 'code inconnu de MyFFBaD');
  assert.equal((await owner('PATCH', `/clubs/${id}`, { ffbad_code: '' })).status, 400);
  assert.equal((await owner('PATCH', `/clubs/${id}`, { ffbad_code: 'ab13-29' })).status, 200, 'complété une fois');
  for (const ffbad_code of ['ROB56', 'TST29', '']) assert.equal((await owner('PATCH', `/clubs/${id}`, { ffbad_code })).status, 403, 'définitif');
  assert.equal((await owner('GET', `/clubs/${id}`)).ffbad_code, 'AB13-29');
  const twin = await stranger('POST', '/clubs', { ...form, ffbad_code: 'AB13-29' });
  assert.deepEqual([twin.status, twin.club_id], [409, id], 'même code : même club');

  // la licence ne se saisit pas
  await owner('PATCH', `/clubs/${id}/players/${anaId}`, { gender: 'F', cote_s: 1500, licence: '01234567' });
  assert.equal((await db.execute(`SELECT licence FROM players WHERE id=${anaId}`)).rows[0].licence, null, 'licence envoyée : ignorée');

  await stranger('POST', `/clubs/${id}/contact`, { name: 'Zoé', contact: 'zoe@example.org', message: 'Le code ?' });
  assert.equal((await ana('GET', `/clubs/${id}`)).messages.length, 0);
  assert.equal((await owner('GET', `/clubs/${id}`)).messages.length, 1);
  assert.equal((await ana('POST', `/clubs/${id}/admin`, { password: 'faux' })).status, 401);

  await owner('POST', `/clubs/${id}/code`);
  assert.equal((await ana('GET', `/clubs/${id}`)).member, false, 'ancien accès coupé');
  assert.equal((await owner('GET', `/clubs/${id}`)).admin, true);
  // des centaines de matchs : par pages, sans trou ni doublon, même si un match est déclaré entre deux pages
  const add = (disc, day) => db.execute({ sql: "INSERT INTO matches(club_id,disc,a1,a2,b1,b2,sets,target,winner,prob_a,played_at,author,session,created_at) SELECT club_id,?,a1,a2,b1,b2,sets,target,winner,prob_a,?,'Léa','lot',0 FROM matches WHERE id=?", args: [disc, day, mid] });
  const base = Date.UTC(2020, 0, 1), had = (await feed(owner)).total;
  for (let i = 0; i < 130; i++) await add('SDM'[i % 3], base + Math.floor(i / 7) * 864e5);
  const seen = [];
  let page = await feed(owner);
  assert.deepEqual([page.total, page.counts.D, page.matches.length, page.more], [had + 130, 43, 20, true]);
  for (;;) {
    seen.push(...page.matches);
    if (seen.length === 40) await add('S', Date.now()); // nouveau match en tête pendant la lecture
    if (!page.more) break;
    page = await feed(owner, `period=all&after=${seen.at(-1).played_at}.${seen.at(-1).id}`);
  }
  assert.deepEqual([seen.length, new Set(seen.map((m) => m.id)).size], [had + 130, had + 130]);
  assert.ok(seen.every((m, i) => !i || seen[i - 1].played_at >= m.played_at), 'du plus récent au plus ancien');
  assert.deepEqual((({ total: n, counts }) => [n, counts.M])(await feed(owner, 'period=all&disc=D')), [43, 43]);
  assert.ok((await feed(owner, 'period=season')).total < 10, 'période');
  assert.equal((await feed(owner, `period=all&player=${maxId}`)).total, 0, 'matchs d’un joueur');
  const oldest = seen.at(-1).id;
  assert.deepEqual((await feed(owner, `id=${oldest}`)).matches.map((m) => [m.id, m.canEdit]), [[oldest, true]], 'un ancien match reste accessible');
  await db.execute("DELETE FROM matches WHERE session='lot'");
  // un match hors saison reste visible, sans compter pour la saison ni le titre
  const past = new Date(Date.now() - 40 * 864e5), md = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(5, 10).replace('02-29', '02-28');
  await add('S', Date.parse(past.toISOString().slice(0, 10)));
  await owner('POST', `/clubs/${id}/season`, { start: md(-35), end: md(100) });
  const [inside, everything] = [await feed(owner, 'period=season'), await feed(owner)];
  assert.equal(everything.total, inside.total + 1);
  assert.deepEqual([everything.matches.at(-1).off, everything.matches[0].off], [true, false]);
  const lead = (await owner('GET', `/clubs/${id}?period=all`)).players.find((p) => p.id === anaId);
  assert.ok(lead.season < lead.stats.points, 'titre sans le match hors saison');
  // médailles : saison finie seulement, matchs hors saison ignorés
  const medals = async () => Object.fromEntries((await owner('GET', `/clubs/${id}`)).players.filter((p) => p.medals.length).map((p) => [p.id, p.medals.map((x) => x.place)]));
  const lastYear = Date.parse(new Date(Date.now() - 200 * 864e5).toISOString().slice(0, 10));
  const duel = (a, b, day) => db.execute({ sql: "INSERT INTO matches(club_id,disc,a1,b1,sets,target,winner,prob_a,played_at,author,session,created_at) VALUES(?,'S',?,?,'[[15,1],[15,1]]',15,'A',0.5,?,'Léa','lot',0)", args: [id, a, b, day] });
  await owner('POST', `/clubs/${id}/season`, { start: md(-230), end: md(-150) });
  assert.deepEqual(await medals(), {});
  await duel(lea, anaId, lastYear); await duel(lea, maxId, lastYear); await duel(anaId, maxId, lastYear);
  assert.deepEqual(await medals(), { [lea]: [1], [anaId]: [2], [maxId]: [3] });
  assert.equal((await owner('GET', `/clubs/${id}`)).players.find((p) => p.id === lea).medals[0].points, 60);
  await owner('POST', `/clubs/${id}/season`, { start: md(-230), end: md(30) });
  assert.deepEqual(await medals(), {}, 'saison en cours : pas encore de médaille');
  await db.execute("DELETE FROM matches WHERE session='lot'");

  // réactions : une par joueur, modifiable, annulable
  await ana('POST', '/join', { code: (await owner('GET', `/clubs/${id}`)).code });
  const react = (who, me, kind, match = mid) => who('POST', `/clubs/${id}/matches/${match}/reaction`, { me, kind });
  assert.deepEqual((await react(ana, anaId, 'feu')).reactions, [[anaId, 'feu']]);
  assert.deepEqual((await react(owner, lea, 'rire')).reactions, [[anaId, 'feu'], [lea, 'rire']]);
  assert.equal((await react(ana, anaId, 'choc')).reactions.length, 2, 'remplacée');
  assert.deepEqual((await feed(owner)).matches.find((m) => m.id === mid).reactions.sort(), [[anaId, 'choc'], [lea, 'rire']].sort());
  assert.deepEqual((await react(ana, anaId, '')).reactions, [[lea, 'rire']], 'annulée');
  assert.deepEqual([(await react(stranger, lea, 'feu')).status, (await react(ana, anaId, '<b>')).status, (await react(ana, 99999, 'feu')).status, (await react(ana, anaId, 'feu', 99999)).status], [401, 400, 400, 404]);
  const figures = await ana('GET', `/clubs/${id}/stats?period=all`), listed2 = (await ana('GET', `/clubs/${id}/matches?period=all`)).total;
  assert.deepEqual([figures.status, figures.total, (await stranger('GET', `/clubs/${id}/stats`)).status], [200, listed2, 401]);
  assert.ok(listed2 > 0 && Object.values(figures.calendar.days).length > 0);
  assert.ok(!JSON.stringify(figures).includes('session'), 'aucune donnée de connexion');
  assert.equal((await owner('DELETE', `/clubs/${id}/matches/${mid}`)).status, 200);
  assert.equal((await db.execute('SELECT * FROM reactions')).rows.length, 0, 'effacées avec le match');

  const other = race.find((r) => r.id).id;
  const { code: fresh } = await owner('GET', `/clubs/${id}`);
  await ana('POST', '/join', { code: fresh });
  await react(ana, anaId, 'feu', (await ana('POST', `/clubs/${id}/matches`, match)).id);
  assert.equal((await ana('DELETE', `/clubs/${id}`, { password: 'motdepasse-test' })).status, 403, 'membre');
  assert.equal((await owner('DELETE', `/clubs/${id}`, { password: 'faux' })).status, 401);
  assert.equal((await owner('GET', `/clubs/${id}`)).count, 3, 'rien effacé');
  assert.equal((await owner('DELETE', `/clubs/${id}`, { password: 'motdepasse-test' })).status, 200);
  for (const t of ['reactions', 'matches', 'messages', 'sessions', 'players']) assert.equal((await db.execute(`SELECT * FROM ${t} WHERE club_id=${id}`)).rows.length, 0, t);
  assert.equal((await ana('GET', `/clubs/${id}`)).status, 404);
  assert.equal((await stranger('GET', `/clubs/${other}`)).count, 1, 'autre club intact');
});

test('une base existante reçoit les nouvelles colonnes sans perdre ses joueurs', async () => {
  const client = createClient({ url: ':memory:' });
  await client.executeMultiple(`CREATE TABLE players(id INTEGER PRIMARY KEY, club_id INTEGER, name TEXT, gender TEXT, licence TEXT, cote_s INTEGER, cote_d INTEGER, cote_m INTEGER, verified INTEGER, active INTEGER, cote_at INTEGER);
    INSERT INTO players VALUES(1,1,'Ana','F',NULL,1000,1000,1000,1,1,5);`);
  for (let i = 0; i < 2; i++) {
    await createApp({ client });
    const [row] = (await client.execute('SELECT * FROM players')).rows;
    assert.equal(row.name, 'Ana');
    assert.equal(row.at_s, null);
  }
});

test('anciens doubles entre paires différentes : passés en mixte avec le bonus', async () => {
  const client = createClient({ url: ':memory:' });
  await createApp({ client });
  await client.executeMultiple(`DELETE FROM meta; ALTER TABLE matches DROP COLUMN women; ALTER TABLE matches ADD COLUMN inter INTEGER;
    INSERT INTO clubs(id,name,city,postcode,key,code,admin_pass,created_at) VALUES(1,'C','V','1','k','c','p',0);
    INSERT INTO players(id,club_id,name,gender,cote_s,cote_d,cote_m,cote_at) VALUES(1,1,'a','H',1,1,1,1),(2,1,'b','H',1,1,1,1),(3,1,'c','F',1,1,1,1),(4,1,'d','F',1,1,1,1),(5,1,'e','H',1,1,1,1),(6,1,'f','H',1,1,1,1);
    INSERT INTO matches(id,club_id,disc,a1,a2,b1,b2,sets,target,winner,prob_a,author,session,played_at,created_at) VALUES
      (1,1,'D',1,2,3,4,'[]',15,'A',0.3,'a','s',0,0),(2,1,'D',1,2,5,6,'[]',15,'A',0.3,'a','s',0,0),(3,1,'S',1,NULL,3,NULL,'[]',15,'A',0.3,'a','s',0,0),(4,1,'M',1,3,4,2,'[]',15,'A',0.3,'a','s',0,0),(5,1,'D',1,3,5,6,'[]',15,'A',0.3,'a','s',0,0);`);
  await client.execute(`UPDATE matches SET inter=1,cotes='{"s":[1,1,1,1],"d":[1,1,1,1],"m":[1000,1000,1100,1100]}' WHERE id=1`);
  await client.execute(`UPDATE matches SET inter=1,cotes='{"s":[1,1,1,1],"d":[1,1,1,1],"m":[1000,null,1100,1100]}' WHERE id=5`);
  for (let i = 0; i < 2; i++) {
    await createApp({ client });
    assert.deepEqual((await client.execute('SELECT disc,women,prob_a FROM matches ORDER BY id')).rows.map((x) => [x.disc, x.women, x.prob_a]),
      [['M', -2, r.winProbability(1000, 1100)], ['D', 0, 0.3], ['S', -1, 0.3], ['M', 0, 0.3], ['M', 0, 0.3]], 'cote de mixte manquante : points gardés');
  }
});

test('lecture du format MyFFBaD', () => {
  assert.deepEqual(['MBad', 'Pou2', 'Ben1', 'Min1', 'Cad2', 'Jun1', 'Sen', 'Vet3', ''].map(minorOf), ['yes', 'yes', 'yes', 'yes', 'yes', 'maybe', null, null, null]);
  assert.deepEqual(readArray('x"results":[{"a":"]\\"["},{"b":[1]}],"y":1', 'results'), [{ a: ']"[' }, { b: [1] }]);
  assert.equal(readArray('rien', 'results'), null);
  const line = JSON.stringify({ RankingDate: '2026-12-24', SimpleRate: '1009.00', DoubleRate: null, MixteRate: '99999' });
  assert.deepEqual(toRanking('0:{}\n1:' + line + '\n'), { date: '2026-12-24', s: 1009, d: null, m: null });
  assert.equal(toRanking('0:{}\n1:null\n'), null);
});

test('badges', () => {
  const DAY = 864e5, monday = Date.UTC(2026, 8, 7);
  let id = 0;
  const play = (o) => ({ id: ++id, disc: 'S', a: [1], b: [2], sets: [[15, 10], [15, 10]], winner: 'A', prob_a: 0.5, target: 15, played_at: monday, ...o });
  const lose = (o) => play({ winner: 'B', sets: [[10, 15], [10, 15]], ...o });
  const badges = (list, who = 1) => Object.fromEntries(r.playerStats(who, r.scoreMatches(list)).badges.map((b) => [b.id, b]));
  const has = (list, badge, who) => !!badges(list, who)[badge]?.level;
  const times = (n, f) => Array.from({ length: n }, (_, i) => f(i));

  // paliers
  const mates = (n) => times(n, (i) => play({ disc: 'D', a: [1, 10 + i], b: [2, 3] }));
  assert.deepEqual([4, 5, 9, 10, 15, 20].map((n) => badges(mates(n)).papillon.level), [0, 1, 1, 2, 3, 4]);
  assert.equal(badges(mates(4)).papillon.n, 4, 'avancement');
  assert.deepEqual([has(mates(4), 'rois'), has(mates(5), 'rois')], [false, true]);
  assert.ok(!has(times(5, (i) => lose({ disc: 'D', a: [1, 10 + i], b: [2, 3] })), 'rois'), 'il faut gagner');
  assert.deepEqual(['tour', 'chasseur'].map((b) => badges(times(5, (i) => lose({ b: [10 + i] })))[b]?.level), [1, undefined]);
  assert.equal(badges(times(10, (i) => play({ b: [10 + i] }))).chasseur.level, 2);
  assert.deepEqual([1, 5].map((n) => badges(times(n, () => play({ prob_a: 0.3 }))).geant.level), [1, 2]);
  assert.equal(badges(times(50, () => play())).marathon.level, 2);

  // séries : par discipline, sans être coupées par une autre
  const mixed = [play(), play(), lose({ disc: 'D', a: [1, 4], b: [2, 3] }), play()];
  assert.deepEqual([has(mixed, 'serieS'), has(mixed, 'feu'), has(mixed, 'serieD')], [true, false, false]);
  assert.equal(badges([play(), play(), lose(), play()]).serieS.level, 0);

  // semaines : du lundi au dimanche ; une semaine sans match du club ne coupe pas la série
  const at = (d, o) => play({ played_at: monday + d * DAY, ...o });
  assert.equal(badges([at(0), at(13), at(14)]).fidele.n, 3);
  assert.equal(badges([at(0), at(6)]).fidele.n, 1, 'même semaine');
  assert.equal(badges([at(0), at(7), at(28)]).fidele.n, 3, 'club fermé');
  assert.equal(badges([at(0), at(7), at(14, { a: [8], b: [9] }), at(21)]).fidele.n, 2, 'le club a joué sans lui');
  assert.deepEqual((({ fidele, machine }) => [fidele.n, machine.n])(badges([at(0), at(7, { winner: 'B', sets: [[1, 15], [1, 15]] }), at(14)])), [3, 1]);

  // à décrocher une fois
  assert.deepEqual([has([lose(), play()], 'revanche'), has([lose(), play({ b: [3] })], 'revanche'), has([lose(), play(), play()], 'bete')], [true, false, false]);
  assert.deepEqual([2, 3].map((n) => has([...times(n, () => lose()), play()], 'bete')), [false, true]);
  assert.deepEqual([has(times(3, () => play()), 'gloire'), has([at(0), at(0), at(1)], 'gloire')], [true, false]);
  const three = (d) => [at(0), at(0, { disc: 'D', a: [1, 4], b: [2, 3] }), at(d, { disc: 'M', a: [1, 4], b: [2, 3] })];
  assert.deepEqual([has(three(0), 'triathlon'), has(three(1), 'triathlon')], [true, false]);
  const long = play({ sets: [[21, 20], [10, 15], [21, 20]] });
  assert.deepEqual([has([long], 'bout'), has([long], 'bout', 2), has([long], 'presque', 2), has([long], 'presque')], [true, false, true, false]);
  assert.ok(!has([play({ sets: [[21, 19], [15, 1]] })], 'bout'));
  assert.deepEqual([has([play({ sets: [[15, 0], [15, 9]] })], 'roue'), has([play({ sets: [[15, 1], [15, 9]] })], 'roue')], [true, false]);
  const lift = (d) => [play({ disc: 'D', a: [4, 1], b: [2, 3], cotes: { s: [1, 1, 1, 1], d: d, m: [1, 1, 1, 1] } })];
  assert.deepEqual([has(lift([900, 1200, 1, 1]), 'ascenseur'), has(lift([900, 1200, 1, 1]), 'ascenseur', 4), has(lift([901, 1200, 1, 1]), 'ascenseur'), has([play({ disc: 'D', a: [1, 4], b: [2, 3] })], 'ascenseur')], [true, false, false, false]);
  assert.deepEqual([has(times(5, () => lose()), 'coeur'), has(times(6, () => lose()), 'coeur')], [false, true]);
  assert.equal(new Set(r.BADGES.map((b) => b.id)).size, 31);
});

test('super admin et mot de passe perdu', async (t) => {
  const ffbad = { searchClubs: async (q) => [{ ffbad_id: '9', ffbad_code: q, name: 'Club ' + q, city: 'BREST', postcode: '29200' }], clubPlayers: async () => [] };
  const start = async (superPassword) => {
    const { server, db } = await createApp({ url: ':memory:', ffbad, superPassword });
    await new Promise((ok) => server.listen(0, ok));
    t.after(() => server.close());
    return { db, device: () => {
      const jar = {};
      return async (method, path, body) => {
        const res = await fetch(`http://localhost:${server.address().port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: Object.entries(jar).map((e) => e.join('=')).join('; ') }, body: body && JSON.stringify(body) });
        const raw = res.headers.get('set-cookie'), c = raw?.split(';')[0].split('=');
        if (c) jar[c[0]] = c[1];
        return { status: res.status, raw, ...(await res.json()) };
      };
    } };
  };
  const off = (await start('trop-court')).device();
  assert.equal((await off('POST', '/super/login', { password: 'trop-court' })).status, 503, 'mot de passe trop court : fonction coupée');

  const { db, device } = await start('super-mot-de-passe');
  const [owner, thief, boss, visitor] = [device(), device(), device(), device()];
  const { id } = await owner('POST', '/clubs', { ffbad_code: 'AAA29', password: 'premier-mot' });
  const { id: other } = await thief('POST', '/clubs', { ffbad_code: 'BBB29', password: 'autre-mot-de-passe' });

  // changement par le créateur
  assert.equal((await owner('POST', `/clubs/${id}/password`, { current: 'faux', password: 'deuxieme-mot' })).status, 401);
  assert.equal((await owner('POST', `/clubs/${id}/password`, { current: 'premier-mot', password: 'court' })).status, 400);
  assert.equal((await owner('POST', `/clubs/${id}/password`, { current: 'premier-mot', password: 'deuxieme-mot' })).status, 200);
  assert.equal((await owner('GET', `/clubs/${id}`)).admin, true);
  assert.equal((await visitor('POST', `/clubs/${id}/admin`, { password: 'premier-mot' })).status, 401);
  assert.equal((await thief('POST', `/clubs/${id}/password`, { current: 'deuxieme-mot', password: 'vol-de-club-1' })).status, 401);

  // demande, puis accès réservé
  assert.equal((await visitor('POST', `/clubs/${id}/lost`, { name: 'Léa', contact: 'lea@example.org', message: 'Perdu' })).status, 200);
  for (const [m, p] of [['GET', '/super/clubs'], ['POST', `/super/clubs/${id}/reset`], ['DELETE', `/super/clubs/${id}`], ['DELETE', '/super/requests/1'], ['POST', '/super/logout']]) assert.equal((await owner(m, p, m === 'GET' ? undefined : {})).status, 401, p);
  assert.equal((await boss('POST', '/super/login', { password: 'faux' })).status, 401);
  const login = await boss('POST', '/super/login', { password: 'super-mot-de-passe' });
  assert.match(login.raw, /HttpOnly; SameSite=Strict; Path=\/api\/super/);
  const view = await boss('GET', '/super/clubs');
  assert.deepEqual([view.clubs.length, view.requests.map((r) => r.contact)], [2, ['lea@example.org']]);
  assert.ok(!/admin_pass|"code"|Tom/.test(JSON.stringify(view)), 'ni secret ni nom de joueur');

  // lien à usage unique
  const { token: old } = await boss('POST', `/super/clubs/${id}/reset`, {});
  const { token } = await boss('POST', `/super/clubs/${id}/reset`, {});
  assert.equal((await visitor('POST', '/reset/check', { token: old })).status, 404, 'remplacé par le nouveau');
  assert.equal((await visitor('POST', '/reset/check', { token })).name, 'Club AAA29');
  assert.equal((await visitor('POST', '/reset', { token, password: 'court' })).status, 400);
  assert.ok(!JSON.stringify((await db.execute('SELECT * FROM resets')).rows).includes(token), 'jamais gardé en clair');
  assert.equal((await visitor('POST', '/reset', { token, password: 'troisieme-mot' })).id, id);
  assert.equal((await visitor('GET', `/clubs/${id}`)).admin, true);
  assert.equal((await owner('GET', `/clubs/${id}`)).member, false, 'anciens accès créateur coupés');
  assert.equal((await thief('GET', `/clubs/${other}`)).admin, true, 'autre club intact');
  assert.equal((await visitor('POST', '/reset', { token, password: 'quatrieme-mot' })).status, 404, 'déjà servi');
  const { token: late } = await boss('POST', `/super/clubs/${id}/reset`, {});
  await db.execute('UPDATE resets SET expires=1');
  assert.equal((await visitor('POST', '/reset', { token: late, password: 'quatrieme-mot' })).status, 404, 'expiré');

  assert.equal((await boss('DELETE', `/super/requests/${view.requests[0].id}`, {})).status, 200);
  assert.equal((await boss('DELETE', `/super/clubs/${other}`, { name: 'faux' })).status, 400);
  assert.equal((await boss('DELETE', `/super/clubs/${other}`, { name: 'Club BBB29' })).status, 200);
  assert.deepEqual((({ clubs, requests }) => [clubs.map((c) => c.id), requests.length])(await boss('GET', '/super/clubs')), [[id], 0]);
  assert.equal((await boss('POST', '/super/logout', {})).status, 200);
  assert.equal((await boss('GET', '/super/clubs')).status, 401);
  for (let i = 0; i < 5; i++) await visitor('POST', '/super/login', { password: 'faux' + i });
  assert.equal((await visitor('POST', '/super/login', { password: 'super-mot-de-passe' })).status, 429, 'essais limités');
});

test('match déclaré deux fois : confirmation demandée', async (t) => {
  const { server, db } = await createApp({ url: ':memory:', ffbad: { searchClubs: async () => [{ ffbad_id: '9', ffbad_code: 'AAA29', name: 'Club Double', city: 'BREST', postcode: '29200' }], clubPlayers: async () => [] } });
  await new Promise((ok) => server.listen(0, ok));
  t.after(() => server.close());
  let jar = '';
  const call = async (method, path, body) => {
    const res = await fetch(`http://localhost:${server.address().port}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: jar }, body: body && JSON.stringify(body) });
    jar = res.headers.get('set-cookie')?.split(';')[0] ?? jar;
    return { status: res.status, ...(await res.json()) };
  };
  const { id } = await call('POST', '/clubs', { ffbad_code: 'AAA29', password: 'motdepasse-test' }), at = `/clubs/${id}/matches`;
  const ids = [];
  for (const name of ['Ana A', 'Bea B', 'Cam C', 'Dia D']) ids.push(Number((await db.execute({ sql: "INSERT INTO players(club_id,name,gender,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,?,'F',1000,1000,1000,1,1)", args: [id, name] })).lastInsertRowid));
  const [a, b, c, d] = ids, day = (ago) => new Date(Date.now() - ago * 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
  const post = async (A, B, sets, o = {}) => call('POST', at, { me: a, a: A, b: B, sets, played_at: day(0), ...o });
  const won = [[15, 3], [15, 7]], lost = [[3, 15], [7, 15]];

  assert.equal((await post([a], [b], won)).status, 200);
  const again = await post([a], [b], won, { me: b });
  assert.deepEqual([again.status, again.twin], [409, { author: 'Ana A' }]);
  assert.equal((await post([b], [a], lost)).status, 409, 'côtés inversés');
  assert.equal((await post([b], [a], won)).status, 200, 'l’autre a gagné : autre match');
  assert.equal((await post([a], [b], [[15, 7], [15, 3]])).status, 200, 'sets dans un autre ordre');
  assert.equal((await post([a], [c], won)).status, 200, 'autre adversaire');
  assert.equal((await post([a], [b], won, { played_at: day(1) })).status, 200, 'autre jour');
  assert.equal((await post([a, b], [c, d], won)).status, 200);
  assert.equal((await post([d, c], [b, a], lost)).status, 409, 'partenaires et côtés inversés');
  assert.equal((await post([a, c], [b, d], won)).status, 200, 'autres paires');
  const count = async () => (await call('GET', at + '?period=all')).total, before = await count();
  assert.equal((await post([a], [b], won, { again: true })).status, 200, 'confirmé');
  assert.equal(await count(), before + 1);
});
