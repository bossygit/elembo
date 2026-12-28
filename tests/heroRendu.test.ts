import { describe, expect, it } from 'vitest';

import { QUALITES, Regulateur, qualiteInitiale } from '../src/lib/hero/qualite';
import { raisonDuSecours } from '../src/lib/hero/secours';

describe('qualité adaptée à l’appareil', () => {
  const bureau = { largeur: 1440, dpr: 2, coeurs: 10, memoireGo: 8, tactile: false };
  const telephoneMoyen = { largeur: 390, dpr: 2.75, coeurs: 8, memoireGo: 4, tactile: true };
  const telephoneFaible = { largeur: 360, dpr: 2, coeurs: 4, memoireGo: 2, tactile: true };

  it('réduit la finesse et les ombres quand l’appareil est modeste', () => {
    const [b, m, f] = [bureau, telephoneMoyen, telephoneFaible].map(qualiteInitiale);
    expect(b).toBeLessThan(m);
    expect(m).toBeLessThan(f);
    expect(QUALITES[f].dprMax).toBeLessThan(QUALITES[b].dprMax);
    expect(QUALITES[f].ombre).toBeLessThan(QUALITES[b].ombre);
  });

  it('ne suppose rien quand le navigateur cache sa mémoire et ses cœurs', () => {
    expect(QUALITES[qualiteInitiale({ largeur: 390, dpr: 3, tactile: true })]).toBeDefined();
  });

  it('baisse la qualité quand les images tardent durablement', () => {
    const r = new Regulateur(60);
    let baisses = 0;
    for (let i = 0; i < 240; i++) if (r.ajoute(1 / 24)) baisses++;
    expect(baisses).toBeGreaterThanOrEqual(1);
  });

  it('ignore un à-coup isolé et une cadence normale', () => {
    const r = new Regulateur(60);
    for (let i = 0; i < 600; i++) expect(r.ajoute(i % 97 === 0 ? 0.4 : 1 / 60)).toBe(false);
  });

  it('accepte la cadence réduite qu’on a soi-même demandée', () => {
    const r = new Regulateur(30);
    for (let i = 0; i < 300; i++) expect(r.ajoute(1 / 30)).toBe(false);
  });
});

describe('affiche de secours', () => {
  const normal = { webgl: true, mouvementReduit: false, economie: false };

  it('laisse l’animation quand rien ne s’y oppose', () => {
    expect(raisonDuSecours(normal)).toBeNull();
  });

  it('garde l’affiche sans WebGL, en mouvement réduit ou en économie de données', () => {
    expect(raisonDuSecours({ ...normal, webgl: false })).toBe('webgl');
    expect(raisonDuSecours({ ...normal, mouvementReduit: true })).toBe('mouvement-reduit');
    expect(raisonDuSecours({ ...normal, economie: true })).toBe('economie');
  });

  it('nomme d’abord le choix de la personne', () => {
    expect(raisonDuSecours({ webgl: false, mouvementReduit: true, economie: true })).toBe('mouvement-reduit');
  });
});
