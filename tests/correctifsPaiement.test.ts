/**
 * Correctif bloc 6 — paiement avant affectation (décision du 03/12/2026, point 7 de l'audit).
 * Par défaut une commande doit être payée ; une dérogation motivée est réservée à
 * l'administration et tracée. Comportement en base : supabase/tests/correctifs_partenaires.sql
 * (§6.1 à 6.5).
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MATRICE, peut } from '../src/lib/admin/permissions';
import { STATUTS_COMMANDE_PAYEE, commandePayee } from '../src/lib/partenaires/affectations';
import { proposerAffectation, type PropositionAffectation } from '../src/server/admin/affectations';

const lire = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SQL = lire('supabase/migrations/20261203120500_affectations_paiement.sql');
const DOWN = lire('supabase/rollbacks/20261203120500_affectations_paiement_down.sql');

const uuid = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;
const proposition: PropositionAffectation = {
  objet: 'TACHE_PRODUCTION',
  commandeId: uuid(1),
  tacheId: uuid(2),
  partenaireId: uuid(3),
  tarifId: null,
  montantFcfa: 5000,
  tarifSource: 'MANUEL',
  tarifMotif: 'Accord ponctuel',
  priorite: 'NORMALE',
  derogationPaiementMotif: 'Paiement à la livraison',
};

describe('permission de dérogation', () => {
  it('réservée à l’administration', () => {
    expect(MATRICE['affectations.derogation_paiement']).toEqual(['admin']);
    for (const role of ['atelier', 'commercial', 'finance'] as const) {
      expect(peut(role, 'affectations.derogation_paiement'), role).toBe(false);
    }
  });

  it('le serveur refuse une dérogation demandée par un autre rôle, avant tout accès à la base', async () => {
    for (const role of ['atelier', 'commercial', 'finance'] as const) {
      const staff = { id: uuid(9), email: `${role}@exemple.invalid`, role };
      await expect(proposerAffectation(staff as never, proposition), role).rejects.toThrow(/réservé à l’administration/);
    }
  });
});

describe('commande payée', () => {
  it('même liste de statuts qu’en base', () => {
    const liste = SQL.match(/v_statut_commande in \(([^)]+)\)/)?.[1];
    expect(liste?.split(',').map((s) => s.trim().replace(/'/g, ''))).toEqual([...STATUTS_COMMANDE_PAYEE]);
  });

  it('payée à partir de PAYEE ; ni brouillon, ni attente, ni remboursement, ni annulation', () => {
    for (const s of ['PAYEE', 'A_PRODUIRE', 'EN_PRODUCTION', 'CONTROLE_QUALITE', 'PRETE', 'EN_LIVRAISON', 'LIVREE']) expect(commandePayee(s), s).toBe(true);
    for (const s of ['BROUILLON', 'EN_ATTENTE_DE_VALIDATION', 'EN_ATTENTE_DE_PAIEMENT', 'REMBOURSEMENT_A_TRAITER', 'ANNULEE']) {
      expect(commandePayee(s), s).toBe(false);
    }
  });
});

describe('câblage', () => {
  it('migration : refus sans motif, motif figé, retour arrière', () => {
    expect(SQL).toMatch(/elsif v_derogation is null then\s+raise exception 'Commande non payée/);
    expect(SQL).toContain('or new.derogation_paiement_motif is distinct from old.derogation_paiement_motif');
    expect(DOWN).toContain('alter table public.affectations_production drop column if exists derogation_paiement_motif;');
    expect(DOWN).not.toContain('v_derogation');
  });

  it('action, audit et formulaire', () => {
    expect(lire('src/app/admin/(protected)/affectations/actions.ts')).toContain("formData.get('derogation_paiement_motif')");
    const service = lire('src/server/admin/affectations.ts');
    expect(service).toContain("action: 'AFFECTATION_DEROGATION_PAIEMENT'");
    expect(service.indexOf("peut(staff.role, 'affectations.derogation_paiement')")).toBeLessThan(service.indexOf('await verifierAffectation('));
    const formulaire = lire('src/components/admin/PropositionAffectation.tsx');
    expect(formulaire).toContain('disabled={!partenaireId || (!commandePayee && !peutDeroger)}');
    expect(formulaire).toContain('name="derogation_paiement_motif"');
    for (const page of ['src/app/admin/(protected)/production/[id]/page.tsx', 'src/app/admin/(protected)/banderoles/[id]/page.tsx']) {
      expect(lire(page), page).toContain("peut(staff.role, 'affectations.derogation_paiement')");
    }
  });
});
