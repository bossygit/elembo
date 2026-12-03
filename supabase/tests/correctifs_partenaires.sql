-- Vérification des correctifs d'avant mise en service (docs/plan-correctifs-partenaires.md).
-- Tout est annulé (ROLLBACK). À exécuter UNIQUEMENT sur une base locale ou de test :
--   docker exec -i supabase_db_elembo psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/correctifs_partenaires.sql
-- Une assertion fausse lève une exception et interrompt le script.
--
-- Acteurs : a1 responsable de A · a2 opérateur PRODUCTION de A · a3 LECTURE de A
--           b1 responsable de B · adm admin · at atelier · co commercial · fi finance

begin;

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('00000000-0000-4000-c000-0000000000a1', 'c-a1@exemple.invalid', now(), '{}'),
  ('00000000-0000-4000-c000-0000000000a2', 'c-a2@exemple.invalid', now(), '{}'),
  ('00000000-0000-4000-c000-0000000000a3', 'c-a3@exemple.invalid', now(), '{}'),
  ('00000000-0000-4000-c000-0000000000b1', 'c-b1@exemple.invalid', now(), '{}'),
  ('00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', now(), '{"role":"admin"}'),
  ('00000000-0000-4000-c000-00000000a701', 'c-at@exemple.invalid', now(), '{"role":"atelier"}'),
  ('00000000-0000-4000-c000-00000000c001', 'c-co@exemple.invalid', now(), '{"role":"commercial"}'),
  ('00000000-0000-4000-c000-00000000f101', 'c-fi@exemple.invalid', now(), '{"role":"finance"}');

/* ------------------------------------------------------------------ socle ---- */

do $$
declare
  v_a uuid;
  v_b uuid;
  v_client uuid;
begin
  select partenaire_id into v_a from public.creer_partenaire_inscription(
    '00000000-0000-4000-c000-0000000000a1', 'Correctifs Imprimerie A', '060100001');
  select partenaire_id into v_b from public.creer_partenaire_inscription(
    '00000000-0000-4000-c000-0000000000b1', 'Correctifs Atelier B', '060100002');
  insert into public.partenaire_utilisateurs (partenaire_id, user_id, role_partenaire) values
    (v_a, '00000000-0000-4000-c000-0000000000a2', 'PRODUCTION'),
    (v_a, '00000000-0000-4000-c000-0000000000a3', 'LECTURE');
  perform public.decider_partenaire(v_a, 'VALIDE', null, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
  perform public.decider_partenaire(v_b, 'VALIDE', null, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');

  insert into public.clients (nom, telephone, ville) values ('Client Correctifs', '061100000', 'Brazzaville')
  returning id into v_client;

  perform set_config('test.a', v_a::text, true);
  perform set_config('test.b', v_b::text, true);
  perform set_config('test.client', v_client::text, true);
end;
$$;

-- Proposition à montant négocié (indépendante des tarifs), acceptée ou non.
create function pg_temp.proposer(p_cmd uuid, p_tache uuid, p_partenaire uuid, p_accepter boolean)
returns uuid language plpgsql as $$
declare
  v_id uuid;
begin
  v_id := public.proposer_affectation(
    'TACHE_PRODUCTION', p_cmd, p_tache, null, p_partenaire, null, null, 5000, 'MANUEL',
    jsonb_build_object('libelle', 'Travail de test', 'tarif_motif', 'Accord ponctuel de test'),
    '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
  if p_accepter then
    perform public.decider_affectation(v_id, '00000000-0000-4000-c000-0000000000a1', 'ACCEPTEE', null);
  end if;
  return v_id;
end;
$$;

create function pg_temp.commande(p_reference text, p_statut text)
returns uuid language plpgsql as $$
declare
  v_id uuid;
begin
  insert into public.commandes (reference, client_id, statut, livree_le)
  values (p_reference, current_setting('test.client')::uuid, p_statut::public.statut_commande,
          case when p_statut = 'LIVREE' then now() end)
  returning id into v_id;
  return v_id;
end;
$$;

create function pg_temp.statut(p_id uuid) returns text language sql as $$
  select statut from public.affectations_production where id = p_id;
$$;

/* ============================================ bloc 1 : annulation en cascade ==== */

do $$
declare
  v_a uuid := current_setting('test.a')::uuid;
  v_cmd uuid;
  v_t1 uuid;
  v_t2 uuid;
  v_t3 uuid;
  v_t4 uuid;
  v_p1 uuid;
  v_p2 uuid;
  v_p3 uuid;
  v_p4 uuid;
  v_echec boolean;
begin
  -- 1.1 Commande payée remboursée avant livraison : proposition ET travail accepté annulés.
  v_cmd := pg_temp.commande('ELB-CORR-0101', 'A_PRODUIRE');
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t1;
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Découpe') returning id into v_t2;
  v_p1 := pg_temp.proposer(v_cmd, v_t1, v_a, false);
  v_p2 := pg_temp.proposer(v_cmd, v_t2, v_a, true);
  if (select partenaire_id from public.travaux_production where id = v_t2) is distinct from v_a then
    raise exception '1.1 : l''acceptation n''a pas posé l''atelier';
  end if;

  perform public.transitionner_commande(v_cmd, 'REMBOURSEMENT_A_TRAITER', null, '00000000-0000-4000-c000-00000000ad01');
  if pg_temp.statut(v_p1) <> 'ANNULEE' or pg_temp.statut(v_p2) <> 'ANNULEE' then
    raise exception '1.1 : remboursement sans annulation des travaux (% / %)', pg_temp.statut(v_p1), pg_temp.statut(v_p2);
  end if;
  if (select partenaire_id from public.travaux_production where id = v_t2) is not null
     or not (select interne from public.travaux_production where id = v_t2) then
    raise exception '1.1 : l''atelier est resté posé sur la tâche annulée';
  end if;
  if not exists (
    select 1 from public.affectations_evenements
     where affectation_id = v_p2 and nouveau_statut = 'ANNULEE' and acteur_type = 'STAFF'
       and acteur = '00000000-0000-4000-c000-00000000ad01' and motif like 'Commande remboursée%'
  ) then
    raise exception '1.1 : événement d''annulation (acteur, motif) manquant';
  end if;

  -- 1.2 Remboursement puis annulation : le travail accepté non livré est annulé.
  v_cmd := pg_temp.commande('ELB-CORR-0102', 'A_PRODUIRE');
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t1;
  v_p1 := pg_temp.proposer(v_cmd, v_t1, v_a, true);
  perform public.transitionner_commande(v_cmd, 'REMBOURSEMENT_A_TRAITER', null, null);
  perform public.transitionner_commande(v_cmd, 'ANNULEE', null, null);
  if pg_temp.statut(v_p1) <> 'ANNULEE' then
    raise exception '1.2 : commande annulée, affectation encore %', pg_temp.statut(v_p1);
  end if;

  -- 1.3 Commande LIVRÉE puis remboursée : le travail accepté (fait) est conservé, la
  --     proposition en attente est annulée ; l'atelier ne peut plus signaler la fin d'un travail
  --     dont la commande est annulée.
  v_cmd := pg_temp.commande('ELB-CORR-0103', 'LIVREE');
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t3;
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Pose') returning id into v_t4;
  v_p3 := pg_temp.proposer(v_cmd, v_t3, v_a, true);
  v_p4 := pg_temp.proposer(v_cmd, v_t4, v_a, false);
  perform public.transitionner_commande(v_cmd, 'REMBOURSEMENT_A_TRAITER', null, null);
  if pg_temp.statut(v_p3) <> 'ACCEPTEE' or pg_temp.statut(v_p4) <> 'ANNULEE' then
    raise exception '1.3 : après livraison, attendu ACCEPTEE / ANNULEE, obtenu % / %', pg_temp.statut(v_p3), pg_temp.statut(v_p4);
  end if;
  perform public.transitionner_commande(v_cmd, 'ANNULEE', null, null);
  v_echec := false;
  begin
    perform public.terminer_affectation(v_p3, '00000000-0000-4000-c000-0000000000a2');
  exception when others then v_echec := sqlerrm like '%annulée%';
  end;
  if not v_echec then raise exception '1.3 : fin signalée sur une commande annulée'; end if;

  -- 1.4 Tâche annulée : son affectation acceptée est annulée.
  v_cmd := pg_temp.commande('ELB-CORR-0104', 'A_PRODUIRE');
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t1;
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Découpe') returning id into v_t2;
  v_p1 := pg_temp.proposer(v_cmd, v_t1, v_a, true);
  update public.travaux_production set statut = 'ANNULE' where id = v_t1;
  if pg_temp.statut(v_p1) <> 'ANNULEE' then
    raise exception '1.4 : tâche annulée, affectation encore %', pg_temp.statut(v_p1);
  end if;

  -- 1.5 Tâche terminée : refusée tant qu'une proposition attend, permise après acceptation.
  v_p2 := pg_temp.proposer(v_cmd, v_t2, v_a, false);
  v_echec := false;
  begin
    update public.travaux_production set statut = 'TERMINE' where id = v_t2;
  exception when others then v_echec := sqlerrm like '%attend la réponse%';
  end;
  if not v_echec then raise exception '1.5 : tâche terminée malgré une proposition en attente'; end if;
  perform public.decider_affectation(v_p2, '00000000-0000-4000-c000-0000000000a1', 'ACCEPTEE', null);
  update public.travaux_production set statut = 'TERMINE' where id = v_t2;

  -- 1.6 Une commande en production non annulée garde ses travaux.
  v_cmd := pg_temp.commande('ELB-CORR-0106', 'A_PRODUIRE');
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t1;
  v_p1 := pg_temp.proposer(v_cmd, v_t1, v_a, true);
  perform public.transitionner_commande(v_cmd, 'EN_PRODUCTION', null, null);
  if pg_temp.statut(v_p1) <> 'ACCEPTEE' then
    raise exception '1.6 : un changement de statut ordinaire a touché l''affectation';
  end if;
  perform public.terminer_affectation(v_p1, '00000000-0000-4000-c000-0000000000a2');
end;
$$;

-- [blocs suivants]

rollback;
