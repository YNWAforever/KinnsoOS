-- Publish the legacy scan review. Manual profile commands have no trusted
-- platform source and keep their existing five-field input contract.
create or replace function public.publish_reviewed_creator_dna(
  p_creator_id uuid, p_request_id uuid, p_final jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := kinnso_internal.actor();
  account_status text;
  scanned_platforms jsonb;
  signal jsonb;
  followers numeric;
  audience jsonb := p_final->'audience';
  audience_key text;
  digest text;
  prior_digest text;
  result jsonb;
begin
  if p_creator_id is distinct from actor then raise exception 'forbidden'; end if;
  if p_request_id is null then raise exception 'invalid_request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text || p_request_id::text, 0));
  select c.status into account_status from public.creators c where c.id = actor for update;
  if not found or account_status not in ('onboarding', 'active') then raise exception 'forbidden'; end if;

  if jsonb_typeof(p_final) is distinct from 'object' or octet_length(p_final::text) > 16384 then
    raise exception 'invalid_profile';
  end if;
  perform kinnso_internal.creator_profile_valid(p_final - 'audience' - 'platforms');
  perform kinnso_internal.keys(audience, array['top_geos', 'top_locales']);
  foreach audience_key in array array['top_geos', 'top_locales'] loop
    if audience ? audience_key then
      if jsonb_typeof(audience->audience_key) <> 'array' then raise exception 'invalid_audience'; end if;
      if jsonb_array_length(audience->audience_key) > 20 or exists (
        select 1 from jsonb_array_elements(audience->audience_key) as a(item)
        where jsonb_typeof(item) <> 'string' or length(item #>> '{}') not between 1 and 120
      ) then raise exception 'invalid_audience'; end if;
    end if;
  end loop;

  digest := kinnso_internal.request_digest(jsonb_build_object('action', 'publishReviewedDna', 'final', p_final)::text);
  select r.digest into prior_digest from kinnso_internal.creator_requests r
    where r.actor_id = actor and r.request_id = p_request_id;
  if found then
    if prior_digest <> digest then raise exception 'idempotency_conflict'; end if;
  else
    -- Only the scan worker supplies platform evidence. Bind the reviewed signals
    -- to that same creator's locked draft, including every optional metric.
    select d.ai_draft->'platforms' into scanned_platforms
      from public.creator_dna d where d.creator_id = actor for update;
    if not found or jsonb_typeof(scanned_platforms) is distinct from 'array' then
      raise exception 'scan_required';
    end if;
    if p_final->'platforms' is distinct from scanned_platforms then raise exception 'scan_changed'; end if;
    for signal in select value from jsonb_array_elements(scanned_platforms) loop
      perform kinnso_internal.keys(signal, array['platform', 'verified', 'followers', 'avg_engagement', 'post_cadence']);
      if signal->'verified' is distinct from 'false'::jsonb
         or coalesce(signal->>'platform', '') not in ('instagram', 'youtube', 'threads')
         or (signal ? 'followers' and jsonb_typeof(signal->'followers') <> 'number')
         or (signal ? 'avg_engagement' and jsonb_typeof(signal->'avg_engagement') <> 'number')
         or (signal ? 'post_cadence' and jsonb_typeof(signal->'post_cadence') <> 'string') then
        raise exception 'invalid_scan_platform';
      end if;
      followers := (signal->>'followers')::numeric;
      if followers < 0 or followers <> trunc(followers) or (signal->>'avg_engagement')::numeric < 0 then
        raise exception 'invalid_scan_platform';
      end if;
    end loop;

    update public.creator_dna set final = p_final, status = 'published' where creator_id = actor;
    if account_status = 'onboarding' then
      update public.creators set status = 'active' where id = actor;
    end if;
  end if;

  -- Read both outcomes after all triggers, including on a retry. A missing or
  -- suppressed write fails the entire transaction and cannot produce a receipt.
  select jsonb_build_object('creatorId', c.id, 'creatorStatus', c.status, 'dnaStatus', d.status, 'final', d.final)
    into result from public.creators c join public.creator_dna d on d.creator_id = c.id
    where c.id = actor and c.status = 'active' and d.status = 'published' and d.final = p_final
    for share of d;
  if not found then raise exception 'publication_unconfirmed'; end if;
  if prior_digest is null then
    -- The digest identifies the command. Replays read the locked profile rows.
    insert into kinnso_internal.creator_requests (actor_id, request_id, digest, result)
      values (actor, p_request_id, digest, '{}'::jsonb);
  end if;
  return result;
end;
$$;

revoke all on function public.publish_reviewed_creator_dna(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.publish_reviewed_creator_dna(uuid, uuid, jsonb) to authenticated;
