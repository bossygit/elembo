/**
 * Correctif bloc 2 — une banderole ne part que chez un atelier (docs/plan-correctifs-partenaires.md).
 * Le comportement est vérifié sur une vraie base par supabase/tests/correctifs_partenaires.sql
 * (§2.1 à 2.6) ; ces garde-fous statiques empêchent qu'une modification future rouvre la double
 * voie d'affectation ou désaligne le nom d'étape partagé entre TypeScript et SQL.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ETAPES_GRAND_FORMAT } from '../src/lib/grand-format/suivi';

const lire = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SQL = lire('supabase/migrations/20261203120100_affectations_banderole_unique.sql');
const DOWN = lire('supabase/rollbacks/20261203120100_affectations_banderole_unique_down.sql');
const PAGE = lire('src/app/admin/(protected)/production/[id]/page.tsx');

function corps(source: string, fonction: string): string {
  const debut = source.indexOf(`function public.${fonction}`);
  expect(debut, fonction).toBeGreaterThan(0);
  return source.slice(debut, source.indexOf('$$;', source.indexOf('as $$', debut)));
}

describe('migration 20261203120100 (une seule affectation par banderole)', () => {
  it('le nom d’étape SQL est celui de ETAPES_GRAND_FORMAT.impression', () => {
    expect(ETAPES_GRAND_FORMAT.impression).toBe('Impression grand format');
    const occurrences = SQL.match(/'Impression grand format'/g) ?? [];
    expect(occurrences.length).toBeGreaterThanOrEqual(4);
  });

  it('proposer_affectation verrouille la commande avant ses contrôles', () => {
    const f = corps(SQL, 'proposer_affectation');
    const verrou = f.indexOf('perform 1 from public.commandes where id = p_commande_id for update;');
    expect(verrou).toBeGreaterThan(0);
    expect(f.indexOf('Une affectation est déjà active sur ce travail')).toBeGreaterThan(verrou);
  });

  it('refuse les deux voies vers le même tirage', () => {
    const f = corps(SQL, 'proposer_affectation');
    expect(f).toMatch(/p_objet = 'TACHE_PRODUCTION' and public\.banderole_de_tache\(p_tache_id\) is not null/);
    expect(f).toMatch(/p_objet = 'BANDEROLE' and exists[\s\S]*t\.etape = 'Impression grand format'/);
  });

  it('l’acceptation et l’annulation d’une banderole suivent la tâche d’impression', () => {
    const f = corps(SQL, 'synchroniser_affectation');
    expect(f.match(/where commande_id = new\.commande_id and etape = 'Impression grand format'/g)?.length).toBe(2);
  });

  it('annuler ou terminer la tâche d’impression vaut pour la banderole', () => {
    for (const fonction of ['annuler_affectations_tache', 'verifier_statut_tache_affectation']) {
      expect(corps(SQL, fonction), fonction).toContain('devis_id = v_banderole');
    }
  });

  it('banderole_de_tache n’est pas appelable depuis le navigateur', () => {
    expect(SQL).toContain('revoke all on function public.banderole_de_tache(uuid) from public, anon, authenticated;');
    expect(SQL).not.toMatch(/grant execute[^;]*to[^;]*\b(anon|authenticated)\b/);
  });

  it('le retour arrière restaure les versions précédentes', () => {
    expect(DOWN).toContain('drop function if exists public.banderole_de_tache(uuid);');
    expect(corps(DOWN, 'proposer_affectation')).not.toContain('banderole_de_tache');
    expect(corps(DOWN, 'synchroniser_affectation')).not.toContain('Impression grand format');
    expect(corps(DOWN, 'annuler_affectations_tache')).not.toContain('v_banderole');
  });
});

describe('dossier de production', () => {
  it('ne propose pas la tâche d’impression d’une banderole : renvoi vers la fiche banderole', () => {
    expect(PAGE).toContain('t.etape === ETAPES_GRAND_FORMAT.impression && c.devis_id');
    expect(PAGE).toMatch(/banderole \? \([\s\S]*\/admin\/banderoles\/\$\{banderole\}#production/);
  });

  it('affiche le suivi de l’affectation de la banderole sur sa tâche d’impression', () => {
    expect(PAGE).toContain('a.tache_id === t.id || (banderole !== null && a.devis_id === banderole)');
  });
});
