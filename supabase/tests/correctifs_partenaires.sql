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

/* ================================ bloc 2 : une seule affectation par banderole ==== */

-- Banderole convertie en commande payée, avec sa tâche d'impression (comme initialiserTravaux).
create function pg_temp.banderole(p_reference text, out devis_id uuid, out commande_id uuid, out tache_id uuid)
language plpgsql as $$
begin
  insert into public.devis (reference, client_id, famille, besoin, quantite)
  values ('DEV-' || p_reference, current_setting('test.client')::uuid, 'IMPRESSION', 'Banderole de test', 2)
  returning id into devis_id;
  insert into public.demandes_grand_format (devis_id, usage, support, largeur_m, hauteur_m, quantite, finition, delai, prestation)
  values (devis_id, 'EVENEMENT', 'BANDEROLE', 3, 1, 2, 'OEILLETS', 'STANDARD', 'FICHIER_PRET');
  insert into public.commandes (reference, client_id, devis_id, statut)
  values ('ELB-' || p_reference, current_setting('test.client')::uuid, devis_id, 'A_PRODUIRE')
  returning id into commande_id;
  insert into public.travaux_production (commande_id, etape) values (commande_id, 'Impression grand format')
  returning id into tache_id;
end;
$$;

create function pg_temp.proposer_banderole(p_devis uuid, p_cmd uuid, p_partenaire uuid)
returns uuid language sql as $$
  select public.proposer_affectation(
    'BANDEROLE', p_cmd, null, p_devis, p_partenaire, null, null, 6000, 'MANUEL',
    jsonb_build_object('libelle', 'Banderole de test', 'tarif_motif', 'Accord ponctuel de test'),
    '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
$$;

do $$
declare
  v_a uuid := current_setting('test.a')::uuid;
  v_b uuid := current_setting('test.b')::uuid;
  b record;
  v_ban uuid;
  v_autre uuid;
  v_echec boolean;
begin
  -- 2.1 La tâche d'impression d'une banderole ne s'affecte pas comme tâche.
  select * into b from pg_temp.banderole('CORR-0201');
  v_echec := false;
  begin
    perform pg_temp.proposer(b.commande_id, b.tache_id, v_b, false);
  exception when others then v_echec := sqlerrm like '%fiche de la banderole%';
  end;
  if not v_echec then raise exception '2.1 : tâche d''impression de banderole affectable comme tâche'; end if;

  -- 2.2 Banderole proposée à A : une seconde voie vers B est impossible.
  v_ban := pg_temp.proposer_banderole(b.devis_id, b.commande_id, v_a);
  v_echec := false;
  begin
    perform pg_temp.proposer(b.commande_id, b.tache_id, v_b, false);
  exception when others then v_echec := true;
  end;
  if not v_echec then raise exception '2.2 : double affectation de la banderole'; end if;

  -- 2.3 Acceptation : la banderole ET la tâche d'impression passent à A.
  perform public.decider_affectation(v_ban, '00000000-0000-4000-c000-0000000000a1', 'ACCEPTEE', null);
  if (select partenaire_id from public.demandes_grand_format where devis_id = b.devis_id) is distinct from v_a
     or (select partenaire_id from public.travaux_production where id = b.tache_id) is distinct from v_a
     or (select interne from public.travaux_production where id = b.tache_id) then
    raise exception '2.3 : banderole et tâche d''impression divergent après acceptation';
  end if;

  -- 2.4 Annulation de la banderole : la tâche d'impression perd aussi l'atelier.
  perform public.annuler_affectation(v_ban, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test de réaffectation');
  if (select partenaire_id from public.travaux_production where id = b.tache_id) is not null then
    raise exception '2.4 : la tâche d''impression garde l''atelier après annulation';
  end if;

  -- 2.5 Annuler la tâche d'impression annule la banderole ; la terminer est refusé pendant
  --     qu'une proposition de banderole attend.
  v_ban := pg_temp.proposer_banderole(b.devis_id, b.commande_id, v_b);
  v_echec := false;
  begin
    update public.travaux_production set statut = 'TERMINE' where id = b.tache_id;
  exception when others then v_echec := sqlerrm like '%attend la réponse%';
  end;
  if not v_echec then raise exception '2.5 : tâche d''impression terminée malgré une banderole en attente'; end if;
  update public.travaux_production set statut = 'ANNULE' where id = b.tache_id;
  if pg_temp.statut(v_ban) <> 'ANNULEE' then
    raise exception '2.5 : tâche d''impression annulée, banderole encore %', pg_temp.statut(v_ban);
  end if;

  -- 2.6 Les autres tâches d'une commande de banderole restent affectables (pose, découpe…).
  insert into public.travaux_production (commande_id, etape) values (b.commande_id, 'Pose') returning id into v_autre;
  perform pg_temp.proposer(b.commande_id, v_autre, v_b, false);
end;
$$;

/* ======================= bloc 3 : travail et quantité décrits par la base ==== */

-- Tarifs validés de A, un par mode (réutilisés par les blocs suivants).
do $$
declare
  v_a uuid := current_setting('test.a')::uuid;
  v_t uuid;
  m record;
begin
  for m in select * from (values
    ('m2', 'AU_M2', 2000), ('piece', 'A_LA_PIECE', 1500), ('forfait', 'FORFAIT', 50000),
    ('lot', 'PAR_LOT', 10000), ('ml', 'AU_METRE_LINEAIRE', 300)) as x(cle, mode, prix)
  loop
    v_t := public.proposer_tarif_partenaire(
      v_a, null, 'SMART_VISION', '00000000-0000-4000-c000-00000000ad01',
      jsonb_build_object('nom', 'Tarif ' || m.cle, 'mode_calcul', m.mode, 'prix_fcfa', m.prix), '[]'::jsonb);
    perform public.valider_tarif_partenaire(v_t, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', current_date, null);
    perform set_config('test.tarif_' || m.cle, v_t::text, true);
  end loop;
end;
$$;

-- Proposition d'une banderole avec un tarif validé (montant fourni par l'appelant).
create function pg_temp.proposer_tarif(p_objet text, p_cmd uuid, p_tache uuid, p_devis uuid, p_tarif text,
                                       p_base numeric, p_montant integer, p_donnees jsonb)
returns uuid language sql as $$
  select public.proposer_affectation(
    p_objet, p_cmd, p_tache, p_devis, current_setting('test.a')::uuid,
    current_setting('test.tarif_' || p_tarif)::uuid, p_base, p_montant, 'TARIF_VALIDE', p_donnees,
    '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
$$;

do $$
declare
  b record;
  r record;
  v_id uuid;
  v_cmd uuid;
  v_t uuid;
  v_echec boolean;
begin
  -- 3.1 Description falsifiée ignorée : la base décrit la banderole (3 × 1 m × 2 = 6 m²).
  select * into b from pg_temp.banderole('CORR-0301');
  v_id := pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'm2', 6, 12000,
    jsonb_build_object('libelle', 'Faux libellé', 'support', 'BACHE', 'quantite', 99, 'surface_m2', 600));
  select * into r from public.affectations_production where id = v_id;
  if r.support <> 'BANDEROLE' or r.surface_m2 <> 6 or r.quantite <> 2 or r.unite <> 'PIECE'
     or r.libelle not like 'Impression %DEV-CORR-0301' or (r.details ->> 'largeur_m')::numeric <> 3 then
    raise exception '3.1 : description reprise du formulaire (% / % / % / %)', r.support, r.surface_m2, r.quantite, r.libelle;
  end if;
  perform public.annuler_affectation(v_id, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test');

  -- 3.2 Quantité gonflée sans motif refusée ; motivée, elle passe (le serveur exige « coûts »).
  v_echec := false;
  begin
    perform pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'm2', 600, 1200000, '{}'::jsonb);
  exception when others then v_echec := sqlerrm like '%un motif est obligatoire%';
  end;
  if not v_echec then raise exception '3.2 : quantité de base gonflée acceptée sans motif'; end if;
  v_id := pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'm2', 7, 14000,
    jsonb_build_object('tarif_motif', 'Fond perdu ajouté à la demande du client'));
  perform public.annuler_affectation(v_id, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test');

  -- 3.3 Quantité dérivée selon le mode : pièces (2), forfait (1) ; lot non dérivable → motif.
  v_id := pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'piece', 2, 3000, '{}'::jsonb);
  perform public.annuler_affectation(v_id, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test');
  v_id := pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'forfait', 1, 50000, '{}'::jsonb);
  perform public.annuler_affectation(v_id, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test');
  v_echec := false;
  begin
    perform pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'lot', 1, 10000, '{}'::jsonb);
  exception when others then v_echec := sqlerrm like '%un motif est obligatoire%';
  end;
  if not v_echec then raise exception '3.3 : mode par lot sans quantité motivée accepté'; end if;

  -- 3.4 Tâche d'une autre commande : travail introuvable.
  v_cmd := pg_temp.commande('ELB-CORR-0304', 'A_PRODUIRE');
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t;
  v_echec := false;
  begin
    perform pg_temp.proposer(b.commande_id, v_t, current_setting('test.a')::uuid, false);
  exception when others then v_echec := sqlerrm like '%Travail introuvable%';
  end;
  if not v_echec then raise exception '3.4 : tâche d''une autre commande acceptée'; end if;

  -- 3.5 Tâche d'une commande ordinaire : pièces = somme des lignes, aucune surface.
  insert into public.lignes_commande (commande_id, designation, quantite, prix_unitaire_fcfa, total_ligne_fcfa) values
    (v_cmd, 'T-shirt M', 10, 5000, 50000), (v_cmd, 'T-shirt L', 5, 5000, 25000);
  v_id := pg_temp.proposer_tarif('TACHE_PRODUCTION', v_cmd, v_t, null, 'piece', 15, 22500, '{}'::jsonb);
  select * into r from public.affectations_production where id = v_id;
  if r.quantite <> 15 or r.surface_m2 is not null or r.libelle <> 'Impression — ELB-CORR-0304' then
    raise exception '3.5 : tâche mal décrite (% / % / %)', r.quantite, r.surface_m2, r.libelle;
  end if;
end;
$$;

/* ===================== bloc 4 : mode de calcul et montant calculé par la base ==== */

do $$
declare
  v_a uuid := current_setting('test.a')::uuid;
  b record;
  r record;
  v_id uuid;
  v_paliers uuid;
  v_nego uuid;
  v_echec boolean;
begin
  select * into b from pg_temp.banderole('CORR-0401');   -- 3 × 1 m × 2 = 6 m²

  -- 4.1 Forfait : le prix, jamais multiplié (l'appelant envoie 300 000, la base fige 50 000).
  v_id := pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'forfait', 1, 300000, '{}'::jsonb);
  select * into r from public.affectations_production where id = v_id;
  if r.montant_fcfa <> 50000 or r.tarif_prix_unitaire_fcfa <> 50000 then
    raise exception '4.1 : forfait mal calculé (%)', r.montant_fcfa;
  end if;
  perform public.annuler_affectation(v_id, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test');

  -- 4.2 Au m² : un montant falsifié par l'appelant est ignoré.
  v_id := pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'm2', 6, 1, '{}'::jsonb);
  if (select montant_fcfa from public.affectations_production where id = v_id) <> 12000 then
    raise exception '4.2 : montant de l''appelant figé au lieu du calcul de la base';
  end if;
  perform public.annuler_affectation(v_id, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test');

  -- 4.3 Paliers : 6 m² → palier 6+ à 2 200 ; l'instantané garde le prix APPLIQUÉ.
  v_paliers := public.proposer_tarif_partenaire(v_a, null, 'SMART_VISION', '00000000-0000-4000-c000-00000000ad01',
    jsonb_build_object('nom', 'Banderole à paliers', 'mode_calcul', 'AU_M2'),
    '[{"quantite_min":1,"quantite_max":5,"prix_unitaire_fcfa":2500},{"quantite_min":6,"quantite_max":null,"prix_unitaire_fcfa":2200}]'::jsonb);
  perform public.valider_tarif_partenaire(v_paliers, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', current_date, null);
  v_id := public.proposer_affectation('BANDEROLE', b.commande_id, null, b.devis_id, v_a, v_paliers, 6, 0, 'TARIF_VALIDE',
    '{}'::jsonb, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
  select * into r from public.affectations_production where id = v_id;
  if r.montant_fcfa <> 13200 or r.tarif_prix_unitaire_fcfa <> 2200 then
    raise exception '4.3 : palier mal appliqué (% / %)', r.montant_fcfa, r.tarif_prix_unitaire_fcfa;
  end if;
  perform public.annuler_affectation(v_id, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test');

  -- 4.4 Par lot : 2,5 lots entamés → 3 lots.
  v_id := pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'lot', 2.5, 0,
    jsonb_build_object('tarif_motif', '2,5 lots de 50 œillets'));
  if (select montant_fcfa from public.affectations_production where id = v_id) <> 30000 then
    raise exception '4.4 : lots mal comptés';
  end if;
  perform public.annuler_affectation(v_id, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', 'Test');

  -- 4.5 Arrondi exact : 2,2 × 1 500 = 3 300 (un calcul flottant naïf donnait 3 400).
  select * from public.montant_tarif(current_setting('test.tarif_piece')::uuid, 2.2) into r;
  if r.montant_fcfa <> 3300 then raise exception '4.5 : arrondi faux (%)', r.montant_fcfa; end if;
  select * from public.montant_tarif(current_setting('test.tarif_m2')::uuid, 1.1) into r;
  if r.montant_fcfa <> 2200 then raise exception '4.5 : arrondi faux (%)', r.montant_fcfa; end if;
  select * from public.montant_tarif(current_setting('test.tarif_ml')::uuid, 16.4) into r;
  if r.montant_fcfa <> 5000 then raise exception '4.5 : mètre linéaire faux (%)', r.montant_fcfa; end if;

  -- 4.6 Palier « sur négociation » et quantité sous le minimum : refus.
  v_nego := public.proposer_tarif_partenaire(v_a, null, 'SMART_VISION', '00000000-0000-4000-c000-00000000ad01',
    jsonb_build_object('nom', 'Grand volume', 'mode_calcul', 'AU_M2'),
    '[{"quantite_min":10,"quantite_max":null,"prix_unitaire_fcfa":null}]'::jsonb);
  perform public.valider_tarif_partenaire(v_nego, '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid', current_date, null);
  v_echec := false;
  begin
    perform public.montant_tarif(v_nego, 12);
  exception when others then v_echec := sqlerrm like '%se négocie%';
  end;
  if not v_echec then raise exception '4.6 : palier sur négociation accepté'; end if;
  v_echec := false;
  begin
    perform public.montant_tarif(v_nego, 6);
  exception when others then v_echec := sqlerrm like '%minimum du tarif (10)%';
  end;
  if not v_echec then raise exception '4.6 : quantité sous le minimum acceptée'; end if;
end;
$$;

/* ========================== bloc 5 : confidentialité des montants (RLS) ==== */

do $$
declare
  b record;
begin
  select * into b from pg_temp.banderole('CORR-0501');
  perform set_config('test.aff_tarif',
    pg_temp.proposer_tarif('BANDEROLE', b.commande_id, null, b.devis_id, 'm2', 6, 0, '{}'::jsonb)::text, true);
end;
$$;

-- Lecture d'une affectation au portail : montant et prix unitaire visibles ?
create function pg_temp.vue_portail(out montant integer, out prix integer, out trouvee boolean)
language plpgsql as $$
declare
  v_id uuid := current_setting('test.aff_tarif')::uuid;
begin
  select m.montant_fcfa, m.tarif_prix_unitaire_fcfa into montant, prix from public.mes_affectations() m where m.id = v_id;
  trouvee := found;
  if trouvee and exists (
    select 1 from public.mon_affectation(v_id) f
     where f.montant_fcfa is distinct from montant or f.tarif_prix_unitaire_fcfa is distinct from prix
  ) then
    raise exception 'mes_affectations et mon_affectation divergent';
  end if;
end;
$$;

-- 5.1 Staff atelier et commercial : aucune lecture directe des affectations (montants).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-c000-00000000a701","role":"authenticated","app_metadata":{"role":"atelier"}}', true);
set local role authenticated;
do $$ begin
  if (select count(*) from public.affectations_production) <> 0 then
    raise exception '5.1 : le rôle atelier lit les montants des affectations';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-c000-00000000c001","role":"authenticated","app_metadata":{"role":"commercial"}}', true);
set local role authenticated;
do $$ begin
  if (select count(*) from public.affectations_production) <> 0 then
    raise exception '5.1 : le rôle commercial lit les montants des affectations';
  end if;
end $$;
reset role;

-- 5.2 Finance et admin : lecture conservée.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-c000-00000000f101","role":"authenticated","app_metadata":{"role":"finance"}}', true);
set local role authenticated;
do $$ begin
  if not exists (select 1 from public.affectations_production where id = current_setting('test.aff_tarif')::uuid and montant_fcfa = 12000) then
    raise exception '5.2 : la finance ne lit plus les montants';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-c000-00000000ad01","role":"authenticated","app_metadata":{"role":"admin"}}', true);
set local role authenticated;
do $$ begin
  if (select count(*) from public.affectations_production) = 0 then
    raise exception '5.2 : l''admin ne lit plus les affectations';
  end if;
end $$;
reset role;

-- 5.3 Responsable de A : montant et prix unitaire visibles ; aucune lecture ni écriture directe.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-c000-0000000000a1","role":"authenticated","app_metadata":{}}', true);
set local role authenticated;
do $$
declare
  v record;
  v_echec boolean := false;
begin
  select * into v from pg_temp.vue_portail();
  if not v.trouvee or v.montant <> 12000 or v.prix <> 2000 then
    raise exception '5.3 : le responsable ne voit pas montant et prix (% / %)', v.montant, v.prix;
  end if;
  if (select count(*) from public.affectations_production) <> 0 then
    raise exception '5.3 : lecture directe de la table par un atelier';
  end if;
  begin
    update public.affectations_production set montant_fcfa = 1 where id = current_setting('test.aff_tarif')::uuid;
  exception when insufficient_privilege then v_echec := true;
  end;
  if not v_echec then raise exception '5.3 : écriture directe possible depuis le portail'; end if;
end $$;
reset role;

-- 5.4 Opérateurs PRODUCTION et LECTURE de A : ni montant ni prix unitaire.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-c000-0000000000a2","role":"authenticated","app_metadata":{}}', true);
set local role authenticated;
do $$
declare v record;
begin
  select * into v from pg_temp.vue_portail();
  if not v.trouvee then raise exception '5.4 : l''opérateur PRODUCTION ne voit pas le travail'; end if;
  if v.montant is not null or v.prix is not null then
    raise exception '5.4 : l''opérateur PRODUCTION voit montant ou prix (% / %)', v.montant, v.prix;
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-c000-0000000000a3","role":"authenticated","app_metadata":{}}', true);
set local role authenticated;
do $$
declare v record;
begin
  select * into v from pg_temp.vue_portail();
  if not v.trouvee then raise exception '5.4 : le compte LECTURE ne voit pas le travail'; end if;
  if v.montant is not null or v.prix is not null then
    raise exception '5.4 : le compte LECTURE voit montant ou prix (% / %)', v.montant, v.prix;
  end if;
end $$;
reset role;

-- 5.5 Atelier B : rien de A.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-c000-0000000000b1","role":"authenticated","app_metadata":{}}', true);
set local role authenticated;
do $$
declare v record;
begin
  select * into v from pg_temp.vue_portail();
  if v.trouvee then raise exception '5.5 : l''atelier B lit un travail de A'; end if;
end $$;
reset role;

/* =========================== bloc 6 : paiement avant affectation (point 7) ==== */

do $$
declare
  v_a uuid := current_setting('test.a')::uuid;
  v_cmd uuid;
  v_t uuid;
  v_t2 uuid;
  v_id uuid;
  v_echec boolean;
begin
  v_cmd := pg_temp.commande('ELB-CORR-0601', 'EN_ATTENTE_DE_PAIEMENT');
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t;
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Découpe') returning id into v_t2;

  -- 6.1 Commande non payée, sans dérogation : refus.
  v_echec := false;
  begin
    perform pg_temp.proposer(v_cmd, v_t, v_a, false);
  exception when others then v_echec := sqlerrm like 'Commande non payée%';
  end;
  if not v_echec then raise exception '6.1 : commande non payée affectée sans dérogation'; end if;

  -- 6.2 Avec un motif de dérogation : acceptée, motif figé.
  v_id := public.proposer_affectation(
    'TACHE_PRODUCTION', v_cmd, v_t, null, v_a, null, null, 5000, 'MANUEL',
    jsonb_build_object('tarif_motif', 'Accord ponctuel de test',
                       'derogation_paiement_motif', 'Client institutionnel : paiement à 30 jours sur facture'),
    '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
  if (select derogation_paiement_motif from public.affectations_production where id = v_id)
     is distinct from 'Client institutionnel : paiement à 30 jours sur facture' then
    raise exception '6.2 : motif de dérogation non conservé';
  end if;
  v_echec := false;
  begin
    update public.affectations_production set derogation_paiement_motif = 'Réécrit' where id = v_id;
  exception when others then v_echec := sqlerrm like '%figée%';
  end;
  if not v_echec then raise exception '6.2 : motif de dérogation réécrit après coup'; end if;

  -- 6.3 Motif vide : toujours refusé.
  v_echec := false;
  begin
    perform public.proposer_affectation(
      'TACHE_PRODUCTION', v_cmd, v_t2, null, v_a, null, null, 5000, 'MANUEL',
      jsonb_build_object('tarif_motif', 'Accord ponctuel de test', 'derogation_paiement_motif', '   '),
      '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
  exception when others then v_echec := sqlerrm like 'Commande non payée%';
  end;
  if not v_echec then raise exception '6.3 : dérogation à motif vide acceptée'; end if;

  -- 6.4 Commande payée : aucune dérogation n'est enregistrée.
  v_cmd := pg_temp.commande('ELB-CORR-0604', 'PAYEE');
  insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t;
  v_id := public.proposer_affectation(
    'TACHE_PRODUCTION', v_cmd, v_t, null, v_a, null, null, 5000, 'MANUEL',
    jsonb_build_object('tarif_motif', 'Accord ponctuel de test', 'derogation_paiement_motif', 'Inutile'),
    '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
  if (select derogation_paiement_motif from public.affectations_production where id = v_id) is not null then
    raise exception '6.4 : dérogation enregistrée sur une commande payée';
  end if;

  -- 6.5 Commande non payée affectée par dérogation puis annulée : le travail est annulé (bloc 1).
  perform public.transitionner_commande((select commande_id from public.affectations_production
                                          where derogation_paiement_motif like 'Client institutionnel%'),
                                        'ANNULEE', null, null);
  if not exists (select 1 from public.affectations_production
                  where derogation_paiement_motif like 'Client institutionnel%' and statut = 'ANNULEE') then
    raise exception '6.5 : commande non payée annulée, travail toujours actif';
  end if;
end;
$$;

/* =============================== bloc 7 : purge des brouillons (point 10) ==== */

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('00000000-0000-4000-c000-0000000000d1', 'c-d1@exemple.invalid', now(), '{}');

do $$
declare
  v_p uuid;
  v_echec boolean;
begin
  select partenaire_id into v_p from public.creer_partenaire_inscription(
    '00000000-0000-4000-c000-0000000000d1', 'Brouillon en cours', '060100009');
  execute 'alter table public.partenaires disable trigger partenaires_maj_le';
  update public.partenaires set maj_le = now() - interval '120 days' where id = v_p;
  execute 'alter table public.partenaires enable trigger partenaires_maj_le';

  -- 7.1 Fiche ancienne, mais machine ajoutée aujourd'hui : dossier actif, pas de purge.
  insert into public.partenaire_machines (partenaire_id, famille, type_machine, nom)
  values (v_p, 'GRAND_FORMAT', 'ECO_SOLVANT', 'Traceur ajouté aujourd''hui');
  if exists (select 1 from public.brouillons_abandonnes(90) where id = v_p) then
    raise exception '7.1 : dossier actif (machine récente) proposé à la purge';
  end if;
  v_echec := false;
  begin
    perform public.archiver_brouillon(v_p, 'Purge de test');
  exception when others then v_echec := sqlerrm like 'Dossier non purgeable%';
  end;
  if not v_echec then raise exception '7.1 : archiver_brouillon a purgé un dossier actif'; end if;

  -- 7.2 Machine ancienne aussi, mais le responsable s'est connecté hier : toujours actif.
  execute 'alter table public.partenaire_machines disable trigger partenaire_machines_maj_le';
  update public.partenaire_machines set maj_le = now() - interval '120 days' where partenaire_id = v_p;
  execute 'alter table public.partenaire_machines enable trigger partenaire_machines_maj_le';
  update auth.users set last_sign_in_at = now() - interval '1 day' where id = '00000000-0000-4000-c000-0000000000d1';
  if public.brouillon_purgeable(v_p, 90) then
    raise exception '7.2 : connexion récente ignorée par la purge';
  end if;

  -- 7.3 Plus aucune activité depuis 120 jours : purgeable et archivé.
  update auth.users set last_sign_in_at = now() - interval '120 days' where id = '00000000-0000-4000-c000-0000000000d1';
  if not exists (select 1 from public.brouillons_abandonnes(90) where id = v_p) then
    raise exception '7.3 : dossier réellement abandonné non détecté';
  end if;
  perform public.archiver_brouillon(v_p, 'Purge de test');
  if (select statut from public.partenaires where id = v_p) <> 'ARCHIVE' then
    raise exception '7.3 : dossier abandonné non archivé';
  end if;
end;
$$;

/* ============================ relecture de la PR (migration 20261224120000) ==== */

do $$
declare
  v_a uuid := current_setting('test.a')::uuid;
  v_statut text;
  v_cmd uuid;
  v_t uuid;
  b record;
  v_echec boolean;
  v_p uuid;
begin
  -- 8.1 Commande annulée ou en cours de remboursement : refus, même avec un motif de dérogation.
  foreach v_statut in array array['ANNULEE', 'REMBOURSEMENT_A_TRAITER'] loop
    v_cmd := pg_temp.commande('ELB-CORR-08-' || left(v_statut, 3), v_statut);
    insert into public.travaux_production (commande_id, etape) values (v_cmd, 'Impression') returning id into v_t;
    v_echec := false;
    begin
      perform public.proposer_affectation(
        'TACHE_PRODUCTION', v_cmd, v_t, null, v_a, null, null, 5000, 'MANUEL',
        jsonb_build_object('tarif_motif', 'Accord ponctuel de test', 'derogation_paiement_motif', 'Dérogation de test'),
        '00000000-0000-4000-c000-00000000ad01', 'c-adm@exemple.invalid');
    exception when others then v_echec := sqlerrm like 'Commande annulée%';
    end;
    if not v_echec then raise exception '8.1 : commande % affectée par dérogation', v_statut; end if;
  end loop;

  -- 8.2 Même refus pour une banderole.
  select * into b from pg_temp.banderole('CORR-0802');
  update public.commandes set statut = 'REMBOURSEMENT_A_TRAITER' where id = b.commande_id;
  v_echec := false;
  begin
    perform pg_temp.proposer_banderole(b.devis_id, b.commande_id, v_a);
  exception when others then v_echec := sqlerrm like 'Commande annulée%';
  end;
  if not v_echec then raise exception '8.2 : banderole d''une commande en remboursement affectée'; end if;

  -- 8.3 banderole_de_tache (lue par le serveur avant l'annulation) retrouve la banderole.
  if public.banderole_de_tache(b.tache_id) is distinct from b.devis_id or public.banderole_de_tache(v_t) is not null then
    raise exception '8.3 : banderole de la tâche d''impression mal retrouvée';
  end if;

  -- 8.4 Purge : l'archivage laisse la liste des fichiers à supprimer.
  insert into auth.users (id, email, email_confirmed_at, last_sign_in_at, raw_app_meta_data) values
    ('00000000-0000-4000-c000-0000000000d2', 'c-d2@exemple.invalid', now(), now() - interval '120 days', '{}');
  select partenaire_id into v_p from public.creer_partenaire_inscription(
    '00000000-0000-4000-c000-0000000000d2', 'Brouillon avec fichier', '060100010');
  insert into public.partenaire_fichiers (partenaire_id, type_fichier, chemin, type_mime, taille_octets, cree_le)
  values (v_p, 'LOGO', v_p::text || '/logo/test.png', 'image/png', 100, now() - interval '120 days');
  execute 'alter table public.partenaires disable trigger partenaires_maj_le';
  update public.partenaires set maj_le = now() - interval '120 days' where id = v_p;
  execute 'alter table public.partenaires enable trigger partenaires_maj_le';
  perform public.archiver_brouillon(v_p, 'Purge de test');
  if (select statut from public.partenaires where id = v_p) <> 'ARCHIVE'
     or not exists (select 1 from public.partenaire_fichiers where partenaire_id = v_p) then
    raise exception '8.4 : dossier non archivé, ou liste des fichiers perdue';
  end if;
end;
$$;

-- [blocs suivants]

rollback;
