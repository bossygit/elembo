import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { CREATIONS, placement, prochaineCreation } from '../src/lib/hero/creations';
import { getPrintArea, getProductById } from '../src/lib/products/catalog';

const produit = getProductById('tshirt-basic')!;
const zone = getPrintArea(produit, 'front', 'dtf')!;

/** Dimensions d'un WebP avec transparence (bloc VP8X). */
function dimensions(chemin: string) {
  const b = readFileSync(chemin);
  expect(b.toString('ascii', 12, 16)).toBe('VP8X');
  expect(b[20] & 0x10).toBe(0x10); // canal alpha
  return { l: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
}

describe('créations du Hero', () => {
  it('montre les quatre usages demandés', () => {
    expect(CREATIONS.map((c) => c.genre)).toEqual(['Slogan', 'Illustration', 'Logo', 'Création artistique']);
    expect(new Set(CREATIONS.map((c) => c.id)).size).toBe(CREATIONS.length);
  });

  it('utilise les couleurs du catalogue pour le blanc, le noir et l’orange', () => {
    const catalogue = produit.colors.map((c) => c.hex);
    expect(catalogue).toEqual(expect.arrayContaining(CREATIONS.slice(0, 3).map((c) => c.textile)));
  });

  it('livre chaque visuel, transparent et aux bonnes proportions', () => {
    for (const c of CREATIONS) {
      const chemin = join(process.cwd(), 'public', c.image);
      expect(existsSync(chemin), c.image).toBe(true);
      const { l, h } = dimensions(chemin);
      expect(h / l).toBeCloseTo(c.ratio, 2);
    }
  });

  it('place chaque visuel dans la zone que l’atelier imprime vraiment', () => {
    for (const c of CREATIONS) {
      const p = placement(c);
      expect(p.x).toBeGreaterThanOrEqual(zone.x - 1e-3);
      expect(p.x + p.l).toBeLessThanOrEqual(zone.x + zone.w + 1e-3);
      expect(p.y).toBeCloseTo(zone.y, 3); // calé en haut de la zone, 7 cm sous le col
      expect(p.y + p.h).toBeLessThanOrEqual(zone.y + zone.h + 1e-3);
      const cm = { l: p.l * zone.textureCm!.w, h: p.h * zone.textureCm!.h };
      expect(cm.h / cm.l).toBeCloseTo(c.ratio, 3); // jamais déformé
    }
  });

  it('change de création à chaque cycle et reprend la première après la dernière', () => {
    const toutes = new Set([0, 1, 2, 3]);
    const suite = [0];
    for (let i = 0; i < 8; i++) suite.push(prochaineCreation(suite[i], toutes));
    expect(suite).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0]);
  });

  it('saute une création dont le visuel manque, plutôt que de montrer un t-shirt vide', () => {
    expect(prochaineCreation(0, new Set([0, 2, 3]))).toBe(2);
    expect(prochaineCreation(3, new Set([1, 3]))).toBe(1);
  });

  it('garde la création actuelle tant qu’aucune autre n’est prête', () => {
    expect(prochaineCreation(2, new Set([2]))).toBe(2);
  });
});
