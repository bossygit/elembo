/**
 * Correctif bloc 7 — la purge des brouillons ne touche que des dossiers réellement inactifs
 * (point 10 de l'audit, docs/plan-correctifs-partenaires.md). Critère d'activité vérifié en base
 * par supabase/tests/correctifs_partenaires.sql (§7.1 à 7.3) ; ici : ordre des opérations du
 * serveur (revérifier AVANT de supprimer les fichiers) et isolement des échecs.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Appel = { type: string; detail: unknown };
const appels: Appel[] = [];
let purgeables: Record<string, boolean | Error> = {};
let candidats: { id: string; nom: string; maj_le: string; fichiers: number }[] = [];

vi.mock('@/server/supabase/client', () => ({
  supabaseAdmin: () => ({
    rpc: async (nom: string, args: Record<string, unknown>) => {
      appels.push({ type: `rpc:${nom}`, detail: args });
      if (nom === 'brouillons_abandonnes') return { data: candidats, error: null };
      if (nom === 'brouillon_purgeable') {
        const r = purgeables[args.p_id as string];
        return r instanceof Error ? { data: null, error: { message: r.message } } : { data: r, error: null };
      }
      return { data: null, error: null };
    },
    from: (table: string) => {
      const requete = {
        select: () => requete,
        eq: (_c: string, id: string) => {
          appels.push({ type: `lecture:${table}`, detail: id });
          return requete;
        },
        insert: async () => ({ error: null }),
        then: (resoudre: (v: unknown) => unknown) => resoudre({ data: [{ chemin: 'p/logo/x.png' }], error: null }),
      };
      return requete;
    },
    storage: {
      from: () => ({
        remove: async (chemins: string[]) => {
          appels.push({ type: 'suppression', detail: chemins });
          return { error: null };
        },
      }),
    },
  }),
}));

const { purgerBrouillonsAbandonnes } = await import('../src/server/partenaires/entretien');

beforeEach(() => {
  appels.length = 0;
  purgeables = {};
  candidats = [];
});

const candidat = (id: string) => ({ id, nom: id, maj_le: '2026-08-01T00:00:00Z', fichiers: 1 });

describe('purge des brouillons abandonnés', () => {
  it('revérifie le dossier AVANT de supprimer ses fichiers, puis archive avec le même seuil', async () => {
    candidats = [candidat('p1')];
    purgeables = { p1: true };
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 1, fichiers: 1 });
    const ordre = appels.map((a) => a.type);
    expect(ordre.indexOf('rpc:brouillon_purgeable')).toBeLessThan(ordre.indexOf('suppression'));
    expect(ordre.indexOf('suppression')).toBeLessThan(ordre.indexOf('rpc:archiver_brouillon'));
    expect(appels.find((a) => a.type === 'rpc:archiver_brouillon')?.detail).toMatchObject({ p_id: 'p1', p_jours: 90 });
  });

  it('un dossier redevenu actif entre-temps garde ses fichiers', async () => {
    candidats = [candidat('p1')];
    purgeables = { p1: false };
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 0, fichiers: 0 });
    expect(appels.some((a) => a.type === 'suppression')).toBe(false);
    expect(appels.some((a) => a.type === 'rpc:archiver_brouillon')).toBe(false);
  });

  it('un dossier en échec n’empêche pas la purge des suivants', async () => {
    candidats = [candidat('p1'), candidat('p2')];
    purgeables = { p1: new Error('base indisponible'), p2: true };
    const erreurConsole = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 1, fichiers: 1 });
    expect(erreurConsole).toHaveBeenCalledWith(expect.stringContaining('p1'), 'base indisponible');
    erreurConsole.mockRestore();
  });
});

describe('migration 20261203120600 (activité du dossier)', () => {
  const lire = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  const SQL = lire('supabase/migrations/20261203120600_partenaires_purge_activite.sql');
  const DOWN = lire('supabase/rollbacks/20261203120600_partenaires_purge_activite_down.sql');

  it('l’activité couvre tout le dossier et les connexions des membres', () => {
    const corps = SQL.slice(SQL.indexOf('function public.derniere_activite_partenaire'), SQL.indexOf('$$;', SQL.indexOf('function public.derniere_activite_partenaire')));
    for (const source of ['partenaires', 'partenaire_machines', 'partenaire_capacites', 'partenaire_services', 'partenaire_tarifs', 'partenaire_fichiers', 'partenaire_disponibilites', 'partenaire_invitations']) {
      expect(corps, source).toContain(`from public.${source} where`);
    }
    expect(corps).toContain('max(u.last_sign_in_at)');
  });

  it('critères stricts conservés ; archiver_brouillon revérifie sous verrou', () => {
    const purgeable = SQL.slice(SQL.indexOf('function public.brouillon_purgeable'));
    for (const critere of ["p.statut = 'BROUILLON'", "p.origine = 'INSCRIPTION'", 'p.soumis_le is null']) expect(purgeable).toContain(critere);
    const archiver = SQL.slice(SQL.indexOf('function public.archiver_brouillon'));
    expect(archiver.indexOf('for update')).toBeLessThan(archiver.indexOf('brouillon_purgeable(p_id, p_jours)'));
  });

  it('fonctions réservées au serveur ; retour arrière vers 0013', () => {
    expect(SQL).not.toMatch(/grant execute[^;]*to[^;]*\b(anon|authenticated)\b/);
    expect(DOWN).toContain('drop function if exists public.archiver_brouillon(uuid, text, integer);');
    expect(DOWN).toContain('create or replace function public.archiver_brouillon(p_id uuid, p_motif text)');
    expect(DOWN).toContain('drop function if exists public.derniere_activite_partenaire(uuid);');
  });
});
