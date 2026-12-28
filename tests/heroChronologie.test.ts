import { describe, expect, it } from 'vitest';

import { DUREE_CYCLE, ETATS, INSTANT_AFFICHE, lireCycle } from '../src/lib/hero/chronologie';

describe('chronologie du Hero', () => {
  it('enchaîne les six états du storyboard, dans l’ordre', () => {
    expect(ETATS.map((e) => e.id)).toEqual(['arrivee', 'positionnement', 'pressage', 'revelation', 'presentation', 'sortie']);
    for (let i = 1; i < ETATS.length; i++) expect(ETATS[i].debut).toBeGreaterThan(ETATS[i - 1].debut);
  });

  it('dure entre 12 et 16 secondes', () => {
    expect(DUREE_CYCLE).toBeGreaterThanOrEqual(12);
    expect(DUREE_CYCLE).toBeLessThanOrEqual(16);
  });

  it('donne l’état et sa progression à tout instant', () => {
    expect(lireCycle(0)).toMatchObject({ cycle: 0, t: 0, etat: 'arrivee', progression: 0 });
    expect(lireCycle(1.2)).toMatchObject({ etat: 'arrivee', progression: 0.5 });
    expect(lireCycle(4).etat).toBe('pressage');
    expect(lireCycle(3.999).etat).toBe('positionnement');
    expect(lireCycle(DUREE_CYCLE - 0.001).etat).toBe('sortie');
  });

  it('passe au cycle suivant à la fin de la sortie', () => {
    expect(lireCycle(DUREE_CYCLE)).toMatchObject({ cycle: 1, etat: 'arrivee' });
    expect(lireCycle(DUREE_CYCLE * 2 + 5)).toMatchObject({ cycle: 2, etat: 'pressage' });
  });

  it('ne dérive pas après cent mille cycles', () => {
    const loin = lireCycle(DUREE_CYCLE * 100_000 + 10.25);
    expect(loin.cycle).toBe(100_000);
    expect(loin.t).toBeCloseTo(10.25, 5);
    expect(loin.etat).toBe('presentation');
  });

  it('reste au départ si l’horloge n’est pas exploitable', () => {
    for (const h of [Number.NaN, -3, Number.POSITIVE_INFINITY]) expect(lireCycle(h)).toMatchObject({ cycle: 0, t: 0, etat: 'arrivee' });
  });

  it('prend l’affiche pendant la présentation', () => {
    expect(lireCycle(INSTANT_AFFICHE).etat).toBe('presentation');
  });
});
