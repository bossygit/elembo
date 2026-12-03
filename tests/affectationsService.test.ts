/**
 * Lot 2.2 — calcul et validation côté service avant l'appel SQL.
 * Le montant d'un tarif est toujours recalculé ici : un montant envoyé par le navigateur ne
 * l'emporte jamais. Correctif bloc 3 : la quantité de base vient du travail décrit par la base ;
 * en saisir une autre exige la permission « coûts » et un motif.
 */

import { describe, expect, it } from 'vitest';

import { validerProposition, type PropositionAffectation } from '../src/server/admin/affectations';
import type { TarifAffectation } from '../src/lib/partenaires/affectations';

const uuid = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;

const tarif: TarifAffectation = {
  id: uuid(9),
  ligneeId: uuid(8),
  version: 1,
  nom: 'Impression au m²',
  modeCalcul: 'AU_M2',
  nature: 'PRESTATION',
  prixFcfa: 2000,
  conditions: null,
  capaciteId: null,
  serviceId: null,
  paliers: [],
};
const parLot: TarifAffectation = { ...tarif, id: uuid(10), nom: 'Œillets par lot', modeCalcul: 'PAR_LOT', prixFcfa: 10000 };

const base: PropositionAffectation = {
  objet: 'TACHE_PRODUCTION',
  commandeId: uuid(1),
  tacheId: uuid(2),
  partenaireId: uuid(3),
  tarifId: null,
  quantiteBase: null,
  montantFcfa: 5000,
  tarifSource: 'MANUEL',
  tarifMotif: 'Accord ponctuel',
  priorite: 'NORMALE',
};

/** Banderole de 6 m² en 2 pièces, telle que décrite par la base. */
const banderole = { travail: { quantite: 2, surfaceM2: 6 }, peutCouts: false };
const finance = { ...banderole, peutCouts: true };
const avecTarif = (p: Partial<PropositionAffectation> = {}): PropositionAffectation => ({
  ...base,
  tarifId: tarif.id,
  tarifSource: 'TARIF_VALIDE',
  tarifMotif: null,
  ...p,
});

describe('validation d’une proposition d’affectation', () => {
  it('recalcule le montant d’un tarif et ignore le montant envoyé', () => {
    const v = validerProposition(avecTarif({ quantiteBase: 6, montantFcfa: 1 }), [tarif], banderole);
    expect(v).toEqual({ montantFcfa: 12000, quantiteBase: 6, tarifId: tarif.id, tarifSource: 'TARIF_VALIDE' });
  });

  it('accepte un montant manuel motivé', () => {
    expect(validerProposition(base, [], banderole)).toMatchObject({ montantFcfa: 5000, tarifId: null, tarifSource: 'MANUEL' });
  });

  it('refuse un montant manuel sans motif', () => {
    expect(() => validerProposition({ ...base, tarifMotif: '  ' }, [], banderole)).toThrow(/motif/i);
  });

  it('refuse un prix provisoire nul', () => {
    expect(() => validerProposition({ ...base, tarifSource: 'SUR_DEVIS', montantFcfa: 0 }, [], banderole)).toThrow(/strictement positif/i);
  });

  it('refuse un tarif absent de la liste ou un objet incohérent', () => {
    expect(() => validerProposition({ ...avecTarif(), tarifId: uuid(7) }, [tarif], banderole)).toThrow(/tarif/i);
    expect(() => validerProposition({ ...base, tacheId: null, devisId: null }, [], banderole)).toThrow(/exactement/i);
    expect(() => validerProposition({ ...base, tacheId: null, devisId: uuid(5) }, [], banderole)).toThrow(/tâche/i);
  });

  it('refuse une échéance passée', () => {
    const passe = new Date(Date.now() - 60_000).toISOString();
    expect(() => validerProposition({ ...base, dateLimiteReponse: passe }, [], banderole)).toThrow(/une heure/i);
  });
});

describe('quantité de base tirée du travail (correctif bloc 3)', () => {
  it('sans saisie, applique la quantité que le mode tire du travail', () => {
    expect(validerProposition(avecTarif(), [tarif], banderole)).toMatchObject({ quantiteBase: 6, montantFcfa: 12000 });
  });

  it('rôle sans « coûts » (atelier, commercial) : une quantité gonflée est refusée', () => {
    expect(() => validerProposition(avecTarif({ quantiteBase: 600 }), [tarif], banderole)).toThrow(/permission « coûts »/);
  });

  it('rôle « coûts » : une autre quantité exige un motif, et passe avec', () => {
    expect(() => validerProposition(avecTarif({ quantiteBase: 7 }), [tarif], finance)).toThrow(/motif/);
    expect(validerProposition(avecTarif({ quantiteBase: 7, tarifMotif: 'Fond perdu' }), [tarif], finance)).toMatchObject({
      quantiteBase: 7,
      montantFcfa: 14000,
    });
  });

  it('saisir la quantité dérivée elle-même n’exige rien', () => {
    expect(validerProposition(avecTarif({ quantiteBase: 6 }), [tarif], banderole)).toMatchObject({ quantiteBase: 6 });
  });

  it('mode sans quantité dérivable : réservé aux coûts, avec motif', () => {
    const lot = (p: Partial<PropositionAffectation>) => avecTarif({ tarifId: parLot.id, ...p });
    expect(() => validerProposition(lot({}), [parLot], banderole)).toThrow(/rôle autorisé aux coûts/);
    expect(() => validerProposition(lot({ quantiteBase: 3 }), [parLot], banderole)).toThrow(/permission « coûts »/);
    expect(() => validerProposition(lot({}), [parLot], finance)).toThrow(/saisissez la quantité/);
    expect(validerProposition(lot({ quantiteBase: 3, tarifMotif: '3 lots de 50 œillets' }), [parLot], finance)).toMatchObject({
      quantiteBase: 3,
    });
  });

  it('tâche sans surface en base : un tarif au m² ne s’applique pas sans saisie motivée', () => {
    const tache = { travail: { quantite: 15, surfaceM2: null }, peutCouts: false };
    expect(() => validerProposition(avecTarif(), [tarif], tache)).toThrow(/rôle autorisé aux coûts/);
  });

  it('refuse une quantité saisie nulle ou négative', () => {
    expect(() => validerProposition(avecTarif({ quantiteBase: 0, tarifMotif: 'x' }), [tarif], finance)).toThrow(/strictement positive/);
  });
});
