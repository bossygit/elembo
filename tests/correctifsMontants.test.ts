/**
 * Correctif bloc 4 — le mode de calcul du tarif est respecté et la base calcule le montant
 * (docs/plan-correctifs-partenaires.md). Les mêmes cas sont vérifiés sur une vraie base par
 * supabase/tests/correctifs_partenaires.sql (§4.1 à 4.6) : l'aperçu TypeScript et le montant
 * figé par `public.montant_tarif` doivent tomber au franc près.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { arrondiCent, calculerMontant } from '../src/lib/partenaires/affectations';

const lire = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SQL = lire('supabase/migrations/20261203120300_affectations_montant_tarif.sql');
const DOWN = lire('supabase/rollbacks/20261203120300_affectations_montant_tarif_down.sql');
const SERVICE = lire('src/server/admin/affectations.ts');

const montant = (modeCalcul: string, prixFcfa: number | null, quantite: number, paliers = [] as { quantiteMin: number; quantiteMax: number | null; prixUnitaireFcfa: number | null }[]) => {
  const r = calculerMontant({ modeCalcul, prixFcfa, paliers }, quantite);
  return r.type === 'MONTANT' ? r.montantFcfa : r.motif;
};

describe('montant selon le mode de calcul (mêmes cas que le script SQL)', () => {
  it('4.1 forfait : le prix, jamais multiplié par la surface', () => {
    expect(montant('FORFAIT', 50000, 1)).toBe(50000);
    expect(montant('FORFAIT', 50000, 6)).toBe(50000);
  });

  it('4.2 au m² : prix × surface', () => {
    expect(montant('AU_M2', 2000, 6)).toBe(12000);
  });

  it('4.3 paliers : le palier de la quantité arrondie s’applique, prix appliqué renvoyé', () => {
    const paliers = [
      { quantiteMin: 1, quantiteMax: 5, prixUnitaireFcfa: 2500 },
      { quantiteMin: 6, quantiteMax: null, prixUnitaireFcfa: 2200 },
    ];
    expect(calculerMontant({ modeCalcul: 'AU_M2', prixFcfa: null, paliers }, 6)).toMatchObject({ montantFcfa: 13200, prixUnitaireFcfa: 2200 });
  });

  it('4.4 par lot : lots entamés', () => {
    expect(montant('PAR_LOT', 10000, 2.5)).toBe(30000);
  });

  it('4.5 arrondi exact à la centaine supérieure (pas d’erreur flottante)', () => {
    expect(1500 * 2.2).toBe(3300.0000000000005); // l'ancien calcul donnait 3 400 FCFA
    expect(montant('AU_M2', 1500, 2.2)).toBe(3300);
    expect(montant('AU_M2', 2000, 1.1)).toBe(2200);
    expect(montant('AU_METRE_LINEAIRE', 300, 16.4)).toBe(5000);
    expect(montant('A_LA_PIECE', 1500, 2)).toBe(3000);
    expect(montant('A_L_HEURE', 2750, 1.5)).toBe(4200);
    expect(arrondiCent(7260)).toBe(7300);
    expect(arrondiCent(7200)).toBe(7200);
  });

  it('4.6 négociation et minimum non atteint : refus', () => {
    const nego = [{ quantiteMin: 10, quantiteMax: null, prixUnitaireFcfa: null }];
    expect(montant('AU_M2', null, 12, nego)).toMatch(/se négocie/);
    expect(montant('AU_M2', null, 6, nego)).toMatch(/minimum du tarif \(10\)/);
  });
});

describe('migration 20261203120300 (montant calculé par la base)', () => {
  const proposer = SQL.slice(SQL.indexOf('function public.proposer_affectation'));

  it('montant_tarif reprend la règle TypeScript', () => {
    expect(SQL).toContain("when 'FORFAIT' then v_prix");
    expect(SQL).toContain("when 'PAR_LOT' then v_prix::numeric * v_quantite_palier");
    expect(SQL).toContain('else ceil(round(v_prix::numeric * p_quantite, 2) / 100) * 100');
    expect(SQL).toContain('v_quantite_palier := greatest(1, ceil(p_quantite))::integer;');
  });

  it('proposer_affectation fige le montant et le prix unitaire calculés par la base', () => {
    expect(proposer).toContain('from public.montant_tarif(p_tarif_id, p_quantite_base) m;');
    expect(proposer).toMatch(/v_prix_unitaire, p_quantite_base, v_montant, v_source, v_motif,/);
    expect(proposer).not.toMatch(/v_tarif\.prix_fcfa, p_quantite_base, p_montant_fcfa/);
  });

  it('fonction réservée au serveur ; retour arrière vers le bloc 3', () => {
    expect(SQL).toContain('revoke all on function public.montant_tarif(uuid, numeric) from public, anon, authenticated;');
    expect(SQL).not.toMatch(/grant execute[^;]*to[^;]*\b(anon|authenticated)\b/);
    expect(DOWN).toContain('drop function if exists public.montant_tarif(uuid, numeric);');
    expect(DOWN).toContain('description_travail(p_objet');
    expect(DOWN).not.toContain('montant_tarif(p_tarif_id');
  });

  it('l’audit retient l’instantané relu en base', () => {
    expect(SERVICE).toContain("select('montant_fcfa, quantite_base, tarif_prix_unitaire_fcfa')");
    expect(SERVICE).toContain('montant_fcfa: fige?.montant_fcfa ?? valide.montantFcfa');
  });
});
