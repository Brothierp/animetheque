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
