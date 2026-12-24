/**
 * Entretien des dossiers partenaires (Lot 2.5).
 *
 * Les dossiers `BROUILLON` issus d'une inscription, jamais soumis et inactifs depuis plus de
 * 90 jours sont archivés et leurs accès désactivés, PUIS les objets du bucket et les lignes de
 * fichiers sont retirés. L'archivage revérifie l'inactivité sous verrou : un dossier redevenu
 * actif est refusé avant que quoi que ce soit soit supprimé. Une suppression interrompue est
 * reprise au passage suivant (les lignes de fichiers restantes servent de liste). La fiche `partenaires` n'est jamais supprimée, ni le compte Supabase Auth ; le staff
 * peut réactiver un dossier archivé.
 *
 * Appelé par le cron existant `/api/cron/notifications` (pas de troisième cron Vercel).
 */

import { supabaseAdmin } from '@/server/supabase/client';
import { BUCKET_PARTENAIRES } from './fichiers';

const MOTIF = 'Dossier abandonné depuis plus de 90 jours (purge automatique)';

type Candidat = { id: string; nom: string; maj_le: string; fichiers: number };

function db() {
  return supabaseAdmin();
}

async function supprimerObjets(chemins: string[]): Promise<void> {
  for (let i = 0; i < chemins.length; i += 100) {
    const lot = chemins.slice(i, i + 100);
    const { error } = await db().storage.from(BUCKET_PARTENAIRES).remove(lot);
    if (error) throw new Error(`Suppression des fichiers impossible : ${error.message}`);
  }
}

async function journaliser(partenaireId: string, action: string, apres: Record<string, unknown>): Promise<void> {
  try {
    const { error } = await db().from('journal_audit').insert({
      acteur: null,
      acteur_email: null,
      action,
      entite: 'partenaire',
      entite_id: partenaireId,
      apres,
    });
    if (error) console.error('Audit purge non enregistré :', error.code ?? error.message);
  } catch (erreur) {
    console.error('Audit purge non enregistré :', erreur instanceof Error ? erreur.message : erreur);
  }
}

/**
 * Supprime les fichiers des dossiers archivés par la purge : ceux du jour et ceux qu'un passage
 * précédent n'a pas pu retirer. Un dossier réactivé entre-temps n'est plus ARCHIVE : il est ignoré.
 */
async function supprimerFichiersArchives(): Promise<number> {
  const { data, error } = await db()
    .from('partenaire_fichiers')
    .select('id, chemin, partenaire_id, partenaires!inner(statut, origine, soumis_le, motif_decision)')
    .eq('partenaires.statut', 'ARCHIVE')
    .eq('partenaires.origine', 'INSCRIPTION')
    .is('partenaires.soumis_le', null)
    .eq('partenaires.motif_decision', MOTIF);
  if (error) throw new Error(error.message);

  const parDossier = new Map<string, { id: string; chemin: string }[]>();
  for (const f of (data ?? []) as unknown as { id: string; chemin: string; partenaire_id: string }[]) {
    parDossier.set(f.partenaire_id, [...(parDossier.get(f.partenaire_id) ?? []), { id: f.id, chemin: f.chemin }]);
  }

  let total = 0;
  for (const [partenaireId, fichiers] of parDossier) {
    try {
      await supprimerObjets(fichiers.map((f) => f.chemin));
      const { error: e1 } = await db().from('partenaire_fichiers').delete().in('id', fichiers.map((f) => f.id));
      if (e1) throw new Error(e1.message);
      await journaliser(partenaireId, 'PARTENAIRE_BROUILLON_FICHIERS', { motif: MOTIF, fichiers_supprimes: fichiers.length });
      total += fichiers.length;
    } catch (erreur) {
      console.error(`Fichiers du brouillon ${partenaireId} non supprimés (repris au prochain passage) :`, erreur instanceof Error ? erreur.message : erreur);
    }
  }
  return total;
}

export async function purgerBrouillonsAbandonnes(jours = 90): Promise<{ archives: number; fichiers: number }> {
  const { data, error } = await db().rpc('brouillons_abandonnes', { p_jours: jours });
  if (error) throw new Error(error.message);
  const candidats = (data ?? []) as Candidat[];

  let archives = 0;
  for (const candidat of candidats) {
    try {
      // Une activité survenue depuis la liste (machine, fichier, connexion…) sauve le dossier.
      const { data: purgeable, error: e1 } = await db().rpc('brouillon_purgeable', { p_id: candidat.id, p_jours: jours });
      if (e1) throw new Error(e1.message);
      if (purgeable !== true) continue;

      // Archiver d'abord : la base revérifie l'inactivité sous verrou et coupe les accès. Aucun
      // fichier n'est supprimé tant que ce n'est pas acquis (migration 20261224120000).
      const { error: e2 } = await db().rpc('archiver_brouillon', { p_id: candidat.id, p_motif: MOTIF, p_jours: jours });
      if (e2) throw new Error(e2.message);
      await journaliser(candidat.id, 'PARTENAIRE_BROUILLON_PURGE', { motif: MOTIF, fichiers_a_supprimer: candidat.fichiers });
      archives += 1;
    } catch (erreur) {
      // Un dossier en échec n'empêche ni les suivants ni l'envoi des notifications du cron.
      console.error(`Purge du brouillon ${candidat.id} interrompue :`, erreur instanceof Error ? erreur.message : erreur);
    }
  }

  let fichiers = 0;
  try {
    fichiers = await supprimerFichiersArchives();
  } catch (erreur) {
    console.error('Fichiers des brouillons archivés non lus :', erreur instanceof Error ? erreur.message : erreur);
  }
  return { archives, fichiers };
}
