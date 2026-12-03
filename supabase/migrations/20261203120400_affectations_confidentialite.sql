-- Correctif bloc 5 (docs/plan-correctifs-partenaires.md) : les montants négociés restent
-- confidentiels jusque dans l'API.
--
-- Avant :
--   - la lecture directe de affectations_production était ouverte à TOUT le personnel
--     (is_staff) : un compte atelier ou commercial lisait montant_fcfa avec sa propre session,
--     contrairement à la décision D3 (montants : admin et finance) ;
--   - mes_affectations() et mon_affectation() masquaient le montant hors RESPONSABLE, mais pas le
--     prix unitaire : un opérateur PRODUCTION ou LECTURE recalculait le montant.
--
-- Après : lecture directe réservée à admin et finance (le back-office lit par service_role,
-- inchangé) ; prix unitaire masqué comme le montant hors RESPONSABLE.
-- Retour arrière : supabase/rollbacks/20261203120400_affectations_confidentialite_down.sql

begin;

drop policy if exists affectations_production_staff on public.affectations_production;
create policy affectations_production_staff on public.affectations_production
  for select to authenticated using (public.has_role(array['admin', 'finance']));

create or replace function public.mes_affectations()
returns table (
  id uuid,
  reference text,
  objet text,
  statut text,
  libelle text,
  support text,
  quantite integer,
  unite text,
  surface_m2 numeric,
  details jsonb,
  instructions text,
  priorite text,
  date_debut_prevue date,
  date_fin_prevue date,
  date_limite_reponse timestamptz,
  montant_fcfa integer,
  tarif_nom text,
  tarif_version integer,
  tarif_mode_calcul text,
  tarif_prix_unitaire_fcfa integer,
  commande_reference text,
  cree_le timestamptz,
  acceptee_le timestamptz,
  refusee_le timestamptz,
  terminee_le timestamptz,
  motif_refus text,
  motif_annulation text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_partenaire uuid := public.partenaire_session();
begin
  if v_partenaire is null then
    return;
  end if;
  return query
    select a.id, a.reference, a.objet, a.statut, a.libelle, a.support, a.quantite, a.unite,
           a.surface_m2, a.details, a.instructions, a.priorite,
           a.date_debut_prevue, a.date_fin_prevue, a.date_limite_reponse,
           case when public.role_partenaire_session() = 'RESPONSABLE' then a.montant_fcfa end,
           a.tarif_nom, a.tarif_version, a.tarif_mode_calcul,
           case when public.role_partenaire_session() = 'RESPONSABLE' then a.tarif_prix_unitaire_fcfa end,
           c.reference,
           a.cree_le, a.acceptee_le, a.refusee_le, a.terminee_le, a.motif_refus, a.motif_annulation
      from public.affectations_production a
      join public.commandes c on c.id = a.commande_id
     where a.partenaire_id = v_partenaire
     order by case a.statut
                when 'PROPOSEE' then 0
                when 'ACCEPTEE' then 1
                when 'TERMINEE' then 2
                else 3
              end,
              a.date_fin_prevue nulls last,
              a.cree_le desc;
end;
$$;

create or replace function public.mon_affectation(p_id uuid)
returns table (
  id uuid,
  reference text,
  objet text,
  statut text,
  libelle text,
  support text,
  quantite integer,
  unite text,
  surface_m2 numeric,
  details jsonb,
  instructions text,
  priorite text,
  date_debut_prevue date,
  date_fin_prevue date,
  date_limite_reponse timestamptz,
  montant_fcfa integer,
  tarif_nom text,
  tarif_version integer,
  tarif_mode_calcul text,
  tarif_prix_unitaire_fcfa integer,
  commande_reference text,
  cree_le timestamptz,
  acceptee_le timestamptz,
  refusee_le timestamptz,
  terminee_le timestamptz,
  motif_refus text,
  motif_annulation text,
  evenements jsonb,
  fichiers jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_partenaire uuid := public.partenaire_session();
begin
  if v_partenaire is null then
    return;
  end if;
  return query
    select a.id, a.reference, a.objet, a.statut, a.libelle, a.support, a.quantite, a.unite,
           a.surface_m2, a.details, a.instructions, a.priorite,
           a.date_debut_prevue, a.date_fin_prevue, a.date_limite_reponse,
           case when public.role_partenaire_session() = 'RESPONSABLE' then a.montant_fcfa end,
           a.tarif_nom, a.tarif_version, a.tarif_mode_calcul,
           case when public.role_partenaire_session() = 'RESPONSABLE' then a.tarif_prix_unitaire_fcfa end,
           c.reference,
           a.cree_le, a.acceptee_le, a.refusee_le, a.terminee_le, a.motif_refus, a.motif_annulation,
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'statut', e.nouveau_statut,
               'acteur_type', e.acteur_type,
               'motif', e.motif,
               'cree_le', e.cree_le
             ) order by e.cree_le)
               from public.affectations_evenements e
              where e.affectation_id = a.id
           ), '[]'::jsonb),
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'fichier_id', f.id,
               'nom', f.nom,
               'type_mime', f.type_mime,
               'taille_octets', f.taille_octets
             ) order by f.cree_le)
               from public.affectation_fichiers af
               join public.fichiers_commande f on f.id = af.fichier_id
              where af.affectation_id = a.id
           ), '[]'::jsonb)
      from public.affectations_production a
      join public.commandes c on c.id = a.commande_id
     where a.id = p_id and a.partenaire_id = v_partenaire;
end;
$$;

revoke all on function public.mes_affectations() from public, anon;
revoke all on function public.mon_affectation(uuid) from public, anon;
grant execute on function public.mes_affectations() to authenticated, service_role;
grant execute on function public.mon_affectation(uuid) to authenticated, service_role;

commit;
