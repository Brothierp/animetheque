-- Bannière de profil : position de l'image (partie visible), choisie en faisant glisser l'image.
-- À exécuter après 20261219010000_banner_upload.sql. Peut être relancé sans risque.
-- banner_pos = « x y » en pourcentage (0 à 100), comme object-position en CSS ; vide = centré.

alter table public.profiles add column if not exists banner_pos text;
alter table public.profiles drop constraint if exists profiles_banner_pos_check;
alter table public.profiles add constraint profiles_banner_pos_check check (banner_pos ~ '^(100|[0-9]{1,2}) (100|[0-9]{1,2})$');
grant update (banner_pos) on public.profiles to authenticated;

-- Nouvelle image envoyée : position remise au centre.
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
  update public.profiles set banner = 'u', banner_pos = null where user_id = me;
end $$;

-- Bannières visibles, avec la position.
drop function if exists public.public_profile_banner(text);
drop function if exists public.profile_banners(uuid[]);
create function public.profile_banners(ids uuid[])
returns table (user_id uuid, banner text, fanart_path text, upload_path text, upload_status text, banner_pos text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.banner,
         case when p.banner like 'f:%' then (select f.path from public.fanarts f where f.id = substr(p.banner, 3)::uuid and f.status = 'approved' and not coalesce(f.adult, false)) end,
         case when p.banner = 'u' then (select b.path from public.banner_uploads b where b.user_id = p.user_id and (b.status = 'approved' or p.user_id = (select auth.uid()))) end,
         case when p.banner = 'u' and p.user_id = (select auth.uid()) then (select b.status from public.banner_uploads b where b.user_id = p.user_id) end,
         p.banner_pos
  from public.profiles p
  where p.user_id = any(ids) and p.banner is not null
    and (p.user_id = (select auth.uid())
         or ((select auth.uid()) is not null and public.is_friend((select auth.uid()), p.user_id))
         or (p.public_profile and public.is_adult_user(p.user_id)))
    and ((select auth.uid()) is null or not public.is_blocked((select auth.uid()), p.user_id))
$$;
create function public.public_profile_banner(name text)
returns table (banner text, fanart_path text, upload_path text, banner_pos text)
language sql stable security definer set search_path = '' as $$
  select b.banner, b.fanart_path, b.upload_path, b.banner_pos
  from public.profiles p, public.profile_banners(array[p.user_id]) b
  where lower(p.username) = lower(btrim(name)) and p.public_profile and public.is_adult_user(p.user_id)
$$;
revoke all on function public.profile_banners(uuid[]), public.public_profile_banner(text) from public;
grant execute on function public.profile_banners(uuid[]), public.public_profile_banner(text) to anon, authenticated;
