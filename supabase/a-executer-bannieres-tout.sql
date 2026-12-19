-- Bannière de profil : chaque membre peut choisir l'image d'un animé ou l'un de ses fan arts publiés.
-- Pas d'envoi d'image libre : ces images sont déjà publiques et vérifiées.
-- À exécuter après 20261120000000_age_mineurs.sql. Peut être relancé sans risque.
--   « a:<id AniList> »  → image de l'animé (bannière AniList, sinon affiche)
--   « f:<id fan art> »  → l'un de SES fan arts publiés, hors 18+

alter table public.profiles add column if not exists banner text;
alter table public.profiles drop constraint if exists profiles_banner_check;
alter table public.profiles add constraint profiles_banner_check check (banner ~ '^(a:[0-9]{1,9}|f:[0-9a-f-]{36}|u)$');   -- « u » : image personnelle (20261219010000)
grant update (banner) on public.profiles to authenticated;

create or replace function public.profiles_banner_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.banner like 'f:%' and not exists (
       select 1 from public.fanarts f
       where f.id = substr(new.banner, 3)::uuid and f.user_id = new.user_id and f.status = 'approved' and not coalesce(f.adult, false)) then
    raise exception 'banner_fanart' using errcode = '23514', hint = 'Seul un de tes fan arts publiés (hors 18+) peut servir de bannière.';
  end if;
  return new;
end $$;
drop trigger if exists profiles_banner_check on public.profiles;
create trigger profiles_banner_check before insert or update of banner on public.profiles for each row execute function public.profiles_banner_check();

-- Bannières visibles : la sienne, celles de ses amis, et celles des profils publics.
-- Le chemin du fan art est renvoyé seulement s'il est toujours publié (sinon : pas de bannière).
drop function if exists public.public_profile_banner(text);   -- recréées (avec plus de colonnes) par 20261219010000
drop function if exists public.profile_banners(uuid[]);
create or replace function public.profile_banners(ids uuid[])
returns table (user_id uuid, banner text, fanart_path text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.banner,
         case when p.banner like 'f:%' then (select f.path from public.fanarts f where f.id = substr(p.banner, 3)::uuid and f.status = 'approved' and not coalesce(f.adult, false)) end
  from public.profiles p
  where p.user_id = any(ids) and p.banner is not null
    and (p.user_id = (select auth.uid())
         or ((select auth.uid()) is not null and public.is_friend((select auth.uid()), p.user_id))
         or (p.public_profile and public.is_adult_user(p.user_id)))
    and ((select auth.uid()) is null or not public.is_blocked((select auth.uid()), p.user_id))
$$;
revoke all on function public.profile_banners(uuid[]) from public;
grant execute on function public.profile_banners(uuid[]) to anon, authenticated;

-- Bannière d'un profil public, à partir du pseudo (page partageable #/u/<pseudo>).
create or replace function public.public_profile_banner(name text)
returns table (banner text, fanart_path text)
language sql stable security definer set search_path = '' as $$
  select b.banner, b.fanart_path
  from public.profiles p, public.profile_banners(array[p.user_id]) b
  where lower(p.username) = lower(btrim(name)) and p.public_profile and public.is_adult_user(p.user_id)
$$;
revoke all on function public.public_profile_banner(text) from public;
grant execute on function public.public_profile_banner(text) to anon, authenticated;

-- Bannière de profil : image personnelle, vérifiée avant d'être montrée aux autres.
-- À exécuter après 20261219000000_profile_banner.sql. Peut être relancé sans risque.
--   • stockage privé « banners » (dossier = identifiant du membre) ;
--   • analyse automatique dans le navigateur avant l'envoi, puis vérification par l'équipe de modération ;
--   • en attente : visible seulement par son auteur ; validée : visible comme les autres bannières.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('banners', 'banners', false, 2097152, array['image/webp', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.banner_uploads (
  user_id       uuid        primary key references auth.users (id) on delete cascade,
  path          text        not null,
  status        text        not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  ai_score      real,
  reject_reason text,
  created_at    timestamptz not null default now()
);
alter table public.banner_uploads enable row level security;
revoke all on public.banner_uploads from anon, authenticated;
grant select on public.banner_uploads to authenticated;
drop policy if exists "bannières perso: la sienne" on public.banner_uploads;
create policy "bannières perso: la sienne" on public.banner_uploads for select to authenticated
  using (user_id = (select auth.uid()) or public.is_staff());

-- Fichiers : chacun dépose dans son dossier ; lecture par l'auteur, l'équipe, ou tout le monde une fois validée.
drop policy if exists "bannières: ajout du sien" on storage.objects;
drop policy if exists "bannières: suppression du sien" on storage.objects;
drop policy if exists "bannières: lecture" on storage.objects;
create policy "bannières: ajout du sien" on storage.objects for insert to authenticated
  with check (bucket_id = 'banners' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "bannières: suppression du sien" on storage.objects for delete to authenticated
  using (bucket_id = 'banners' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_staff()));
create policy "bannières: lecture" on storage.objects for select to anon, authenticated
  using (bucket_id = 'banners' and (
    (storage.foldername(name))[1] = (select auth.uid())::text or public.is_staff()
    or exists (select 1 from public.banner_uploads b where b.path = storage.objects.name and b.status = 'approved')));

-- La colonne banner accepte « u » (image personnelle).
alter table public.profiles drop constraint if exists profiles_banner_check;
alter table public.profiles add constraint profiles_banner_check check (banner ~ '^(a:[0-9]{1,9}|f:[0-9a-f-]{36}|u)$');
create or replace function public.profiles_banner_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.banner like 'f:%' and not exists (
       select 1 from public.fanarts f
       where f.id = substr(new.banner, 3)::uuid and f.user_id = new.user_id and f.status = 'approved' and not coalesce(f.adult, false)) then
    raise exception 'banner_fanart' using errcode = '23514', hint = 'Seul un de tes fan arts publiés (hors 18+) peut servir de bannière.';
  end if;
  if new.banner = 'u' and not exists (select 1 from public.banner_uploads b where b.user_id = new.user_id and b.status <> 'rejected') then
    raise exception 'banner_upload' using errcode = '23514';
  end if;
  return new;
end $$;

-- Envoi d'une image : remplace la précédente, repasse en vérification, devient la bannière du membre.
create or replace function public.submit_banner(p_path text, p_ai real) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if split_part(p_path, '/', 1) <> me::text or p_path !~ '^[0-9a-f-]{36}/[0-9]{10,16}\.(webp|jpg)$' then raise exception 'invalid_path' using errcode = '22023'; end if;
  if not public.old_enough(me) then raise exception 'too_young' using errcode = '42501'; end if;
  insert into public.banner_uploads (user_id, path, status, ai_score, reject_reason, created_at)
  values (me, p_path, 'pending', p_ai, null, now())
  on conflict (user_id) do update set path = excluded.path, status = 'pending', ai_score = excluded.ai_score, reject_reason = null, created_at = now();
  update public.profiles set banner = 'u' where user_id = me;
end $$;
revoke all on function public.submit_banner(text, real) from public;
grant execute on function public.submit_banner(text, real) to authenticated;

-- Bannières visibles (version avec image personnelle). L'image en attente n'est renvoyée qu'à son auteur.
drop function if exists public.public_profile_banner(text);
drop function if exists public.profile_banners(uuid[]);
create function public.profile_banners(ids uuid[])
returns table (user_id uuid, banner text, fanart_path text, upload_path text, upload_status text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.banner,
         case when p.banner like 'f:%' then (select f.path from public.fanarts f where f.id = substr(p.banner, 3)::uuid and f.status = 'approved' and not coalesce(f.adult, false)) end,
         case when p.banner = 'u' then (select b.path from public.banner_uploads b where b.user_id = p.user_id and (b.status = 'approved' or p.user_id = (select auth.uid()))) end,
         case when p.banner = 'u' and p.user_id = (select auth.uid()) then (select b.status from public.banner_uploads b where b.user_id = p.user_id) end
  from public.profiles p
  where p.user_id = any(ids) and p.banner is not null
    and (p.user_id = (select auth.uid())
         or ((select auth.uid()) is not null and public.is_friend((select auth.uid()), p.user_id))
         or (p.public_profile and public.is_adult_user(p.user_id)))
    and ((select auth.uid()) is null or not public.is_blocked((select auth.uid()), p.user_id))
$$;
create function public.public_profile_banner(name text)
returns table (banner text, fanart_path text, upload_path text)
language sql stable security definer set search_path = '' as $$
  select b.banner, b.fanart_path, b.upload_path
  from public.profiles p, public.profile_banners(array[p.user_id]) b
  where lower(p.username) = lower(btrim(name)) and p.public_profile and public.is_adult_user(p.user_id)
$$;
revoke all on function public.profile_banners(uuid[]), public.public_profile_banner(text) from public;
grant execute on function public.profile_banners(uuid[]), public.public_profile_banner(text) to anon, authenticated;

-- Vérification par l'équipe de modération.
create or replace function public.admin_banners(p_status text)
returns table (user_id uuid, username text, path text, status text, ai_score real, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'not_admin' using errcode = '42501'; end if;
  return query select b.user_id, p.username, b.path, b.status, b.ai_score, b.created_at
    from public.banner_uploads b left join public.profiles p on p.user_id = b.user_id
    where b.status = p_status order by b.ai_score desc nulls last, b.created_at;
end $$;
create or replace function public.admin_pending_banners() returns integer
language sql stable security definer set search_path = '' as $$
  select case when public.is_staff() then (select count(*)::integer from public.banner_uploads where status = 'pending') else 0 end
$$;
create or replace function public.admin_review_banner(p_user uuid, p_status text, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_status not in ('approved', 'rejected') then raise exception 'invalid_status' using errcode = '22023'; end if;
  update public.banner_uploads set status = p_status, reject_reason = left(p_reason, 200) where user_id = p_user;
  if not found then raise exception 'no_target' using errcode = '22023'; end if;
  if p_status = 'rejected' then update public.profiles set banner = null where user_id = p_user and banner = 'u'; end if;
  perform public.notify(p_user, 'banner_' || p_status, null, null);
end $$;
revoke all on function public.admin_banners(text), public.admin_pending_banners(), public.admin_review_banner(uuid, text, text) from public;
grant execute on function public.admin_banners(text), public.admin_pending_banners(), public.admin_review_banner(uuid, text, text) to authenticated;
