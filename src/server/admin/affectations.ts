/**
 * Affectations (Lot 2) — service du back-office. L'appelant a vérifié la permission
 * (`affectations.voir` / `affectations.gerer` / `affectations.annuler`).
 *
 * Le serveur calcule lui-même le montant à partir du tarif validé ; un montant envoyé par le
 * navigateur n'est utilisé que pour les sources MANUEL / ANCIEN_PRIX / SUR_DEVIS, sous la
 * permission `affectations.couts`. La base (migration 0013) reste l'arbitre : partenaire validé
 * et actif, tarif en vigueur, instantané immuable, une seule affectation active par travail.
 */

import { peut } from '@/lib/admin/permissions';
import {
  calculerMontant,
  dateLimiteValide,
  estPrioriteAffectation,
  quantiteDeBase,
  tarifsAffectables,
  type ObjetAffectation,
  type PrioriteAffectation,
  type SourceTarif,
  type TarifAffectation,
  type TarifFormulaire,
  type TravailAffecte,
  tarifPourFormulaire,
} from '@/lib/partenaires/affectations';
import { notifierEvenementAffectation } from '@/server/affectations/notifications';
import type { Staff } from './acces';
import { journaliser } from './audit';
import { listerPartenaires, verifierAffectation } from './production';
import { tarifsDuPartenaire } from './tarifsPartenaires';
import { ErreurIntrouvable, ErreurMetier } from '@/server/partenaires/ecriture';
import { supabaseAdmin } from '@/server/supabase/client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function verifierId(id: string, quoi = 'Élément'): void {
  if (!UUID.test(id)) throw new ErreurIntrouvable(`${quoi} introuvable.`);
}

function db() {
  return supabaseAdmin();
}

function traduire(error: { code?: string; message: string }): never {
  if (error.code === 'P0002') throw new ErreurIntrouvable(error.message);
  if (error.code === '23505' || error.code === '23514' || error.code === '22023' || error.code === 'P0001' || error.code === '42501') {
    throw new ErreurMetier(error.message);
  }
  throw new Error(error.message);
}

/* ------------------------------------------------------------- lectures -- */

export type LigneAffectation = {
  id: string;
  reference: string;
  objet: ObjetAffectation;
  statut: string;
  libelle: string;
  support: string | null;
  quantite: number | null;
  unite: string | null;
  surface_m2: number | null;
  priorite: PrioriteAffectation;
  date_debut_prevue: string | null;
  date_fin_prevue: string | null;
  date_limite_reponse: string;
  montant_fcfa: number;
  tarif_source: SourceTarif;
  tarif_nom: string | null;
  tarif_version: number | null;
  cree_le: string;
  acceptee_le: string | null;
  motif_refus: string | null;
  motif_annulation: string | null;
  commande_id: string;
  tache_id: string | null;
  devis_id: string | null;
  partenaire: { id: string; nom: string } | null;
  commande: { reference: string } | null;
  tache: { etape: string } | null;
};

const SELECTION =
  'id, reference, objet, statut, libelle, support, quantite, unite, surface_m2, priorite, ' +
  'date_debut_prevue, date_fin_prevue, date_limite_reponse, montant_fcfa, tarif_source, ' +
  'tarif_nom, tarif_version, cree_le, acceptee_le, motif_refus, motif_annulation, commande_id, tache_id, devis_id, ' +
  'partenaire:partenaires(id, nom), commande:commandes(reference), tache:travaux_production(etape)';

const ORDRE: Record<string, number> = { PROPOSEE: 0, ACCEPTEE: 1, TERMINEE: 2, REFUSEE: 3, EXPIREE: 4, ANNULEE: 5 };

export async function listerAffectations(filtres: {
  statut?: string | null;
  objet?: string | null;
  partenaireId?: string | null;
  retard?: boolean;
  limite?: number;
} = {}): Promise<LigneAffectation[]> {
  let requete = db()
    .from('affectations_production')
    .select(SELECTION)
    .order('cree_le', { ascending: false })
    .limit(filtres.limite ?? 200);
  if (filtres.statut) requete = requete.eq('statut', filtres.statut);
  if (filtres.objet) requete = requete.eq('objet', filtres.objet);
  if (filtres.partenaireId) requete = requete.eq('partenaire_id', filtres.partenaireId);
  if (filtres.retard) {
    requete = requete.eq('statut', 'PROPOSEE').lt('date_limite_reponse', new Date().toISOString());
  }
  const { data, error } = await requete;
  if (error) throw new Error(error.message);
  const lignes = (data ?? []) as unknown as LigneAffectation[];
  return lignes.sort((a, b) => {
    const parStatut = (ORDRE[a.statut] ?? 9) - (ORDRE[b.statut] ?? 9);
    return parStatut !== 0 ? parStatut : b.cree_le.localeCompare(a.cree_le);
  });
}

export async function tarifsPartenaireAffectables(partenaireId: string): Promise<TarifAffectation[]> {
  verifierId(partenaireId, 'Partenaire');
  const lignees = await tarifsDuPartenaire(partenaireId);
  return tarifsAffectables(lignees, new Date().toISOString().slice(0, 10));
}

export type FichierPartageable = {
  id: string;
  nom: string;
  type_fichier: string;
  type_mime: string;
  taille_octets: number;
  verifie: boolean;
};

export async function fichiersPartageables(commandeId: string): Promise<FichierPartageable[]> {
  verifierId(commandeId, 'Commande');
  const { data, error } = await db()
    .from('fichiers_commande')
    .select('id, nom, type_fichier, type_mime, taille_octets, verifie')
    .eq('commande_id', commandeId)
    .eq('verifie', true)
    .order('cree_le', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as FichierPartageable[];
}

export async function partenairesAffectables() {
  return listerPartenaires({ actifsSeulement: true });
}

export type AffectationCourte = {
  id: string;
  reference: string;
  tache_id: string | null;
  devis_id: string | null;
  statut: string;
  cree_le: string;
  date_limite_reponse: string;
  acceptee_le: string | null;
  refusee_le: string | null;
  annulee_le: string | null;
  expiree_le: string | null;
  terminee_le: string | null;
  motif_refus: string | null;
  motif_annulation: string | null;
  partenaire: { nom: string } | null;
};

export async function affectationsDeCommande(commandeId: string): Promise<AffectationCourte[]> {
  verifierId(commandeId, 'Commande');
  const { data, error } = await db()
    .from('affectations_production')
    .select(
      'id, reference, tache_id, devis_id, statut, cree_le, date_limite_reponse, acceptee_le, refusee_le, ' +
        'annulee_le, expiree_le, terminee_le, motif_refus, motif_annulation, partenaire:partenaires(nom)',
    )
    .eq('commande_id', commandeId)
    .order('cree_le', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as AffectationCourte[];
}

/**
 * Tarifs validés en vigueur, par atelier — pour le sélecteur du formulaire (composant client).
 * Prix et paliers seulement si `avecPrix` (permission `affectations.couts`) : sinon ils ne
 * quittent jamais le serveur.
 */
export async function tarifsParPartenaire(
  partenaires: readonly { id: string }[],
  avecPrix: boolean,
): Promise<Record<string, TarifFormulaire[]>> {
  const entrees = await Promise.all(
    partenaires.map(async (p) => [p.id, (await tarifsPartenaireAffectables(p.id)).map((t) => tarifPourFormulaire(t, avecPrix))] as const),
  );
  return Object.fromEntries(entrees);
}

/* ----------------------------------------------------------- proposition -- */

export type PropositionAffectation = {
  objet: ObjetAffectation;
  commandeId: string;
  tacheId?: string | null;
  devisId?: string | null;
  partenaireId: string;
  tarifId?: string | null;
  quantiteBase?: number | null;
  montantFcfa?: number | null;
  tarifSource: SourceTarif;
  tarifMotif?: string | null;
  /** Commande non payée : motif de dérogation (permission `affectations.derogation_paiement`). */
  derogationPaiementMotif?: string | null;
  instructions?: string | null;
  priorite: PrioriteAffectation;
  dateDebutPrevue?: string | null;
  dateFinPrevue?: string | null;
  dateLimiteReponse?: string | null;
  fichiers?: string[];
};

/** Travail tel que la base le décrit (libellé, support, quantité, surface) : jamais le formulaire. */
export type DescriptionTravail = TravailAffecte & {
  libelle: string;
  support: string | null;
  unite: string | null;
};

export async function decrireTravail(
  objet: ObjetAffectation,
  commandeId: string,
  tacheId: string | null,
  devisId: string | null,
): Promise<DescriptionTravail | null> {
  verifierId(commandeId, 'Commande');
  const { data, error } = await db()
    .rpc('description_travail', { p_objet: objet, p_commande_id: commandeId, p_tache_id: tacheId, p_devis_id: devisId })
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const d = data as { libelle: string; support: string | null; quantite: number | null; unite: string | null; surface_m2: number | string | null };
  return {
    libelle: d.libelle,
    support: d.support,
    unite: d.unite,
    quantite: d.quantite,
    surfaceM2: d.surface_m2 === null ? null : Number(d.surface_m2),
  };
}

export type PropositionValidee = {
  montantFcfa: number;
  quantiteBase: number | null;
  tarifId: string | null;
  tarifSource: SourceTarif;
};

/**
 * Valide la saisie et calcule le montant à partir du tarif. Ne touche pas à la base.
 * Exporté pour les tests et pour l'aperçu du formulaire.
 *
 * Quantité de base d'un tarif validé : celle que le mode tire du travail décrit par la base
 * (`quantiteDeBase`). En saisir une autre — ou en saisir une quand le mode n'en dérive aucune —
 * exige la permission `affectations.couts` et un motif (la base exige aussi le motif).
 */
export function validerProposition(
  champs: PropositionAffectation,
  tarifs: readonly TarifAffectation[],
  contexte: { travail: TravailAffecte; peutCouts: boolean },
): PropositionValidee {
  if (!estPrioriteAffectation(champs.priorite)) throw new ErreurMetier('Priorité inconnue.');
  if (!dateLimiteValide(champs.dateLimiteReponse)) {
    throw new ErreurMetier('La date limite de réponse doit être au moins une heure dans le futur.');
  }
  if (champs.dateDebutPrevue && champs.dateFinPrevue && champs.dateFinPrevue < champs.dateDebutPrevue) {
    throw new ErreurMetier('La fin prévue ne peut pas précéder le début.');
  }
  if (numNonNuls(champs.tacheId, champs.devisId) !== 1) {
    throw new ErreurMetier('Un travail doit référencer exactement une tâche ou une banderole.');
  }
  if (champs.objet === 'TACHE_PRODUCTION' && !champs.tacheId) throw new ErreurMetier('Tâche de production manquante.');
  if (champs.objet === 'BANDEROLE' && !champs.devisId) throw new ErreurMetier('Banderole manquante.');

  if (champs.tarifId) {
    const tarif = tarifs.find((t) => t.id === champs.tarifId);
    if (!tarif) throw new ErreurMetier('Ce tarif n’est plus validé ou n’est plus en vigueur.');
    if (champs.tarifSource !== 'TARIF_VALIDE') throw new ErreurMetier('Un tarif validé impose la source « tarif validé ».');
    const derivee = quantiteDeBase(tarif.modeCalcul, contexte.travail);
    const saisie = champs.quantiteBase ?? null;
    if (saisie !== null && (!Number.isFinite(saisie) || saisie <= 0)) {
      throw new ErreurMetier('La quantité de base doit être strictement positive.');
    }
    if (saisie !== null && saisie !== derivee) {
      if (!contexte.peutCouts) {
        throw new ErreurMetier('Saisir une quantité de base différente de celle du travail demande la permission « coûts ».');
      }
      if (!champs.tarifMotif?.trim()) throw new ErreurMetier('Indiquez le motif de la quantité de base saisie.');
    }
    const quantite = saisie ?? derivee;
    if (quantite === null) {
      throw new ErreurMetier(
        contexte.peutCouts
          ? 'Ce tarif ne tire aucune quantité du travail : saisissez la quantité de base et son motif.'
          : 'Ce tarif demande une quantité saisie par un rôle autorisé aux coûts (administration ou finance).',
      );
    }
    const calcul = calculerMontant(tarif, quantite);
    if (calcul.type === 'ERREUR') throw new ErreurMetier(calcul.motif);
    return { montantFcfa: calcul.montantFcfa, quantiteBase: quantite, tarifId: tarif.id, tarifSource: 'TARIF_VALIDE' };
  }

  if (champs.tarifSource === 'TARIF_VALIDE') throw new ErreurMetier('Aucun tarif validé sélectionné.');
  if (champs.montantFcfa === null || champs.montantFcfa === undefined || !Number.isInteger(champs.montantFcfa) || champs.montantFcfa < 0) {
    throw new ErreurMetier('Un montant entier positif est nécessaire.');
  }
  if ((champs.tarifSource === 'MANUEL' || champs.tarifSource === 'SUR_DEVIS') && !champs.tarifMotif?.trim()) {
    throw new ErreurMetier('Un motif est obligatoire pour un montant négocié ou provisoire.');
  }
  if (champs.tarifSource === 'SUR_DEVIS' && champs.montantFcfa <= 0) {
    throw new ErreurMetier('Un prix provisoire doit être strictement positif.');
  }
  return {
    montantFcfa: champs.montantFcfa,
    quantiteBase: champs.quantiteBase ?? null,
    tarifId: null,
    tarifSource: champs.tarifSource,
  };
}

function numNonNuls(...valeurs: (string | null | undefined)[]): number {
  return valeurs.filter((v) => Boolean(v)).length;
}

export async function proposerAffectation(staff: Staff, champs: PropositionAffectation): Promise<string> {
  verifierId(champs.commandeId, 'Commande');
  if (champs.tacheId) verifierId(champs.tacheId, 'Tâche');
  if (champs.devisId) verifierId(champs.devisId, 'Banderole');
  verifierId(champs.partenaireId, 'Partenaire');
  if (!UUID.test(champs.commandeId)) throw new ErreurIntrouvable('Commande introuvable.');
  if (!staff.email) throw new ErreurMetier('E-mail du staff inconnu : proposition impossible.');
  const derogation = champs.derogationPaiementMotif?.trim() || null;
  if (derogation && !peut(staff.role, 'affectations.derogation_paiement')) {
    throw new ErreurMetier('Affecter une commande non payée est réservé à l’administration.');
  }

  await verifierAffectation(champs.partenaireId, null);
  // Le travail (et donc la quantité de base dérivée) est lu en base, jamais dans le formulaire.
  const travail = await decrireTravail(champs.objet, champs.commandeId, champs.tacheId ?? null, champs.devisId ?? null);
  if (!travail) throw new ErreurIntrouvable('Travail introuvable pour cette commande.');
  const tarifs = champs.tarifId ? await tarifsPartenaireAffectables(champs.partenaireId) : [];
  const valide = validerProposition(champs, tarifs, { travail, peutCouts: peut(staff.role, 'affectations.couts') });

  // Libellé, support, quantité et surface : décrits par la base (description_travail).
  const donnees = {
    instructions: champs.instructions?.trim() || null,
    // La base n'en tient compte que si la commande n'est pas payée (et l'exige alors).
    derogation_paiement_motif: derogation,
    priorite: champs.priorite,
    date_debut_prevue: champs.dateDebutPrevue ?? null,
    date_fin_prevue: champs.dateFinPrevue ?? null,
    date_limite_reponse: champs.dateLimiteReponse ?? null,
    tarif_motif: champs.tarifMotif?.trim() || null,
  };

  const { data, error } = await db().rpc('proposer_affectation', {
    p_objet: champs.objet,
    p_commande_id: champs.commandeId,
    p_tache_id: champs.tacheId ?? null,
    p_devis_id: champs.devisId ?? null,
    p_partenaire_id: champs.partenaireId,
    p_tarif_id: valide.tarifId,
    p_quantite_base: valide.quantiteBase,
    p_montant_fcfa: valide.montantFcfa,
    p_tarif_source: valide.tarifSource,
    p_donnees: donnees,
    p_acteur: staff.id,
    p_acteur_email: staff.email,
  });
  if (error) traduire(error);
  const id = data as string;
  // Montant et prix unitaire figés par la base (montant_tarif, migration 20261203120300) : c'est
  // l'instantané, et non l'aperçu du serveur, que l'audit retient.
  const { data: fige, error: e1 } = await db()
    .from('affectations_production')
    .select('montant_fcfa, quantite_base, tarif_prix_unitaire_fcfa, derogation_paiement_motif')
    .eq('id', id)
    .maybeSingle();
  if (e1) console.error('Instantané de l’affectation non relu :', e1.message);

  const fichiers = (champs.fichiers ?? []).filter((f) => UUID.test(f));
  if (fichiers.length) {
    const { error: e2 } = await db().rpc('ajouter_fichiers_affectation', {
      p_id: id,
      p_fichiers: fichiers,
      p_acteur: staff.id,
    });
    if (e2) traduire(e2);
  }

  await journaliser({
    staff,
    action: 'AFFECTATION_PROPOSEE',
    entite: 'affectation',
    entiteId: id,
    apres: {
      objet: champs.objet,
      commande_id: champs.commandeId,
      tache_id: champs.tacheId ?? null,
      devis_id: champs.devisId ?? null,
      partenaire_id: champs.partenaireId,
      montant_fcfa: fige?.montant_fcfa ?? valide.montantFcfa,
      quantite_base: fige?.quantite_base ?? valide.quantiteBase,
      prix_unitaire_fcfa: fige?.tarif_prix_unitaire_fcfa ?? null,
      tarif_id: valide.tarifId,
      tarif_source: valide.tarifSource,
      fichiers,
    },
  });
  if (fige?.derogation_paiement_motif) {
    await journaliser({
      staff,
      action: 'AFFECTATION_DEROGATION_PAIEMENT',
      entite: 'affectation',
      entiteId: id,
      apres: { commande_id: champs.commandeId, motif: fige.derogation_paiement_motif },
    });
  }
  await notifierEvenementAffectation(id, 'PROPOSEE');
  return id;
}

export async function annulerAffectation(staff: Staff, id: string, motif: string): Promise<void> {
  verifierId(id, 'Affectation');
  const texte = motif.trim().slice(0, 1000);
  if (!texte) throw new ErreurMetier('Un motif est obligatoire pour annuler.');
  if (!staff.email) throw new ErreurMetier('E-mail du staff inconnu : annulation impossible.');
  const { error } = await db().rpc('annuler_affectation', {
    p_id: id,
    p_acteur: staff.id,
    p_acteur_email: staff.email,
    p_motif: texte,
  });
  if (error) traduire(error);
  await journaliser({ staff, action: 'AFFECTATION_ANNULEE', entite: 'affectation', entiteId: id, apres: { motif: texte } });
  await notifierEvenementAffectation(id, 'ANNULEE', { motif: texte });
}

/**
 * Affectations encore actives (PROPOSEE ou ACCEPTEE) d'une commande ou d'une tâche. La tâche
 * d'impression d'une banderole est confiée par la banderole (`devis_id`, sans `tache_id`) : son
 * affectation est comprise, comme dans annuler_affectations_tache(). À lire AVANT
 * une transition que la base peut répercuter (commande annulée ou remboursée, tâche annulée :
 * migration 20261203120000), pour prévenir ensuite l'atelier.
 */
export async function affectationsActives(filtre: { commandeId: string } | { tacheId: string }): Promise<string[]> {
  const actives = db().from('affectations_production').select('id').in('statut', ['PROPOSEE', 'ACCEPTEE']);
  let requete;
  if ('commandeId' in filtre) {
    verifierId(filtre.commandeId);
    requete = actives.eq('commande_id', filtre.commandeId);
  } else {
    verifierId(filtre.tacheId);
    const { data: banderole, error: e1 } = await db().rpc('banderole_de_tache', { p_tache_id: filtre.tacheId });
    if (e1) throw new Error(e1.message);
    requete = banderole
      ? actives.or(`tache_id.eq.${filtre.tacheId},devis_id.eq.${banderole as string}`)
      : actives.eq('tache_id', filtre.tacheId);
  }
  const { data, error } = await requete;
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string }[]).map((l) => l.id);
}

/**
 * Après une annulation faite par la base en cascade : audit et e-mail d'annulation à l'atelier,
 * comme pour une annulation manuelle. Best-effort : la transition est déjà enregistrée, une
 * erreur ici ne doit pas la faire passer pour un échec. Renvoie le nombre d'affectations annulées.
 */
export async function signalerAnnulationsCascade(staff: Staff, ids: readonly string[]): Promise<number> {
  if (!ids.length) return 0;
  try {
    const { data, error } = await db()
      .from('affectations_production')
      .select('id, statut, motif_annulation')
      .in('id', [...ids]);
    if (error) throw new Error(error.message);
    const annulees = ((data ?? []) as { id: string; statut: string; motif_annulation: string | null }[]).filter(
      (a) => a.statut === 'ANNULEE',
    );
    for (const a of annulees) {
      await journaliser({ staff, action: 'AFFECTATION_ANNULEE', entite: 'affectation', entiteId: a.id, apres: { motif: a.motif_annulation, cascade: true } });
      await notifierEvenementAffectation(a.id, 'ANNULEE', { motif: a.motif_annulation });
    }
    return annulees.length;
  } catch (erreur) {
    console.error('Annulation en cascade non signalée :', erreur instanceof Error ? erreur.message : erreur);
    return 0;
  }
}

/**
 * Relance : aucune écriture métier, seulement une trace d'audit. L'e-mail au partenaire est
 * branché avec les notifications du sous-lot 2.4.
 */
export async function relancerAffectation(staff: Staff, id: string): Promise<void> {
  verifierId(id, 'Affectation');
  const { data, error } = await db().from('affectations_production').select('statut').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ErreurIntrouvable('Affectation introuvable.');
  if (data.statut !== 'PROPOSEE') throw new ErreurMetier('Seule une proposition en attente peut être relancée.');
  await journaliser({ staff, action: 'AFFECTATION_RELANCEE', entite: 'affectation', entiteId: id });
  await notifierEvenementAffectation(id, 'RELANCE');
}
