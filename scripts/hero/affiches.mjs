// Affiches fixes du Hero, photographiées dans la vraie scène 3D (fond transparent).
//
//   npm run dev                                  # dans un autre terminal
//   node scripts/hero/affiches.mjs [http://localhost:3000]
//
// À relancer quand la lumière, un modèle, la première création ou CADRES (src/lib/hero/cadrage.ts)
// change : le passage de l'affiche à la scène ne se voit pas tant que les deux coïncident.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { lancerChrome, ouvrirPage } from '../e2e/cdp.mjs';

const SORTIE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'hero');
const base = process.argv[2] ?? 'http://localhost:3000';
const INSTANT = 11.5; // INSTANT_AFFICHE
const AFFICHES = [
  { cadre: 'large', fenetre: [1440, 900], largeurs: [900, 1080, 1500] },
  { cadre: 'compact', fenetre: [390, 844], largeurs: [640, 960] },
];

const chrome = await lancerChrome({ port: 9871 });
try {
  await mkdir(SORTIE, { recursive: true });
  for (const { cadre, fenetre, largeurs } of AFFICHES) {
    const page = await ouvrirPage(chrome, { width: fenetre[0], height: fenetre[1] });
    await page.goto(base);
    await page.attendre('!!window.__elemboHero', { timeoutMs: 60000 });
    // Rendue deux fois plus grande, puis réduite : les bords fins sont mieux lissés.
    const url = await page.eval(`(async () => {
      const h = window.__elemboHero;
      await h.creation(0);
      h.aller(${INSTANT});
      return h.capture(${2 * Math.max(...largeurs)});
    })()`);
    const png = Buffer.from(url.split(',')[1], 'base64');
    for (const l of largeurs) {
      const webp = await sharp(png).resize({ width: l }).webp({ quality: 80, alphaQuality: 85, effort: 6, smartSubsample: true }).toBuffer();
      await writeFile(join(SORTIE, `affiche-${cadre}-${l}.webp`), webp);
      const { height } = await sharp(webp).metadata();
      console.log(`affiche-${cadre}-${l}.webp : ${l} × ${height}, ${Math.round(webp.length / 1024)} Ko`);
    }
  }
} finally {
  await chrome.fermer();
}
