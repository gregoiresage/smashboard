// Lecture des pages publiques de MyFFBaD, faute d'API ouverte. Peut cesser de marcher à tout moment :
// chaque appelant doit prévoir l'échec. Règles suivies ici :
// - pages publiques seulement, sans connexion, et nom du robot annoncé ;
// - une requête à la fois, espacée, seulement à la demande ;
// - jamais les e-mails, téléphones ou photos ; seulement les joueurs que MyFFBaD affiche publiquement ;
// - en cas de refus de MyFFBaD, on s'arrête : aucun contournement.
const SITE = 'https://www.myffbad.fr';
const AGENT = 'Smashboard/0.1';
const GAP = 250;

let queue = Promise.resolve(), pausedUntil = 0;
/** Requêtes en file, une à la fois. Après un refus ou une panne, pause de 10 minutes. */
function request(path, options = {}) {
  const run = async () => {
    if (Date.now() < pausedUntil) throw new Error('MyFFBaD : en pause après un échec');
    try {
      const res = await fetch(SITE + path, { ...options, headers: { 'User-Agent': AGENT, ...options.headers }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
      if ([401, 403, 429].includes(res.status) || res.status >= 500) throw new Error(`MyFFBaD : HTTP ${res.status}`);
      return { status: res.status, text: await res.text() };
    } catch (e) {
      pausedUntil = Date.now() + 10 * 60e3;
      throw e;
    } finally { await new Promise((ok) => setTimeout(ok, GAP)); }
  };
  const result = queue.then(run);
  queue = result.catch(() => {});
  return result;
}

/** Données jointes à la page par Next.js. */
const flight = (html) => [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map((m) => JSON.parse(m[1])).join('');

/** Extrait le tableau JSON qui suit `"name":` ; null si la page a changé. */
export function readArray(text, name) {
  const start = text.indexOf(`"${name}":[`);
  if (start < 0) return null;
  const from = start + name.length + 3;
  let depth = 0, quoted = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === '[' || c === '{') depth++;
    else if ((c === ']' || c === '}') && !--depth) return JSON.parse(text.slice(from, i + 1));
  }
  return null;
}

async function search(kind, text, page = 1) {
  const { text: html } = await request(`/recherche/${kind}?${new URLSearchParams({ search: text, ...(page > 1 && { page }) })}`);
  const data = flight(html), results = readArray(data, 'results');
  if (!results && !/Aucun résultat/.test(html)) throw new Error('MyFFBaD : page de recherche non reconnue');
  return { results: results || [], pages: Number(data.match(/"maxPages":(\d+)/)?.[1]) || 1 };
}

export const toClub = (c) => ({ ffbad_id: String(c.InstanceId), ffbad_code: c.Acronym, name: c.Name, city: c.Town || '', postcode: c.PostalCode || '' });
export async function searchClubs(text) {
  // Level 4 : clubs ; les autres niveaux sont les ligues et comités
  return (await search('club', text)).results.filter((c) => String(c.Level) === '4' && c.Acronym).map(toClub);
}

export const toPlayer = (p) => ({ ffbad_id: String(p.PersonId), licence: p.PersonLicence, name: p.PersonName, gender: String(p.PersonSex) === '2' ? 'F' : 'H', club: p.ClubAcronym || null, club_id: p.ClubId ? String(p.ClubId) : null, category: p.CategoryAcronym || '', series: [p.SimpleSubLevel, p.DoubleSubLevel, p.MixteSubLevel] });
/** 'yes' : mineur (minibad à cadet) ; 'maybe' : junior, moins de 19 ans donc parfois 18 ; null sinon. */
export const minorOf = (category) => (/^(mbad|mini|pou|ben|min|cad)/i.test(category || '') ? 'yes' : /^jun/i.test(category || '') ? 'maybe' : null);
const visible = (p) => String(p.RGPDFlag) === '1' && String(p.LinkableFlag) === '1' && p.PersonLicence;
export async function searchPlayers(text) {
  return (await search('joueur', text)).results.filter(visible).map(toPlayer);
}
/** Joueurs licenciés d'un club, d'après son sigle. */
export async function clubPlayers(code) {
  const all = new Map();
  for (let page = 1, pages = 1; page <= Math.min(pages, 12); page++) {
    const r = await search('joueur', code, page);
    pages = r.pages;
    for (const p of r.results.filter(visible)) if (p.ClubAcronym === code) all.set(p.PersonId, toPlayer(p));
  }
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

// La fiche d'un joueur demande ses cotes par une « action » dont l'identifiant change à chaque version du site.
let action = null, triedAt = 0, store = null;
/** `memory` ({ load, save }) garde l'identifiant entre deux démarrages, pour ne pas le rechercher à chaque réveil. */
export const useMemory = (memory) => { store = memory; };
async function findAction(licence) {
  if (Date.now() - triedAt < 10 * 60e3) throw new Error('MyFFBaD : lecture des cotes indisponible');
  triedAt = Date.now();
  const files = (text) => [...text.matchAll(/static\/chunks\/[\w.~-]+\.js/g)].map((m) => m[0]);
  const todo = [...new Set(files((await request(`/joueur/${licence}`)).text))], seen = new Set(todo);
  while (todo.length && seen.size < 90) {
    // les scripts chargés en dernier d'abord : c'est là que se trouve l'action
    const { text } = await request(`/_next/${todo.pop()}`);
    const id = text.match(/createServerReference\)?\("([0-9a-f]{30,})"[^)]{0,120}?"getPlayerRankingAction"\)/)?.[1];
    if (id) { action = id; triedAt = 0; await store?.save(id); return; }
    for (const f of files(text)) if (!seen.has(f)) { seen.add(f); todo.push(f); }
  }
  throw new Error('MyFFBaD : lecture des cotes introuvable');
}

export function toRanking(text) {
  const line = text.split('\n').find((l) => /^1:\{"RankingDate"/.test(l));
  if (!line) return null;
  const r = JSON.parse(line.slice(2)), n = (v) => { const x = Math.round(Number(v)); return x >= 400 && x <= 4000 ? x : null; };
  const out = { date: r.RankingDate, s: n(r.SimpleRate), d: n(r.DoubleRate), m: n(r.MixteRate) };
  return out.s || out.d || out.m ? out : null;
}
/** Cotes officielles { date, s, d, m }, ou null si le joueur n'est pas classé. */
export async function ranking({ ffbad_id, licence }) {
  if (!/^\d+$/.test(ffbad_id) || !/^\d{6,10}$/.test(licence)) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!action && !attempt) action = (await store?.load()) || null;
    if (!action) await findAction(licence);
    const r = await request(`/joueur/${licence}`, { method: 'POST', headers: { Accept: 'text/x-component', 'Content-Type': 'text/plain;charset=UTF-8', 'Next-Action': action }, body: JSON.stringify([Number(ffbad_id)]) });
    if (r.status === 200 && /^1:/m.test(r.text)) return toRanking(r.text);
    action = null; // MyFFBaD a changé de version
  }
  throw new Error('MyFFBaD : réponse non reconnue');
}
