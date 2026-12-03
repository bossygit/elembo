/**
 * Correctif bloc 1 — annuler une commande ou une tâche annule aussi le travail confié à
 * l'atelier (docs/plan-correctifs-partenaires.md). La règle vit en base (triggers de la
 * migration 20261203120000, vérifiés par supabase/tests/correctifs_partenaires.sql) ; ici :
 * l'atelier est prévenu, l'audit est écrit, et une erreur de notification ne fait jamais
 * passer une transition enregistrée pour un échec.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const lignes: { id: string; statut: string; motif_annulation: string | null }[] = [];
let erreurLecture: { message: string } | null = null;

vi.mock('@/server/supabase/client', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const requete = {
        select: () => requete,
        eq: () => requete,
        in: () => requete,
        then: (resoudre: (v: unknown) => unknown) => resoudre({ data: erreurLecture ? null : lignes, error: erreurLecture }),
      };
      return requete;
    },
  }),
}));

const journaliser = vi.fn(async () => undefined);
vi.mock('@/server/admin/audit', () => ({ journaliser }));
const notifier = vi.fn(async () => undefined);
vi.mock('@/server/affectations/notifications', () => ({ notifierEvenementAffectation: notifier }));

const { signalerAnnulationsCascade } = await import('../src/server/admin/affectations');

const staff = { id: '00000000-0000-4000-a000-00000000ad01', email: 'adm@exemple.invalid', role: 'admin' } as const;
const lire = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

beforeEach(() => {
  lignes.length = 0;
  erreurLecture = null;
  journaliser.mockClear();
  notifier.mockClear();
});

describe('signalement des annulations en cascade', () => {
  it('prévient l’atelier et trace seulement les affectations réellement annulées par la base', async () => {
    lignes.push(
      { id: 'a1', statut: 'ANNULEE', motif_annulation: 'Commande annulée par Smart Vision.' },
      { id: 'a2', statut: 'ACCEPTEE', motif_annulation: null },
    );
    const n = await signalerAnnulationsCascade(staff as never, ['a1', 'a2']);
    expect(n).toBe(1);
    expect(notifier).toHaveBeenCalledTimes(1);
    expect(notifier).toHaveBeenCalledWith('a1', 'ANNULEE', { motif: 'Commande annulée par Smart Vision.' });
    expect(journaliser).toHaveBeenCalledWith(expect.objectContaining({ action: 'AFFECTATION_ANNULEE', entiteId: 'a1' }));
  });

  it('ne fait rien sans affectation active', async () => {
    expect(await signalerAnnulationsCascade(staff as never, [])).toBe(0);
    expect(notifier).not.toHaveBeenCalled();
  });

  it('n’échoue jamais : la transition est déjà enregistrée', async () => {
    erreurLecture = { message: 'réseau indisponible' };
    const erreurConsole = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(signalerAnnulationsCascade(staff as never, ['a1'])).resolves.toBe(0);
    expect(erreurConsole).toHaveBeenCalled();
    erreurConsole.mockRestore();
  });
});

describe('câblage des actions du back-office', () => {
  it('statut de commande : relève les travaux actifs AVANT la transition, prévient APRÈS', () => {
    const src = lire('src/app/admin/(protected)/commandes/actions.ts');
    const releve = src.indexOf('affectationsActives({ commandeId: id })');
    const transition = src.indexOf('await transitionnerCommande(id, statut, note, staff.id)');
    const signal = src.indexOf('signalerAnnulationsCascade(staff, actives)');
    expect(releve).toBeGreaterThan(0);
    expect(transition).toBeGreaterThan(releve);
    expect(signal).toBeGreaterThan(transition);
    expect(src).toMatch(/statut === 'ANNULEE' \|\| statut === 'REMBOURSEMENT_A_TRAITER'/);
  });

  it('tâche annulée : même principe', () => {
    const src = lire('src/app/admin/(protected)/production/actions.ts');
    const releve = src.indexOf("lu.champs.statut === 'ANNULE' ? await affectationsActives({ tacheId })");
    const maj = src.indexOf('await modifierTache(commandeId, tacheId, lu.champs)');
    expect(releve).toBeGreaterThan(0);
    expect(maj).toBeGreaterThan(releve);
    expect(src.indexOf('signalerAnnulationsCascade(staff, actives)')).toBeGreaterThan(maj);
  });
});

describe('migration 20261203120000 (annulation en cascade)', () => {
  const SQL = lire('supabase/migrations/20261203120000_affectations_annulation.sql');
  const DOWN = lire('supabase/rollbacks/20261203120000_affectations_annulation_down.sql');

  it('branche l’annulation sur les commandes et les tâches', () => {
    expect(SQL).toMatch(/create trigger commandes_annulation_affectations\s+after update of statut on public\.commandes/);
    expect(SQL).toMatch(/create trigger travaux_production_annulation_affectations\s+after update of statut on public\.travaux_production/);
    expect(SQL).toMatch(/create trigger travaux_production_garde_affectation\s+before update of statut on public\.travaux_production/);
    expect(SQL).toContain("new.statut not in ('ANNULEE', 'REMBOURSEMENT_A_TRAITER')");
    expect(SQL).toContain("(statut = 'PROPOSEE' or (statut = 'ACCEPTEE' and new.livree_le is null))");
  });

  it('terminer_affectation refuse une commande annulée', () => {
    const corps = SQL.slice(SQL.indexOf('function public.terminer_affectation'));
    expect(corps).toMatch(/annulee_le is not null[\s\S]*La commande de ce travail est annulée/);
  });

  it('aucune nouvelle fonction n’est appelable depuis le navigateur', () => {
    for (const f of ['annuler_affectation_cascade(uuid, text)', 'annuler_affectations_commande()', 'verifier_statut_tache_affectation()', 'annuler_affectations_tache()']) {
      expect(SQL, f).toContain(`revoke all on function public.${f} from public, anon, authenticated;`);
    }
    expect(SQL).not.toMatch(/grant execute[^;]*to[^;]*\b(anon|authenticated)\b/);
  });

  it('le retour arrière retire triggers et fonctions et restaure terminer_affectation', () => {
    for (const t of ['commandes_annulation_affectations', 'travaux_production_garde_affectation', 'travaux_production_annulation_affectations']) {
      expect(DOWN, t).toContain(`drop trigger if exists ${t}`);
    }
    expect(DOWN).toContain('create or replace function public.terminer_affectation(');
    expect(DOWN).not.toContain('La commande de ce travail est annulée');
  });
});
