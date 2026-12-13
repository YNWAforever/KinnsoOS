-- Only the server may supply bytes, after decoding and re-encoding with sharp.
create table public.newsroom_photos (
  id uuid primary key default gen_random_uuid(),
  filename text not null check (char_length(filename) between 5 and 160
    and filename ~ '[.]jpg$' and filename !~ '[[:cntrl:]/\\]'),
  credit text not null check (char_length(credit) between 1 and 200),
  source text not null check (char_length(source) between 1 and 500),
  license text not null check (char_length(license) between 1 and 200),
  width integer not null check (width between 1 and 2400),
  height integer not null check (height between 1 and 2400),
  updated_at timestamptz not null default clock_timestamp(),
  retired boolean not null default false,
  payload bytea not null check (octet_length(payload) between 32 and 1000000
    and substring(payload from 1 for 3) = decode('ffd8ff','hex')
    and substring(payload from octet_length(payload)-1) = decode('ffd9','hex')),
  check (source !~* '^([a-z][a-z0-9+.-]*:|[/\\])'
    or (source ~* '^https://[^/@\\?#]+([/?#].*)?$' and source !~ '[[:space:]\\]')),
  check (credit ~ '[^[:space:]]' and source ~ '[^[:space:]]' and license ~ '[^[:space:]]'
    and (credit || source || license) !~ '[[:cntrl:]]')
);
alter table public.newsroom_photos enable row level security;
revoke all on public.newsroom_photos from public, anon, authenticated, service_role;
create index newsroom_photos_recent on public.newsroom_photos (updated_at desc, id) where not retired;

-- Explicit projection avoids detoasting or serializing payload for the library.
create function kinnso_internal.newsroom_photo_info(p public.newsroom_photos)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',p.id,'filename',p.filename,'credit',p.credit,
    'source',p.source,'license',p.license,'width',p.width,'height',p.height,
    'updatedAt',p.updated_at,'retired',p.retired)
$$;
revoke all on function kinnso_internal.newsroom_photo_info(public.newsroom_photos)
  from public, anon, authenticated, service_role;

-- The workflow migration provisions the newsroom flag. Fail closed until enabled.
create function kinnso_internal.newsroom_photo_member(p_actor uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid;
begin
  select m.id into member_id from public.kinnso_ops_members m join auth.users u on u.id=m.user_id
    where m.user_id=p_actor and m.status='active' and u.deleted_at is null
      and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until <= clock_timestamp()) for share of m,u;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform from kinnso_internal.runtime_flags where flag='newsroom' and enabled for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  return member_id;
end $$;
revoke all on function kinnso_internal.newsroom_photo_member(uuid)
  from public, anon, authenticated, service_role;

create function public.newsroom_photo_upload(p_actor uuid, p_session uuid, p_input jsonb, p_jpeg text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid;
  result public.newsroom_photos;
begin
  member_id := kinnso_internal.newsroom_photo_member(p_actor);
  perform from auth.sessions s where s.id = p_session and s.user_id = p_actor
    and (s.not_after is null or s.not_after > clock_timestamp());
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_input->'confirmed' is distinct from 'true'::jsonb
    or jsonb_typeof(p_input->'credit') is distinct from 'string'
    or jsonb_typeof(p_input->'source') is distinct from 'string'
    or jsonb_typeof(p_input->'license') is distinct from 'string'
    or p_jpeg is null or octet_length(p_jpeg) > 1333336 then
    raise exception 'invalid_photo';
  end if;
  insert into public.newsroom_photos(filename,credit,source,license,width,height,payload)
    values (p_input->>'filename',btrim(p_input->>'credit'),btrim(p_input->>'source'),
      btrim(p_input->>'license'),(p_input->>'width')::int,(p_input->>'height')::int,
      decode(p_jpeg,'base64')) returning * into result;
  insert into public.ops_audit_log(actor_ops_member_id,entity_type,entity_id,action,metadata)
    values (member_id,'newsroom_photo',result.id,'photo.upload',
      jsonb_build_object('confirmed',true,'license',result.license,'credit',result.credit,'source',result.source));
  return kinnso_internal.newsroom_photo_info(result);
end $$;

-- Workflow ships later. Missing or indeterminate visibility must never authorize
-- either a public read or a destructive change.
create function kinnso_internal.newsroom_photo_visibility(p_id uuid)
returns boolean language plpgsql stable set search_path = '' as $$
declare
  live boolean;
begin
  if to_regprocedure('public.newsroom_photo_live(uuid)') is null then return null; end if;
  execute 'select public.newsroom_photo_live($1)' into live using p_id;
  return live;
end $$;
revoke all on function kinnso_internal.newsroom_photo_visibility(uuid)
  from public, anon, authenticated, service_role;

create function public.newsroom_photo_public(p_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select replace(encode(p.payload,'base64'),chr(10),'')
  from public.newsroom_photos p where p.id = p_id and not p.retired
    and kinnso_internal.newsroom_photo_visibility(p_id) is true
$$;

create function public.newsroom_photo_ops(p_action text, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  photo_id uuid;
  result public.newsroom_photos;
  live boolean;
begin
  perform kinnso_internal.newsroom_photo_member(kinnso_internal.actor());
  if p_action = 'list' then
    return (select coalesce(jsonb_agg(kinnso_internal.newsroom_photo_info(p)
      order by p.updated_at desc, p.id),'[]'::jsonb)
      from public.newsroom_photos p where not p.retired);
  end if;
  photo_id := (p_input->>'id')::uuid;
  if p_action = 'get' then
    return (select kinnso_internal.newsroom_photo_info(p)
      from public.newsroom_photos p where p.id = photo_id);
  end if;
  if p_action = 'preview' then
    return (select to_jsonb(replace(encode(p.payload,'base64'),chr(10),''))
      from public.newsroom_photos p where p.id = photo_id and not p.retired);
  end if;
  if p_action is null or p_action not in ('edit','retire') then raise exception 'invalid_action'; end if;

  -- Publication locks the same non-retired row FOR SHARE (or stronger).
  -- Check visibility in a fresh statement after acquiring the write lock.
  perform 1 from public.newsroom_photos where id = photo_id and not retired for update;
  if not found then raise exception 'photo_not_found'; end if;
  live := kinnso_internal.newsroom_photo_visibility(photo_id);
  if live is null then raise exception 'photo_visibility_unavailable'; end if;
  if live then raise exception 'photo_in_use'; end if;

  if p_action = 'edit' then
    if p_input->'confirmed' is distinct from 'true'::jsonb
      or jsonb_typeof(p_input->'credit') is distinct from 'string'
      or jsonb_typeof(p_input->'source') is distinct from 'string'
      or jsonb_typeof(p_input->'license') is distinct from 'string' then raise exception 'invalid_photo'; end if;
    update public.newsroom_photos set credit = btrim(p_input->>'credit'),
      source = btrim(p_input->>'source'),license = btrim(p_input->>'license'),updated_at = clock_timestamp()
      where id = photo_id returning * into result;
  else
    update public.newsroom_photos set retired = true, updated_at = clock_timestamp()
      where id = photo_id returning * into result;
  end if;
  perform public.ops_audit_log_append('newsroom_photo',photo_id,'photo.' || p_action,null,
    case when p_action = 'edit' then jsonb_build_object('confirmed',true,'license',result.license,
      'credit',result.credit,'source',result.source) else '{}'::jsonb end);
  return kinnso_internal.newsroom_photo_info(result);
end $$;

revoke all on function public.newsroom_photo_upload(uuid,uuid,jsonb,text),
  public.newsroom_photo_public(uuid), public.newsroom_photo_ops(text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.newsroom_photo_upload(uuid,uuid,jsonb,text),
  public.newsroom_photo_public(uuid) to service_role;
grant execute on function public.newsroom_photo_ops(text,jsonb) to authenticated;
