-- Correctif bloc 2 (docs/plan-correctifs-partenaires.md) : une banderole ne part que chez UN atelier.
--
-- Avant : une banderole convertie avait deux voies d'affectation indépendantes — l'objet
-- BANDEROLE (index unique sur devis_id) et la tâche « Impression grand format » de sa commande
-- (index unique sur tache_id). Deux ateliers pouvaient accepter le même tirage.
--
-- Règles :
--   1. la tâche « Impression grand format » d'une commande issue d'une banderole ne s'affecte
--      pas comme tâche : on affecte la banderole (qui porte support et surface) ;
--   2. une proposition verrouille sa commande : deux propositions simultanées sont sérialisées ;
--   3. l'acceptation d'une banderole pose aussi l'atelier sur la tâche d'impression (retiré à
--      l'annulation) : production, coûts et filtres voient le même imprimeur ;
--   4. annuler ou terminer la tâche d'impression vaut pour la banderole (règles du bloc 1).
--
-- Le nom d'étape « Impression grand format » est celui de ETAPES_GRAND_FORMAT.impression
-- (src/lib/grand-format/suivi.ts) ; un test vérifie qu'ils restent alignés.
-- Retour arrière : supabase/rollbacks/20261203120100_affectations_banderole_unique_down.sql

begin;

/*
 * Banderole (devis_id) dont cette tâche est l'impression, ou null. Une tâche « Impression grand
 * format » n'existe que sur une commande convertie depuis une demande grand format.
 */
create or replace function public.banderole_de_tache(p_tache_id uuid)
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select d.devis_id
    from public.travaux_production t
    join public.commandes c on c.id = t.commande_id
    join public.demandes_grand_format d on d.devis_id = c.devis_id
   where t.id = p_tache_id
     and t.etape = 'Impression grand format';
$$;

/* ------------------------------------------------------------ proposition ---- */

create or replace function public.proposer_affectation(
  p_objet text,
  p_commande_id uuid,
  p_tache_id uuid,
  p_devis_id uuid,
  p_partenaire_id uuid,
  p_tarif_id uuid,
  p_quantite_base numeric,
  p_montant_fcfa integer,
  p_tarif_source text,
  p_donnees jsonb,
  p_acteur uuid,
  p_acteur_email text
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_donnees jsonb := coalesce(p_donnees, '{}'::jsonb);
  v_statut text;
  v_actif boolean;
  v_compte boolean;
  v_id uuid;
  v_tarif public.partenaire_tarifs;
  v_source text := coalesce(nullif(btrim(p_tarif_source), ''), 'TARIF_VALIDE');
  v_libelle text;
  v_support text;
  v_quantite integer;
  v_unite text;
  v_surface numeric;
  v_details jsonb;
  v_instructions text;
  v_priorite text;
  v_debut date;
  v_fin date;
  v_limite timestamptz;
  v_motif text;
begin
  if p_objet not in ('TACHE_PRODUCTION', 'BANDEROLE') then
    raise exception 'Objet d''affectation inconnu' using errcode = '22023';
  end if;
  if jsonb_typeof(v_donnees) <> 'object' then
    raise exception 'Données d''affectation invalides' using errcode = '22023';
  end if;
  if num_nonnulls(p_tache_id, p_devis_id) <> 1
     or (p_objet = 'TACHE_PRODUCTION' and p_tache_id is null)
     or (p_objet = 'BANDEROLE' and p_devis_id is null)
  then
    raise exception 'Objet et identifiant incohérents' using errcode = '22023';
  end if;
  if coalesce(trim(p_acteur_email), '') = '' then
    raise exception 'Auteur de la proposition manquant' using errcode = '22023';
  end if;

  -- Verrou de la commande : les contrôles « une seule affectation active » ci-dessous et
  -- l'insertion ne peuvent pas être entrelacés avec une autre proposition sur la même commande.
  perform 1 from public.commandes where id = p_commande_id for update;

  if p_objet = 'TACHE_PRODUCTION' and public.banderole_de_tache(p_tache_id) is not null then
    raise exception 'Cette tâche est l''impression d''une banderole : proposez le travail depuis la fiche de la banderole.'
      using errcode = '23514';
  end if;
  if p_objet = 'BANDEROLE' and exists (
    select 1
      from public.affectations_production a
      join public.travaux_production t on t.id = a.tache_id
     where a.commande_id = p_commande_id
       and a.statut in ('PROPOSEE', 'ACCEPTEE')
       and t.etape = 'Impression grand format'
  ) then
    raise exception 'L''impression de cette banderole est déjà confiée à un atelier (affectation de tâche active).'
      using errcode = '23505';
  end if;


  select statut, actif into v_statut, v_actif
    from public.partenaires where id = p_partenaire_id for update;
  if v_statut is null then
    raise exception 'Partenaire introuvable' using errcode = 'P0002';
  end if;
  if v_statut <> 'VALIDE' or not v_actif then
    raise exception 'Ce partenaire n''est pas validé ou n''est pas actif : il ne peut pas recevoir de travaux.'
      using errcode = '42501';
  end if;

  select exists (
    select 1
      from public.partenaire_utilisateurs pu
      join auth.users u on u.id = pu.user_id
     where pu.partenaire_id = p_partenaire_id
       and pu.actif
       and u.email_confirmed_at is not null
  ) into v_compte;
  if not v_compte then
    raise exception 'Ce partenaire n''a aucun compte portail actif : invitez-le avant de proposer un travail.'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.affectations_production
     where statut in ('PROPOSEE', 'ACCEPTEE')
       and (
         (p_tache_id is not null and tache_id = p_tache_id)
         or (p_devis_id is not null and devis_id = p_devis_id)
       )
  ) then
    raise exception 'Une affectation est déjà active sur ce travail' using errcode = '23505';
  end if;

  v_libelle := nullif(btrim(coalesce(v_donnees ->> 'libelle', '')), '');
  if v_libelle is null or char_length(v_libelle) < 2 then
    raise exception 'Libellé de l''affectation manquant' using errcode = '22023';
  end if;
  v_support := nullif(btrim(coalesce(v_donnees ->> 'support', '')), '');
  v_quantite := nullif(v_donnees ->> 'quantite', '')::integer;
  v_unite := nullif(btrim(coalesce(v_donnees ->> 'unite', '')), '');
  v_surface := nullif(v_donnees ->> 'surface_m2', '')::numeric;
  v_details := coalesce(v_donnees -> 'details', '{}'::jsonb);
  v_instructions := nullif(v_donnees ->> 'instructions', '');
  v_priorite := coalesce(nullif(btrim(v_donnees ->> 'priorite'), ''), 'NORMALE');
  v_debut := nullif(v_donnees ->> 'date_debut_prevue', '')::date;
  v_fin := nullif(v_donnees ->> 'date_fin_prevue', '')::date;
  v_limite := coalesce(nullif(v_donnees ->> 'date_limite_reponse', '')::timestamptz, now() + interval '72 hours');
  v_motif := nullif(btrim(coalesce(v_donnees ->> 'tarif_motif', '')), '');

  if v_priorite not in ('NORMALE', 'URGENTE') then
    raise exception 'Priorité inconnue' using errcode = '22023';
  end if;
  if v_limite <= now() + interval '1 hour' then
    raise exception 'La date limite de réponse doit être au moins une heure dans le futur'
      using errcode = '22023';
  end if;
  if jsonb_typeof(v_details) <> 'object' then
    raise exception 'Détails d''affectation invalides' using errcode = '22023';
  end if;
  if p_montant_fcfa is null or p_montant_fcfa < 0 then
    raise exception 'Montant d''affectation manquant' using errcode = '22023';
  end if;

  if p_tarif_id is not null then
    select * into v_tarif
      from public.partenaire_tarifs
     where id = p_tarif_id and partenaire_id = p_partenaire_id;
    if v_tarif.id is null then
      raise exception 'Tarif introuvable pour cet atelier' using errcode = 'P0002';
    end if;
    if v_tarif.statut <> 'VALIDE' then
      raise exception 'Seul un tarif validé peut être utilisé pour une affectation' using errcode = '23514';
    end if;
    if v_tarif.valide_du > current_date
       or (v_tarif.valide_jusquau is not null and v_tarif.valide_jusquau < current_date)
    then
      raise exception 'Ce tarif n''est pas en vigueur' using errcode = '23514';
    end if;
    if v_source <> 'TARIF_VALIDE' then
      raise exception 'Un tarif validé impose la source TARIF_VALIDE' using errcode = '22023';
    end if;
    if p_quantite_base is null or p_quantite_base <= 0 then
      raise exception 'Quantité de base manquante pour appliquer le tarif' using errcode = '22023';
    end if;
  else
    if v_source = 'TARIF_VALIDE' then
      raise exception 'Aucun tarif validé fourni' using errcode = '22023';
    end if;
    if v_source in ('MANUEL', 'SUR_DEVIS') and v_motif is null then
      raise exception 'Un motif est obligatoire pour un montant manuel ou sur devis' using errcode = '22023';
    end if;
    if v_source = 'SUR_DEVIS' and p_montant_fcfa <= 0 then
      raise exception 'Un prix provisoire strictement positif est nécessaire pour SUR_DEVIS'
        using errcode = '22023';
    end if;
  end if;

  begin
    insert into public.affectations_production (
      partenaire_id, commande_id, tache_id, devis_id, objet, statut,
      libelle, support, quantite, unite, surface_m2, details, instructions, priorite,
      date_debut_prevue, date_fin_prevue, date_limite_reponse,
      tarif_id, tarif_lignee_id, tarif_version, tarif_nom, tarif_mode_calcul,
      tarif_prix_unitaire_fcfa, quantite_base, montant_fcfa, tarif_source, tarif_motif,
      proposee_par
    ) values (
      p_partenaire_id, p_commande_id, p_tache_id, p_devis_id, p_objet, 'PROPOSEE',
      v_libelle, v_support, v_quantite, v_unite, v_surface, v_details, v_instructions, v_priorite,
      v_debut, v_fin, v_limite,
      p_tarif_id, v_tarif.lignee_id, v_tarif.version, v_tarif.nom, v_tarif.mode_calcul,
      v_tarif.prix_fcfa, p_quantite_base, p_montant_fcfa, v_source, v_motif,
      p_acteur
    ) returning id into v_id;
  exception when unique_violation then
    raise exception 'Une affectation est déjà active sur ce travail' using errcode = '23505';
  end;

  insert into public.affectations_evenements (affectation_id, ancien_statut, nouveau_statut, acteur, acteur_type)
  values (v_id, null, 'PROPOSEE', p_acteur, 'STAFF');

  return v_id;
end;
$$;

/* ------------------------------------------------- synchronisation atelier ---- */

create or replace function public.synchroniser_affectation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
begin
  if new.statut = 'ACCEPTEE' and old.statut = 'PROPOSEE' then
    if new.tache_id is not null then
      update public.travaux_production
         set partenaire_id = new.partenaire_id,
             interne = false,
             date_prevue = coalesce(date_prevue, new.date_fin_prevue)
       where id = new.tache_id;
    elsif new.devis_id is not null then
      update public.demandes_grand_format
         set partenaire_id = new.partenaire_id
       where devis_id = new.devis_id;
      -- La tâche d'impression de la banderole suit le même atelier.
      update public.travaux_production
         set partenaire_id = new.partenaire_id,
             interne = false,
             date_prevue = coalesce(date_prevue, new.date_fin_prevue)
       where commande_id = new.commande_id and etape = 'Impression grand format';
    end if;
  elsif new.statut in ('ANNULEE', 'REFUSEE') and old.statut = 'ACCEPTEE' then
    if new.tache_id is not null then
      update public.travaux_production
         set partenaire_id = null, interne = true
       where id = new.tache_id and partenaire_id = new.partenaire_id;
    elsif new.devis_id is not null then
      update public.demandes_grand_format
         set partenaire_id = null
       where devis_id = new.devis_id and partenaire_id = new.partenaire_id;
      update public.travaux_production
         set partenaire_id = null, interne = true
       where commande_id = new.commande_id and etape = 'Impression grand format'
         and partenaire_id = new.partenaire_id;
    end if;
  end if;
  return new;
end;
$$;

/* ------------------------------------- tâche d'impression = banderole (bloc 1) ---- */

create or replace function public.verifier_statut_tache_affectation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_banderole uuid;
begin
  if new.statut is distinct from old.statut and new.statut = 'TERMINE' then
    v_banderole := public.banderole_de_tache(new.id);
    if exists (
      select 1 from public.affectations_production
       where statut = 'PROPOSEE'
         and (tache_id = new.id or (v_banderole is not null and devis_id = v_banderole))
    ) then
      raise exception 'Une proposition attend la réponse de l''atelier : annulez-la avant de terminer la tâche.'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.annuler_affectations_tache()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_id uuid;
  v_banderole uuid;
begin
  if new.statut is distinct from old.statut and new.statut = 'ANNULE' then
    v_banderole := public.banderole_de_tache(new.id);
    for v_id in
      select id from public.affectations_production
       where statut in ('PROPOSEE', 'ACCEPTEE')
         and (tache_id = new.id or (v_banderole is not null and devis_id = v_banderole))
    loop
      perform public.annuler_affectation_cascade(v_id, 'Tâche de production annulée par Smart Vision.');
    end loop;
  end if;
  return new;
end;
$$;

/* ---------------------------------------------------------------- droits ---- */

revoke all on function public.banderole_de_tache(uuid) from public, anon, authenticated;
grant execute on function public.banderole_de_tache(uuid) to service_role;
revoke all on function public.proposer_affectation(text, uuid, uuid, uuid, uuid, uuid, numeric, integer, text, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.proposer_affectation(text, uuid, uuid, uuid, uuid, uuid, numeric, integer, text, jsonb, uuid, text) to service_role;
revoke all on function public.synchroniser_affectation() from public, anon, authenticated;
revoke all on function public.verifier_statut_tache_affectation() from public, anon, authenticated;
revoke all on function public.annuler_affectations_tache() from public, anon, authenticated;

commit;
