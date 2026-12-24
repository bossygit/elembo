-- Retour arrière du correctif 20261203120600 (bloc 7 : purge des brouillons).
--
-- Restaure brouillons_abandonnes et archiver_brouillon de la migration 20261119120000 (inactivité
-- lue sur partenaires.maj_le seul) et retire les fonctions d'activité.
-- ⚠️ Après ce retour arrière, revenir aussi au code serveur précédent (entretien.ts) : il appelle
--   brouillon_purgeable et archiver_brouillon(p_jours).
--
-- Exécution (base locale ou de test d'abord) :
--   docker exec -i supabase_db_elembo psql -U postgres -v ON_ERROR_STOP=1 < supabase/rollbacks/20261203120600_partenaires_purge_activite_down.sql

begin;

drop function if exists public.archiver_brouillon(uuid, text, integer);

-- Versions de la migration 20261119120000.
create or replace function public.brouillons_abandonnes(p_jours integer default 90)
returns table (id uuid, nom text, maj_le timestamptz, fichiers integer)
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select p.id, p.nom, p.maj_le,
         (select count(*)::integer from public.partenaire_fichiers f where f.partenaire_id = p.id)
    from public.partenaires p
   where p.statut = 'BROUILLON'
     and p.origine = 'INSCRIPTION'
     and p.soumis_le is null
     and p.maj_le < now() - make_interval(days => greatest(coalesce(p_jours, 90), 1))
   order by p.maj_le;
$$;

create or replace function public.archiver_brouillon(p_id uuid, p_motif text)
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
  if v.statut <> 'BROUILLON' or v.origine <> 'INSCRIPTION' then
    raise exception 'Seul un dossier BROUILLON issu d''une inscription peut être purgé'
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

drop function if exists public.brouillon_purgeable(uuid, integer);
drop function if exists public.derniere_activite_partenaire(uuid);

revoke all on function public.brouillons_abandonnes(integer) from public, anon, authenticated;
revoke all on function public.archiver_brouillon(uuid, text) from public, anon, authenticated;
grant execute on function public.brouillons_abandonnes(integer) to service_role;
grant execute on function public.archiver_brouillon(uuid, text) to service_role;

commit;
