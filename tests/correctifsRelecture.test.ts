/**
 * Correctifs de relecture de la PR « Elembo Partners » (docs/plan-correctifs-partenaires.md, §9) :
 * une commande annulée n'est plus affectable, et l'imprimeur d'une banderole est prévenu quand sa
 * tâche d'impression est annulée. Comportement en base : supabase/tests/correctifs_partenaires.sql
 * (§8.1 à 8.4). Purge des brouillons : tests/correctifsPurge.test.ts.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;
const TACHE = uuid(1);
const BANDEROLE = uuid(2);
const COMMANDE = uuid(3);

type Ligne = { id: string; statut: string; tache_id: string | null; devis_id: string | null; commande_id: string };
let lignes: Ligne[] = [];
let banderole: string | null = null;
let erreurRpc: { message: string } | null = null;

vi.mock('@/server/supabase/client', () => ({
  supabaseAdmin: () => ({
    rpc: async (nom: string, args: Record<string, unknown>) => {
      expect(nom).toBe('banderole_de_tache');
      expect(args).toEqual({ p_tache_id: TACHE });
      return erreurRpc ? { data: null, error: erreurRpc } : { data: banderole, error: null };
    },
    from: () => {
      let resultat = lignes;
      const valeur = (l: Ligne, c: string) => l[c as keyof Ligne];
      const requete = {
        select: () => requete,
        eq: (c: string, v: string) => {
          resultat = resultat.filter((l) => valeur(l, c) === v);
          return requete;
        },
        in: (c: string, v: string[]) => {
          resultat = resultat.filter((l) => v.includes(valeur(l, c) as string));
          return requete;
        },
        or: (expression: string) => {
          const conditions = expression.split(',').map((e) => e.split('.eq.'));
          resultat = resultat.filter((l) => conditions.some(([c, v]) => valeur(l, c) === v));
          return requete;
        },
        then: (resoudre: (v: unknown) => unknown) => resoudre({ data: resultat.map((l) => ({ id: l.id })), error: null }),
      };
      return requete;
    },
  }),
}));
vi.mock('@/app/admin/(protected)/affectations/actions', () => ({ proposerAffectationAction: async () => undefined }));

const { affectationsActives } = await import('../src/server/admin/affectations');
const { PropositionAffectation } = await import('../src/components/admin/PropositionAffectation');
const { STATUTS_COMMANDE_ARRETEE, commandeArretee, commandePayee } = await import('../src/lib/partenaires/affectations');

const lire = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const SQL = lire('supabase/migrations/20261224120000_affectations_purge_relecture.sql');
const DOWN = lire('supabase/rollbacks/20261224120000_affectations_purge_relecture_down.sql');

beforeEach(() => {
  banderole = null;
  erreurRpc = null;
  lignes = [
    { id: 'tache', statut: 'ACCEPTEE', tache_id: TACHE, devis_id: null, commande_id: COMMANDE },
    { id: 'banderole', statut: 'ACCEPTEE', tache_id: null, devis_id: BANDEROLE, commande_id: COMMANDE },
    { id: 'banderole-close', statut: 'REFUSEE', tache_id: null, devis_id: BANDEROLE, commande_id: COMMANDE },
    { id: 'autre', statut: 'PROPOSEE', tache_id: uuid(8), devis_id: null, commande_id: uuid(9) },
  ];
});

describe('affectations à signaler avant une annulation', () => {
  it('tâche d’impression d’une banderole : l’affectation de la banderole est comprise', async () => {
    banderole = BANDEROLE;
    expect(await affectationsActives({ tacheId: TACHE })).toEqual(['tache', 'banderole']);
  });

  it('tâche ordinaire : seulement la sienne', async () => {
    expect(await affectationsActives({ tacheId: TACHE })).toEqual(['tache']);
  });

  it('commande : tous ses travaux actifs', async () => {
    expect(await affectationsActives({ commandeId: COMMANDE })).toEqual(['tache', 'banderole']);
  });

  it('identifiant invalide ou base en échec : erreur, jamais une liste vide', async () => {
    await expect(affectationsActives({ tacheId: 'x,devis_id.not.is.null' })).rejects.toThrow(/introuvable/);
    erreurRpc = { message: 'base indisponible' };
    await expect(affectationsActives({ tacheId: TACHE })).rejects.toThrow('base indisponible');
  });
});

describe('commande annulée ou en cours de remboursement', () => {
  const rendu = (statut: string) =>
    renderToStaticMarkup(
      createElement(PropositionAffectation, {
        objet: 'TACHE_PRODUCTION',
        commandeId: COMMANDE,
        libelle: 'Impression',
        suite: '/admin',
        partenaires: [],
        tarifs: {},
        fichiers: [],
        peutCouts: true,
        commandePayee: commandePayee(statut),
        commandeArretee: commandeArretee(statut),
        peutDeroger: true,
      }),
    );

  it('même liste de statuts qu’en base', () => {
    const liste = SQL.match(/if v_statut_commande in \(([^)]+)\) then\s+raise exception 'Commande annulée/)?.[1];
    expect(liste?.split(',').map((s) => s.trim().replace(/'/g, ''))).toEqual([...STATUTS_COMMANDE_ARRETEE]);
  });

  it('le formulaire disparaît, dérogation comprise, même pour un administrateur', () => {
    for (const statut of STATUTS_COMMANDE_ARRETEE) {
      expect(rendu(statut), statut).toContain('ne peut plus être confiée');
      expect(rendu(statut), statut).not.toContain('<form');
      expect(rendu(statut), statut).not.toContain('derogation_paiement_motif');
    }
    expect(rendu('EN_ATTENTE_DE_PAIEMENT')).toContain('derogation_paiement_motif');
    expect(rendu('PAYEE')).toContain('<form');
  });
});

describe('migration 20261224120000', () => {
  it('le refus passe avant la dérogation et sous le verrou de la commande', () => {
    const verrou = SQL.indexOf('where id = p_commande_id for update');
    const refus = SQL.indexOf("raise exception 'Commande annulée");
    expect(verrou).toBeGreaterThan(0);
    expect(refus).toBeGreaterThan(verrou);
    expect(SQL.indexOf('v_derogation := nullif')).toBeGreaterThan(refus);
  });

  it('archiver_brouillon laisse les lignes de fichiers au serveur', () => {
    expect(SQL).not.toContain('delete from public.partenaire_fichiers');
    expect(SQL.indexOf('brouillon_purgeable(p_id, p_jours)')).toBeGreaterThan(SQL.indexOf('from public.partenaires where id = p_id for update'));
  });

  it('fonctions réservées au serveur ; le retour arrière restaure les versions précédentes', () => {
    for (const s of [SQL, DOWN]) {
      expect(s).not.toMatch(/grant execute[^;]*to[^;]*\b(anon|authenticated)\b/);
      expect(s.match(/^revoke all on function/gm)).toHaveLength(2);
    }
    const fonction = (s: string, nom: string) => s.slice(s.indexOf(`function public.${nom}(`), s.indexOf('$$;', s.indexOf(`function public.${nom}(`)));
    expect(fonction(DOWN, 'proposer_affectation')).toBe(fonction(lire('supabase/migrations/20261203120500_affectations_paiement.sql'), 'proposer_affectation'));
    expect(fonction(DOWN, 'archiver_brouillon')).toBe(fonction(lire('supabase/migrations/20261203120600_partenaires_purge_activite.sql'), 'archiver_brouillon'));
  });
});
