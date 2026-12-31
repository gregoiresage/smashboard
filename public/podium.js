// Image du podium à partager : dessinée dans le navigateur, rien n'est envoyé au serveur.
import { mascot } from '/art.js';

const SIZE = 1080, INK = '#23205b';

/** Mascotte en image, à la taille voulue (Firefox exige une largeur et une hauteur). */
async function face(id, crown, width) {
  const img = new Image(), height = Math.round(width * 72 / 64);
  img.src = 'data:image/svg+xml,' + encodeURIComponent(mascot(id, { crown }).replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" `));
  await img.decode();
  return { img, width, height };
}

/** Coupe un texte en deux lignes au plus et réduit les lettres jusqu'à ce qu'il tienne en largeur. */
function fit(ctx, text, width, size, maxLines = 2) {
  const words = text.split(/\s+/);
  for (let px = size; ; px -= 2) {
    ctx.font = `700 ${px}px Fredoka, sans-serif`;
    const wide = (t) => ctx.measureText(t).width > width;
    const lines = [''];
    for (const w of words) {
      const next = `${lines.at(-1)} ${w}`.trim();
      if (wide(next) && lines.at(-1)) lines.push(w); else lines[lines.length - 1] = next;
    }
    if (px <= 18 || (lines.length <= maxLines && !lines.some(wide))) return { px, lines: lines.slice(0, maxLines) };
  }
}

/**
 * Image PNG du podium. `places` : les trois premiers, dans l'ordre, [{ id, name, points, label, king }], king portant la couronne.
 */
export async function podiumImage({ club, subtitle, places, site }) {
  await Promise.all([500, 700].map((w) => document.fonts.load(`${w} 40px Fredoka`)));
  const canvas = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }), ctx = canvas.getContext('2d');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#4a3fd6';
  ctx.fillRect(0, 0, SIZE, SIZE);

  ctx.fillStyle = '#fff';
  const title = fit(ctx, club, 960, 76);
  const top = title.lines.length > 1 ? 88 : 126;
  title.lines.forEach((l, i) => ctx.fillText(l, SIZE / 2, top + i * title.px * 1.05));
  ctx.fillStyle = '#ffc928';
  ctx.font = `700 ${fit(ctx, subtitle, 960, 42, 1).px}px Fredoka, sans-serif`;
  ctx.fillText(subtitle, SIZE / 2, 232);

  // le court, avec les marches posées au fond
  const box = { x: 50, y: 275, w: 980, h: 725 }, floor = box.y + box.h;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, 48); ctx.clip();
  ctx.fillStyle = '#0b7d5c'; ctx.fillRect(box.x, box.y, box.w, box.h);
  const spots = [[places[1], 225, 205, 170, '#fff'], [places[0], 540, 290, 225, '#ffc928'], [places[2], 855, 150, 170, '#fff']];
  for (const [p, x, step, size, color] of spots) {
    const y = floor - step, name = fit(ctx, p.name, 285, 40), line = name.px * 1.1;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect(x - 150, y, 300, step + 40, 28); ctx.fill();
    ctx.fillStyle = INK;
    ctx.font = '700 78px Fredoka, sans-serif'; ctx.fillText(String(p.points), x, y + 80);
    ctx.font = '500 34px Fredoka, sans-serif'; ctx.fillText(p.label, x, y + 124);
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${name.px}px Fredoka, sans-serif`;
    name.lines.forEach((l, i) => ctx.fillText(l, x, y - 22 - (name.lines.length - 1 - i) * line));
    const f = await face(p.id, p.king, size);
    ctx.drawImage(f.img, x - f.width / 2, y - 30 - name.lines.length * line - f.height, f.width, f.height);
  }
  ctx.restore();

  ctx.fillStyle = '#fff';
  ctx.font = '500 32px Fredoka, sans-serif';
  ctx.fillText(site, SIZE / 2, 1052);
  return new Promise((ok, ko) => canvas.toBlob((b) => (b ? ok(b) : ko(new Error('Image impossible à créer sur cet appareil.'))), 'image/png'));
}

/** Ouvre le menu de partage de l'appareil ; sinon télécharge l'image. Renvoie « shared », « saved » ou « cancelled ». */
export async function shareImage(blob, name, text) {
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancelled'; } // partage refusé : on télécharge
  }
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'saved';
}
