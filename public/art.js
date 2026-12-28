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
};
export const badgeIcon = (id) => `<svg class="medal" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22" fill="${ICONS[id][0]}" stroke="${INK}" stroke-width="2.4"/><g fill="#fff">${ICONS[id][1]}</g></svg>`;
