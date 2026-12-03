-- Correctif bloc 7 (docs/plan-correctifs-partenaires.md, point 10 de l'audit) : la purge des
-- brouillons ne touche que des dossiers réellement inactifs.
--
-- Avant : l'inactivité se lisait sur `partenaires.maj_le` seul, qui ne bouge pas quand l'atelier
-- ajoute machines, capacités, services, tarifs ou fichiers. Un atelier qui complétait son dossier
-- depuis trois mois sans toucher à sa fiche « Entreprise » perdait ses fichiers et ses accès.
--
-- Après :
--   - derniere_activite_partenaire() : la plus récente des dates de la fiche, des machines,
--     capacités, services, tarifs (maj_le), fichiers, disponibilités, invitations (cree_le) et
--     des connexions de ses membres (auth.users.last_sign_in_at) ;
--   - brouillon_purgeable() : critères stricts inchangés (BROUILLON, INSCRIPTION, jamais soumis)
--     + inactivité mesurée ainsi ;
--   - brouillons_abandonnes() et archiver_brouillon() l'utilisent ; archiver_brouillon revérifie
--     sous verrou (le serveur revérifie aussi AVANT de supprimer les fichiers du bucket).
-- Retour arrière : supabase/rollbacks/20261203120600_partenaires_purge_activite_down.sql

begin;

create or replace function public.derniere_activite_partenaire(p_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select greatest(
    (select maj_le from public.partenaires where id = p_id),
    (select max(maj_le) from public.partenaire_machines where partenaire_id = p_id),
    (select max(maj_le) from public.partenaire_capacites where partenaire_id = p_id),
    (select max(maj_le) from public.partenaire_services where partenaire_id = p_id),
    (select max(maj_le) from public.partenaire_tarifs where partenaire_id = p_id),
    (select max(cree_le) from public.partenaire_fichiers where partenaire_id = p_id),
    (select max(cree_le) from public.partenaire_disponibilites where partenaire_id = p_id),
    (select max(cree_le) from public.partenaire_invitations where partenaire_id = p_id),
    (select max(u.last_sign_in_at)
       from public.partenaire_utilisateurs pu
       join auth.users u on u.id = pu.user_id
      where pu.partenaire_id = p_id)
  );
$$;

create or replace function public.brouillon_purgeable(p_id uuid, p_jours integer default 90)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select exists (
    select 1
      from public.partenaires p
     where p.id = p_id
       and p.statut = 'BROUILLON'
       and p.origine = 'INSCRIPTION'
       and p.soumis_le is null
       and public.derniere_activite_partenaire(p.id) < now() - make_interval(days => greatest(coalesce(p_jours, 90), 1))
  );
$$;

-- Même signature qu'en 0013 ; `maj_le` renvoie désormais la dernière activité du dossier.
create or replace function public.brouillons_abandonnes(p_jours integer default 90)
returns table (id uuid, nom text, maj_le timestamptz, fichiers integer)
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select p.id, p.nom, public.derniere_activite_partenaire(p.id),
         (select count(*)::integer from public.partenaire_fichiers f where f.partenaire_id = p.id)
    from public.partenaires p
   where p.statut = 'BROUILLON'
     and p.origine = 'INSCRIPTION'
     and p.soumis_le is null
     and public.brouillon_purgeable(p.id, p_jours)
   order by 3;
$$;

drop function if exists public.archiver_brouillon(uuid, text);

create or replace function public.archiver_brouillon(p_id uuid, p_motif text, p_jours integer default 90)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v public.partenaires;
begin
  select * into v from public.partenaires where id = p_id for update;
  if v.id is null then
    raise exception 'Partenaire introuvable' using errcode = 'P0002';
  end if;
  if not public.brouillon_purgeable(p_id, p_jours) then
    raise exception 'Dossier non purgeable : il n''est pas un brouillon d''inscription inactif depuis % jours.', coalesce(p_jours, 90)
      using errcode = '23514';
  end if;
  update public.partenaires
     set statut = 'ARCHIVE',
         motif_decision = coalesce(nullif(btrim(p_motif), ''), 'Dossier abandonné (purge automatique)')
   where id = p_id;

  -- Le garde-fou du Lot 1 interdit de retirer le dernier responsable actif. Une purge
  -- administrative doit pourtant couper les accès : on désactive le garde-fou le temps de
  -- l'opération (verrou de table, transaction unique), puis on le rétablit.
  execute 'alter table public.partenaire_utilisateurs disable trigger partenaire_utilisateurs_garde';
  update public.partenaire_utilisateurs set actif = false where partenaire_id = p_id and actif;
  execute 'alter table public.partenaire_utilisateurs enable trigger partenaire_utilisateurs_garde';

  delete from public.partenaire_fichiers where partenaire_id = p_id;
end;
$$;

revoke all on function public.derniere_activite_partenaire(uuid) from public, anon, authenticated;
revoke all on function public.brouillon_purgeable(uuid, integer) from public, anon, authenticated;
revoke all on function public.brouillons_abandonnes(integer) from public, anon, authenticated;
revoke all on function public.archiver_brouillon(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.derniere_activite_partenaire(uuid) to service_role;
grant execute on function public.brouillon_purgeable(uuid, integer) to service_role;
grant execute on function public.brouillons_abandonnes(integer) to service_role;
grant execute on function public.archiver_brouillon(uuid, text, integer) to service_role;

commit;
