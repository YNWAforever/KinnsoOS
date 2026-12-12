-- C7: creator avatar uploads.
--
-- Avatars are public objects in a dedicated bucket. The database stores only the
-- object path, never a caller-supplied URL, so the public projection cannot be
-- pointed at an arbitrary third-party host. The upload route normalizes to a
-- 512px WebP before the path is recorded.

alter table public.creators add column if not exists avatar_path text;

alter table public.creators
  add constraint creators_avatar_path_check
  check (avatar_path is null or avatar_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kinnso-creator-avatars', 'kinnso-creator-avatars', true, 4194304,
  array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists kinnso_creator_avatar_public_read on storage.objects;
create policy kinnso_creator_avatar_public_read on storage.objects
  for select using (bucket_id = 'kinnso-creator-avatars');

drop policy if exists kinnso_creator_avatar_insert on storage.objects;
create policy kinnso_creator_avatar_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'kinnso-creator-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists kinnso_creator_avatar_update on storage.objects;
create policy kinnso_creator_avatar_update on storage.objects
  for update to authenticated
  using (bucket_id = 'kinnso-creator-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'kinnso-creator-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists kinnso_creator_avatar_delete on storage.objects;
create policy kinnso_creator_avatar_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'kinnso-creator-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create function public.set_kinnso_creator_avatar(p_request_id uuid, p_avatar_path text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := kinnso_internal.actor();
  c public.creators;
  prior kinnso_internal.creator_requests;
  digest text;
  result jsonb;
  v_prev text;
  v_path text := nullif(btrim(coalesce(p_avatar_path, '')), '');
begin
  if p_request_id is null then raise exception 'invalid_request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text || p_request_id::text, 0));
  select * into c from public.creators where id = actor for update;
  if not found or c.status not in ('onboarding', 'active') then raise exception 'forbidden'; end if;
  if v_path is not null and v_path !~ ('^' || actor::text || '/[0-9a-f-]{36}\.webp$') then
    raise exception 'invalid_avatar';
  end if;
  digest := kinnso_internal.request_digest(jsonb_build_object(
    'action', 'setAvatar', 'path', v_path)::text);
  select * into prior from kinnso_internal.creator_requests
    where actor_id = actor and request_id = p_request_id;
  if found then
    if prior.digest <> digest then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  v_prev := c.avatar_path;
  update public.creators set avatar_path = v_path, updated_at = now() where id = actor;
  result := jsonb_build_object('avatarPath', v_path, 'previousPath', v_prev);
  insert into kinnso_internal.creator_requests values (actor, p_request_id, digest, result, now());
  return result;
end $$;

revoke all on function public.set_kinnso_creator_avatar(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_kinnso_creator_avatar(uuid, text) to authenticated;
