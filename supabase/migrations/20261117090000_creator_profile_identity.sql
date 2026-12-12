-- C1b: private creator identity and a completion step that does not publish.
--
-- The existing confirm RPC both activates the creator and publishes the public
-- projection. This migration separates the two decisions:
--   save    -> private display name/handle + manual profile draft
--   complete-> activate the creator without creating a public projection
--   publish -> explicitly write the reviewed profile snapshot and sync public fields
-- A published profile cannot be changed through save; publication is a separate
-- explicit action.

alter table public.creator_dna add column if not exists manual_draft jsonb;

alter table public.creator_dna
  add constraint creator_dna_manual_draft_size
  check (manual_draft is null or octet_length(manual_draft::text) <= 16384);

create function kinnso_internal.creator_profile_valid(p_profile jsonb) returns void
language plpgsql set search_path='' as $$
declare key text; item jsonb;
begin
  if p_profile is null or jsonb_typeof(p_profile) <> 'object' then raise exception 'invalid_profile'; end if;
  perform kinnso_internal.keys(p_profile,array['bio','niches','content_pillars','tone','languages']);
  foreach key in array array['bio','niches','content_pillars','tone','languages'] loop
    if not (p_profile ? key) then raise exception 'invalid_profile'; end if;
  end loop;
  if octet_length(p_profile::text) > 16384
     or jsonb_typeof(p_profile->'bio') is distinct from 'string'
     or length(p_profile->>'bio') > 4000 then raise exception 'invalid_profile'; end if;
  foreach key in array array['niches','content_pillars','tone','languages'] loop
    if jsonb_typeof(p_profile->key) is distinct from 'array'
       or jsonb_array_length(p_profile->key) > 20 then raise exception 'invalid_profile'; end if;
    for item in select value from jsonb_array_elements(p_profile->key) loop
      if jsonb_typeof(item) is distinct from 'string'
         or length(item#>>'{}') not between 1 and 120 then raise exception 'invalid_profile'; end if;
    end loop;
  end loop;
end $$;

create function kinnso_internal.creator_identity_valid(p_display_name text, p_handle text)
returns table(display_name text, handle text)
language plpgsql immutable set search_path='' as $$
declare v_name text := btrim(coalesce(p_display_name,'')); v_handle text := lower(btrim(coalesce(p_handle,'')));
begin
  if length(v_name) not between 1 and 80 or v_name ~ '[[:cntrl:]]' then raise exception 'invalid_display_name'; end if;
  if v_handle !~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$' then raise exception 'invalid_handle'; end if;
  if v_handle = any (array['admin','api','merchant','merchants','ops','studio','creator','creators','kinnso',
      'kinnso-os','support','help','about','contact','explore','sign-in','sign-up','terms','privacy','legal',
      'for-creators','for-merchants','guides','guide','articles','sessions','destinations','auth','account',
      'settings','workspace','me']) then raise exception 'reserved_handle'; end if;
  display_name := v_name; handle := v_handle; return next;
end $$;

create function public.save_kinnso_creator_profile(
  p_request_id uuid, p_display_name text, p_handle text, p_profile jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid := kinnso_internal.actor(); c public.creators; prior kinnso_internal.creator_requests;
  digest text; result jsonb; v_name text; v_handle text;
begin
  if p_request_id is null then raise exception 'invalid_request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
  select * into c from public.creators where id=actor for update;
  if not found or c.status not in ('onboarding','active') then raise exception 'forbidden'; end if;
  if c.public_profile is not null then raise exception 'profile_already_published'; end if;
  perform kinnso_internal.creator_profile_valid(p_profile);
  select display_name, handle into v_name, v_handle
    from kinnso_internal.creator_identity_valid(p_display_name,p_handle);
  digest := kinnso_internal.request_digest(jsonb_build_object(
    'action','saveProfile','displayName',v_name,'handle',v_handle,'profile',p_profile)::text);
  select * into prior from kinnso_internal.creator_requests where actor_id=actor and request_id=p_request_id;
  if found then
    if prior.digest<>digest then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  if exists(select 1 from public.creators where handle=v_handle and id<>actor) then raise exception 'handle_taken'; end if;
  begin
    update public.creators set display_name=v_name, handle=v_handle, updated_at=now() where id=actor;
  exception when unique_violation then raise exception 'handle_taken'; end;
  insert into public.creator_dna(creator_id,manual_draft) values(actor,p_profile)
  on conflict(creator_id) do update set manual_draft=excluded.manual_draft, updated_at=now();
  result := jsonb_build_object('displayName',v_name,'handle',v_handle,'profile',p_profile,'savedAt',now());
  insert into kinnso_internal.creator_requests values(actor,p_request_id,digest,result,now());
  return result;
end $$;

create function public.complete_kinnso_creator_setup(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid := kinnso_internal.actor(); c public.creators; prior kinnso_internal.creator_requests;
  digest text; result jsonb;
begin
  if p_request_id is null then raise exception 'invalid_request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
  select * into c from public.creators where id=actor for update;
  if not found or c.status not in ('onboarding','active') then raise exception 'forbidden'; end if;
  digest := kinnso_internal.request_digest(jsonb_build_object('action','completeSetup')::text);
  select * into prior from kinnso_internal.creator_requests where actor_id=actor and request_id=p_request_id;
  if found then
    if prior.digest<>digest then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  if c.status='onboarding' then
    if c.display_name is null or btrim(c.display_name)='' or c.handle is null then raise exception 'profile_incomplete'; end if;
    if not exists(select 1 from public.creator_dna where creator_id=actor and manual_draft is not null) then
      raise exception 'profile_incomplete';
    end if;
    update public.creators set status='active', updated_at=now() where id=actor and status='onboarding';
  end if;
  result := jsonb_build_object('status','active','profilePublished',c.public_profile is not null,'handle',c.handle);
  insert into kinnso_internal.creator_requests values(actor,p_request_id,digest,result,now());
  return result;
end $$;

create function public.publish_kinnso_creator_profile(
  p_request_id uuid, p_display_name text, p_handle text, p_profile jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid := kinnso_internal.actor(); c public.creators; prior kinnso_internal.creator_requests;
  digest text; result jsonb; v_name text; v_handle text; final jsonb;
begin
  if p_request_id is null then raise exception 'invalid_request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
  select * into c from public.creators where id=actor for update;
  if not found or c.status not in ('onboarding','active') then raise exception 'forbidden'; end if;
  if c.status='onboarding' then raise exception 'setup_incomplete'; end if;
  perform kinnso_internal.creator_profile_valid(p_profile);
  select display_name, handle into v_name, v_handle
    from kinnso_internal.creator_identity_valid(p_display_name,p_handle);
  digest := kinnso_internal.request_digest(jsonb_build_object(
    'action','publishProfile','displayName',v_name,'handle',v_handle,'profile',p_profile)::text);
  select * into prior from kinnso_internal.creator_requests where actor_id=actor and request_id=p_request_id;
  if found then
    if prior.digest<>digest then raise exception 'idempotency_conflict'; end if;
    return prior.result;
  end if;
  if exists(select 1 from public.creators where handle=v_handle and id<>actor) then raise exception 'handle_taken'; end if;
  begin
    update public.creators set display_name=v_name, handle=v_handle, updated_at=now() where id=actor;
  exception when unique_violation then raise exception 'handle_taken'; end;
  -- Manual input never creates AI trust signals, follower counts or verification.
  final := p_profile||jsonb_build_object('audience','{}'::jsonb,'platforms','[]'::jsonb);
  insert into public.creator_dna(creator_id,manual_draft,final,status)
  values(actor,p_profile,final,'published')
  on conflict(creator_id) do update
    set manual_draft=excluded.manual_draft, final=excluded.final, status='published', updated_at=now();
  result := jsonb_build_object('status','active','profilePublished',true,'handle',v_handle);
  insert into kinnso_internal.creator_requests values(actor,p_request_id,digest,result,now());
  return result;
end $$;

revoke all on function kinnso_internal.creator_profile_valid(jsonb) from public,anon,authenticated,service_role;
revoke all on function kinnso_internal.creator_identity_valid(text,text) from public,anon,authenticated,service_role;
revoke all on function public.save_kinnso_creator_profile(uuid,text,text,jsonb),
  public.complete_kinnso_creator_setup(uuid),
  public.publish_kinnso_creator_profile(uuid,text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.save_kinnso_creator_profile(uuid,text,text,jsonb),
  public.complete_kinnso_creator_setup(uuid),
  public.publish_kinnso_creator_profile(uuid,text,text,jsonb) to authenticated;
