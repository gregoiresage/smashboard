// Page « Stats » d'un club. Les largeurs passent par le SVG ou par le script : la page interdit les styles en ligne.
const DAY = 864e5, CELL = 12, STEP = 14, LEFT = 30, TOP = 18;
const DISCS = [['S', 'Simple'], ['D', 'Double'], ['M', 'Mixte']];
const WEEK = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const fr = (t, o) => new Date(t).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...o });
const longDay = (t) => fr(t, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/ 1 /, ' 1er ').replace(/^./, (x) => x.toUpperCase());
const matchs = (n) => (n ? `${n} match${n > 1 ? 's' : ''}` : 'aucun match');

/** Calendrier : une colonne par semaine, une ligne par jour. */
function calendar({ from, today, days }) {
  const max = Math.max(4, ...Object.values(days)), level = (n) => (n ? Math.ceil(4 * n / max) : 0);
  let cells = '', months = '', lastMonth = -9;
  for (let t = from, i = 0; t <= today; t += DAY, i++) {
    const col = Math.floor(i / 7), n = days[t] || 0, date = new Date(t);
    if (date.getUTCDate() === 1 && col - lastMonth > 2 && col < 51) { months += `<text x="${LEFT + col * STEP}" y="11">${fr(t, { month: 'short' })}</text>`; lastMonth = col; }
    cells += `<rect class="l${level(n)}" x="${LEFT + col * STEP}" y="${TOP + (i % 7) * STEP}" width="${CELL}" height="${CELL}" rx="3" data-t="${t}" data-n="${n}"/>`;
  }
  const names = [[0, 'lun.'], [2, 'mer.'], [4, 'ven.'], [6, 'dim.']].map(([i, d]) => `<text x="0" y="${TOP + i * STEP + 10}">${d}</text>`).join('');
  const count = Object.keys(days).length;
  return `<div class="cal" tabindex="0" role="group" aria-label="Calendrier des matchs, à faire défiler"><svg viewBox="0 0 ${LEFT + 53 * STEP} ${TOP + 7 * STEP}" role="img" aria-label="${count} jour${count > 1 ? 's' : ''} avec des matchs sur les 12 derniers mois">${months}${names}${cells}</svg></div>
    <div class="row between small soft"><p id="day">Touche un jour pour voir ses matchs.</p><span class="scale" aria-hidden="true">Moins ${[0, 1, 2, 3, 4].map((l) => `<svg viewBox="0 0 12 12"><rect class="l${l}" width="12" height="12" rx="3"/></svg>`).join('')} Plus</span></div>`;
}

/** Barres horizontales : [[libellé en HTML, valeur]]. */
const bars = (rows) => { const max = Math.max(1, ...rows.map((r) => r[1])); return `<ul class="bars">${rows.map(([label, n]) => `<li><span>${label}</span><span class="track"><i data-w="${100 * n / max}"></i></span><b>${n}</b></li>`).join('')}</ul>`; };

export function statsPage(s, { link, face, icon, boosts, empty }) {
  const share = (n) => Math.round(100 * n / s.total), both = (ids) => ids.map(link).join(' et ');
  const cal = `<section class="card stack"><h2>Les jours de match, sur 12 mois</h2>${calendar(s.calendar)}</section>`;
  if (!s.total) return empty + cal;
  const tile = (n, w) => `<span><b>${n}</b>${w}</span>`;
  const parts = DISCS.filter(([k]) => s.discs[k]);
  const game = (m) => { const [w, l, k] = m.winner === 'A' ? [m.a, m.b, 0] : [m.b, m.a, 1]; return `<strong>${both(w)}</strong> ${w.length > 1 ? 'ont' : 'a'} battu ${both(l)}, ${m.sets.map((x) => `<span class="set1">${x[k]}-${x[1 - k]}</span>`).join(" ")}, le ${fr(m.played_at, { day: 'numeric', month: 'long' }).replace(/^1 /, '1er ')}.`; };
  const records = [
    s.upset && ['Le plus gros exploit', `${game(s.upset)} <span class="soft">${Math.max(1, Math.round(100 * s.upset.chance))} % de chances avant le match.</span>`],
    s.tight && ['Le match le plus serré', game(s.tight)],
    s.reign && ['Le plus long règne', `👑 ${link(s.reign.id)}, <strong>${s.reign.days} jour${s.reign.days > 1 ? 's' : ''}</strong> ${s.reign.open ? 'et ça continue, depuis le' : 'à partir du'} ${fr(s.reign.from, { day: 'numeric', month: 'long' }).replace(/^1 /, '1er ')}.`],
    s.busiest?.n > 1 && ['La plus grosse journée', `${longDay(s.busiest.day)} : <strong>${matchs(s.busiest.n)}</strong>.`],
  ].filter(Boolean);
  const duos = [
    ...s.rivals.map((r) => ['Rivaux', `${link(r.ids[0])} <strong>${r.wins[0]}-${r.wins[1]}</strong> ${link(r.ids[1])}`, r.n]),
    ...s.partners.map((p) => ['Partenaires', both(p.ids), p.n]),
  ];
  return `<section class="card stats tiles">${tile(s.total, s.total > 1 ? 'matchs' : 'match')}${tile(s.players, s.players > 1 ? 'joueurs actifs' : 'joueur actif')}${tile(s.days, s.days > 1 ? 'jours de jeu' : 'jour de jeu')}${tile(`${share(s.long)} %`, 'en 3 sets')}</section>
    <section class="card stack"><h2>Simple, double ou mixte ?</h2><div class="split" aria-hidden="true">${parts.map(([k]) => `<i class="d${k}" data-grow="${s.discs[k]}"></i>`).join('')}</div>
      <ul class="legend">${DISCS.map(([k, w]) => `<li><i class="d${k}"></i>${icon(k)}<span>${w}</span><b>${share(s.discs[k])} %</b><span class="soft small">${matchs(s.discs[k])}</span></li>`).join('')}</ul>${s.mixed ? `<p class="small soft">Dont ${matchs(s.mixed)} intergenre${s.mixed > 1 ? 's' : ''}.</p>` : ''}</section>
    ${cal}
    <div class="grid2"><section class="card stack"><h2>Les plus assidus</h2>${bars(s.top.map(([id, n]) => [`${face(id)}${link(id)}`, n]))}<p class="small soft">En nombre de matchs joués.</p></section>
      <section class="card stack"><h2>Le jour préféré du club</h2>${bars(WEEK.map((d, i) => [d, s.weekdays[i]]))}<p class="small soft">En nombre de matchs joués.</p></section></div>
    <section class="card stack"><h2>Les accros aux bonus</h2>${s.boosters.length ? `${bars(s.boosters.map(([id, n]) => [`${face(id)}${link(id)}`, n]))}<p class="small soft">En nombre de bonus joués.</p>
      <ul class="legend">${boosts.filter((b) => s.kinds[b.id]).map((b) => `<li>${b.icon}<span>${b.name}</span><b>${s.kinds[b.id]}</b></li>`).join('')}</ul>` : '<p class="soft">Aucun bonus joué sur cette période. Qui se lance ?</p>'}</section>
    ${records.length ? `<section class="card stack"><h2>À retenir</h2><dl>${records.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('')}</dl></section>` : ''}
    ${duos.length ? `<section class="card stack"><h2>Ils ne se quittent plus</h2><ul class="list">${duos.map(([t, d, n]) => `<li class="row between"><span><span class="small soft">${t}</span><br>${d}</span><span class="small soft">${matchs(n)}</span></li>`).join('')}</ul></section>` : ''}`;
}

export function bindStats(root) {
  for (const el of root.querySelectorAll('[data-w]')) el.style.width = el.dataset.w + '%';
  for (const el of root.querySelectorAll('[data-grow]')) el.style.flexGrow = el.dataset.grow;
  const box = root.querySelector('.cal'), out = root.querySelector('#day');
  box.scrollLeft = box.scrollWidth; // les jours récents d'abord
  const show = (e) => {
    const r = e.target.closest('[data-t]'); if (!r) return;
    box.querySelector('.on')?.classList.remove('on'); r.classList.add('on');
    out.textContent = `${longDay(Number(r.dataset.t))} : ${matchs(Number(r.dataset.n))}`;
  };
  box.addEventListener('pointerover', show); box.addEventListener('click', show);
}
