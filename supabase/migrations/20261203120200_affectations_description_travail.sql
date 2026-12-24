-- Correctif bloc 3 (docs/plan-correctifs-partenaires.md) : le travail proposé et sa quantité
-- viennent de la base, pas du formulaire.
--
-- Avant : libellé, support, quantité, surface (champs cachés) et quantité de base (champ libre)
-- étaient pris tels quels dans le formulaire. Un rôle sans la permission « coûts » pouvait
-- engager 600 m² au lieu de 6 avec un tarif validé, et l'atelier voyait une description fausse.
--
-- Règles :
--   1. description_travail() lit le travail en base : banderole (support, quantité, surface,
--      dimensions, finition) ou tâche (étape, pièces de la commande ; support et surface de la
--      banderole si la commande en vient) ;
--   2. quantite_base_derivee() : quantité que le mode du tarif tire du travail — AU_M2 → surface,
--      A_LA_PIECE → pièces, FORFAIT → 1, autres modes → non dérivable ;
--   3. proposer_affectation() utilise (1) et exige un motif quand la quantité de base d'un tarif
--      validé diffère de (2) ou que (2) n'existe pas. Le serveur réserve cette saisie à
--      `affectations.couts` (src/server/admin/affectations.ts).
--
-- Même règle de dérivation côté TypeScript : quantiteDeBase (src/lib/partenaires/affectations.ts).
-- Retour arrière : supabase/rollbacks/20261203120200_affectations_description_travail_down.sql

begin;

create or replace function public.quantite_base_derivee(
  p_mode text,
  p_quantite integer,
  p_surface_m2 numeric
) returns numeric
language sql
immutable
set search_path = pg_catalog, public
as $$
  select case p_mode
    when 'AU_M2' then p_surface_m2
    when 'A_LA_PIECE' then p_quantite::numeric
    when 'FORFAIT' then 1::numeric
    else null
  end;
$$;

/*
 * Description d'un travail lue en base. Aucune ligne si le travail n'appartient pas à la
 * commande. Libellé : « Impression <support> — <devis> » ou « <étape> — <commande> ».
 */
create or replace function public.description_travail(
  p_objet text,
  p_commande_id uuid,
  p_tache_id uuid,
  p_devis_id uuid
) returns table (
  libelle text,
  support text,
  quantite integer,
  unite text,
  surface_m2 numeric,
  details jsonb
)
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select 'Impression ' || coalesce(tg.libelle, initcap(replace(lower(d.support), '_', ' '))) || ' — ' || v.reference,
         d.support, d.quantite, 'PIECE', d.surface_totale_m2,
         jsonb_build_object('largeur_m', d.largeur_m, 'hauteur_m', d.hauteur_m, 'finition', d.finition)
    from public.commandes c
    join public.demandes_grand_format d on d.devis_id = c.devis_id
    join public.devis v on v.id = d.devis_id
    left join public.tarifs_grand_format tg on tg.support = d.support
   where p_objet = 'BANDEROLE' and c.id = p_commande_id and c.devis_id = p_devis_id
  union all
  select case when t.etape = 'INITIALISATION' then 'Préparation' else t.etape end || ' — ' || c.reference,
         d.support,
         coalesce(d.quantite, (select nullif(sum(l.quantite), 0)::integer from public.lignes_commande l where l.commande_id = c.id)),
         'PIECE',
         d.surface_totale_m2,
         case when d.devis_id is null then '{}'::jsonb
              else jsonb_build_object('largeur_m', d.largeur_m, 'hauteur_m', d.hauteur_m, 'finition', d.finition) end
    from public.travaux_production t
    join public.commandes c on c.id = t.commande_id
    left join public.demandes_grand_format d on d.devis_id = c.devis_id
   where p_objet = 'TACHE_PRODUCTION' and t.id = p_tache_id and t.commande_id = p_commande_id;
$$;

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
  v_desc record;
  v_base_derivee numeric;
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

  -- Le travail est décrit par la base (bloc 3) : libellé, support, quantité, surface et détails
  -- envoyés par le formulaire sont ignorés.
  select * into v_desc from public.description_travail(p_objet, p_commande_id, p_tache_id, p_devis_id);
  if v_desc.libelle is null then
    raise exception 'Travail introuvable pour cette commande' using errcode = 'P0002';
  end if;
  v_libelle := left(v_desc.libelle, 200);
  v_support := v_desc.support;
  v_quantite := v_desc.quantite;
  v_unite := v_desc.unite;
  v_surface := v_desc.surface_m2;
  v_details := v_desc.details;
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
    -- Une quantité qui ne découle pas du travail (ou un mode sans quantité dérivable) doit être
    -- motivée ; le serveur réserve cette saisie à la permission affectations.couts.
    v_base_derivee := public.quantite_base_derivee(v_tarif.mode_calcul, v_quantite, v_surface);
    if (v_base_derivee is null or p_quantite_base <> v_base_derivee) and v_motif is null then
      raise exception 'La quantité de base (%) ne découle pas du travail : un motif est obligatoire.', p_quantite_base
        using errcode = '22023';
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

revoke all on function public.quantite_base_derivee(text, integer, numeric) from public, anon, authenticated;
grant execute on function public.quantite_base_derivee(text, integer, numeric) to service_role;
revoke all on function public.description_travail(text, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.description_travail(text, uuid, uuid, uuid) to service_role;
revoke all on function public.proposer_affectation(text, uuid, uuid, uuid, uuid, uuid, numeric, integer, text, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.proposer_affectation(text, uuid, uuid, uuid, uuid, uuid, numeric, integer, text, jsonb, uuid, text) to service_role;

commit;
