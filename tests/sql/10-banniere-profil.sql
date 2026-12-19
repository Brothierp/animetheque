\echo '--- bannière de profil'
-- Alice : propriétaire de la bannière ; Emma : son amie ; Hugo : sans lien avec Alice
\set X 'aaaaaaaa-0000-0000-0000-000000000001'
\set Y 'eeeeeeee-0000-0000-0000-000000000005'
\set E 'abababab-0000-0000-0000-000000000008'
update public.profiles set public_profile = false where user_id = :'X';
-- image d'un animé
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :'X', true);
update public.profiles set banner = 'a:154587' where user_id = :'X';
select 'Alice voit sa bannière : ' || banner from public.profile_banners(array[:'X'::uuid]); commit;
-- format invalide, fan art d'un autre membre : refusés
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :'X', true);
update public.profiles set banner = 'https://exemple.com/image.png' where user_id = :'X'; rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :'X', true);
update public.profiles set banner = 'f:' || (select id from public.fanarts where user_id <> :'X' and status = 'approved' limit 1) where user_id = :'X'; rollback;
-- son propre fan art publié : accepté, avec le chemin de l'image
set session_replication_role = replica;   -- préparation : fan art déjà validé, sans passer par la modération
insert into public.fanarts (id, user_id, path, width, height, title, status) values ('88888888-0000-0000-0000-000000000001', :'X', :'X' || '/88888888-0000-0000-0000-000000000001.webp', 800, 600, 'Ma bannière', 'approved');
set session_replication_role = origin;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :'X', true);
update public.profiles set banner = 'f:88888888-0000-0000-0000-000000000001' where user_id = :'X';
select 'fan art en bannière : ' || (fanart_path is not null) from public.profile_banners(array[:'X'::uuid]); commit;
-- visible par une amie (Emma), pas par une personne sans lien (Hugo), sauf profil public
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :'Y', true);
select 'vue par Emma (amie) : ' || count(*) from public.profile_banners(array[:'X'::uuid]); rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :'E', true);
select 'vue par Hugo (sans lien) : ' || count(*) from public.profile_banners(array[:'X'::uuid]); rollback;
update public.profiles set public_profile = true where user_id = :'X';
begin; set local role anon; select 'vue sur le profil public : ' || count(*) from public.profile_banners(array[:'X'::uuid]); rollback;
-- fan art retiré de la galerie : plus d'image
set session_replication_role = replica;
update public.fanarts set status = 'rejected' where id = '88888888-0000-0000-0000-000000000001';
set session_replication_role = origin;
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :'X', true);
select 'fan art retiré : chemin=' || coalesce(fanart_path, 'aucun') from public.profile_banners(array[:'X'::uuid]); rollback;
begin; set local role anon; select 'bannière du profil public « alice » : ' || banner from public.public_profile_banner('alice'); rollback;
