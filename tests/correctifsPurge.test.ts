/**
 * Correctif bloc 7 — la purge des brouillons ne touche que des dossiers réellement inactifs
 * (point 10 de l'audit, docs/plan-correctifs-partenaires.md). Critère d'activité vérifié en base
 * par supabase/tests/correctifs_partenaires.sql (§7.1 à 7.3) ; ici : ordre des opérations du
 * serveur (archiver sous verrou AVANT de supprimer les fichiers), reprise et isolement des échecs.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Appel = { type: string; detail: unknown };
type Fichier = { id: string; chemin: string; partenaire_id: string };
const appels: Appel[] = [];
let purgeables: Record<string, boolean | Error> = {};
let refusArchivage: Record<string, string> = {};
let candidats: { id: string; nom: string; maj_le: string; fichiers: number }[] = [];
/** Fichiers en base, et dossiers archivés par la purge : la lecture ne renvoie que les leurs. */
let fichiers: Fichier[] = [];
let archives: Set<string> = new Set();
let erreurBucket: string | null = null;

vi.mock('@/server/supabase/client', () => ({
  supabaseAdmin: () => ({
    rpc: async (nom: string, args: Record<string, unknown>) => {
      appels.push({ type: `rpc:${nom}`, detail: args });
      const id = args.p_id as string;
      if (nom === 'brouillons_abandonnes') return { data: candidats, error: null };
      if (nom === 'brouillon_purgeable') {
        const r = purgeables[id];
        return r instanceof Error ? { data: null, error: { message: r.message } } : { data: r, error: null };
      }
      if (nom === 'archiver_brouillon') {
        if (refusArchivage[id]) return { data: null, error: { message: refusArchivage[id] } };
        archives.add(id);
      }
      return { data: null, error: null };
    },
    from: (table: string) => {
      const filtres: Record<string, unknown> = {};
      const requete = {
        select: () => requete,
        eq: (c: string, v: unknown) => {
          filtres[c] = v;
          return requete;
        },
        is: (c: string, v: unknown) => {
          filtres[c] = v;
          return requete;
        },
        delete: () => ({
          in: async (_c: string, ids: string[]) => {
            appels.push({ type: `retrait:${table}`, detail: ids });
            fichiers = fichiers.filter((f) => !ids.includes(f.id));
            return { error: null };
          },
        }),
        insert: async (ligne: { action: string }) => {
          appels.push({ type: `audit:${ligne.action}`, detail: ligne });
          return { error: null };
        },
        then: (resoudre: (v: unknown) => unknown) => {
          appels.push({ type: `lecture:${table}`, detail: { ...filtres } });
          return resoudre({ data: fichiers.filter((f) => archives.has(f.partenaire_id)), error: null });
        },
      };
      return requete;
    },
    storage: {
      from: () => ({
        remove: async (chemins: string[]) => {
          appels.push({ type: 'suppression', detail: chemins });
          return { error: erreurBucket ? { message: erreurBucket } : null };
        },
      }),
    },
  }),
}));

const { purgerBrouillonsAbandonnes } = await import('../src/server/partenaires/entretien');

beforeEach(() => {
  appels.length = 0;
  purgeables = {};
  refusArchivage = {};
  candidats = [];
  fichiers = [];
  archives = new Set();
  erreurBucket = null;
});

const candidat = (id: string) => ({ id, nom: id, maj_le: '2026-08-01T00:00:00Z', fichiers: 1 });
const fichier = (partenaire: string): Fichier => ({ id: `f-${partenaire}`, chemin: `${partenaire}/logo/x.png`, partenaire_id: partenaire });
const types = () => appels.map((a) => a.type);

describe('purge des brouillons abandonnés', () => {
  it('archive (revérification sous verrou) AVANT de supprimer les fichiers, puis retire leurs lignes', async () => {
    candidats = [candidat('p1')];
    purgeables = { p1: true };
    fichiers = [fichier('p1')];
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 1, fichiers: 1 });
    const ordre = types();
    expect(ordre.indexOf('rpc:archiver_brouillon')).toBeGreaterThan(ordre.indexOf('rpc:brouillon_purgeable'));
    expect(ordre.indexOf('suppression')).toBeGreaterThan(ordre.indexOf('rpc:archiver_brouillon'));
    expect(ordre.indexOf('retrait:partenaire_fichiers')).toBeGreaterThan(ordre.indexOf('suppression'));
    expect(appels.find((a) => a.type === 'rpc:archiver_brouillon')?.detail).toMatchObject({ p_id: 'p1', p_jours: 90 });
    expect(ordre).toContain('audit:PARTENAIRE_BROUILLON_PURGE');
    expect(ordre).toContain('audit:PARTENAIRE_BROUILLON_FICHIERS');
  });

  it('un dossier redevenu actif entre-temps garde ses fichiers', async () => {
    candidats = [candidat('p1')];
    purgeables = { p1: false };
    fichiers = [fichier('p1')];
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 0, fichiers: 0 });
    expect(types()).not.toContain('suppression');
    expect(types()).not.toContain('rpc:archiver_brouillon');
  });

  it('activité survenue APRÈS la vérification : l’archivage est refusé et rien n’est supprimé', async () => {
    candidats = [candidat('p1')];
    purgeables = { p1: true };
    refusArchivage = { p1: 'Dossier non purgeable' };
    fichiers = [fichier('p1')];
    const erreurConsole = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 0, fichiers: 0 });
    expect(types()).not.toContain('suppression');
    expect(fichiers).toHaveLength(1);
    erreurConsole.mockRestore();
  });

  it('bucket indisponible : les lignes restent et le passage suivant reprend la suppression', async () => {
    candidats = [candidat('p1')];
    purgeables = { p1: true };
    fichiers = [fichier('p1')];
    erreurBucket = 'stockage indisponible';
    const erreurConsole = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 1, fichiers: 0 });
    expect(fichiers).toHaveLength(1);
    expect(types()).not.toContain('retrait:partenaire_fichiers');

    candidats = [];
    erreurBucket = null;
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 0, fichiers: 1 });
    expect(fichiers).toHaveLength(0);
    erreurConsole.mockRestore();
  });

  it('ne vise que les dossiers archivés par la purge', async () => {
    await purgerBrouillonsAbandonnes(90);
    expect(appels.find((a) => a.type === 'lecture:partenaire_fichiers')?.detail).toEqual({
      'partenaires.statut': 'ARCHIVE',
      'partenaires.origine': 'INSCRIPTION',
      'partenaires.soumis_le': null,
      'partenaires.motif_decision': 'Dossier abandonné depuis plus de 90 jours (purge automatique)',
    });
  });

  it('un dossier en échec n’empêche pas la purge des suivants', async () => {
    candidats = [candidat('p1'), candidat('p2')];
    purgeables = { p1: new Error('base indisponible'), p2: true };
    fichiers = [fichier('p1'), fichier('p2')];
    const erreurConsole = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await purgerBrouillonsAbandonnes(90)).toEqual({ archives: 1, fichiers: 1 });
    expect(fichiers.map((f) => f.partenaire_id)).toEqual(['p1']);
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
