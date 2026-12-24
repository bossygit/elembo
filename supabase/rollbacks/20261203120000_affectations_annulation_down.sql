-- Retour arrière du correctif 20261203120000 (bloc 1 : annulation en cascade).
--
-- Retire les triggers d'annulation et restaure terminer_affectation telle que livrée par la
-- migration 20261119120000. Les affectations déjà annulées par la cascade restent ANNULEE
-- (historique conservé).
--
-- Exécution (base locale ou de test d'abord) :
--   docker exec -i supabase_db_elembo psql -U postgres -v ON_ERROR_STOP=1 < supabase/rollbacks/20261203120000_affectations_annulation_down.sql

begin;

drop trigger if exists commandes_annulation_affectations on public.commandes;
drop trigger if exists travaux_production_garde_affectation on public.travaux_production;
drop trigger if exists travaux_production_annulation_affectations on public.travaux_production;

drop function if exists public.annuler_affectations_commande();
drop function if exists public.verifier_statut_tache_affectation();
drop function if exists public.annuler_affectations_tache();
drop function if exists public.annuler_affectation_cascade(uuid, text);

-- Version de la migration 20261119120000.
create or replace function public.terminer_affectation(
  p_id uuid,
  p_utilisateur uuid
) returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v public.affectations_production;
  v_role text;
  v_statut text;
  v_actif boolean;
begin
  select * into v from public.affectations_production where id = p_id for update;
  if v.id is null then
    raise exception 'Affectation introuvable' using errcode = 'P0002';
  end if;
  if v.statut <> 'ACCEPTEE' then
    raise exception 'Seule une affectation acceptée peut être terminée' using errcode = '23514';
  end if;
  select statut, actif into v_statut, v_actif from public.partenaires where id = v.partenaire_id;
  if v_statut <> 'VALIDE' or not v_actif then
    raise exception 'L''atelier n''est plus validé ou actif' using errcode = '42501';
  end if;
  select pu.role_partenaire into v_role
    from public.partenaire_utilisateurs pu
    join auth.users u on u.id = pu.user_id
   where pu.user_id = p_utilisateur
     and pu.partenaire_id = v.partenaire_id
     and pu.actif
     and u.email_confirmed_at is not null;
  if v_role is null or v_role not in ('RESPONSABLE', 'PRODUCTION') then
    raise exception 'Seul un membre actif de l''atelier peut signaler la fin' using errcode = '42501';
  end if;

  update public.affectations_production
     set statut = 'TERMINEE', terminee_le = now(), terminee_par = p_utilisateur
   where id = p_id;
  insert into public.affectations_evenements (affectation_id, ancien_statut, nouveau_statut, acteur, acteur_type)
  values (p_id, 'ACCEPTEE', 'TERMINEE', p_utilisateur, 'PARTENAIRE');
end;
$$;

revoke all on function public.terminer_affectation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.terminer_affectation(uuid, uuid) to service_role;

commit;
