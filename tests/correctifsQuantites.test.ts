/**
 * Correctif bloc 3 — le travail proposé et sa quantité de base viennent de la base, pas du
 * formulaire (docs/plan-correctifs-partenaires.md). Comportement vérifié sur une vraie base par
 * supabase/tests/correctifs_partenaires.sql (§3.1 à 3.5) et côté service par
 * tests/affectationsService.test.ts ; ici : règle de dérivation alignée TypeScript / SQL, et
 * aucun champ de description lu dans le formulaire.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { quantiteDeBase } from '../src/lib/partenaires/affectations';
import { MODES_CALCUL } from '../src/lib/partenaires/catalogue';

const lire = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SQL = lire('supabase/migrations/20261203120200_affectations_description_travail.sql');
const DOWN = lire('supabase/rollbacks/20261203120200_affectations_description_travail_down.sql');
const ACTION = lire('src/app/admin/(protected)/affectations/actions.ts');
const FORMULAIRE = lire('src/components/admin/PropositionAffectation.tsx');

describe('quantité de base tirée du travail', () => {
  const travail = { quantite: 2, surfaceM2: 6 };

  it('m² → surface, pièce → pièces, forfait → 1, autres modes → à saisir', () => {
    expect(quantiteDeBase('AU_M2', travail)).toBe(6);
    expect(quantiteDeBase('A_LA_PIECE', travail)).toBe(2);
    expect(quantiteDeBase('FORFAIT', travail)).toBe(1);
    for (const mode of ['AU_METRE_LINEAIRE', 'PAR_LOT', 'A_L_HEURE']) expect(quantiteDeBase(mode, travail), mode).toBeNull();
  });

  it('donnée absente : rien à dériver', () => {
    expect(quantiteDeBase('AU_M2', { quantite: 15, surfaceM2: null })).toBeNull();
    expect(quantiteDeBase('A_LA_PIECE', { quantite: null, surfaceM2: 6 })).toBeNull();
  });

  it('même règle que public.quantite_base_derivee, pour chaque mode du catalogue', () => {
    const corps = SQL.slice(SQL.indexOf('function public.quantite_base_derivee'), SQL.indexOf('$$;', SQL.indexOf('function public.quantite_base_derivee')));
    const sql: Record<string, string> = {};
    for (const m of corps.matchAll(/when '([A-Z0-9_]+)' then ([^\n]+)/g)) sql[m[1]] = m[2].trim();
    const attendu: Record<string, string> = { AU_M2: 'p_surface_m2', A_LA_PIECE: 'p_quantite::numeric', FORFAIT: '1::numeric' };
    expect(sql).toEqual(attendu);
    for (const { id } of MODES_CALCUL) {
      const derivee = quantiteDeBase(id, travail);
      expect(derivee === null, id).toBe(!(id in attendu));
    }
  });
});

describe('migration 20261203120200 (travail décrit par la base)', () => {
  const proposer = SQL.slice(SQL.indexOf('function public.proposer_affectation'));

  it('proposer_affectation lit la description en base et ignore celle du formulaire', () => {
    expect(proposer).toContain('from public.description_travail(p_objet, p_commande_id, p_tache_id, p_devis_id)');
    expect(proposer).not.toMatch(/v_donnees ->> '(libelle|support|quantite|unite|surface_m2)'/);
    expect(proposer).not.toMatch(/v_donnees -> 'details'/);
  });

  it('une quantité de base non dérivée exige un motif', () => {
    expect(proposer).toMatch(/v_base_derivee is null or p_quantite_base <> v_base_derivee\) and v_motif is null/);
  });

  it('la description d’une tâche vérifie son appartenance à la commande', () => {
    expect(SQL).toContain('t.id = p_tache_id and t.commande_id = p_commande_id');
    expect(SQL).toContain('c.id = p_commande_id and c.devis_id = p_devis_id');
  });

  it('fonctions réservées au serveur ; retour arrière vers la version du bloc 2', () => {
    for (const f of ['quantite_base_derivee(text, integer, numeric)', 'description_travail(text, uuid, uuid, uuid)']) {
      expect(SQL, f).toContain(`revoke all on function public.${f} from public, anon, authenticated;`);
    }
    expect(SQL).not.toMatch(/grant execute[^;]*to[^;]*\b(anon|authenticated)\b/);
    expect(DOWN).toContain('drop function if exists public.description_travail(text, uuid, uuid, uuid);');
    expect(DOWN).toContain('banderole_de_tache(p_tache_id)');
    expect(DOWN).not.toContain('description_travail(p_objet');
  });
});

describe('formulaire et action de proposition', () => {
  it('l’action ne lit plus la description du travail', () => {
    for (const champ of ['libelle', 'support', 'quantite', 'unite', 'surface_m2']) {
      expect(ACTION, champ).not.toContain(`formData.get('${champ}')`);
    }
  });

  it('le formulaire n’envoie plus la description et ne laisse saisir la quantité qu’avec « coûts »', () => {
    for (const champ of ['libelle', 'support', 'quantite', 'unite', 'surface_m2']) {
      expect(FORMULAIRE, champ).not.toContain(`name="${champ}"`);
    }
    expect(FORMULAIRE).toMatch(/peutCouts \? \(\s*<label[^>]*>\s*Quantité de base[\s\S]*name="quantite_base"/);
  });
});
