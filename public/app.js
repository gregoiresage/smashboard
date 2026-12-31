import { winProbability, pairCote, winPoints, lossPoints, BADGES, TIERS, REACTIONS, setError, matchKind, withBonus, WOMAN_BONUS, splitName, shortNames, BOOSTS, BOOST_LOCK, BOOST_MAX, BOOST_STOCK, pointsOf, DUEL_DAYS, DUEL_MAX, CROWN_DAYS } from '/scoring.js';
import { mascot, badgeIcon, discIcon, podiumIcon, shareIcon, starIcon, cupIcon, infoIcon, crossIcon, checkIcon, racketsIcon } from '/art.js';
import { podiumImage, shareImage } from '/podium.js';
import { statsPage, bindStats } from '/stats.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const main = $('#main');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DISC = { S: 'Simple', D: 'Double', M: 'Mixte' };
const fmtDate = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
/** Les cotes officielles changent dans la nuit de mercredi à jeudi : une cote plus ancienne est à vérifier. */
const lastUpdate = () => { const d = new Date(); d.setHours(6, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 3) % 7)); return d > Date.now() ? d - 7 * 864e5 : +d; };
/** Fiche MyFFBaD du joueur ; la recherche par nom s'il n'est pas relié. */
const ffbadLink = (p) => (p.licence ? `https://www.myffbad.fr/joueur/${encodeURIComponent(p.licence)}` : `https://www.myffbad.fr/recherche/joueur?${new URLSearchParams({ search: p.full })}`);
const niceCode = (c) => c.slice(0, 4) + '-' + c.slice(4);
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

$('#brand').insertAdjacentHTML('afterbegin', mascot(1));
// Repère : 2 séances par semaine et 2 ou 3 matchs par séance, une victoire sur deux, font environ 4 000 points de septembre à juin.
const LEVELS = [[4000, 'Légende du gymnase'], [2000, 'Canon à smashs'], [800, 'Machine à lobs'], [200, 'Terreur du filet'], [0, 'Volant tout neuf']];
const level = (points) => LEVELS.find(([min]) => points >= min)[1];
const howOf = (b, n) => b.how.replace('#', n).replace(/\b1 fois /, 'une fois ');
const won = (badges) => badges.filter((b) => b.level);
/** Badges d'un joueur : les gagnés d'abord, avec le palier atteint et l'avancement vers le suivant. */
function badgeList(badges) {
  const mine = new Map(badges.map((b) => [b.id, b]));
  const item = (b) => {
    const { level = 0, n = 0 } = mine.get(b.id) || {}, next = b.tiers?.[level];
    const text = !b.tiers ? `${level ? 'Décroché : ' : 'À faire : '}${b.how}` : next ? `${level ? `Pour l’${TIERS[level].toLowerCase()} : `.replace('l’diamant', 'le diamant') : 'À faire : '}${howOf(b, next)}` : howOf(b, b.tiers.at(-1));
    return `<li class="${level ? 'got' : ''}">${badgeIcon(b.id, b.tiers ? level : 0)}<span><strong>${b.name}${b.tiers && level ? ` <span class="tier t${level}">${TIERS[level - 1]}</span>` : ''}</strong><span class="small">${text}</span>${next ? `<span class="goal small"><progress max="${next}" value="${n}" aria-label="Avancement"></progress>${n}/${next}</span>` : ''}</span></li>`;
  };
  const list = (all) => `<ul class="badges">${all.map(item).join('')}</ul>`, has = (b) => mine.get(b.id)?.level;
  const got = BADGES.filter(has), left = BADGES.filter((b) => !has(b));
  return `${got.length ? list(got) : '<p class="soft">Pas encore de badge. Le premier tombe au premier match !</p>'}${left.length ? `<h3>Encore à décrocher</h3>${list(left)}` : ''}`;
}
/** Tous les badges et leurs paliers, pour la page des règles. */
const badgeRules = () => `<ul class="badges">${BADGES.map((b) => `<li class="got">${badgeIcon(b.id)}<span><strong>${b.name}</strong><span class="small">${b.tiers ? `${howOf(b, b.tiers.join(' / '))}` : b.how}</span></span></li>`).join('')}</ul>`;

const meIn = (id) => Number(localStorage.getItem('me' + id)) || null;
const NOT_PLAYING = 'aucun'; // le créateur gère le club sans jouer
const setMe = (id, p) => (p ? localStorage.setItem('me' + id, p) : localStorage.removeItem('me' + id));

async function api(method, path, body) {
  let res;
  try { res = await fetch('/api' + path, { method, headers: body || method !== 'GET' ? { 'Content-Type': 'application/json' } : {}, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }); }
  catch { throw new Error('Connexion impossible. Vérifie ton réseau.'); }
  const data = await res.json().catch(() => ({ error: 'Réponse illisible du serveur.' }));
  if (!res.ok) throw Object.assign(new Error(data.error), data);
  return data;
}

let toastTimer;
function toast(t) { $('#toast').textContent = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => ($('#toast').textContent = ''), 4000); }

/** Branche un formulaire : bloque le double envoi et affiche l'erreur sur place. */
function onSubmit(form, fn) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button:not([type=button])', form), err = $('.error', form);
    btn.disabled = true; if (err) err.textContent = '';
    try { await fn(Object.fromEntries(new FormData(form))); }
    catch (x) { if (err) err.textContent = x.message; else toast(x.message); }
    finally { btn.disabled = false; }
  });
}
const onClick = (sel, fn) => $$(sel).forEach((b) => b.addEventListener('click', async () => {
  b.disabled = true;
  try { await fn(b); } catch (e) { toast(e.message); } finally { b.disabled = false; }
}));

const genderField = (p = {}) => `<label>Tableau<select name="gender" required><option value="">Choisir</option><option value="F" ${p.gender === 'F' ? 'selected' : ''}>Femme</option><option value="H" ${p.gender === 'H' ? 'selected' : ''}>Homme</option></select></label>`;
const cotesFields = (p) => `
  ${genderField(p)}
  <div class="grid3">${['s', 'd', 'm'].map((k) => `<label>${DISC[k.toUpperCase()]}<input name="cote_${k}" type="number" inputmode="numeric" min="400" max="4000" placeholder="400" value="${esc(p['cote_' + k])}"></label>`).join('')}</div>
  <p class="soft small">Ses cotes figurent sur <a href="${esc(ffbadLink(p))}" target="_blank" rel="noopener">MyFFBaD</a>. Une case vide prend la cote la plus basse, ou 400 s’il n’y en a aucune.</p>`;

const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Page du club sur MyFFBaD ; la recherche par sigle tant que son numéro n'est pas connu. */
const clubLink = (num, code) => (num ? `https://www.myffbad.fr/club/${encodeURIComponent(num)}` : `https://www.myffbad.fr/recherche/club?${new URLSearchParams({ search: code })}`);
const minorTag = (p) => (p.minor === 'yes' ? ' <span class="minor">Mineur</span>' : p.minor === 'maybe' ? ' <span class="minor maybe">Junior, peut-être mineur</span>' : '');
/** Liste des joueurs du club sur MyFFBaD, filtrée pendant la frappe ; `pick` reçoit celui qu'on touche. */
const finder = (c, action, name = '') => (c.ffbad_code
  ? `<div class="stack finder"><label>Chercher dans la liste du club<input type="search" maxlength="60" autocomplete="off" value="${esc(name)}" placeholder="Prénom ou nom"></label><p class="soft small" aria-live="polite">Chargement de la liste du club…</p><p class="error" role="alert"></p><ul class="list roster" data-action="${action}"></ul></div>`
  : `<p class="soft">La liste du club n’est pas disponible : il manque son code FFBaD. ${c.admin ? `<a href="#/club/${c.id}/reglages">L’ajouter dans les réglages</a>` : 'Le créateur peut l’ajouter dans les réglages.'}</p>`);
async function bindFinder(c, pick, { known = false, link = false } = {}) {
  const root = $('.finder'); if (!root) return;
  const input = $('input', root), info = $('p', root), error = $('.error', root), out = $('ul', root);
  let list;
  try { ({ players: list } = await api('GET', `/clubs/${c.id}/ffbad/roster`)); } catch (e) { info.textContent = ''; error.textContent = e.message; return; }
  // « Je n'y suis pas » : les mineurs sont cachés ; ceux déjà au club figurent dans la liste du dessus
  if (known) list = list.filter((p) => p.minor !== 'yes');
  const show = () => {
    const words = plain(input.value).split(/\s+/).filter(Boolean), found = list.filter((p) => words.every((w) => plain(p.name).includes(w)));
    // un mineur ne peut pas être ajouté ; relier une fiche qui existe déjà reste possible
    const barred = (p) => p.minor === 'yes' && !p.known && !link;
    info.textContent = found.length ? plural(found.length, 'joueur') + (found.some(barred) ? '. Les joueurs mineurs ne peuvent pas être ajoutés.' : '') : `Personne à ce nom dans la liste du club sur MyFFBaD. Nouveau licencié ? ${c.admin ? 'Resynchronise la liste dans les réglages.' : 'Demande au créateur du club de resynchroniser la liste.'}${known ? ' Les joueurs mineurs n’y figurent pas : ils ne peuvent pas être ajoutés.' : ''}`;
    out.innerHTML = found.map((p) => `<li class="row between"><span><strong>${esc(p.name)}</strong>${minorTag(p)}</span>${p.known && !known ? '<span class="small soft">Déjà ajouté</span>' : `<button type="button" ${barred(p) ? 'disabled' : `data-hit="${esc(p.ffbad_id)}"`}>${out.dataset.action}</button>`}</li>`).join('');
  };
  input.addEventListener('input', show);
  out.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-hit]'); if (!b) return;
    const lock = (on) => { $$('[data-hit]', out).forEach((x) => (x.disabled = on)); input.disabled = on; };
    lock(true); b.textContent = 'Un instant…'; error.textContent = '';
    try { await pick(list.find((p) => p.ffbad_id === b.dataset.hit)); } catch (x) { error.textContent = x.message; b.textContent = out.dataset.action; lock(false); }
  });
  show();
}
const addFromFfbad = (clubId, p, player_id) => api('POST', `/clubs/${clubId}/ffbad/players`, { ffbad_id: p.ffbad_id, player_id });
const showCote = (p, k) => (p['at_' + k] ? p['cote_' + k] : '?');


// ---------- Accueil ----------
async function home() {
  const { clubs } = await api('GET', '/me');
  main.innerHTML = `
    <div class="hero"><div class="stack"><h1>Qui règne sur le gymnase ?</h1>
      <p>Le leaderboard des clubs de badminton. Défie les joueurs de ton club, fais tomber les mieux classés et collectionne les badges.</p></div>${mascot(1, { crown: true })}</div>
    ${clubs.length ? `<section class="card stack"><h2>Mes clubs</h2><ul class="list">${clubs.map((c) => `<li class="row between"><span><strong>${esc(c.name)}</strong> <span class="soft">${esc(c.city)}</span></span><a class="btn" href="#/club/${c.id}">Ouvrir</a></li>`).join('')}</ul></section>` : ''}
    <div class="grid2">
      <form id="join" class="card stack"><h2>J’ai le code du club</h2>
        <label>Code<input class="code" name="code" required autocomplete="off" autocapitalize="characters" placeholder="ABCD-2345"></label>
        <p class="error" role="alert"></p><button class="primary">Entrer sur le court</button></form>
      <form id="search" class="card stack"><h2>Trouver mon club</h2>
        <label>Nom du club ou ville<input name="q" required minlength="2" type="search"></label>
        <p class="error" role="alert"></p><button>Rechercher</button></form>
    </div><section id="results" aria-live="polite"></section>`;
  onSubmit($('#join'), async (f) => { const { id } = await api('POST', '/join', f); location.hash = `#/club/${id}`; });
  onSubmit($('#search'), async ({ q }) => {
    const { results, source } = await api('GET', '/search?q=' + encodeURIComponent(q));
    $('#results').innerHTML = `<div class="card stack"><h2>${results.length ? 'Clubs trouvés' : 'Aucun club trouvé'}</h2>
      ${source ? '' : '<p class="error">MyFFBaD ne répond pas. Seuls les clubs déjà créés ici sont affichés : pour créer le tien, réessaie dans quelques minutes.</p>'}
      <ul class="list">${results.map((c, i) => `<li class="row between"><span><strong>${esc(c.name)}</strong><br><span class="soft small">${esc(c.postcode)} ${esc(c.city)}${c.ffbad_code ? `, ${esc(c.ffbad_code)}` : ''}</span></span>
        ${c.club_id ? `<a class="btn" href="#/club/${c.club_id}">Rejoindre</a>` : `<button data-new="${i}">Créer le leaderboard</button>`}</li>`).join('')}</ul>
      <p class="soft small">Ton club n’apparaît pas ? Essaie son nom complet, sa ville ou son sigle FFBaD, comme ABC35.</p></div>`;
    onClick('[data-new]', (b) => { draft = results[b.dataset.new]; location.hash = '#/creer'; });
  });
}

let draft = null; // club choisi dans la recherche : on ne crée jamais un club à la main
function create() {
  if (!draft) { location.replace('#/'); return; }
  main.innerHTML = `<form class="card stack"><h1>Créer le leaderboard</h1>
    <p><strong>${esc(draft.name)}</strong>, ${esc(draft.postcode)} ${esc(draft.city)}</p>
    <label>Mot de passe créateur<input name="password" type="password" required minlength="10" autocomplete="new-password"><small>10 caractères minimum. Il ouvre les réglages du club sur un autre appareil. Note-le : en cas de perte, il faut écrire au responsable du site.</small></label>
    <p class="error" role="alert"></p><button class="primary">Créer le leaderboard</button></form>`;
  onSubmit($('form'), async (f) => {
    try {
      const r = await api('POST', '/clubs', { ...f, ffbad_code: draft.ffbad_code });
      location.hash = `#/club/${r.id}/moi`;
    } catch (e) { if (e.club_id) { location.hash = `#/club/${e.club_id}`; toast(e.message); } else throw e; }
  });
}

async function joinLink(code) {
  try { const { id } = await api('POST', '/join', { code }); location.replace(`#/club/${id}`); }
  catch (e) { await home(); toast(e.message); }
}

// ---------- Club ----------
const view = { period: 'season', disc: '' };
const TABS = [['', 'Classement'], ['matchs', 'Matchs'], ['joueurs', 'Joueurs'], ['stats', 'Stats'], ['reglages', 'Réglages']];

/** Club et joueurs. On affiche les prénoms (`name`) ; le nom complet reste dans `full`, pour chercher sur MyFFBaD. */
async function loadClub(id, filter = '') {
  const c = await api('GET', `/clubs/${id}${filter}`);
  if (!c.member) return c;
  const short = shortNames(c.players.filter((p) => p.active).map((p) => p.name));
  for (const p of c.players) { p.full = p.name; p.name = short.get(p.full) ?? p.full; }
  for (const p of c.players) p.king = p.id === c.king?.id;
  c.shortOf = (full) => short.get(full) ?? (full === 'Ancien joueur' ? full : splitName(full)[0]);
  return c;
}
async function club(id, tab = '', arg) {
  const c = await loadClub(id, `?${new URLSearchParams(view)}`);
  if (!c.member) return gate(c);
  const byId = new Map(c.players.map((p) => [p.id, p]));
  const watching = c.admin && localStorage.getItem('me' + id) === NOT_PLAYING;
  if (!watching && !byId.get(meIn(id))?.active) setMe(id, null);
  const me = byId.get(meIn(id));
  if (tab === 'moi' || (!me && !watching && tab !== 'reglages')) return whoAmI(c, tab === 'moi');
  $('#nav').innerHTML = me ? `<a href="#/club/${id}/joueur/${me.id}">${esc(me.name)}${mascot(me.id)}</a>` : '';
  main.innerHTML = `<div class="row between"><div><h1>${esc(c.name)}</h1><p class="soft">${plural(c.count, 'joueur')}</p></div>
      ${tab === 'match' ? '' : me ? `<a class="btn primary declare" href="#/club/${id}/match">Déclarer un match</a>` : `<a class="btn declare" href="#/club/${id}/moi">Choisir mon nom</a>`}</div>
    <nav class="tabs" aria-label="Club">${TABS.map(([t, l]) => `<a href="#/club/${id}${t && '/' + t}" ${t === tab ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav><div id="body" class="stack"></div>`;
  const ctx = { c, me, byId, body: $('#body'), reload: () => club(id, tab, arg) };
  await ({ '': board, matchs: matches, joueurs: players, stats, joueur: player, match: matchForm, reglages: settings }[tab] || board)(ctx, arg);
}

function gate(c) {
  main.innerHTML = `<div class="stack"><h1>${esc(c.name)}</h1><p class="soft">${esc(c.city)}, ${plural(c.count, 'joueur')}. Ce club a déjà son leaderboard.</p></div>
    <div class="grid2"><form id="join" class="card stack"><h2>Rejoindre avec le code</h2><label>Code du club<input class="code" name="code" required autocomplete="off" placeholder="ABCD-2345"></label><p class="error" role="alert"></p><button class="primary">Entrer dans le club</button></form>
    <form id="contact" class="card stack"><h2>Contacter le créateur</h2><label>Ton nom<input name="name" required minlength="2" maxlength="60"></label><label>E-mail ou téléphone<input name="contact" required minlength="5" maxlength="120"><small>Pour que le créateur puisse te répondre.</small></label>
      <label>Message<textarea name="message" required maxlength="1000" rows="3">Bonjour, je joue au club. Tu peux m’envoyer le code ?</textarea></label><p class="error" role="alert"></p><button>Envoyer le message</button></form></div>
    <details class="card"><summary>Je suis le créateur</summary><form id="admin" class="stack">${adminFields}</form>${lostForm}</details>`;
  onSubmit($('#join'), async (f) => { const { id } = await api('POST', '/join', f); if (id === c.id) route(); else location.hash = `#/club/${id}`; });
  onSubmit($('#contact'), async (f) => { await api('POST', `/clubs/${c.id}/contact`, f); $('#contact').innerHTML = '<h2>Message envoyé</h2><p>Le créateur le verra dans ses réglages.</p>'; });
  onSubmit($('#admin'), async (f) => { await api('POST', `/clubs/${c.id}/admin`, f); route(); });
  bindLost(c);
}
const newPassField = '<label>Nouveau mot de passe<input name="password" type="password" required minlength="10" autocomplete="new-password"><small>10 caractères minimum.</small></label>';
const lostForm = `<details class="lost"><summary>J’ai perdu mon mot de passe</summary><form id="lost" class="stack"><p class="soft small">Écris au responsable du site. Il vérifiera que tu gères bien ce club, puis t’enverra un lien pour choisir un nouveau mot de passe.</p><label>Ton nom<input name="name" required minlength="2" maxlength="60" autocomplete="name"></label><label>E-mail ou téléphone<input name="contact" required minlength="5" maxlength="120"></label>
  <label>Ton rôle dans le club<textarea name="message" required maxlength="1000" rows="3" placeholder="Président, entraîneur… et comment le vérifier"></textarea></label><p class="error" role="alert"></p><button>Envoyer la demande</button></form></details>`;
const bindLost = (c) => { if ($('#lost')) onSubmit($('#lost'), async (f) => { await api('POST', `/clubs/${c.id}/lost`, f); $('#lost').innerHTML = '<p><strong>Demande envoyée.</strong> Le responsable du site te répondra au contact indiqué.</p>'; }); };
const adminFields = '<label>Mot de passe créateur<input name="password" type="password" required autocomplete="current-password"></label><p class="error" role="alert"></p><button>Ouvrir l’accès créateur</button>';

function whoAmI(c, leave) {
  const list = c.players.filter((p) => p.active), fresh = c.admin && !list.length; // club tout neuf : ensuite, on partage le code
  const go = () => { if (leave || fresh) location.hash = `#/club/${c.id}${fresh ? '/reglages' : ''}`; else route(); };
  main.innerHTML = `<div class="stack"><h1>C’est qui, la future légende ?</h1><p class="soft">${esc(c.name)}. Cet appareil s’en souviendra.</p></div>
    <div class="${list.length ? 'grid2' : 'stack'}">${list.length ? `<form id="pick" class="card stack"><h2>Je suis déjà dans la liste</h2><label>Mon nom<select name="p" required><option value="">Choisir</option>${list.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><button class="primary">C’est moi</button></form>` : ''}
    <div class="card stack"><div class="stack" id="find"><h2>${list.length ? 'Je n’y suis pas' : 'Trouve ton nom'}</h2>${finder(c, 'C’est moi')}</div></div></div>
    ${c.admin ? '<div class="row"><button id="watch">Je ne joue pas, je gère le club</button></div>' : ''}`;
  bindFinder(c, async (p) => { const { id } = await addFromFfbad(c.id, p); setMe(c.id, id); go(); }, { known: true });
  if (list.length) onSubmit($('#pick'), async ({ p }) => { setMe(c.id, p); go(); });
  onClick('#watch', () => { setMe(c.id, NOT_PLAYING); go(); });
}

/** Nom daté de la période choisie, pour une image qu'on regardera plus tard : « Semaine du 28 décembre 2026 ». */
function periodName({ season }) {
  const now = Date.parse(new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' }));
  if (view.period === 'week') return `Semaine du ${seasonDay(now - (new Date(now).getUTCDay() + 6) % 7 * 864e5)}`;
  if (view.period === 'month') return new Date(now).toLocaleDateString('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' }).replace(/^./, (x) => x.toUpperCase());
  if (view.period === 'season') return `Saison ${[...new Set([season.from, season.last].map((t) => new Date(t).getUTCFullYear()))].join('-')}`;
  return 'Depuis le début';
}
/** Choix de la période et de la discipline, communs au classement et aux matchs. */
const seg = (key, opts) => `<div class="seg ${key === 'disc' ? 'discs' : ''}" role="group">${opts.map(([v, l, short]) => `<button data-k="${key}" data-v="${v}" aria-pressed="${view[key] === v}">${key === 'disc' ? `${discIcon(v)}<span>${l}</span>` : short ? `<span class="wide">${l}</span><span class="tight">${short}</span>` : l}</button>`).join('')}</div>`;
/** « Saison du 1er septembre 2026 au 30 juin 2027 », sous les boutons, quand ce filtre est choisi. */
const seasonDay = (t, year = 'numeric') => new Date(t).toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long', year }).replace(/^1 /, '1er ');
const seasonNote = ({ season: s }) => (view.period !== 'season' ? '' : `<p class="small soft">${s.over ? `Saison terminée le ${seasonDay(s.last)}. Les matchs joués depuis sont hors saison : ils apparaissent avec les autres périodes.` : `Saison du ${seasonDay(s.from)} au ${seasonDay(s.last)}.`}</p>`);
const periods = () => seg('period', [['week', 'Cette semaine', 'Semaine'], ['month', 'Ce mois', 'Mois'], ['season', 'Saison'], ['all', 'Toujours']]);
const filters = (c) => `<div class="row between">${periods()}${seg('disc', [['', 'Tout'], ['S', 'Simple'], ['D', 'Double'], ['M', 'Mixte']])}</div>${seasonNote(c)}`;

/** Chiffre de la fiche d'un joueur : l'icône remplace le libellé, qui reste au survol et pour les lecteurs d'écran. */
const stat = (label, icon, value) => `<span title="${label}"><b>${value}</b><span role="img" aria-label="${label}">${icon}</span></span>`;
/** « de Maï », « d’Awa ». */
const of = (name) => (/^[aeiou]/.test(plain(name)) ? 'd’' : 'de ') + esc(name);
const boost = (id) => BOOSTS.find((b) => b.id === id);
/** Ce qui se voit à côté du nom : la couronne du terrain et le bonus activé. */
const armedIcon = (p) => { const b = p.boosts?.armed && boost(p.boosts.armed.kind), title = p.gender === 'F' ? 'Reine du terrain' : 'Roi du terrain'; return (p.king ? ` <span role="img" aria-label="${title}" title="${title}">👑</span>` : '') + (b ? ` <span role="img" aria-label="${b.name} activé" title="${b.name} activé">${b.icon}</span>` : ''); };
const hour = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
/** Bonus d'un joueur, sur sa fiche. Lui seul voit les boutons ; le créateur du club peut annuler. */
function boostCard(p, mine, admin) {
  const { stock, armed } = p.boosts, open = armed && armed.at + BOOST_LOCK > Date.now();
  let on = armed && stock.indexOf(armed.kind);
  const row = (k, i) => {
    const b = boost(k), active = i === on;
    const state = !active ? '' : `<br><strong>Activé.</strong> ${open ? `Il comptera pour un match déclaré après ${hour(armed.at + BOOST_LOCK)}.` : 'Il sera joué au prochain match.'}`;
    const button = active ? ((mine && open) || admin ? '<button type="button" data-boost="">Annuler</button>' : '') : mine && !armed ? `<button type="button" class="primary" data-boost="${k}">Activer</button>` : '';
    return `<li class="row between ${active ? 'on' : ''}"><span class="emoji">${b.icon}</span><span class="what"><strong>${b.name}</strong><br><span class="small">${b.effect}${state}</span></span>${button}</li>`;
  };
  return `<section class="card stack" id="boosts"><h2>Bonus : ${stock.length} sur ${BOOST_STOCK} en réserve</h2>${stock.length ? `<ul class="list boosts">${stock.map(row).join('')}</ul>` : ''}
    <details ${stock.length ? '' : 'open'}><summary>Comment en gagner ?</summary><ul class="list boosts">${BOOSTS.map((b) => `<li class="row"><span class="emoji">${b.icon}</span><span class="what"><strong>${b.gain}</strong><br><span class="small">${b.name}. ${b.effect}</span></span></li>`).join('')}</ul></details></section>`;
}
/** Effet des bonus joués dans un match, une ligne par joueur. */
const boostLines = (m, byId) => Object.entries(m.extra || {}).map(([id, extra]) => { const b = boost(m.boosts[id]), pts = pointsOf(m, Number(id)); return `<span class="played">${b.icon} ${b.name} ${of(byId.get(Number(id)).name)} : ${extra ? `+${pts} au lieu de +${pts - extra}` : 'sans effet cette fois'}</span>`; }).join('');

/** Bouton ⓘ d'une carte et la popup qu'il ouvre : rows = [[icône, titre, texte]]. */
const infoButton = (id, label) => `<button type="button" class="infobtn" data-info="${id}" aria-label="${label}" title="${label}" aria-haspopup="dialog">${infoIcon}</button>`;
const infoDialog = (id, title, rows, link = '') => `<dialog class="info" id="info-${id}" aria-labelledby="info-${id}-title"><div class="stack"><h2 id="info-${id}-title">${title}</h2>
      <ul class="list">${rows.map(([icon, name, text]) => `<li><span class="icons">${icon}</span><strong>${name}</strong><br><span class="small">${text}</span></li>`).join('')}</ul>${link}
      <button type="button" class="primary" autofocus>Fermer</button></div></dialog>`;
const bindInfo = () => $$('[data-info]').forEach((b) => {
  const d = $(`#info-${b.dataset.info}`);
  b.addEventListener('click', () => d.showModal());
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('button')) d.close(); }); // à côté de la popup, ou « Fermer »
});
const duelInfo = () => infoButton('duels', 'Comment marchent les défis ?') + infoDialog('duels', 'Les défis', [
  [racketsIcon, 'Lancer', `Depuis la fiche d’un joueur, à 1 contre 1 ou 2 contre 2. Pas plus de ${DUEL_MAX} à la fois.`],
  ['🏸', 'Jouer', 'Le défi est relevé dès que vous déclarez un match l’un contre l’autre. À 2 contre 2, chacun vient avec le partenaire de son choix. Le bouton ✓ ouvre la déclaration du match, ✕ annule le défi.'],
  ['⏳', `${DUEL_DAYS} jours`, 'Passé ce délai, le défi disparaît, sans pénalité.'],
  ['🏅', 'À gagner', 'Deux badges, « Relève le gant » et « Fine raquette ». Le match rapporte ses points habituels.'],
  ['👀', 'Entre vous', 'Vous êtes seuls tous les deux à voir un défi en cours.'],
]);
const mateOptions = (c, not) => `<option value="">À trouver</option>${c.players.filter((p) => p.active && !not.includes(p.id)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}`;
/** Mes défis en cours, lancés ou reçus : les autres joueurs ne les voient pas. Un défi refusé ne reste affiché que pour son auteur. */
function duelList(ctx, wanted = () => true) {
  const { c, me, byId } = ctx, today = Date.parse(new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' }));
  const list = c.duels.filter((d) => wanted(d) && me && (d.from === me.id || (d.to === me.id && d.answer !== 'no'))).sort((x, y) => x.until - y.until);
  const link = (id) => `<a href="#/club/${c.id}/joueur/${id}">${esc(byId.get(id).name)}</a>`, mateName = (id) => (id ? ` et ${esc(byId.get(id).name)}` : '\u00a0et\u00a0?');
  // à 2 contre 2, les équipes vues de mon côté ; « ? » : partenaire à trouver
  const teams = (d) => { const sent = d.from === me.id; return `<br><span class="small">Toi${mateName(sent ? d.mate : d.toMate)} contre ${esc(byId.get(sent ? d.to : d.from).name)}${mateName(sent ? d.toMate : d.mate)}</span>`; };
  const item = (d) => {
    const days = Math.round((d.until - today) / 864e5), left = days > 1 ? `encore ${days} jours` : days ? 'jusqu’à demain' : 'dernier jour';
    const state = d.answer === 'yes' ? ', <strong>défi accepté</strong>' : d.answer === 'no' ? `, <strong>${esc(byId.get(d.to).name)} a répondu « pas cette fois »</strong>` : '';
    const icons = [
      ...((d.from === me.id ? d.answer !== 'no' : d.answer === 'yes') ? [`<a class="btn primary x" href="#/club/${c.id}/match/defi${d.id}" aria-label="Déclarer le match" title="Déclarer le match">${checkIcon}</a>`] : []),
      ...(d.from === me.id ? [`<button type="button" data-duel="${d.id}" data-do="cancel" class="x" aria-label="Annuler le défi" title="Annuler le défi">${crossIcon}</button>`] : []),
    ];
    const reply = d.to === me.id && !d.answer ? `<div class="row reply">${d.pairs ? `<label class="small">Mon partenaire<select data-mate="${d.id}">${mateOptions(c, [d.from, d.to, d.mate])}</select></label>` : ''}<button type="button" class="primary" data-duel="${d.id}" data-do="yes">Je relève !</button><button type="button" data-duel="${d.id}" data-do="no">Pas cette fois</button></div>` : '';
    return `<li class="duel">${mascot(d.from === me.id ? d.to : d.from)}<p><strong>${d.from === me.id ? `Tu as défié ${link(d.to)}` : `${link(d.from)} te défie`}</strong>${d.pairs ? teams(d) : ''}<br><span class="small soft"><span role="img" aria-label="${d.pairs ? '2 contre 2' : '1 contre 1'}" title="${d.pairs ? '2 contre 2' : '1 contre 1'}">${discIcon(d.pairs ? 'D' : 'S')}</span> ${left}${state}</span></p>${icons.length ? `<div class="icons">${icons.join('')}</div>` : ''}${reply}</li>`;
  };
  return list.length ? `<ul class="list">${list.map(item).join('')}</ul>` : '';
}
function bindDuels({ c, me, reload }) {
  onClick('[data-duel]', async (b) => {
    const { duel, do: act } = b.dataset;
    if (act === 'cancel') { await api('DELETE', `/clubs/${c.id}/duels/${duel}`, { me: me.id }); toast('Défi retiré.'); }
    else { await api('POST', `/clubs/${c.id}/duels/${duel}`, { me: me.id, answer: act, mate: $(`[data-mate="${duel}"]`)?.value }); toast(act === 'yes' ? 'Défi accepté. Rendez-vous sur le court !' : 'Réponse envoyée.'); }
    await reload();
  });
}
/** Défis sur la fiche d'un joueur : ceux en cours, et de quoi le défier. */
function duelCard(ctx, p) {
  const { c, me } = ctx, mine = p === me, list = duelList(ctx, (d) => d.from === p.id || d.to === p.id);
  const form = !me || mine ? '' : `<form id="defy" class="stack"><div class="seg sizes" role="group" aria-label="Nombre de joueurs">${[['', 'S', '1 contre 1'], ['2', 'D', '2 contre 2']].map(([k, d, l]) => `<button type="button" data-pairs="${k}" aria-pressed="${!k}">${discIcon(d)}<span>${l}</span></button>`).join('')}</div>
    <label id="mate" hidden>Mon partenaire<select name="mate">${mateOptions(c, [me.id, p.id])}</select><small>${esc(p.name)} choisira le sien.</small></label><p class="error" role="alert"></p><div class="row"><button class="primary">Lancer le défi</button></div></form>`;
  if (!list && !form && !mine) return '';
  return `<section class="card stack duels" id="duels"><h2>${racketsIcon} ${form ? `Défier ${esc(p.name)}` : 'Mes défis'}</h2>${duelInfo()}${list || (mine ? `<p class="soft">Aucun défi en cours. Pour en lancer un, ouvre la fiche d’un <a href="#/club/${c.id}/joueurs">joueur</a>.</p>` : '')}${form}</section>`;
}
/** Face-à-face animé au lancement d'un défi. Il se ferme tout seul, ou d'un toucher ; rien si les animations sont réduites. */
function clash(me, p) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const d = document.createElement('div');
  d.className = 'clash';
  d.setAttribute('aria-hidden', 'true'); // le message qui suit dit la même chose
  d.innerHTML = `<div class="ring"><div class="left">${mascot(me.id)}<b>${esc(me.name)}</b></div><span class="swords">${racketsIcon}</span><div class="right">${mascot(p.id)}<b>${esc(p.name)}</b></div></div><strong>Défi lancé !</strong>`;
  const end = () => { clearTimeout(timer); d.remove(); }, timer = setTimeout(end, 2400);
  d.addEventListener('click', end);
  document.body.append(d);
}
function bindDefy({ c, me, reload }, p) {
  if (!$('#defy')) return;
  let pairs = false;
  $$('[data-pairs]').forEach((b) => b.addEventListener('click', () => { pairs = !!b.dataset.pairs; $$('[data-pairs]').forEach((x) => x.setAttribute('aria-pressed', x === b)); $('#mate').hidden = !pairs; }));
  onSubmit($('#defy'), async (f) => { await api('POST', `/clubs/${c.id}/duels`, { me: me.id, to: p.id, pairs, mate: f.mate }); clash(me, p); toast(`${p.name} est au défi ! Tu as ${DUEL_DAYS} jours.`); await reload(); });
}
const duelLine = (m, byId) => (m.duels || []).map((d) => `<span class="played">${racketsIcon} Défi relevé : ${esc(byId.get(d.from).name)} contre ${esc(byId.get(d.to).name)}</span>`).join('');

const crownLine = (m, byId) => { const k = m.crown; return k ? `<span class="played">👑 ${esc(byId.get(k.to).name)} devient ${byId.get(k.to).gender === 'F' ? 'reine' : 'roi'} du terrain${k.from ? `, à la place ${of(byId.get(k.from).name)}` : ''}</span>` : ''; };
/** Roi du terrain, en haut du classement. Rien hors saison, ni avant le premier match. */
function throne(c, me, byId) {
  if (c.season.over || !c.players.some((p) => p.season)) return '';
  const p = byId.get(c.king?.id), she = p?.gender === 'F', { days, limit } = c.king || {}, since = days > 1 ? `depuis ${days} jours` : days ? 'depuis hier' : 'depuis aujourd’hui';
  const text = !p ? ['👑 La couronne est à prendre !', 'Elle ira au prochain vainqueur d’un match.']
    : p === me ? [`👑 Tu es ${she ? 'la reine' : 'le roi'} du terrain ${since}`, `Rejoue d’ici au ${seasonDay(limit)} pour garder ta couronne.`]
      : [`👑 <a href="#/club/${c.id}/joueur/${p.id}">${esc(p.name)}</a> est ${she ? 'la reine' : 'le roi'} du terrain ${since}`, `Bats-${she ? 'la' : 'le'} pour prendre sa place.`];
  return `<section class="card throne">${p ? mascot(p.id, { crown: true }) : ''}<p><strong>${text[0]}</strong><br><span class="small">${text[1]}</span></p>${infoButton('crown', 'Comment marche la couronne ?')}${infoDialog('crown', 'Roi ou reine du terrain', [
    ['👑', 'Prendre la couronne', 'Bats la personne qui la porte, en simple, en double ou en mixte. Le premier vainqueur de la saison la prend.'],
    ['💪', 'Garder la couronne', 'Tant que tu gagnes, tu la gardes. À 2 contre 2 aussi : elle ne passe jamais à ton partenaire.'],
    ['👥', 'Battre le roi ou la reine à 2', 'La couronne va à un seul des deux vainqueurs : le moins bien classé, d’après sa cote dans la discipline jouée.'],
    ['⏳', `${CROWN_DAYS} jours`, 'Sans jouer pendant ce délai, on perd la couronne. Le prochain vainqueur du club la prend.'],
    ['🏅', 'À gagner', 'Le badge « Tête couronnée ». La couronne ne rapporte pas de points en plus.'],
  ])}</section>`;
}
function board({ c, me, byId, body, reload }) {
  const duels = duelList({ c, me, byId });
  const ranked = c.players.filter((p) => p.active && p.stats.played).sort((a, b) => b.stats.points - a.stats.points || b.stats.won / b.stats.played - a.stats.won / a.stats.played);
  ranked.forEach((p, i) => { const q = ranked[i - 1]; p.rank = q && q.stats.points === p.stats.points ? q.rank : i + 1; });
  const nth = (p) => p.rank + (p.rank === 1 ? (p.gender === 'F' ? 're' : 'er') : 'e');
  const spot = (p, cls) => `<a class="${cls}" href="#/club/${c.id}/joueur/${p.id}">${mascot(p.id, { crown: p.king })}<span>${esc(p.name)}${armedIcon(p)}</span><span class="step"><b>${p.stats.points}</b>${nth(p)}</span></a>`;
  body.innerHTML = `${me?.boosts.stock.length && !me.boosts.armed ? `<a class="card boostcall" href="#/club/${c.id}/joueur/${me.id}">${me.boosts.stock.map((k) => `<span class="emoji">${boost(k).icon}</span>`).join('')}<span><strong>${me.boosts.stock.length > 1 ? `Tu as ${me.boosts.stock.length} bonus à jouer` : 'Tu as un bonus à jouer'}</strong><br><span class="small">Active-le avant ton prochain match.</span></span></a>` : ''}${duels ? `<section class="card stack duels"><h2>${racketsIcon} Mes défis</h2>${duelInfo()}${duels}</section>` : ''}${throne(c, me, byId)}${filters(c)}
    ${ranked.length >= 3 ? `<div class="podium">${spot(ranked[1], 'second')}${spot(ranked[0], 'first')}${spot(ranked[2], 'third')}<button type="button" id="share" aria-label="Partager le podium" title="Partager le podium">${shareIcon}</button></div>` : ''}
    ${ranked.length ? `<ol class="ranks">${ranked.slice(ranked.length >= 3 ? 3 : 0).map((p) => `<li class="${p === me ? 'me' : ''}"><a href="#/club/${c.id}/joueur/${p.id}"><span class="pos">${p.rank}</span>${mascot(p.id, { crown: p.king })}<span><strong>${esc(p.name)}</strong>${armedIcon(p)} ${p.stats.streak >= 3 ? `<span class="hot">${p.stats.streak} victoires de suite</span>` : ''}<br><span class="small soft">${plural(p.stats.won, 'victoire')} en ${plural(p.stats.played, 'match')}, ${plural(won(p.badges).length, 'badge')}</span></span><span class="pts">${p.stats.points}</span></a></li>`).join('')}</ol>`
      : `<div class="card who">${mascot(4)}<div class="stack"><h2>Le court est vide !</h2><p class="soft">Aucun match sur cette période. Le premier qui joue prend la tête du classement.</p></div></div>`}`;
  onClick('[data-k]', async (b) => { view[b.dataset.k] = b.dataset.v; await reload(); });
  bindDuels({ c, me, reload });
  bindInfo();
  onClick('#share', async () => {
    const subtitle = `${periodName(c)}, ${view.disc ? DISC[view.disc].toLowerCase() : 'toutes disciplines'}`;
    const image = await podiumImage({ club: c.name, subtitle, site: location.host, places: ranked.slice(0, 3).map((p) => ({ id: p.id, name: p.name, points: p.stats.points, king: p.king, label: nth(p) })) });
    if (await shareImage(image, 'podium-smashboard.png', `Le podium de ${c.name} : ${subtitle}`) === 'saved') toast('Image du podium téléchargée.');
  });
}

/** Réactions d'un match : celles reçues, puis le bouton qui ouvre le choix et montre qui a réagi. */
function reactions(m, me, byId, open) {
  const by = (k) => m.reactions.filter((r) => r[1] === k).map((r) => r[0]), mine = m.reactions.find((r) => r[0] === me?.id)?.[1];
  const got = REACTIONS.filter(([k]) => by(k).length), who = (k) => by(k).map((i) => esc(byId.get(i).name)).join(', ');
  const chip = ([k, icon, label]) => `<button type="button" ${me ? '' : 'disabled'} data-react="${k}" aria-pressed="${k === mine}" title="${who(k)}" aria-label="${label}, ${by(k).length}">${icon} ${by(k).length}</button>`;
  return `${got.map(chip).join('')}${me ? `<button type="button" data-open aria-expanded="${open}">${open ? 'Fermer' : mine ? 'Changer' : 'Réagir'}</button>` : ''}
    ${open ? `<div class="palette" role="group" aria-label="Choisir une réaction">${REACTIONS.map(([k, icon, label]) => `<button type="button" data-react="${k}" aria-pressed="${k === mine}" title="${label}" aria-label="${label}">${icon}</button>`).join('')}</div>${got.length ? `<p class="small soft">${got.map(([k, icon]) => `${icon} ${who(k)}`).join('<br>')}</p>` : ''}` : ''}`;
}
function bindReactions({ c, me, byId, body, matches }) {
  if (!me) return;
  $$('.reacts', body).forEach((box) => box.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const m = matches.find((x) => x.id === Number(box.dataset.match)), draw = (open) => { box.innerHTML = reactions(m, me, byId, open); };
    if ('open' in b.dataset) { draw(b.getAttribute('aria-expanded') !== 'true'); $('[data-open]', box).focus(); return; }
    $$('button', box).forEach((x) => (x.disabled = true));
    try { m.reactions = (await api('POST', `/clubs/${c.id}/matches/${m.id}/reaction`, { me: me.id, kind: b.getAttribute('aria-pressed') === 'true' ? '' : b.dataset.react })).reactions; } catch (x) { toast(x.message); }
    draw(false); $('[data-open]', box).focus();
  }));
}
const names = (ids, byId) => ids.map((i) => esc(byId.get(i).name)).join(' et ');
/** Match où un camp compte plus de femmes que l'autre. */
const mixedSides = (m, byId) => matchKind(...[m.a, m.b].map((ids) => ids.map((i) => byId.get(i)?.gender))).women !== 0;
function matchList(ms, c, byId, me) {
  const line = (m, side) => { const win = m.winner === side, ids = side === 'A' ? m.a : m.b, k = side === 'A' ? 0 : 1; return `<span class="faces">${ids.map((i) => mascot(i)).join('')}</span><span class="${win ? 'win' : 'lost'}">${names(ids, byId)}</span><span class="score">${m.sets.map((s) => `<span class="${s[k] > s[1 - k] ? 'win' : 'lost'}">${s[k]}</span>`).join(' ')}</span><span class="gain ${win ? 'win' : ''}" title="Points gagnés">+${ids.length === 1 ? pointsOf(m, ids[0]) : m['pts' + side]}</span>`; };
  return `<ul class="list">${ms.map((m) => `<li class="match">${line(m, 'A')}${line(m, 'B')}<span class="soft small meta">${mixedSides(m, byId) ? `<span class="inter">${discIcon(m.disc === 'S' ? 'M' : 'I')}${DISC[m.disc]} intergenre</span> ` : DISC[m.disc] + ', '}déclaré par ${esc(c.shortOf(m.author))}${m.halved ? ', points divisés par deux' : ''}${m.off ? ', <strong>hors saison</strong>' : ''}${crownLine(m, byId)}${duelLine(m, byId)}${boostLines(m, byId)}</span>${m.canEdit ? `<a class="small" href="#/club/${c.id}/match/${m.id}">Corriger</a>` : ''}<div class="reacts" data-match="${m.id}">${reactions(m, me, byId, false)}</div></li>`).join('')}</ul>`;
}
/**
 * Liste de matchs par jour, avec « Voir plus ». Remplit `box` et renvoie la première réponse du serveur.
 * `ctx.matches` garde les matchs affichés, pour les réactions.
 */
async function matchFeed(ctx, box, query) {
  const { c, me, byId } = ctx, load = (after) => api('GET', `/clubs/${c.id}/matches?${new URLSearchParams({ ...query, ...(after && { after }) })}`);
  const first = await load(), year = new Date().getUTCFullYear();
  let list = first.matches, more = first.more;
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const title = (t) => new Date(t).toLocaleDateString('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', ...(new Date(t).getUTCFullYear() !== year && { year: 'numeric' }) }).replace(/^./, (x) => x.toUpperCase()).replace(/ 1 /, ' 1er ');
  const draw = () => {
    const days = [...Map.groupBy(list, (m) => day(m.played_at)).values()];
    box.innerHTML = days.map((ms) => `<section class="card"><h3>${title(ms[0].played_at)}</h3>${matchList(ms, c, byId, me)}</section>`).join('')
      + (more ? `<div class="more"><button type="button" data-more>Voir plus</button><span class="small soft">${list.length} sur ${first.total}</span></div>` : '');
    bindReactions({ c, me, byId, body: box, matches: list });
    $('[data-more]', box)?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      const shown = list.length, last = list.at(-1);
      try { const next = await load(`${last.played_at}.${last.id}`); list = [...list, ...next.matches]; more = next.more; } catch (x) { toast(x.message); e.target.disabled = false; return; }
      draw();
      const li = $$('.match', box)[shown]; if (li) { li.tabIndex = -1; li.focus({ preventScroll: true }); } // la lecture reprend au premier nouveau match
    });
  };
  draw();
  return first;
}

let onlyMine = false;
async function matches(ctx) {
  const { me, body } = ctx, when = { week: 'cette semaine', month: 'ce mois-ci', season: ctx.c.season.over ? 'sur la dernière saison' : 'cette saison', all: 'depuis le début' }[view.period];
  body.innerHTML = `${filters(ctx.c)}<div class="row between"><p id="total" aria-live="polite">Chargement des matchs…</p>${me ? `<button id="mine" aria-pressed="${onlyMine}">Mes matchs</button>` : ''}</div><div id="feed" class="stack"></div>`;
  const total = $('#total', body), box = $('#feed', body);
  const again = async (sel) => { await matches(ctx); $(sel, body)?.focus({ preventScroll: true }); };
  onClick('[data-k]', async (b) => { view[b.dataset.k] = b.dataset.v; await again(`[data-k="${b.dataset.k}"][data-v="${b.dataset.v}"]`); });
  onClick('#mine', async () => { onlyMine = !onlyMine; await again('#mine'); });
  const { total: n, counts } = await matchFeed(ctx, box, { ...view, ...(onlyMine && me && { player: me.id }) });
  const all = counts.S + counts.D + counts.M, mine = onlyMine && me ? ' avec toi' : '';
  const parts = [[counts.S, 'simple'], [counts.D, 'double'], [counts.M, 'mixte']].filter(([k]) => k).map(([k, w]) => plural(k, w));
  total.innerHTML = view.disc ? `<strong>${plural(n, 'match')} en ${DISC[view.disc].toLowerCase()}</strong>${mine} ${when}${all ? `, sur ${all}` : ''}` : `<strong>${plural(n, 'match')}</strong>${mine} ${when}${parts.length > 1 ? ` : ${parts.join(', ')}` : ''}`;
  if (!n) box.innerHTML = `<div class="card who">${mascot(3)}<div class="stack"><h2>Silence dans le gymnase</h2><p class="soft">Aucun match à afficher avec ces choix. Qui se lance ?</p></div></div>`;
}

async function stats(ctx) {
  const { c, byId, body } = ctx, s = await api('GET', `/clubs/${c.id}/stats?${new URLSearchParams({ period: view.period })}`);
  const link = (id) => `<a href="#/club/${c.id}/joueur/${id}">${esc(byId.get(id)?.name ?? 'Ancien joueur')}</a>`;
  const empty = `<div class="card who">${mascot(2)}<div class="stack"><h2>Rien à compter</h2><p class="soft">Aucun match sur cette période. Essaies-en une autre.</p></div></div>`;
  body.innerHTML = `<div class="row">${periods()}</div>${seasonNote(c)}${statsPage(s, { link, face: (id) => mascot(id), icon: discIcon, boosts: BOOSTS, empty })}`;
  bindStats(body);
  onClick('[data-k]', async (b) => { view.period = b.dataset.v; await stats(ctx); $(`[data-v="${b.dataset.v}"]`, body)?.focus({ preventScroll: true }); });
}

function players({ c, body }) {
  body.innerHTML = `<div class="card"><table><thead><tr><th>Joueur</th><th class="n">Simple</th><th class="n">Double</th><th class="n">Mixte</th><th class="opt">Cotes</th></tr></thead><tbody>
    ${c.players.filter((p) => p.active).map((p) => `<tr><td><a href="#/club/${c.id}/joueur/${p.id}">${mascot(p.id)}${esc(p.name)}</a>${minorTag(p)}</td><td class="n">${showCote(p, 's')}</td><td class="n">${showCote(p, 'd')}</td><td class="n">${showCote(p, 'm')}</td><td class="opt small soft">${Math.max(p.at_s, p.at_d, p.at_m) ? `${p.verified ? 'Vérifiées' : 'Déclarées'} le ${fmtDate(Math.max(p.at_s, p.at_d, p.at_m))}` : 'Lues au premier match'}</td></tr>`).join('')}</tbody></table></div>
    <section class="card stack" id="find"><h2>Ajouter un joueur</h2>${finder(c, 'Ajouter')}</section>`;
  bindFinder(c, async (p) => { const r = await addFromFfbad(c.id, p); toast(`${splitName(r.name)[0]} est dans la liste.`); route(); });
}

function player({ c, me, byId, body, reload }, pid) {
  const p = byId.get(Number(pid));
  if (!p) { body.innerHTML = '<p>Joueur introuvable.</p>'; return; }
  body.innerHTML = `<div class="card who">${mascot(p.id, { crown: p.king })}<div class="stack"><div><h2>${esc(p.name)}${armedIcon(p)}</h2>${minorTag(p)}<p>${level(p.season)}</p></div><div class="stats">${stat('Points', starIcon, p.stats.points)}${stat('Victoires', cupIcon, `${p.stats.won}/${p.stats.played}`)}<i class="br"></i>${[['s', 'simple'], ['d', 'double'], ['m', 'mixte']].map(([d, l]) => stat(`Cote en ${l}`, discIcon(d.toUpperCase()), showCote(p, d))).join('')}</div></div>
      ${infoButton('stats', 'À propos de ces chiffres')}</div>
    ${infoDialog('stats', 'Ces chiffres', [[starIcon, 'Points', 'Sur la période choisie dans le classement.'], [cupIcon, 'Victoires', 'Matchs gagnés sur matchs joués, sur la même période.'], [discIcon('S') + discIcon('D') + discIcon('M'), 'Cotes en simple, double et mixte', Math.max(p.at_s, p.at_d, p.at_m) ? `${p.verified ? 'Vérifiées' : 'Déclarées'}, du ${fmtDate(Math.max(p.at_s, p.at_d, p.at_m))}.` : 'Lues au premier match.']],
      p.linked ? `<a href="${esc(ffbadLink(p))}" target="_blank" rel="noopener noreferrer">Voir sur MyFFBaD</a>` : '')}
    ${p.active ? duelCard({ c, me, byId }, p) : ''}
    ${p.active && !c.season.over ? boostCard(p, p === me, c.admin) : ''}
    ${p.medals.length ? `<section class="stack"><h2>${p.medals.length > 1 ? 'Médailles' : 'Médaille'} de saison</h2><ul class="badges">${p.medals.map((m) => `<li class="got">${podiumIcon(m.place)}<span><strong>${PODIUM[m.place]}</strong><span class="small">Saison ${m.season}, ${m.points.toLocaleString('fr-FR')} points</span></span></li>`).join('')}</ul></section>` : ''}
    <section class="stack"><h2>Badges : ${won(p.badges).length} sur ${BADGES.length}</h2>${badgeList(p.badges)}</section>
    <section class="stack"><h2>Derniers matchs</h2><div id="feed" class="stack"><p class="soft">Chargement des matchs…</p></div></section>
    ${p.active && !p.linked && (p === me || c.admin) ? `<section class="card stack" id="find"><h2>Cotes automatiques</h2><p class="soft small">Relie cette fiche à MyFFBaD : les cotes seront relues à chaque match.</p>${finder(c, 'Relier', p.full)}</section>` : ''}
    ${p.active && c.admin ? `<details class="card"><summary>Modifier les cotes</summary><form id="edit" class="stack">${cotesFields(p)}<p class="error" role="alert"></p><button>Enregistrer</button></form></details>` : ''}
    <div class="row">${p === me ? '<button id="switch">Ce n’est pas moi</button>' : ''}${c.admin && p.active ? '<button id="del" class="danger">Retirer du club</button>' : ''}</div>`;
  if ($('#find')) bindFinder(c, async (x) => { await addFromFfbad(c.id, x, p.id); toast('Fiche reliée à MyFFBaD.'); await reload(); }, { link: true });
  bindDuels({ c, me, reload });
  bindDefy({ c, me, reload }, p);
  const feed = $('#feed', body);
  matchFeed({ c, me, byId }, feed, { period: 'all', player: p.id }).then(({ total }) => { if (!total) feed.innerHTML = '<p class="soft">Aucun match pour l’instant.</p>'; }).catch((e) => { feed.innerHTML = `<p class="error">${esc(e.message)}</p>`; });
  if ($('#edit')) onSubmit($('#edit'), async (f) => { await api('PATCH', `/clubs/${c.id}/players/${p.id}`, f); toast('Cotes enregistrées. Elles comptent pour les prochains matchs.'); await reload(); });
  onClick('[data-boost]', async (b) => {
    const kind = b.dataset.boost;
    await api('POST', `/clubs/${c.id}/boost`, { me: p.id, kind });
    toast(kind ? `${boost(kind).name} activé ! Tu as 10 minutes pour changer d’avis.` : 'Bonus remis en réserve.');
    await reload();
  });
  bindInfo();
  onClick('#switch', () => { setMe(c.id, null); location.hash = `#/club/${c.id}`; });
  onClick('#del', async () => { if (!confirm(`Retirer ${p.name} ? Ses matchs restent, sans son nom. C’est définitif.`)) return; await api('DELETE', `/clubs/${c.id}/players/${p.id}`); location.hash = `#/club/${c.id}/joueurs`; });
}

const oneMatch = async (clubId, id) => (await api('GET', `/clubs/${clubId}/matches?id=${id}`)).matches[0];
async function matchForm({ c, me, byId, body }, mid) {
  const found = /^\d+$/.test(mid) ? await oneMatch(c.id, mid) : null, old = found?.canEdit ? found : null;
  const duel = !old && c.duels.find((d) => 'defi' + d.id === mid && [d.from, d.to].includes(me?.id)); // match d'un défi : les joueurs connus sont déjà choisis
  if (mid && !old && !duel) { body.innerHTML = `<p>${mid.startsWith('defi') ? 'Ce défi n’est plus en cours.' : 'Ce match n’est pas modifiable depuis cet appareil.'}</p>`; return; }
  if (!me && !old) { body.innerHTML = `<p>Choisis d’abord <a href="#/club/${c.id}/moi">ton nom</a>.</p>`; return; }
  let pairs = old ? old.a.length === 2 : !!duel?.pairs, disc = old?.disc || 'S', women = 0, ready = true; // `ready` : assez de joueurs choisis pour connaître la discipline
  const detect = () => {
    const [a, b] = ['a', 'b'].map((s) => ids(s).map((i) => byId.get(i).gender));
    const size = pairs ? 2 : 1, full = a.length === size && b.length === size;
    ready = !pairs || full;
    ({ disc, women } = full ? matchKind(a, b) : { disc: pairs ? 'D' : 'S', women: 0 });
    $('#kind').innerHTML = ready ? `${discIcon(disc)}<strong>${DISC[disc]}</strong>${women ? `<span class="small">Bonus féminin à ${women > 0 ? 'gauche' : 'droite'} : ${Math.abs(women) * WOMAN_BONUS} points de cote en moins dans le calcul.</span>` : ''}` : '<span class="small">Double ou mixte ? Choisis les quatre joueurs, le site trouve tout seul.</span>';
  };
  const sel = duel ? { a1: duel.from, a2: duel.mate, b1: duel.to, b2: duel.toMate } : { a1: old?.a[0] ?? me.id, a2: old?.a[1], b1: old?.b[0], b2: old?.b[1] };
  const options = (v) => `<option value="">Choisir</option>` + c.players.filter((p) => p.active || p.id === v).map((p) => `<option value="${p.id}" ${p.id === v ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const pick = (k) => `<div><select name="${k}" required aria-label="${k[0] === 'a' ? 'Camp de gauche' : 'Camp de droite'}, joueur ${k[1]}">${options(sel[k])}</select><span class="rate" data-rate="${k}"></span></div>`;
  body.innerHTML = `<form class="card stack"><h2>${old ? 'Corriger le match' : 'Déclarer un match'}</h2>
    <div class="seg sizes" role="group" aria-label="Nombre de joueurs">${[['', 'S', '1 contre 1'], ['2', 'D', '2 contre 2']].map(([k, d, l]) => `<button type="button" data-d="${k}">${discIcon(d)}<span>${l}</span></button>`).join('')}</div>
    <p id="kind" aria-live="polite"></p>
    <div class="court"><div class="lines halves"><div id="A"></div><div id="B"></div></div><p class="odds" aria-live="polite"></p></div>
    <div id="cotes"></div>
    <div><h2>Score</h2><p class="soft small">2 sets gagnants de ${old?.target || 15} points.</p></div>
    <div class="sets">${[0, 1, 2].map((i) => `<div class="set" ${i === 2 ? 'id="set3" hidden' : ''}><span>${i + 1}${i ? 'e' : 'er'} set</span>${[0, 1].map((s) => `<input name="s${i}${s}" type="number" inputmode="numeric" min="0" max="30" aria-label="Set ${i + 1}, ${s ? 'camp de droite' : 'camp de gauche'}" value="${old?.sets[i]?.[s] ?? ''}" required ${i === 2 ? 'disabled' : ''}>`).join('<span>-</span>')}<p class="oops small" id="oops${i}" aria-live="polite"></p></div>`).join('')}</div>
    <label>Date<input name="played_at" type="date" required max="${today()}" value="${old ? new Date(old.played_at).toISOString().slice(0, 10) : today()}"></label>
    <p class="error" role="alert"></p><div class="row send"><button class="primary">${old ? 'Enregistrer la correction' : 'Enregistrer le match'}</button>${old ? '<button type="button" id="del" class="danger">Supprimer le match</button>' : ''}</div></form>`;
  const ids = (s) => [sel[s + 1], pairs ? sel[s + 2] : null].filter(Boolean);
  const typed = {}, key = (i) => disc + i; // cotes corrigées par le créateur, seulement sur un match déjà déclaré
  // Joueurs reliés dont la cote date d'avant la dernière mise à jour : on la lit sur MyFFBaD.
  const reading = new Map(), failed = new Set();
  const read = (i) => {
    const p = byId.get(i), at = 'at_' + disc.toLowerCase();
    if (old || !p.linked || p[at] >= lastUpdate() || reading.has(i) || failed.has(i)) return;
    reading.set(i, api('POST', `/clubs/${c.id}/ffbad/refresh/${i}`).then((r) => { Object.assign(p, { cote_s: r.cote_s, cote_d: r.cote_d, cote_m: r.cote_m, at_s: r.at, at_d: r.at, at_m: r.at, read: true }); }, () => {})
      .finally(() => { failed.add(i); reading.delete(i); if ($('#cotes')) { cotes(); odds(); } }));
  };
  const coteOf = (i) => Number(typed[key(i)]) || byId.get(i)['cote_' + disc.toLowerCase()];
  const unknown = (i) => !byId.get(i)['at_' + disc.toLowerCase()] && typed[key(i)] == null;
  // Cote de chaque joueur, sous son nom ; datée si elle n'a pas pu être mise à jour.
  const rate = (i) => {
    const p = byId.get(i), t = p['at_' + disc.toLowerCase()];
    if (reading.has(i)) return 'Cote : lecture…';
    if (unknown(i)) return 'Cote inconnue';
    return `Cote <b>${coteOf(i)}</b>${!old && !p.read && t < lastUpdate() ? ` <small>(${new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'numeric' })})</small>` : ''}`;
  };
  const rates = () => $$('[data-rate]').forEach((x) => { const i = sel[x.dataset.rate]; x.innerHTML = i && ready ? rate(i) : ''; });
  const cotes = () => {
    const list = [...ids('a'), ...ids('b')];
    list.forEach(read);
    rates();
    if (!old || !c.admin || !ready) { $('#cotes').innerHTML = ''; return; }
    $('#cotes').innerHTML = `<div class="stack"><div><h2>Cotes en ${DISC[disc].toLowerCase()}</h2><p class="soft small">Change une cote seulement si elle était fausse : les points du match seront recalculés.</p></div><ul class="list cotes">${list.map((i) => { const p = byId.get(i); return `<li>${mascot(i)}<strong>${esc(p.name)}</strong><input type="number" inputmode="numeric" min="400" max="4000" data-c="${i}" aria-label="Cote de ${esc(p.name)}" required value="${unknown(i) ? '' : coteOf(i)}"></li>`; }).join('')}</ul></div>`;
    $$('[data-c]').forEach((x) => x.addEventListener('input', () => { typed[key(x.dataset.c)] = x.value || undefined; if (x.checkValidity()) { rates(); odds(); } }));
  };
  const odds = () => {
    const all = [...ids('a'), ...ids('b')], missing = all.filter(unknown), box = $('.odds');
    const [a, b] = ['a', 'b'].map((s) => ids(s).map(coteOf)), n = pairs ? 2 : 1;
    for (const s of ['a', 'b']) $(`#${s.toUpperCase()} .faces`).innerHTML = ids(s).map((i) => mascot(i)).join('');
    if (a.length < n || b.length < n) { box.textContent = 'Qui s’y colle ? Choisis les joueurs pour voir les pronostics.'; return; }
    if (missing.length) {
      const who = missing.map((i) => (c.admin && !old ? `<a href="#/club/${c.id}/joueur/${i}">${esc(byId.get(i).name)}</a>` : esc(byId.get(i).name))).join(', ');
      box.innerHTML = reading.size ? 'Les bookmakers consultent MyFFBaD…' : `<span>Il manque une cote : ${who}.</span><span class="small">${old && c.admin ? 'Indique-la ci-dessous.' : c.admin ? 'Indique-la sur sa fiche avant de déclarer le match.' : 'Le créateur du club doit l’indiquer sur sa fiche avant de déclarer le match.'}</span>`;
      return;
    }
    const p = withBonus(winProbability(pairCote(a), pairCote(b)), women);
    const gap = Math.abs(p - 0.5), left = Math.round(p * 100);
    box.innerHTML = `<strong>${gap < 0.06 ? 'Ça va se jouer au filet !' : gap < 0.2 ? 'Léger avantage à ' + (p > 0.5 ? 'gauche' : 'droite') : gap < 0.35 ? 'Exploit en vue à ' + (p > 0.5 ? 'droite' : 'gauche') + ' ?' : 'David contre Goliath !'}</strong>
      <div class="chances" role="img" aria-label="Chances de gagner : gauche ${left} %, droite ${100 - left} %"><span>${left} %</span><span>${100 - left} %</span></div>
      <div class="gains"><b>+${winPoints(p)}</b><span class="small">points si victoire</span><b>+${winPoints(1 - p)}</b></div>${old ? '' : all.map((i) => byId.get(i)).filter((x) => x.king).map((x) => `<span class="small">👑 ${esc(x.name)} remet sa couronne en jeu</span>`).join('') + all.map((i) => byId.get(i)).filter((x) => x.boosts.armed).map((x) => { const b = boost(x.boosts.armed.kind), from = x.boosts.armed.at + BOOST_LOCK; return `<span class="small">${b.icon} ${b.name} ${of(x.name)}${from > Date.now() ? `, à partir de ${hour(from)}` : ''}</span>`; }).join('')}`;
    [p, 1 - p].forEach((x, k) => { $$('.chances span', box)[k].style.flexGrow = x; });
  };
  // Un joueur n'est qu'à une place : il est grisé dans les autres listes.
  const taken = () => {
    const lists = $$('.halves select'), used = lists.map((x) => x.value).filter(Boolean);
    for (const x of lists) for (const o of x.options) o.disabled = o.value !== x.value && used.includes(o.value);
  };
  const draw = () => {
    const seen = new Set();
    for (const k of pairs ? ['a1', 'b1', 'a2', 'b2'] : ['a1', 'b1']) { if (seen.has(sel[k])) sel[k] = undefined; seen.add(sel[k]); }
    for (const s of ['a', 'b']) $('#' + s.toUpperCase()).innerHTML = '<div class="faces"></div>' + pick(s + '1') + (pairs ? pick(s + '2') : '');
    $$('[data-d]').forEach((b) => b.setAttribute('aria-pressed', !!b.dataset.d === pairs));
    $$('.halves select').forEach((x) => x.addEventListener('change', () => { sel[x.name] = Number(x.value) || undefined; taken(); detect(); cotes(); odds(); }));
    taken(); detect(); cotes(); odds();
  };
  $$('[data-d]').forEach((b) => b.addEventListener('click', () => { pairs = !!b.dataset.d; draw(); }));
  draw();
  // Le 3e set n'apparaît que si chaque camp a gagné un des deux premiers. Caché, il garde sa saisie mais n'est pas envoyé.
  const third = $('#set3', body);
  const decider = (e) => {
    const w = [0, 1, 2].map((i) => {
      const inputs = [0, 1].map((s) => $(`[name=s${i}${s}]`, body)), empty = inputs.some((x) => x.value === ''), score = inputs.map((x) => Number(x.value));
      const problem = empty ? '' : setError(score, old?.target || 15), note = $(`#oops${i}`, body);
      inputs[1].setCustomValidity(problem); // empêche l'envoi
      // le message s'affiche en quittant la case, pas pendant la frappe ; ensuite il suit la saisie
      if (!problem || note.textContent || (e?.type === 'change' && inputs.includes(e.target))) note.textContent = problem;
      inputs.forEach((x) => x.setAttribute('aria-invalid', !!note.textContent));
      return empty || problem ? null : score[0] > score[1];
    }).slice(0, 2);
    third.hidden = w.includes(null) || w[0] === w[1];
    $$('input', third).forEach((x) => { x.disabled = third.hidden; });
  };
  $$('.set input', body).forEach((x) => ['input', 'change'].forEach((t) => x.addEventListener(t, decider)));
  decider();
  onSubmit($('form', body), async (f) => {
    const sets = (third.hidden ? [0, 1] : [0, 1, 2]).map((i) => [0, 1].map((s) => (f[`s${i}${s}`] === '' ? null : Number(f[`s${i}${s}`]))));
    if (reading.size) { await Promise.all(reading.values()); if (!$('form', body).reportValidity()) return; }
    const send = (again) => api(old ? 'PATCH' : 'POST', `/clubs/${c.id}/matches${old ? '/' + old.id : ''}`, { again, me: me?.id, a: ids('a'), b: ids('b'), sets, played_at: f.played_at,
      cotes: Object.fromEntries([...ids('a'), ...ids('b')].filter((i) => typed[key(i)] != null).map((i) => [i, typed[key(i)]])) });
    let saved;
    try { saved = await send(false); } catch (x) {
      if (!x.twin) throw x;
      if (!(await askTwin(c, x.twin.author, me))) return;
      saved = await send(true);
    }
    location.hash = `#/club/${c.id}/matchs`;
    if (old) toast('Match corrigé.'); else await celebrate(c, saved.id, me.id);
  });
  onClick('#del', async () => { if (!confirm('Supprimer ce match ? C’est définitif.')) return; await api('DELETE', `/clubs/${c.id}/matches/${old.id}`); location.hash = `#/club/${c.id}/matchs`; });
}

/** Même match déjà déclaré ce jour-là : vrai si on veut quand même l'enregistrer. */
function askTwin(c, author, me) {
  const who = c.players.find((p) => p.full === author), d = document.createElement('dialog');
  d.className = 'info';
  d.setAttribute('aria-labelledby', 'twin');
  d.innerHTML = `<div class="stack"><h2 id="twin">Match déjà déclaré</h2><p>${who && who.id === me?.id ? 'Tu as' : `${esc(who?.name || author)} a`} déjà déclaré ce match : mêmes joueurs, même score, même jour.</p><p>Est-ce un autre match, avec exactement le même score ?</p>
    <div class="row"><button type="button" class="primary" value="no" autofocus>Non, c’est le même</button><button type="button" value="yes">Oui, l’enregistrer aussi</button></div></div>`;
  document.body.append(d);
  return new Promise((done) => {
    $$('button', d).forEach((b) => b.addEventListener('click', () => d.close(b.value)));
    d.addEventListener('close', () => { d.remove(); done(d.returnValue === 'yes'); });
    d.showModal();
  });
}

/** Écran de fin de match : vainqueurs, points et badges gagnés à l'instant. */
async function celebrate(before, matchId, meId) {
  const [c, m] = await Promise.all([loadClub(before.id), oneMatch(before.id, matchId)]);
  if (!m) { toast('Match enregistré.'); return; }
  const byId = new Map(c.players.map((p) => [p.id, p])), side = m.winner, winners = side === 'A' ? m.a : m.b;
  const chance = side === 'A' ? m.prob_a : 1 - m.prob_a, mine = [...m.a, ...m.b].includes(meId), won = winners.includes(meId);
  const title = chance <= 0.3 ? 'Hold-up !' : mine && !won ? 'Ouille !' : 'Smash !';
  const line = mine && !won ? `La revanche est déjà dans l’air. ${pointsOf(m, meId) ? `Tu gagnes quand même +${pointsOf(m, meId)}.` : 'Quitte ou double… c’était quitte.'}` : chance <= 0.3 ? 'Personne ne l’avait vu venir.' : chance >= 0.75 ? 'Sans trembler.' : 'Quel match !';
  const fresh = [...m.a, ...m.b].flatMap((id) => {
    const had = before.players.find((p) => p.id === id)?.badges || [];
    const level = (b) => had.find((x) => x.id === b.id)?.level || 0;
    return byId.get(id).badges.filter((b) => b.level > level(b)).map((b) => ({ ...BADGES.find((x) => x.id === b.id), who: byId.get(id).name, level: b.level }));
  });
  // un bonus de plus qu'avant, sans compter celui que ce match vient de consommer
  const gained = [...m.a, ...m.b].flatMap((id) => {
    const left = [...(before.players.find((p) => p.id === id)?.boosts.stock || [])], used = left.indexOf(m.boosts?.[id]);
    if (used >= 0) left.splice(used, 1);
    return byId.get(id).boosts.stock.filter((k) => { const i = left.indexOf(k); if (i >= 0) left.splice(i, 1); return i < 0; }).map((k) => `<li class="row"><span class="emoji">${boost(k).icon}</span><span><strong>${boost(k).name}</strong><br><span class="small">${esc(byId.get(id).name)}</span></span></li>`);
  });
  const d = document.createElement('dialog');
  d.setAttribute('aria-labelledby', 'fin');
  d.innerHTML = `<div class="stack"><h2 id="fin" tabindex="-1" autofocus>${title}</h2><div class="faces">${winners.map((i) => mascot(i, { crown: byId.get(i).king })).join('')}</div>
    <p class="gain">${names(winners, byId)} : +${winners.length === 1 ? pointsOf(m, winners[0]) : m['pts' + side]}</p><p>${line}</p>${m.crown ? `<p class="small">${crownLine(m, byId)}</p>` : ''}${m.duels ? `<p class="small">${duelLine(m, byId)}</p>` : ''}${m.extra ? `<p class="small">${boostLines(m, byId)}</p>` : ''}
    ${gained.length ? `<p><strong>${gained.length > 1 ? 'Bonus gagnés' : 'Bonus gagné'}</strong></p><ul class="list boosts">${gained.join('')}</ul>` : ''}
    ${fresh.length ? `<p><strong>${fresh.length > 1 ? 'Nouveaux badges' : 'Nouveau badge'}</strong></p><ul class="badges">${fresh.map((b) => `<li class="got">${badgeIcon(b.id, b.tiers ? b.level : 0)}<span><strong>${b.name}${b.tiers ? `, ${TIERS[b.level - 1].toLowerCase()}` : ''}</strong><span class="small">${esc(b.who)}</span></span></li>`).join('')}</ul>` : ''}
    <button class="primary">Au suivant !</button></div>`;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) for (let i = 0; i < 28; i++) {
    const f = document.createElement('i');
    f.className = 'feather';
    f.style.cssText = `left:${Math.random() * 100}%;background:${['#fff', '#ffc928', '#ff7a6b', '#2fc49a'][i % 4]};animation-duration:${2 + Math.random() * 2.5}s;animation-delay:${Math.random()}s;--dx:${Math.random() * 160 - 80}px;--rot:${Math.random() * 900 - 450}deg`;
    d.append(f);
  }
  document.body.append(d);
  $('button', d).addEventListener('click', () => d.close());
  d.addEventListener('close', () => d.remove());
  d.showModal();
}

const PODIUM = [null, 'Médaille d’or', 'Médaille d’argent', 'Médaille de bronze'];
const two = (n) => String(n).padStart(2, '0');
function settings({ c, body, reload }) {
  const link = `${location.origin}/#/rejoindre/${c.code}`;
  body.innerHTML = `<section class="card stack"><h2>Inviter les joueurs</h2><p>Partage ce code ou le lien. Toute personne qui l’a peut voir le club et déclarer des matchs.</p><p class="code">${niceCode(c.code)}</p>
      <div class="row"><button id="copy" class="primary">Copier le lien d’invitation</button>${c.admin ? '<button id="renew">Changer le code</button>' : ''}</div></section>
    ${c.admin ? `<section class="card stack"><h2>Messages reçus</h2>${c.messages.length ? `<ul class="list">${c.messages.map((m) => `<li class="stack"><p><strong>${esc(m.name)}</strong> <span class="soft small">${esc(m.contact)}, ${fmtDate(m.created_at)}</span></p><p>${esc(m.body)}</p><div><button data-msg="${m.id}">Supprimer</button></div></li>`).join('')}</ul>` : '<p class="soft">Aucun message.</p>'}</section>
    ${c.ffbad_code ? '' : `<form id="ffbad" class="card stack"><h2>Code FFBaD du club</h2><p>Il manque à ce club. C’est le sigle affiché sur MyFFBaD, comme ABC35. Il sert à charger la liste des joueurs.</p>
      <label>Code<input name="ffbad_code" required maxlength="20" autocomplete="off" autocapitalize="characters"><small>Vérifie-le bien : une fois enregistré, il ne peut plus être changé.</small></label><p class="error" role="alert"></p>
      <div><button>Enregistrer le code</button></div></form>`}
    ${c.ffbad_code ? `<section class="card stack"><h2>Joueurs du club sur MyFFBaD</h2><p>Code FFBaD : <strong>${esc(c.ffbad_code)}</strong>. <a id="ffbadClub" href="${esc(clubLink(c.ffbad_num, c.ffbad_code))}" target="_blank" rel="noopener noreferrer">Voir le club sur MyFFBaD</a></p><p id="rosterInfo" aria-live="polite">Chargement de la liste du club…</p><div><button id="sync">Resynchroniser la liste</button></div><p class="soft small">Resynchronise après une nouvelle licence ou un départ. Les joueurs déjà ajoutés et leurs matchs ne changent pas.</p><div id="rosterList"></div></section>` : ''}`
    : `<details class="card"><summary>Je suis le créateur</summary><form id="admin" class="stack">${adminFields}</form>${lostForm}</details>`}
    ${c.admin ? `<form id="season" class="card stack"><h2>Dates de la saison</h2><p class="soft small">Les matchs joués en dehors, l’été par exemple, restent enregistrés et comptent pour les badges et les autres périodes, mais pas pour le classement de la saison ni pour les titres. Un changement recalcule aussi les saisons passées.</p>
      <div class="grid2">${[['start', 'Premier jour'], ['end', 'Dernier jour']].map(([k, l]) => `<fieldset><legend>${l}</legend><div class="row"><select name="${k}_d" aria-label="${l} : jour">${Array.from({ length: 31 }, (_, i) => `<option value="${two(i + 1)}" ${c.season[k].slice(3) === two(i + 1) ? 'selected' : ''}>${i ? i + 1 : '1er'}</option>`).join('')}</select><select name="${k}_m" aria-label="${l} : mois">${Array.from({ length: 12 }, (_, i) => `<option value="${two(i + 1)}" ${c.season[k].slice(0, 2) === two(i + 1) ? 'selected' : ''}>${new Date(Date.UTC(2025, i, 1)).toLocaleDateString('fr-FR', { timeZone: 'UTC', month: 'long' })}</option>`).join('')}</select></div></fieldset>`).join('')}</div>
      <p class="error" role="alert"></p><div><button>Enregistrer les dates</button></div></form>` : ''}
    ${c.admin ? `<details class="card"><summary>Changer le mot de passe créateur</summary><form id="newpass" class="stack"><label>Mot de passe actuel<input name="current" type="password" required autocomplete="current-password"></label>${newPassField}<p class="soft small">Les autres appareils en accès créateur seront déconnectés.</p><p class="error" role="alert"></p><button>Changer le mot de passe</button></form></details>` : ''}
    <div><button id="leave">Oublier ce club sur cet appareil</button></div>
    ${c.admin ? `<details class="card"><summary>Supprimer le club</summary><form id="wipe" class="stack"><p>Efface définitivement le club, tous ses joueurs, les matchs et les messages, pour tout le monde.</p><label>Mot de passe créateur<input name="password" type="password" required autocomplete="current-password"></label><p class="error" role="alert"></p><button class="danger">Supprimer définitivement le club</button></form></details>` : ''}`;
  if ($('#wipe')) onSubmit($('#wipe'), async (f) => {
    if (!confirm(`Supprimer ${c.name} et toutes ses données ? C’est irréversible.`)) return;
    await api('DELETE', `/clubs/${c.id}`, f);
    setMe(c.id, null); location.hash = '#/'; toast('Le club et ses données sont supprimés.');
  });
  onClick('#copy', async () => { try { await navigator.clipboard.writeText(link); toast('Lien copié.'); } catch { prompt('Copie ce lien :', link); } });
  onClick('#renew', async () => { if (!confirm('Changer le code ? Tous les joueurs devront entrer le nouveau.')) return; await api('POST', `/clubs/${c.id}/code`); toast('Nouveau code actif.'); await reload(); });
  onClick('[data-msg]', async (b) => { if (!confirm('Supprimer ce message ?')) return; await api('DELETE', `/clubs/${c.id}/messages/${b.dataset.msg}`); await reload(); });
  onClick('#leave', async () => { if (!confirm(c.admin ? 'Oublier ce club ? Il faudra ton mot de passe créateur pour revenir aux réglages.' : 'Oublier ce club ? Il faudra le code pour revenir.')) return; await api('POST', `/clubs/${c.id}/leave`); setMe(c.id, null); location.hash = '#/'; });
  if ($('#admin')) onSubmit($('#admin'), async (f) => { await api('POST', `/clubs/${c.id}/admin`, f); await reload(); });
  bindLost(c);
  if ($('#season')) onSubmit($('#season'), async (f) => { await api('POST', `/clubs/${c.id}/season`, { start: `${f.start_m}-${f.start_d}`, end: `${f.end_m}-${f.end_d}` }); toast('Dates enregistrées, classement recalculé.'); await reload(); });
  if ($('#newpass')) onSubmit($('#newpass'), async (f) => { await api('POST', `/clubs/${c.id}/password`, f); $('#newpass').reset(); toast('Mot de passe changé.'); });
  const drawRoster = async () => {
    const { at, num, players: list } = await api('GET', `/clubs/${c.id}/ffbad/roster`), left = list.filter((p) => !p.known);
    if (!$('#rosterInfo')) return;
    if ($('#ffbadClub')) $('#ffbadClub').href = clubLink(num, c.ffbad_code);
    $('#rosterInfo').textContent = `${plural(list.length, 'joueur')}, dont ${plural(list.length - left.length, 'déjà ajouté')}. Liste du ${fmtDate(at)}.`;
    const n = (k) => list.filter((p) => p.minor === k).length;
    const ages = [n('yes') && plural(n('yes'), 'mineur'), n('maybe') && `${plural(n('maybe'), 'junior')} de moins de 19 ans, donc peut-être mineur${n('maybe') > 1 ? 's' : ''}`].filter(Boolean);
    if (ages.length) $('#rosterInfo').textContent += ` À noter : ${ages.join(' et ')}.`;
    $('#rosterList').innerHTML = left.length ? `<form class="stack"><h3>En ajouter plusieurs</h3><p class="soft small">Les joueurs mineurs ne peuvent pas être ajoutés. Préviens les joueurs, et les parents des juniors qui n’ont pas encore 18 ans. Les cotes seront lues au premier match de chacun.</p><div class="row"><button type="button" data-all="1">Tout cocher</button><button type="button" data-all="">Tout décocher</button></div>
      <ul class="list roster">${left.map((p) => `<li><label><input type="checkbox" value="${esc(p.ffbad_id)}" ${p.minor === 'yes' ? 'disabled' : ''}><span>${esc(p.name)}${minorTag(p)}</span></label></li>`).join('')}</ul><p class="error" role="alert"></p><button class="primary">Ajouter les joueurs cochés</button></form>` : '';
    onClick('[data-all]', (x) => $$('.roster input:enabled').forEach((i) => (i.checked = !!x.dataset.all)));
    if (left.length) onSubmit($('#rosterList form'), async () => {
      const r = await api('POST', `/clubs/${c.id}/ffbad/import`, { ids: $$('.roster input:checked').map((i) => i.value) });
      toast(`${plural(r.added, 'joueur')} ajouté${r.added > 1 ? 's' : ''}.`); await reload();
    });
  };
  if ($('#rosterInfo')) drawRoster().catch((e) => { if ($('#rosterInfo')) $('#rosterInfo').textContent = e.message; });
  onClick('#sync', async (b) => {
    b.textContent = 'Synchronisation, quelques secondes…';
    try { await api('POST', `/clubs/${c.id}/ffbad/sync`); await drawRoster(); toast('Liste à jour.'); } finally { b.textContent = 'Resynchroniser la liste'; }
  });
  if ($('#ffbad')) onSubmit($('#ffbad'), async (f) => { await api('PATCH', `/clubs/${c.id}`, f); toast('Code enregistré.'); await reload(); });
}

function infos() {
  main.innerHTML = `<h1>Informations légales et données personnelles</h1>
    <section class="card stack"><h2>Éditeur</h2><p>Smashboard est édité à titre non professionnel par un particulier. Le site n’est pas officiel et n’a aucun lien avec la FFBaD.</p>
      <p>Pour une question sur le site : <a href="https://github.com/gregoiresage/smashboard/issues" target="_blank" rel="noopener">page du projet sur GitHub</a>. Cette page est publique : n’y écris aucune information personnelle.</p></section>
    <section class="card stack"><h2>Hébergement</h2><p>Site : Render Services, Inc., 525 Brannan Street, Suite 300, San Francisco, CA 94107, États-Unis. Téléphone : +1 415-319-8186.</p><p>Base de données : <a href="https://turso.tech" target="_blank" rel="noopener">Turso</a>, qui fait partie de Supabase.</p></section>
    <section class="card stack"><h2>Données enregistrées</h2><ul>
      <li>Joueurs : nom, tableau (femme ou homme), cotes et, si le joueur est relié à MyFFBaD, numéro de licence.</li>
      <li>Matchs : joueurs, score, date, nom de la personne qui a déclaré le match, réactions des joueurs, bonus activés et défis.</li>
      <li>Messages au créateur et demandes de mot de passe perdu : nom, e-mail ou téléphone, et texte.</li></ul>
      <p>Si le créateur a indiqué le code FFBaD du club, le site garde aussi la liste de ses joueurs publiée sur MyFFBaD (nom, sexe, licence, classement, catégorie d’âge), pour pouvoir les ajouter. Elle est visible par toute personne qui a le code du club, sans les licences. La catégorie d’âge sert à signaler les mineurs et à empêcher leur ajout. Cette liste est effacée si le club est supprimé.</p>
      <p>Les noms, sexes, licences et cotes peuvent être lus sur les pages publiques de <a href="https://www.myffbad.fr" target="_blank" rel="noopener">MyFFBaD</a> : à la création du club, quand le créateur resynchronise la liste, quand on ajoute un joueur, puis quand il joue un match. Le site ne reprend ni les e-mails, ni les téléphones, ni les photos.</p>
      <p>Elles servent uniquement à faire fonctionner le leaderboard du club. Le site ne contient ni publicité ni mesure d’audience.</p></section>
    <section class="card stack"><h2>Qui les voit</h2><p>Les noms, cotes et résultats des joueurs ajoutés sont visibles par toute personne qui a le code du club. Le numéro de licence n’est pas affiché, mais il figure dans l’adresse du lien vers la fiche MyFFBaD du joueur. Un membre peut partager une image du podium, avec le prénom et les points des trois premiers : elle est créée sur son appareil, et le site n’en garde pas de copie. Les messages ne sont affichés qu’au créateur. Les demandes de mot de passe perdu ne sont affichées qu’à l’éditeur du site. Sans code, on voit seulement le nom du club, sa ville et son nombre de joueurs. L’éditeur du site voit la liste des clubs, peut réinitialiser l’accès créateur d’un club ou supprimer un club, et a un accès technique à la base.</p>
      <p>Render et Turso traitent ces données pour héberger le site. Ce sont des sociétés étrangères : des données peuvent être traitées hors de l’Union européenne.</p></section>
    <section class="card stack"><h2>Durée et suppression</h2><p>Les données restent jusqu’à leur suppression. Un joueur, ou ses parents s’il est mineur, peut demander au créateur du club de le consulter, le corriger ou le retirer : son nom et sa licence sont alors effacés, et ses matchs restent sous « Ancien joueur ».</p>
      <p>Pour écrire au créateur sans avoir le code, ouvre la page du club depuis la recherche. Le créateur peut aussi supprimer le club et toutes ses données dans les réglages. Une sauvegarde technique peut subsister environ un jour.</p>
      <p>En cas de désaccord, tu peux t’adresser à la <a href="https://www.cnil.fr/fr/plaintes" target="_blank" rel="noopener">CNIL</a>.</p></section>
    <section class="card stack"><h2>Cookies</h2><p>Un cookie par club garde ton accès pendant un an au plus (un autre, de 2 heures, sert au seul éditeur du site), et ton appareil retient le joueur choisi. Ils sont nécessaires au fonctionnement du site. « Oublier ce club sur cet appareil », dans les réglages, les efface.</p></section>`;
}

// ---------- Navigation ----------
/** Règles du jeu. Les chiffres viennent des mêmes fonctions que le calcul réel. */
function points() {
  const pct = (p) => `${Math.round(p * 100)} %`;
  const rows = [[-300, '300 de moins que toi'], [-100, '100 de moins'], [0, 'La même que toi'], [100, '100 de plus'], [300, '300 de plus'], [600, '600 de plus']]
    .map(([gap, label]) => { const p = winProbability(1000, 1000 + gap); return `<tr><td>${label}</td><td class="n">${pct(p)}</td><td class="n"><b>+${winPoints(p)}</b></td></tr>`; }).join('');
  main.innerHTML = `<div class="hero"><div class="stack"><h1>Comment gagne-t-on des points ?</h1><p>Bats plus fort que toi, ça rapporte gros. Et même en perdant, on ne repart jamais les mains vides.</p></div>${mascot(1, { crown: true })}</div>
    <section class="card stack"><h2>Si tu gagnes : de ${winPoints(1)} à ${winPoints(0)} points</h2><p>Avant le match, le site compare les cotes FFBaD des deux camps et estime tes chances. Les points suivent ces chances : ${winPoints(0.5)} points à chances égales, et <strong>deux fois moins de chances, c’est deux fois plus de points</strong>. Le maximum, ${winPoints(0)} points, est atteint à 10 % de chances ou moins.</p>
      <table><thead><tr><th>Cote de l’adversaire</th><th class="n">Tes chances</th><th class="n">Victoire</th></tr></thead><tbody>${rows}</tbody></table></section>
    <section class="card stack"><h2>Si tu perds : ${lossPoints(false)} ou ${lossPoints(true)} points</h2><p>${lossPoints(false)} points pour avoir joué, ${lossPoints(true)} si tu as pris un set. On ne perd jamais de points.</p></section>
    <form class="card stack" id="sim"><h2>Fais le test</h2><div class="grid2"><label>Ma cote<input name="a" type="number" inputmode="numeric" min="400" max="4000" value="1000" required></label><label>Cote de l’adversaire<input name="b" type="number" inputmode="numeric" min="400" max="4000" value="1200" required></label></div>
      <div class="court"><p class="odds" aria-live="polite"></p></div></form>
    <section class="card stack"><h2>À 2 contre 2</h2><p>Le site trouve la discipline d’après les joueurs : un <strong>double</strong> réunit quatre hommes ou quatre femmes, tout le reste est un <strong>mixte</strong>. La cote d’une paire est la moyenne des deux joueurs, dans la discipline jouée. Chaque joueur reçoit tous les points, ils ne sont pas partagés.</p></section>
    <section class="card stack"><h2>Matchs intergenres : le bonus féminin</h2><p>En simple comme en mixte, si un camp compte plus de femmes que celui d’en face, sa cote est baissée de ${WOMAN_BONUS} points par femme d’écart dans le calcul des chances. Une victoire lui rapporte donc plus, et rapporte moins à l’autre camp. Ces matchs portent une étiquette « intergenre » dans la liste. Points d’une victoire entre joueurs de même cote :</p>
      <table><thead><tr><th>Match</th><th class="n">Avec bonus</th><th class="n">En face</th></tr></thead><tbody>${[[0, 'Autant de femmes'], [1, 'Une femme de plus'], [2, 'Deux femmes de plus']].map(([n, l]) => { const p = withBonus(0.5, n); return `<tr><td>${l}</td><td class="n"><b>+${winPoints(p)}</b></td><td class="n"><b>+${winPoints(1 - p)}</b></td></tr>`; }).join('')}</tbody></table><p class="soft small">Ce bonus est une règle de Smashboard, pas de la FFBaD.</p></section>
    <section class="card stack"><h2>Toujours les mêmes ?</h2><p>À partir du 3e match entre les mêmes joueurs, dans la même discipline et en moins de 7 jours, les points sont divisés par deux, pour les gagnants comme pour les perdants. Varie les adversaires !</p></section>
    <section class="card stack" id="regles-bonus"><h2>Les bonus</h2><p>En jouant, tu gagnes des bonus à utiliser pour un match suivant. On les active depuis sa fiche, <strong>avant de jouer</strong>.</p>
      <ul class="list boosts">${BOOSTS.map((b) => `<li class="row"><span class="emoji">${b.icon}</span><span class="what"><strong>${b.name}</strong><br><span class="small">${b.effect}<br>À gagner : ${b.gain.replace(/^./, (x) => x.toLowerCase())}.</span></span></li>`).join('')}</ul>
      <p>Le bonus est joué au premier match déclaré au moins ${BOOST_LOCK / 6e4} minutes après son activation, et il est consommé même en cas de défaite. Pendant ces ${BOOST_LOCK / 6e4} minutes, on peut l’annuler. Tout le club voit les bonus activés.</p>
      <p>Il ne change que tes points, pas ceux de ton partenaire ni de l’adversaire. Un match rapporte ${BOOST_MAX} points au maximum, bonus compris. On garde ${BOOST_STOCK} bonus en réserve au plus : quand elle est pleine, on n’en gagne pas d’autre. La réserve est remise à zéro à chaque saison.</p>
      <p>Un match compté à moitié (voir « Toujours les mêmes ? ») ne consomme pas de bonus. Il ne compte pas non plus comme exploit ni comme défaite pour en gagner un.</p></section>
    <section class="card stack" id="regles-defis"><h2>Les défis</h2><p>Ouvre la fiche d’un joueur et défie-le, à 1 contre 1 ou à 2 contre 2. Vous êtes seuls tous les deux à voir le défi, sur le classement et sur vos fiches, et vous avez ${DUEL_DAYS} jours pour le jouer. S’il n’est pas joué, il disparaît sans pénalité.</p>
      <p>À 2 contre 2, chacun amène son partenaire. Il est relevé par le premier match déclaré ensuite où les deux joueurs du défi sont <strong>dans des camps opposés</strong>, quels que soient les partenaires.</p>
      <p>Un défi ne rapporte pas de points en plus, mais il fait avancer deux badges : « Relève le gant » et « Fine raquette ». Seuls les deux joueurs du défi les gagnent, pas leurs partenaires. Chacun peut avoir lancé ${DUEL_MAX} défis en même temps.</p></section>
    <section class="card stack" id="regles-couronne"><h2>Roi ou reine du terrain</h2><p>Une seule couronne circule dans le club. Bats la personne qui la porte, en simple, en double ou en mixte, et elle est à toi. Le premier vainqueur de la saison la prend.</p>
      <p>Tant que tu gagnes, tu gardes la couronne. À 2 contre 2 aussi : elle ne passe jamais à ton partenaire, même s’il est moins bien classé que toi.</p>
      <p>Si une paire bat le roi ou la reine, la couronne va à un seul des deux vainqueurs : le moins bien classé, d’après sa cote dans la discipline jouée. À cote égale, elle va à celui qui l’a portée le moins longtemps cette saison.</p>
      <p>Sans jouer pendant ${CROWN_DAYS} jours, on la perd, et le prochain vainqueur du club la prend. Elle ne rapporte pas de points, mais elle fait avancer le badge « Tête couronnée ». Elle est remise en jeu à chaque saison.</p></section>
    <section class="card stack"><h2>Et le classement ?</h2><p>On additionne les points de la période et de la discipline choisies. « Cette semaine » va du lundi matin au dimanche soir. À égalité, le meilleur taux de victoires passe devant à l’affichage, mais le rang reste le même.</p><p>La saison va du 1er septembre au 30 juin, sauf si le créateur du club a choisi d’autres dates. Les matchs joués entre deux saisons rapportent aussi des points et des badges, mais ils ne comptent ni dans le classement « Saison » ni pour les titres.</p><p>Ton titre, lui, suit tous tes points de la saison, simple, double et mixte réunis. Il repart de zéro à chaque nouvelle saison. Pour devenir une légende, il faut jouer souvent toute la saison, et réussir quelques exploits.</p>
      <table><thead><tr><th>Titre</th><th class="n">À partir de</th></tr></thead><tbody>${[...LEVELS].reverse().map(([min, name]) => `<tr><td>${name}</td><td class="n">${min.toLocaleString('fr-FR')} points</td></tr>`).join('')}</tbody></table></section>
    <section class="stack"><h2>Les médailles de saison</h2><p>Quand une saison se termine, les trois premiers du classement « Saison », toutes disciplines réunies, gagnent une médaille à garder sur leur fiche. À égalité de points, la médaille est la même. Il faut au moins trois joueurs classés.</p>
      <ul class="badges">${[1, 2, 3].map((k) => `<li class="got">${podiumIcon(k)}<span><strong>${PODIUM[k]}</strong><span class="small">Finir la saison ${['1er', '2e', '3e'][k - 1]}</span></span></li>`).join('')}</ul></section>
    <section class="stack"><h2>Les badges à décrocher</h2><p>Ils ne donnent pas de points, juste la gloire. Tous tes matchs comptent, d’une saison à l’autre.</p><p>Quand une règle donne quatre nombres, le badge a quatre paliers : bronze, argent, or et diamant. Pour les semaines de suite, une semaine où personne du club ne joue ne casse pas ta série.</p>${badgeRules()}</section>
    <section class="card stack"><h2>D’où viennent les chances ?</h2><p>La FFBaD indique qu’un écart de 100 points de cote donne 61 % de chances de gagner au mieux classé. Smashboard en déduit une courbe pour les autres écarts : c’est une estimation, pas la formule officielle. Les cotes utilisées sont celles du jour où le match est déclaré. Les points Smashboard ne changent rien à ton vrai classement.</p></section>`;
  const form = $('#sim'), show = () => {
    if (!form.checkValidity()) { $('.odds', form).textContent = 'Une cote va de 400 à 4000.'; return; }
    const p = winProbability(Number(form.a.value), Number(form.b.value));
    $('.odds', form).innerHTML = `<strong>${pct(p)} de chances de gagner</strong><span>Victoire : +${winPoints(p)}</span><span>Défaite : +${lossPoints(false)}, ou +${lossPoints(true)} avec un set</span>`;
  };
  form.addEventListener('input', show);
  form.addEventListener('submit', (e) => e.preventDefault());
  show();
}

/** Lien à usage unique envoyé par le super admin. */
async function resetPage(token) {
  const { name } = await api('POST', '/reset/check', { token });
  main.innerHTML = `<form class="card stack" id="reset"><h1>Nouveau mot de passe</h1><p>Pour l’accès créateur du club <strong>${esc(name)}</strong>.</p>${newPassField}<p class="soft small">Note-le. Les anciens accès créateur seront coupés.</p><p class="error" role="alert"></p><button class="primary">Enregistrer et ouvrir le club</button></form>`;
  onSubmit($('#reset'), async (f) => { const { id } = await api('POST', '/reset', { ...f, token }); toast('Mot de passe enregistré. Si besoin, change aussi le code du club.'); location.replace(`#/club/${id}/reglages`); });
}

/** Page du responsable du site : dépanner ou supprimer un club, sans voir ses joueurs. */
async function superPage() {
  let data;
  try { data = await api('GET', '/super/clubs'); } catch {
    main.innerHTML = `<form class="card stack" id="super"><h1>Super admin</h1><p class="soft">Réservé au responsable du site.</p><label>Mot de passe<input name="password" type="password" required autocomplete="current-password"></label><p class="error" role="alert"></p><button class="primary">Entrer</button></form>`;
    onSubmit($('#super'), async (f) => { await api('POST', '/super/login', f); await superPage(); });
    return;
  }
  const { clubs, requests } = data;
  main.innerHTML = `<div class="row between"><h1>Super admin</h1><button id="out">Se déconnecter</button></div>
    <section class="card stack"><h2>Mots de passe perdus</h2>${requests.length ? `<ul class="list">${requests.map((r) => `<li class="stack"><p><strong>${esc(r.club)}</strong> <span class="soft small">${fmtDate(r.created_at)}</span></p><p>${esc(r.name)}, ${esc(r.contact)}</p><p>${esc(r.body)}</p><div><button data-done="${r.id}">Supprimer la demande</button></div></li>`).join('')}</ul>` : '<p class="soft">Aucune demande.</p>'}</section>
    <section class="card stack"><h2>${plural(clubs.length, 'club')}</h2><p class="soft small">Avant d’envoyer un lien, vérifie que la personne gère bien le club, par exemple avec le contact officiel affiché sur MyFFBaD. Ce lien donne tous les droits sur le club.</p>
      <ul class="list">${clubs.map((c) => `<li class="stack" data-club="${c.id}"><p><strong>${esc(c.name)}</strong><br><span class="soft small">${esc(c.postcode)} ${esc(c.city)}, créé le ${fmtDate(c.created_at)}. ${plural(c.players, 'joueur')}, ${plural(c.matches, 'match')}${c.last_match ? `, dernier le ${fmtDate(c.last_match)}` : ''}.</span></p>
        <div class="row"><button data-reset="${c.id}">Lien de réinitialisation</button><button data-wipe="${c.id}" class="danger">Supprimer le club</button>${c.ffbad_code ? `<a href="${esc(clubLink(c.ffbad_num, c.ffbad_code))}" target="_blank" rel="noopener noreferrer">Voir sur MyFFBaD</a>` : ''}</div><div class="link"></div></li>`).join('')}</ul></section>`;
  onClick('#out', async () => { await api('POST', '/super/logout'); location.hash = '#/'; });
  onClick('[data-done]', async (b) => { if (!confirm('Supprimer cette demande ?')) return; await api('DELETE', `/super/requests/${b.dataset.done}`); await superPage(); });
  onClick('[data-reset]', async (b) => {
    const { token } = await api('POST', `/super/clubs/${b.dataset.reset}/reset`), url = `${location.origin}/#/nouveau-mot-de-passe/${token}`;
    const box = $(`[data-club="${b.dataset.reset}"] .link`);
    box.innerHTML = `<label>Lien valable 24 h, une seule fois<input readonly value="${esc(url)}"></label>`;
    $('input', box).select();
    try { await navigator.clipboard.writeText(url); toast('Lien copié.'); } catch { /* il reste affiché */ }
  });
  onClick('[data-wipe]', async (b) => {
    const club = clubs.find((c) => c.id === Number(b.dataset.wipe));
    const name = prompt(`Supprimer définitivement ce club, ses joueurs et ses matchs ? Pour confirmer, tape son nom :\n${club.name}`);
    if (name == null) return;
    await api('DELETE', `/super/clubs/${club.id}`, { name }); toast('Club supprimé.'); await superPage();
  });
}

async function route() {
  const [page, id, tab, arg] = location.hash.replace(/^#\/?/, '').split('/');
  $('#nav').innerHTML = '';
  try {
    if (page === 'club' && /^\d+$/.test(id)) await club(id, tab, arg);
    else if (page === 'rejoindre') await joinLink(id);
    else if (page === 'creer') create();
    else if (page === 'infos') infos();
    else if (page === 'points') points();
    else if (page === 'superadmin') await superPage();
    else if (page === 'nouveau-mot-de-passe') await resetPage(id);
    else await home();
  } catch (e) { main.innerHTML = `<div class="card stack"><h1>Impossible d’afficher la page</h1><p>${esc(e.message)}</p><div><a class="btn" href="#/">Revenir à l’accueil</a></div></div>`; }
}
addEventListener('hashchange', async () => { await route(); scrollTo(0, 0); main.focus({ preventScroll: true }); });
route();
