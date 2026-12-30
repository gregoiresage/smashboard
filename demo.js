// Démo : club fictif en mémoire, remis à zéro à chaque lancement. Rien n'est écrit sur le disque.
import { createApp, hashPassword } from './server.js';
import { matchWinner, winProbability, pairCote, matchKind } from './scoring.js';

export const DEMO_CODE = 'DEMQ2345';
export const DEMO_PASSWORD = 'demo-volant-2026';
export const DEMO_SUPER = 'demo-super-admin-2026';

const { server, db } = await createApp({ url: ':memory:', superPassword: DEMO_SUPER });
const exec = (sql, ...args) => db.execute({ sql, args });
const now = Date.now();
await exec('INSERT INTO clubs(id,name,city,postcode,key,code,admin_pass,created_at) VALUES(1,?,?,?,?,?,?,?)', 'Les Volants Fictifs', 'Démoville', '99999', 'les volants fictifs 99999', DEMO_CODE, await hashPassword(DEMO_PASSWORD), now);
const P = [
  ['Inès Marchal', 'F', 1480, 1620, 1700], ['Karim Delorme', 'H', 1910, 1750, 1690], ['Soizic Le Bihan', 'F', 1120, 1290, 1310],
  ['Théo Vasseur', 'H', 1350, 1240, 1180], ['Maï Nguyen', 'F', 1650, 1580, 1720], ['Bastien Roux', 'H', 980, 1060, 1010],
  ['Awa Diop', 'F', 860, 940, 900], ['Hugo Perrin', 'H', 1540, 1690, 1610],
];
for (const [i, p] of P.entries()) await exec('INSERT INTO players(id,club_id,name,gender,cote_s,cote_d,cote_m,verified,cote_at) VALUES(?,1,?,?,?,?,?,?,?)', i + 1, ...p, i % 3 ? 1 : 0, now - (i % 2) * 20 * 864e5);
const M = [
  [40, 'S', [4], [1], [[21, 18], [15, 21], [22, 20]]], [36, 'S', [2], [8], [[21, 16], [21, 14]]], [33, 'M', [1, 5], [2, 8], [[19, 21], [21, 17], [21, 19]]],
  [30, 'M', [1, 2], [5, 8], [[17, 21], [21, 18], [21, 15]]], [26, 'S', [6], [7], [[21, 5], [21, 12]]], [21, 'S', [7], [3], [[18, 21], [21, 19], [23, 21]]],
  [17, 'S', [3], [4], [[12, 21], [16, 21]]], [14, 'M', [7, 6], [3, 4], [[21, 19], [21, 23], [21, 17]]], [12, 'D', [1, 5], [3, 7], [[21, 11], [21, 9]]],
  [9, 'S', [4], [8], [[21, 19], [21, 18]]], [7, 'S', [1], [6], [[21, 13], [21, 10]]], [5, 'D', [4, 6], [2, 8], [[14, 21], [21, 19], [16, 21]]],
  [3, 'M', [1, 4], [5, 2], [[21, 18], [22, 20]]], [2, 'S', [7], [6], [[21, 17], [21, 19]]], [1, 'S', [5], [2], [[16, 21], [21, 18], [21, 19]]],
];
for (const [ago, disc, a, b, sets] of M) {
  const c = (ids) => pairCote(ids.map((i) => P[i - 1][{ S: 2, D: 3, M: 4 }[disc]]));
  await exec('INSERT INTO matches(club_id,disc,a1,a2,b1,b2,sets,target,winner,prob_a,author,session,played_at,created_at,women) VALUES(1,?,?,?,?,?,?,21,?,?,?,?,?,?,?)',
    disc, a[0], a[1] ?? null, b[0], b[1] ?? null, JSON.stringify(sets), matchWinner(sets), winProbability(c(a), c(b)), P[a[0] - 1][0], 'demo', now - ago * 864e5, now, matchKind(...[a, b].map((s) => s.map((i) => P[i - 1][1]))).women);
}
for (const [player, kind, match] of [[5, 'feu', 15], [1, 'quitte', 13], [5, 'filet', 13]]) await exec('INSERT INTO boosts(club_id,player_id,kind,armed_at,match_id) VALUES(1,?,?,?,?)', player, kind, now - 9 * 864e5, match);
// Un bonus activé il y a une heure, pour montrer son effet au prochain match.
await exec("INSERT INTO boosts(club_id,player_id,kind,armed_at) VALUES(1,5,'quitte',?)", now - 36e5);
// Défis : un reçu à 2 contre 2, un entre deux autres joueurs, un relevé par le dernier match.
for (const [from, to, pairs, mate, ago] of [[5, 1, 1, 8, 2], [4, 6, 0, null, 5], [2, 5, 0, null, 3]]) await exec('INSERT INTO duels(club_id,from_id,to_id,pairs,mate_id,created_at) VALUES(1,?,?,?,?,?)', from, to, pairs, mate, now - ago * 864e5);
server.listen(3210, () => console.log(`Démo : http://localhost:3210/#/rejoindre/${DEMO_CODE}`));
