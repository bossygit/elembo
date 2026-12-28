// Rend les créations du Hero (assets/hero/creations/*.svg) en WebP transparent.
//
//   node scripts/hero/creations.mjs [port CDP] [--police-logo=/chemin/bricolage.woff2]
//
// Les textes portant `data-largeur` sont mis à l'échelle à la largeur voulue (sans déformation),
// puis calés par `data-haut` ou `data-bas`. Polices : assets/banner/polices (OFL). Le logotype
// utilise Bricolage Grotesque ; à défaut de chemin, le fichier est repris du dernier `next build`.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { lancerChrome, ouvrirPage } from '../e2e/cdp.mjs';

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCES = join(RACINE, 'assets/hero/creations');
const SORTIE = join(RACINE, 'public/hero/creations');
const LARGEUR = 768;

function policeLogo() {
  const option = process.argv.find((a) => a.startsWith('--police-logo='))?.split('=')[1];
  if (option) return option;
  const css = join(RACINE, '.next/static/chunks');
  for (const f of existsSync(css) ? readdirSync(css).filter((n) => n.endsWith('.css')) : []) {
    for (const [, corps] of readFileSync(join(css, f), 'utf8').matchAll(/@font-face\{([^}]*)\}/g)) {
      const url = corps.match(/url\(([^)]+)\)/)?.[1];
      if (/font-family:"?Bricolage Grotesque"?;/.test(corps) && corps.includes('U+??') && url) return resolve(css, url);
    }
  }
  throw new Error('Bricolage Grotesque introuvable : lancer `npm run build` ou passer --police-logo=…');
}

const police = (famille, fichier, style = 'normal', graisse = '400') =>
  `@font-face{font-family:"${famille}";font-style:${style};font-weight:${graisse};src:url(data:font/${fichier.endsWith('woff2') ? 'woff2' : 'ttf'};base64,${readFileSync(fichier).toString('base64')})}`;
const ofl = (n) => join(RACINE, 'assets/banner/polices', n);
const CSS = [
  police('Anton', ofl('anton-400.ttf')),
  police('DM Serif Display', ofl('dm-serif-display-400i.ttf'), 'italic'),
  police('Poppins', ofl('poppins-700.ttf'), 'normal', '700'),
  police('Bricolage Grotesque', policeLogo(), 'normal', '200 800'),
  'html,body{margin:0;background:transparent}svg{display:block}',
].join('\n');

const port = Number(process.argv[2]) || 9361;
const chrome = await lancerChrome({ port });
try {
  const page = await ouvrirPage(chrome, { width: LARGEUR, height: 1200 });
  await page.envoyer('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const f of readdirSync(SOURCES).filter((n) => n.endsWith('.svg')).sort()) {
    const svg = readFileSync(join(SOURCES, f), 'utf8');
    const [, , w, h] = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
    const hauteur = Math.round((LARGEUR * h) / w);
    await page.viewport(LARGEUR, hauteur, { dpr: 1 });
    await page.eval(`(async () => {
      document.documentElement.innerHTML = '<head><style>' + ${JSON.stringify(CSS)} + '</style></head><body>' + ${JSON.stringify(svg)} + '</body>';
      const svg = document.querySelector('svg');
      svg.setAttribute('width', ${LARGEUR}); svg.setAttribute('height', ${hauteur});
      await Promise.all(['400 40px Anton', 'italic 400 40px "DM Serif Display"', '700 40px Poppins', '800 40px "Bricolage Grotesque"'].map((p) => document.fonts.load(p, 'Aé')));
      await document.fonts.ready;
      const encre = (t) => { // contour réel des glyphes, et non la boîte de ligne
        const c = document.createElement('canvas').getContext('2d');
        const s = getComputedStyle(t);
        c.font = [s.fontStyle, s.fontWeight, '200px', s.fontFamily].join(' ');
        c.letterSpacing = (parseFloat(s.letterSpacing) || 0) / parseFloat(s.fontSize) * 200 + 'px';
        const m = c.measureText(t.textContent);
        return { g: m.actualBoundingBoxLeft / 200, l: (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / 200, a: m.actualBoundingBoxAscent / 200, d: m.actualBoundingBoxDescent / 200 };
      };
      for (const t of svg.querySelectorAll('[data-largeur]')) {
        t.setAttribute('font-size', 200);
        const e = encre(t);
        const taille = t.dataset.largeur / e.l;
        t.setAttribute('font-size', taille);
        t.setAttribute('x', e.g * taille);
        t.setAttribute('y', t.dataset.bas ? t.dataset.bas - e.d * taille : +t.dataset.haut + e.a * taille);
      }
      return true;
    })()`);
    const { data } = await page.envoyer('Page.captureScreenshot', { format: 'png' });
    const webp = await sharp(Buffer.from(data, 'base64')).webp({ quality: 82, alphaQuality: 90, effort: 6 }).toBuffer();
    const nom = basename(f, '.svg');
    writeFileSync(join(SORTIE, `${nom}.webp`), webp);
    console.log(`${nom} : ${LARGEUR} × ${hauteur}, ${Math.round(webp.length / 1024)} Ko`);
  }
} finally {
  await chrome.fermer();
}
