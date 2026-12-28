import { describe, expect, it } from 'vitest';

import { AFFICHAGE_INITIAL, type Affichage, type Evenement, sceneMontee, suivant } from '../src/lib/hero/affichage';

const jouer = (...evenements: Evenement[]): Affichage => evenements.reduce(suivant, AFFICHAGE_INITIAL);

describe('affiche, scène et secours', () => {
  it('commence par l’affiche, sans scène', () => {
    expect(AFFICHAGE_INITIAL.phase).toBe('attente');
    expect(sceneMontee(AFFICHAGE_INITIAL)).toBe(false);
  });

  it('passe de l’affiche à la scène quand sa première image est prête', () => {
    expect(jouer({ type: 'depart' }).phase).toBe('chargement');
    expect(jouer({ type: 'depart' }, { type: 'pret' }).phase).toBe('fondu');
    const fin = jouer({ type: 'depart' }, { type: 'pret' }, { type: 'fondu-fini' });
    expect(fin.phase).toBe('scene');
    expect(sceneMontee(fin)).toBe(true);
  });

  it('revient à l’affiche, et le dit, quand un modèle ou un visuel manque', () => {
    for (const debut of [[{ type: 'depart' }], [{ type: 'depart' }, { type: 'pret' }, { type: 'fondu-fini' }]] as Evenement[][]) {
      const a = jouer(...debut, { type: 'echec' });
      expect(a).toMatchObject({ phase: 'secours', raison: 'erreur' });
      expect(sceneMontee(a)).toBe(false);
    }
  });

  it('s’arrête dès que la personne demande moins de mouvement, et repart si elle change d’avis', () => {
    const arret = jouer({ type: 'depart' }, { type: 'pret' }, { type: 'fondu-fini' }, { type: 'empeche', raison: 'mouvement-reduit' });
    expect(arret).toMatchObject({ phase: 'secours', raison: 'mouvement-reduit' });
    expect(suivant(arret, { type: 'permis' })).toMatchObject({ phase: 'attente', raison: null });
  });

  it('ne repart pas après une vraie impossibilité', () => {
    const sansWebgl = jouer({ type: 'empeche', raison: 'webgl' });
    expect(suivant(sansWebgl, { type: 'permis' })).toBe(sansWebgl);
    const erreur = jouer({ type: 'depart' }, { type: 'echec' });
    expect(suivant(erreur, { type: 'permis' })).toBe(erreur);
    expect(suivant(erreur, { type: 'depart' })).toBe(erreur);
  });

  it('ignore les nouvelles tardives d’une scène déjà retirée', () => {
    const arret = jouer({ type: 'depart' }, { type: 'empeche', raison: 'mouvement-reduit' });
    for (const type of ['pret', 'fondu-fini', 'echec', 'contexte-perdu'] as const) expect(suivant(arret, { type })).toBe(arret);
  });

  it('relance la scène quand le navigateur a repris le processeur graphique, sans insister', () => {
    let a = AFFICHAGE_INITIAL;
    const tour: Evenement[] = [{ type: 'depart' }, { type: 'pret' }, { type: 'fondu-fini' }, { type: 'contexte-perdu' }];
    a = tour.reduce(suivant, a);
    expect(a.phase).toBe('attente');
    a = tour.reduce(suivant, a);
    expect(a.phase).toBe('attente');
    a = tour.reduce(suivant, a);
    expect(a).toMatchObject({ phase: 'secours', raison: 'erreur' });
  });
});
