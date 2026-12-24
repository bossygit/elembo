/**
 * Correctif bloc 5 — les prix et montants négociés restent confidentiels (décision P3/D3,
 * docs/plan-correctifs-partenaires.md). Comportement en base vérifié par
 * supabase/tests/correctifs_partenaires.sql (§5.1 à 5.5) ; ici : rien de confidentiel n'est
 * sérialisé vers le navigateur d'un rôle sans la permission « coûts ».
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { peut } from '../src/lib/admin/permissions';
import { tarifPourFormulaire, type TarifAffectation } from '../src/lib/partenaires/affectations';

const lire = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

const tarif: TarifAffectation = {
  id: '00000000-0000-4000-a000-000000000009',
  ligneeId: '00000000-0000-4000-a000-000000000008',
  version: 3,
  nom: 'Banderole PVC',
  modeCalcul: 'AU_M2',
  nature: 'PRESTATION',
  prixFcfa: 2345,
  conditions: 'Remise négociée 2027',
  capaciteId: null,
  serviceId: null,
  paliers: [{ quantiteMin: 10, quantiteMax: null, prixUnitaireFcfa: 1987 }],
};

describe('tarifs transmis au formulaire de proposition', () => {
  it('sans « coûts » (atelier, commercial) : ni prix, ni paliers, ni conditions', () => {
    const t = tarifPourFormulaire(tarif, false);
    expect(t).toEqual({ id: tarif.id, nom: 'Banderole PVC', version: 3, modeCalcul: 'AU_M2' });
    const serialise = JSON.stringify(t);
    for (const secret of ['2345', '1987', 'Remise négociée']) expect(serialise).not.toContain(secret);
  });

  it('avec « coûts » (admin, finance) : prix et paliers pour l’aperçu du montant', () => {
    expect(tarifPourFormulaire(tarif, true).prix).toEqual({ prixFcfa: 2345, paliers: tarif.paliers });
    expect(JSON.stringify(tarifPourFormulaire(tarif, true))).not.toContain('Remise négociée');
  });

  it('la permission « coûts » est réservée à l’administration et à la finance', () => {
    expect(peut('admin', 'affectations.couts')).toBe(true);
    expect(peut('finance', 'affectations.couts')).toBe(true);
    expect(peut('atelier', 'affectations.couts')).toBe(false);
    expect(peut('commercial', 'affectations.couts')).toBe(false);
  });

  it('les deux écrans de proposition demandent les prix selon la permission « coûts »', () => {
    for (const page of ['src/app/admin/(protected)/production/[id]/page.tsx', 'src/app/admin/(protected)/banderoles/[id]/page.tsx']) {
      expect(lire(page), page).toMatch(/tarifsParPartenaire\(partenaires, peut\(staff\.role, 'affectations\.couts'\)\)/);
    }
    expect(lire('src/server/admin/affectations.ts')).toMatch(/\.map\(\(t\) => tarifPourFormulaire\(t, avecPrix\)\)/);
  });

  it('le formulaire n’affiche aucun montant sans « coûts »', () => {
    const f = lire('src/components/admin/PropositionAffectation.tsx');
    expect(f).toContain('tarifs: Record<string, TarifFormulaire[]>;');
    expect(f).toMatch(/peutCouts && tarif\?\.prix && quantiteEffective !== null/);
    expect(f).not.toContain('TarifAffectation');
  });
});

describe('migration 20261203120400 (confidentialité en base)', () => {
  const SQL = lire('supabase/migrations/20261203120400_affectations_confidentialite.sql');
  const DOWN = lire('supabase/rollbacks/20261203120400_affectations_confidentialite_down.sql');

  it('lecture directe des affectations : admin et finance seulement', () => {
    expect(SQL).toMatch(/create policy affectations_production_staff on public\.affectations_production\s+for select to authenticated using \(public\.has_role\(array\['admin', 'finance'\]\)\);/);
    expect(SQL).not.toMatch(/for (insert|update|delete|all) to (anon|authenticated)/i);
  });

  it('portail : le prix unitaire est masqué comme le montant hors RESPONSABLE', () => {
    for (const f of ['mes_affectations', 'mon_affectation']) {
      const debut = SQL.indexOf(`function public.${f}(`);
      const corps = SQL.slice(debut, SQL.indexOf('$$;', SQL.indexOf('as $$', debut)));
      expect(corps, f).toContain("case when public.role_partenaire_session() = 'RESPONSABLE' then a.montant_fcfa end");
      expect(corps, f).toContain("case when public.role_partenaire_session() = 'RESPONSABLE' then a.tarif_prix_unitaire_fcfa end");
    }
  });

  it('le retour arrière rouvre la lecture staff et restaure les lectures du portail', () => {
    expect(DOWN).toContain('using (public.is_staff())');
    expect(DOWN).not.toContain('then a.tarif_prix_unitaire_fcfa end');
  });
});
