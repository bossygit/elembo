-- Correctif bloc 1 (docs/plan-correctifs-partenaires.md) : une annulation de commande ou de tâche
-- annule aussi le travail confié à l'atelier.
--
-- Avant : passer une commande à ANNULEE laissait l'affectation PROPOSEE ou ACCEPTEE intacte ;
-- l'atelier voyait toujours le travail « en cours » et pouvait le signaler terminé.
--
-- Règles :
--   1. commande → ANNULEE ou REMBOURSEMENT_A_TRAITER (une commande payée ne s'annule qu'en passant
--      par le remboursement, qui ne mène qu'à ANNULEE) : les propositions PROPOSEE sont annulées ;
--      une affectation ACCEPTEE l'est aussi tant que la commande n'a pas été livrée
--      (`livree_le` nul) — après livraison, le travail est fait et l'historique est conservé ;
--   3. tâche → ANNULE : son affectation active est annulée ;
--   4. tâche → TERMINE refusée tant qu'une proposition attend la réponse de l'atelier ;
--   5. terminer_affectation refuse une commande annulée.
--
-- Acteur : `app.acteur_id` posé par transitionner_commande (staff), sinon SYSTEME.
-- Retour arrière : supabase/rollbacks/20261203120000_affectations_annulation_down.sql

begin;

/* ----------------------------------------------- annulation par le système ---- */

-- Annule une affectation sans passer par le serveur (cascade d'une commande ou d'une tâche).
-- Les triggers de la table restent actifs : transition, immuabilité, synchronisation atelier.
create or replace function public.annuler_affectation_cascade(p_id uuid, p_motif text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_ancien text;
  v_acteur uuid := nullif(current_setting('app.acteur_id', true), '')::uuid;
begin
  select statut into v_ancien from public.affectations_production where id = p_id for update;
  if v_ancien is null or v_ancien not in ('PROPOSEE', 'ACCEPTEE') then
    return;
  end if;
  update public.affectations_production
     set statut = 'ANNULEE', annulee_le = now(), annulee_par = v_acteur, motif_annulation = p_motif
   where id = p_id;
  insert into public.affectations_evenements (affectation_id, ancien_statut, nouveau_statut, acteur, acteur_type, motif)
  values (p_id, v_ancien, 'ANNULEE', v_acteur, case when v_acteur is null then 'SYSTEME' else 'STAFF' end, p_motif);
end;
$$;

create or replace function public.annuler_affectations_commande()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_id uuid;
begin
  if new.statut is not distinct from old.statut then
    return new;
  end if;
  if new.statut not in ('ANNULEE', 'REMBOURSEMENT_A_TRAITER') then
    return new;
  end if;
  for v_id in
    select id from public.affectations_production
     where commande_id = new.id
       and (statut = 'PROPOSEE' or (statut = 'ACCEPTEE' and new.livree_le is null))
  loop
    perform public.annuler_affectation_cascade(
      v_id,
      case when new.statut = 'ANNULEE' then 'Commande annulée par Smart Vision.'
           else 'Commande remboursée au client : le travail est arrêté.' end
    );
  end loop;
  return new;
end;
$$;

drop trigger if exists commandes_annulation_affectations on public.commandes;
create trigger commandes_annulation_affectations
  after update of statut on public.commandes
  for each row execute function public.annuler_affectations_commande();

/* ---------------------------------------------------------------- tâches ---- */

create or replace function public.verifier_statut_tache_affectation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
begin
  if new.statut is distinct from old.statut and new.statut = 'TERMINE' and exists (
    select 1 from public.affectations_production where tache_id = new.id and statut = 'PROPOSEE'
  ) then
    raise exception 'Une proposition attend la réponse de l''atelier : annulez-la avant de terminer la tâche.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists travaux_production_garde_affectation on public.travaux_production;
create trigger travaux_production_garde_affectation
  before update of statut on public.travaux_production
  for each row execute function public.verifier_statut_tache_affectation();

create or replace function public.annuler_affectations_tache()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_id uuid;
begin
  if new.statut is distinct from old.statut and new.statut = 'ANNULE' then
    for v_id in
      select id from public.affectations_production
       where tache_id = new.id and statut in ('PROPOSEE', 'ACCEPTEE')
    loop
      perform public.annuler_affectation_cascade(v_id, 'Tâche de production annulée par Smart Vision.');
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists travaux_production_annulation_affectations on public.travaux_production;
create trigger travaux_production_annulation_affectations
  after update of statut on public.travaux_production
  for each row execute function public.annuler_affectations_tache();

/* ----------------------------------------------------- fin signalée ---- */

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
  if exists (select 1 from public.commandes where id = v.commande_id and annulee_le is not null) then
    raise exception 'La commande de ce travail est annulée' using errcode = '23514';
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

/* ---------------------------------------------------------------- droits ---- */

revoke all on function public.annuler_affectation_cascade(uuid, text) from public, anon, authenticated;
revoke all on function public.annuler_affectations_commande() from public, anon, authenticated;
revoke all on function public.verifier_statut_tache_affectation() from public, anon, authenticated;
revoke all on function public.annuler_affectations_tache() from public, anon, authenticated;
revoke all on function public.terminer_affectation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.terminer_affectation(uuid, uuid) to service_role;

commit;
