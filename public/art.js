// Dessins du site : mascottes et badges, en SVG. Aucune donnée venue des joueurs n'entre ici.
const COLORS = ['#ff7a6b', '#ffc02e', '#2fc49a', '#5a9bff', '#b283ff', '#ff8fcb', '#2cc7dd', '#9bd14b'];
const INK = '#23205b';
const EYES = [
  '<circle cx="25" cy="47" r="3"/><circle cx="39" cy="47" r="3"/>',
  '<path d="M21 48q4-5 8 0M35 48q4-5 8 0" fill="none" stroke-width="2.6"/>',
  '<circle cx="25" cy="47" r="3"/><path d="M35 47h8" stroke-width="2.6"/>',
  '<path d="M20 42l9 3M44 42l-9 3" stroke-width="2.6"/><circle cx="25" cy="48" r="2.6"/><circle cx="39" cy="48" r="2.6"/>',
  '<rect x="18" y="43" width="12" height="8" rx="3"/><rect x="34" y="43" width="12" height="8" rx="3"/><path d="M30 46h4" stroke-width="2.4"/>',
];
const MOUTHS = [
  '<path d="M26 54q6 6 12 0" fill="none" stroke-width="2.6"/>',
  '<path d="M25 53h14q-1 8-7 8t-7-8z"/>',
  '<path d="M27 56q6 1 10-3" fill="none" stroke-width="2.6"/>',
  '<circle cx="32" cy="56.5" r="3"/>',
];
const CROWN = '<path d="M20 13l-3-12 8 6 7-7 7 7 8-6-3 12z" fill="#ffc928" stroke-width="2.4"/>';

/** Mascotte d'un joueur : toujours la même pour un même numéro. */
export function mascot(id, { crown = false, cls = '' } = {}) {
  const n = Math.abs(id * 7 + 3);
  return `<svg class="mascot ${cls}" viewBox="0 -2 64 72" aria-hidden="true"><g stroke="${INK}" stroke-linejoin="round" stroke-linecap="round" fill="${INK}">
    <g fill="#fff" stroke-width="2.4"><path d="M20 36L6 16q4-7 11-5l9 23z"/><path d="M44 36l14-20q-4-7-11-5l-9 23z"/><path d="M24 35L17 10q6-6 12-3l3 27z"/><path d="M40 35l7-25q-6-6-12-3l-3 27z"/><path d="M28 35L26 8q6-6 12 0l-2 27z"/></g>
    <path d="M12 34h40v13a20 20 0 0 1-40 0z" fill="${COLORS[id % COLORS.length]}" stroke-width="2.6"/><path d="M12 38h40" stroke-width="2.4"/>
    ${EYES[n % EYES.length]}${MOUTHS[n % MOUTHS.length]}${crown ? CROWN : ''}</g></svg>`;
}

const ICONS = {
  debut: ['#5a9bff', '<path d="M18 27L13 13h6l1 0h8l7 0-5 14z"/><path d="M18 29h12v3a6 6 0 0 1-12 0z"/>'],
  geant: ['#b283ff', '<path d="M8 35l11-19 6 9 4-6 11 16z"/><path d="M19 16V8l8 3-8 3"/>'],
  feu: ['#ff7a6b', '<path d="M24 8c2 7 10 9 10 18a10 10 0 0 1-20 0c0-4 2-6 4-9 1 3 2 4 4 5 1-5 0-9 2-14z"/>'],
  mur: ['#e59a3c', '<path d="M10 13h13v6H10zM25 13h13v6H25zM10 21h6v6h-6zM18 21h13v6H18zM33 21h5v6h-5zM10 29h13v6H10zM25 29h13v6H25z"/>'],
  remontada: ['#2fc49a', '<path d="M24 9l12 13h-7v14H19V22h-7z"/>'],
  suspense: ['#2cb5d0', '<path d="M24 9v30M11 16.500l26 15M37 16.500l-26 15M20 11l4 4 4-4M20 37l4-4 4 4" fill="none" stroke="#fff" stroke-width="3.400" stroke-linecap="round"/>'],
  eclair: ['#f0ac00', '<path d="M27 7L13 27h9l-3 14 16-21h-9z"/>'],
  complet: ['#ff8fcb', '<circle cx="24" cy="16" r="7"/><circle cx="16" cy="30" r="7"/><circle cx="32" cy="30" r="7"/>'],
  duo: ['#ff6f91', '<path d="M24 37C10 28 10 20 12 16c3-5 10-4 12 1 2-5 9-6 12-1 2 4 2 12-12 21z"/>'],
  marathon: ['#7bb531', '<path d="M21 7h6v4h-6z"/><circle cx="24" cy="26" r="13"/><path d="M24 18v8l5 4" fill="none" stroke="#4d7a14" stroke-width="3" stroke-linecap="round"/>'],
  fidele: ['#3f8ef0', '<path d="M11 13h26v7H11zM11 22h26v14H11z"/><path d="M16 9v6M32 9v6" stroke="#fff" stroke-width="3" stroke-linecap="round"/><path d="M18 29l4 4 8-8" fill="none" stroke="#3f8ef0" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'],
  machine: ['#e0564a', '<path d="M21 8h6l1 4 4 2 4-2 3 5-3 3v4l3 3-3 5-4-2-4 2-1 4h-6l-1-4-4-2-4 2-3-5 3-3v-4l-3-3 3-5 4 2 4-2z"/><circle cx="24" cy="22" r="5" fill="#e0564a"/>'],
  papillon: ['#c65fe0', '<path d="M23 22C19 9 8 9 9 17c0 6 6 8 11 8-7 1-9 6-6 10 4 4 9-3 9-9zM25 22c4-13 15-13 14-5 0 6-6 8-11 8 7 1 9 6 6 10-4 4-9-3-9-9z"/><path d="M24 19v17M24 18l-3-6M24 18l3-6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'],
  tour: ['#22a79a', '<path d="M35 17a13 13 0 1 0 2 8" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M38 9v11H27z"/><circle cx="24" cy="24" r="4"/>'],
  chasseur: ['#d9483b', '<path d="M24 9a15 15 0 1 0 0 30 15 15 0 0 0 0-30zm0 5a10 10 0 1 1 0 20 10 10 0 0 1 0-20z" fill-rule="evenodd"/><circle cx="24" cy="24" r="5"/>'],
  serieS: ['#4a7ff0', '<path d="M12 21l5 4 7-9 7 9 5-4-3 9H15z" transform="translate(0 -7)"/><text x="24" y="38" text-anchor="middle" font-size="14" font-weight="700" font-family="Fredoka, sans-serif">S</text>'],
  serieD: ['#15a06e', '<path d="M12 21l5 4 7-9 7 9 5-4-3 9H15z" transform="translate(0 -7)"/><text x="24" y="38" text-anchor="middle" font-size="14" font-weight="700" font-family="Fredoka, sans-serif">D</text>'],
  serieM: ['#e2679f', '<path d="M12 21l5 4 7-9 7 9 5-4-3 9H15z" transform="translate(0 -7)"/><text x="24" y="38" text-anchor="middle" font-size="14" font-weight="700" font-family="Fredoka, sans-serif">M</text>'],
  bout: ['#8a6df0', '<path d="M14 9h20v4c0 5-4 8-7 11 3 3 7 6 7 11v4H14v-4c0-5 4-8 7-11-3-3-7-6-7-11z"/><path d="M18 35c1-4 11-4 12 0z" fill="#8a6df0"/>'],
  roue: ['#5c6b8a', '<circle cx="24" cy="24" r="13" fill="none" stroke="#fff" stroke-width="3.4"/><path d="M24 12v24M12 24h24M15.500 15.500l17 17M32.500 15.500l-17 17" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="24" r="3.4"/>'],
  defi: ['#d2527f', '<path d="M16 38V22l-3-7a2.500 2.500 0 0 1 4.500-2l3 6V10a2.500 2.500 0 0 1 5 0v7V9a2.500 2.500 0 0 1 5 0v9-6a2.500 2.500 0 0 1 5 0v14c0 4-2 6-3 8v4z"/>'],
  duel: ['#3d6fd1', '<g fill="none" stroke="#fff" stroke-linecap="round"><g transform="rotate(-40 24 26)"><path d="M24 24v8" stroke-width="2.200"/><path d="M24 33v6" stroke-width="4"/><path d="M24 9.500v13M19.500 16h9" stroke-width="1.200"/><ellipse cx="24" cy="16" rx="5.800" ry="7.200" stroke-width="2.600"/></g><g transform="rotate(40 24 26)"><path d="M24 24v8" stroke-width="2.200"/><path d="M24 33v6" stroke-width="4"/><path d="M24 9.500v13M19.500 16h9" stroke-width="1.200"/><ellipse cx="24" cy="16" rx="5.800" ry="7.200" stroke-width="2.600"/></g></g>'],
  couronne: ['#e0a100', '<path d="M10 34l-2-18 9 7 7-12 7 12 9-7-2 18z"/><circle cx="24" cy="28" r="3" fill="#e0a100"/>'],
  revanche: ['#f07f2e', '<path d="M15 19h13a7 7 0 0 1 0 14H17" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M18 10v18L8 19z"/>'],
  bete: ['#4b3f8f', '<path d="M12 11l6 5a14 14 0 0 1 12 0l6-5v15a12 12 0 0 1-24 0z"/><path d="M17 22l6 3M31 22l-6 3M19 32l2-2 3 2 3-2 2 2" fill="none" stroke="#4b3f8f" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'],
  gloire: ['#f2a500', '<circle cx="24" cy="24" r="7.500"/><path d="M24 9v3M24 36v3M9 24h3M36 24h3M13.500 13.500l2 2M32.500 32.500l2 2M34.500 13.500l-2 2M15.500 32.500l-2 2" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>'],
  triathlon: ['#1f9fc4', '<path d="M18 14h12v22H18zM8 21h9v15H8zM31 25h9v11h-9z"/>'],
  rois: ['#a86bdc', '<path d="M10 33l-2-18 9 7 7-12 7 12 9-7-2 18zM11 35h26v4H11z"/>'],
  ascenseur: ['#3aa655', '<path d="M12 9h24v30H12z"/><path d="M24 13l6 8H18zM24 35l-6-8h12z" fill="#3aa655"/>'],
  coeur: ['#e8506e', '<path d="M24 38C10 29 9 21 12 16c3-5 10-4 12 1 2-5 9-6 12-1 3 5 2 13-12 22z"/><path d="M17 24l12 6M19 30l8-6" stroke="#e8506e" stroke-width="3" stroke-linecap="round"/>'],
  presque: ['#7d8797', '<circle cx="21" cy="26" r="12" fill="none" stroke="#fff" stroke-width="3"/><circle cx="21" cy="26" r="4"/><path d="M38 9L29 17M38 9v6M38 9h-6" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>'],
};
const METALS = [null, '#c97a3a', '#b9c3d6', '#ffc928', '#7fe6ff']; // bronze, argent, or, diamant
/** Médaille ; `tier` (1 à 4) ajoute l'anneau et les étoiles du palier. */
export const badgeIcon = (id, tier = 0) => `<svg class="medal" viewBox="-4 -4 56 56" aria-hidden="true">${tier ? `<circle cx="24" cy="24" r="25.500" fill="${METALS[tier]}" stroke="${INK}" stroke-width="2"/>` : ''}<circle cx="24" cy="24" r="${tier ? 20.5 : 22}" fill="${ICONS[id][0]}" stroke="${INK}" stroke-width="2.4"/><g fill="#fff"${tier ? ' transform="translate(2.4 2.4) scale(.9)"' : ''}>${ICONS[id][1]}</g></svg>`;

// Disciplines : un joueur, deux joueurs, un homme et une femme (robe), I pour les mixtes intergenres ; '' = toutes, un volant. [largeur, dessin]
const MAN = (x) => `<circle cx="${x}" cy="5.500" r="3.500"/><path d="M${x - 5.5} 21v-5a5.500 5.500 0 0 1 11 0v5z"/>`;
const WOMAN = (x) => `<circle cx="${x}" cy="5.500" r="3.500"/><path d="M${x - 2} 10.500h4l4.500 10.500h-13z"/>`;
const DISCS = {
  '': [20, '<path d="M7.500 13L3 4.500q1.500-2 3.500-1.500L9 13zM12.500 13L17 4.500q-1.500-2-3.500-1.500L11 13zM9.300 13L8 2.500q2-1 4 0L10.700 13z"/><path d="M5 14.500h10v1.500a5 5 0 0 1-10 0z"/>'],
  S: [14, MAN(7)], D: [26, MAN(7) + MAN(19)], M: [27, MAN(7) + WOMAN(20)], I: [39, MAN(7) + WOMAN(20) + MAN(32)],
};
export const discIcon = (d) => `<svg class="disc" viewBox="0 0 ${DISCS[d][0]} 22" width="${DISCS[d][0] * 0.8}" height="17.600" fill="currentColor" aria-hidden="true">${DISCS[d][1]}</svg>`;

/** Médaille de podium d'une saison : or (1), argent (2) ou bronze (3), avec son ruban. */
export const podiumIcon = (place) => `<svg class="medal" viewBox="-4 -4 56 56" aria-hidden="true"><g stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"><path d="M11-1h10l7 17-8 5z" fill="#4a3fd6"/><path d="M37-1H27l-7 17 8 5z" fill="#ff7a6b"/><circle cx="24" cy="31" r="17" fill="${METALS[4 - place]}"/></g><circle cx="24" cy="31" r="12.500" fill="none" stroke="#fff" stroke-width="2" opacity=".75"/><text x="24" y="38" text-anchor="middle" font-size="20" font-weight="700" font-family="Fredoka, sans-serif" fill="${INK}">${place}</text></svg>`;

export const shareIcon = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M17 5.500L7 12l10 6.500" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><g fill="currentColor"><circle cx="17.500" cy="5.200" r="3.200"/><circle cx="6.500" cy="12" r="3.200"/><circle cx="17.500" cy="18.800" r="3.200"/></g></svg>';

/** Icônes des points et des victoires, à la taille de discIcon. */
export const starIcon = '<svg class="disc" viewBox="0 0 22 22" width="17.6" height="17.6" fill="currentColor" aria-hidden="true"><path d="M11 1.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.9-3.1-5.9 3.1 1.2-6.5L1.500 8.400l6.600-.9z"/></svg>';
export const cupIcon = '<svg class="disc" viewBox="0 0 22 22" width="17.6" height="17.6" fill="currentColor" aria-hidden="true"><path d="M6 2h10v7a5 5 0 0 1-10 0z"/><path d="M6 4H2.500v2A3.500 3.500 0 0 0 6 9.500M16 4h3.500v2A3.500 3.500 0 0 1 16 9.500" fill="none" stroke="currentColor" stroke-width="1.800"/><path d="M10 13h2v4h3.500v3h-9v-3H10z"/></svg>';
export const infoIcon = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="7.400" r="1.500" fill="currentColor"/><path d="M12 11.200v6" stroke="currentColor" stroke-width="2.600" stroke-linecap="round"/></svg>';
export const crossIcon = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5.500 5.500l13 13M18.500 5.500l-13 13" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
export const checkIcon = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4.500 12.500l5 5.500L19.500 6.500" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
/** Deux raquettes croisées, pour les défis ; la taille suit celle du texte. */
const racket = (turn, frame) => `<g transform="rotate(${turn} 16 18)" fill="none" stroke-linecap="round"><path d="M16 14.500V25" stroke="${frame}" stroke-width="1.800"/><path d="M16 25v6" stroke="#dc9a00" stroke-width="3.200"/><path d="M13.500 2.500v11M16 1.500v13M18.500 2.500v11M11 5.500h10M10.500 8h11M11 10.500h10" stroke="currentColor" stroke-width=".6" opacity=".5"/><ellipse cx="16" cy="8" rx="5.700" ry="6.900" stroke="${frame}" stroke-width="2.200"/></g>`;
export const racketsIcon = `<svg class="rackets" viewBox="0 0 32 32" width="24" height="24" aria-hidden="true">${racket(-40, '#ee5f4e')}${racket(40, '#1fa883')}</svg>`;
