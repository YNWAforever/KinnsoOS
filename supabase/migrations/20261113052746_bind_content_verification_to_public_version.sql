-- Verification follows exactly the version returned by kinnso_guide(): latest
-- non-withdrawn structured version of a published guide. No version means no
-- attestation can verify it. Draft edits and future pre-attestations do not
-- change the public version. History, author RPCs, data and grants stay intact.
-- Internal INVOKER helper is composed only inside existing authorized RPCs.
create or replace function kinnso_internal.public_guide_version(p_guide_id uuid)
returns integer language sql stable security invoker set search_path = '' as $$
  -- Choose the same newest active version first; rights failure must not fall
  -- back to an older visible version, since the public reader does not do so.
  select live.version from (
    select max(v.version) as version from public.guide_versions v
    where v.guide_id = p_guide_id and v.withdrawn_at is null
      and exists (select 1 from public.guides g where g.id = v.guide_id and g.status = 'published')
  ) live
  where kinnso_internal.discovery_guide_visible(p_guide_id)
    and kinnso_internal.discovery_target_visible('guide_version',p_guide_id,live.version);
$$;
revoke all on function kinnso_internal.public_guide_version(uuid) from public, anon, authenticated, service_role;

create or replace function kinnso_internal.guide_honesty_payload(p_guide_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'id', g.id,
    'status', case
      when g.synthetic then 'synthetic'
      when a.attested_at is not null
        and jsonb_array_length(g.source_refs) > 0
        and g.place_verified_at is not null then 'verified'
      when a.attested_at is not null then 'attested'
      else 'unverified' end,
    'synthetic', g.synthetic,
    -- Only the current public version's attestation supports its status.
    -- The guide column remains the fallback declaration, not verification.
    'rightsBasis', coalesce(a.rights_basis, g.rights_basis),
    'sourceCount', jsonb_array_length(g.source_refs),
    'placeVerifiedAt', g.place_verified_at,
    'attestedAt', a.attested_at,
    'latestAttestedVersion', a.version)
  from public.guides g
  left join lateral (
    select x.attested_at, x.version, x.rights_basis
    from kinnso_internal.guide_version_attestations x
    where x.guide_id = g.id
      and x.version = kinnso_internal.public_guide_version(g.id)
    order by x.attested_at desc, x.version desc
    limit 1) a on true
  where g.id = p_guide_id;
$$;

create or replace function public.kinnso_content_readiness() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not public.is_active_ops() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  with published as (
    select g.id, g.synthetic, g.place_verified_at,
      jsonb_array_length(g.source_refs) as source_count,
      a.attested_at
    from public.guides g
    left join lateral (
      select x.attested_at
      from kinnso_internal.guide_version_attestations x
      where x.guide_id = g.id
      and x.version = kinnso_internal.public_guide_version(g.id)
      order by x.attested_at desc, x.version desc
      limit 1) a on true
    where g.status = 'published'
  ), classified as (
    select *,
      case
        when synthetic then 'synthetic'
        when attested_at is not null and source_count > 0 and place_verified_at is not null
          then 'verified'
        when attested_at is not null then 'attested'
        else 'unverified' end as status
    from published
  )
  select jsonb_build_object(
    'published', (select count(*) from classified),
    'synthetic', (select count(*) from classified where status = 'synthetic'),
    'unverified', (select count(*) from classified where status = 'unverified'),
    'attested', (select count(*) from classified where status = 'attested'),
    'verified', (select count(*) from classified where status = 'verified'),
    'withSources', (select count(*) from classified where source_count > 0),
    'withPlaceVerification', (select count(*) from classified where place_verified_at is not null),
    'attestedVersions', (
      select count(*) from kinnso_internal.guide_version_attestations a
      join public.guides g on g.id = a.guide_id
      where g.status = 'published'),
    'articleRows', null,
    'fixtureArticles', null)
  into v_result;
  return v_result;
end $$;

create or replace function public.kinnso_ops_launch_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_published integer; v_synthetic integer; v_unverified integer; v_verified integer;
  v_signoffs jsonb;
begin
  if not public.is_active_ops() then raise exception 'forbidden' using errcode = '42501'; end if;

  select count(*) filter (where status = 'published'),
         count(*) filter (where status = 'published' and synthetic),
         count(*) filter (where status = 'published' and not synthetic and not exists (
           select 1 from kinnso_internal.guide_version_attestations a where a.guide_id = g.id
              and a.version = kinnso_internal.public_guide_version(g.id))),
         count(*) filter (where status = 'published' and not synthetic and exists (
           select 1 from kinnso_internal.guide_version_attestations a where a.guide_id = g.id
              and a.version = kinnso_internal.public_guide_version(g.id))
           and jsonb_array_length(g.source_refs) > 0 and g.place_verified_at is not null)
    into v_published, v_synthetic, v_unverified, v_verified
    from public.guides g;

  select coalesce(jsonb_object_agg(gate, latest), '{}'::jsonb) into v_signoffs
    from (
      select distinct on (gate) gate, jsonb_build_object(
        'gate', gate, 'status', status, 'note', note,
        'actorId', actor_id, 'signedAt', created_at,
        'expiresAt', expires_at,
        'stale', status = 'waived' and (expires_at is null or expires_at < now())
      ) as latest
      from kinnso_internal.launch_signoffs
      order by gate, created_at desc
    ) rows;

  return jsonb_build_object(
    'content', jsonb_build_object(
      'published', v_published, 'synthetic', v_synthetic,
      'unverified', v_unverified, 'verified', v_verified,
      'ready', v_published > 0 and v_verified > 0 and v_unverified = 0 and v_synthetic = 0),
    'signoffs', v_signoffs);
end $$;

create or replace function public.kinnso_public_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_published integer;
  v_synthetic integer;
  v_attested integer;
  v_verified integer;
  v_turns integer;
  v_pending integer;
  v_stale integer;
  v_oldest_hours integer;
  v_email_enabled boolean;
  v_email_pending integer;
  v_email_failed integer;
  v_email_oldest_hours integer;
begin
  select count(*) filter (where status = 'published'),
         count(*) filter (where status = 'published' and synthetic),
         count(*) filter (where status = 'published' and not synthetic and exists (
           select 1 from kinnso_internal.guide_version_attestations a where a.guide_id = g.id
              and a.version = kinnso_internal.public_guide_version(g.id))),
         count(*) filter (where status = 'published' and not synthetic and exists (
           select 1 from kinnso_internal.guide_version_attestations a where a.guide_id = g.id
              and a.version = kinnso_internal.public_guide_version(g.id))
           and jsonb_array_length(g.source_refs) > 0 and g.place_verified_at is not null)
    into v_published, v_synthetic, v_attested, v_verified
    from public.guides g;

  select coalesce(sum(used), 0)::integer into v_turns
    from kinnso_internal.chat_turn_budget
   where window_start = date_trunc('hour', now());

  select count(*) filter (where status = 'requested'),
         count(*) filter (where status = 'requested' and created_at < now() - interval '72 hours')
    into v_pending, v_stale
    from public.booking_requests;

  select coalesce(floor(extract(epoch from now() - min(created_at)) / 3600), 0)::integer
    into v_oldest_hours
    from public.booking_requests
   where status = 'requested';

  v_email_enabled := kinnso_internal.email_outbox_enabled();
  select count(*) filter (where status = 'pending'),
         count(*) filter (where status = 'failed')
    into v_email_pending, v_email_failed
    from public.email_outbox;
  select coalesce(floor(extract(epoch from now() - min(created_at)) / 3600), 0)::integer
    into v_email_oldest_hours
    from public.email_outbox
   where status = 'pending';

  return jsonb_build_object(
    'snapshotAt', now(),
    'publishedGuides', v_published,
    'syntheticGuides', v_synthetic,
    'attestedGuides', v_attested,
    'verifiedGuides', v_verified,
    'chatTurnsUsedThisHour', v_turns,
    'pendingBookingRequests', v_pending,
    'stalePendingBookingRequests', v_stale,
    'oldestPendingBookingHours', v_oldest_hours,
    'emailOutboxEnabled', v_email_enabled,
    'emailOutboxPending', v_email_pending,
    'emailOutboxFailed', v_email_failed,
    'emailOutboxOldestPendingHours', v_email_oldest_hours);
end $$;

create or replace function public.kinnso_creator_guide_performance()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_actor uuid := kinnso_internal.actor();
  v_items jsonb;
begin
  if v_actor is null then raise exception 'actor_required' using errcode = '42501'; end if;
  if not exists (select 1 from public.creators where id = v_actor and status = 'active') then
    raise exception 'creator_required' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', g.id,
      'title', g.title,
      'status', g.status,
      'synthetic', g.synthetic,
      'verified', (g.status = 'published' and not g.synthetic
        and exists (select 1 from kinnso_internal.guide_version_attestations a where a.guide_id = g.id
              and a.version = kinnso_internal.public_guide_version(g.id))
        and jsonb_array_length(g.source_refs) > 0
        and g.place_verified_at is not null),
      'saves', (select count(*) from public.guide_saves s where s.guide_id = g.id),
      'saves30d', (select count(*) from public.guide_saves s where s.guide_id = g.id and s.created_at > now() - interval '30 days'),
      'contributions', (select count(*) from public.creator_contribution_events e where e.source_id = g.id and e.creator_id = v_actor),
      'points', coalesce((select sum(e.points) from public.creator_contribution_events e where e.source_id = g.id and e.creator_id = v_actor), 0)
    ) order by g.updated_at desc), '[]'::jsonb)
    into v_items
    from public.guides g
   where g.creator_id = v_actor;

  return jsonb_build_object(
    'generatedAt', now(),
    'guides', v_items,
    'totals', jsonb_build_object(
      'guides', jsonb_array_length(v_items),
      'verified', (select count(*) from jsonb_array_elements(v_items) item where (item->>'verified')::boolean),
      'saves', (select coalesce(sum((item->>'saves')::integer), 0) from jsonb_array_elements(v_items) item),
      'contributions', (select coalesce(sum((item->>'contributions')::integer), 0) from jsonb_array_elements(v_items) item),
      'points', (select coalesce(sum((item->>'points')::integer), 0) from jsonb_array_elements(v_items) item)),
    'notes', jsonb_build_array(
      'Counts are aggregates for your own guides only; no traveller identities are exposed.',
      'Saves come from guide bookmarks; contributions are your creator events. Traveller analytics is not yet populated, so view metrics are not reported here rather than shown as zero.',
      'Small numbers are not statistically meaningful; read them as activity, not performance.'));
end $$;

create or replace function public.search_kinnso_catalog(
  p_query text default '',
  p_city text default '',
  p_limit integer default 13,
  p_offset integer default 0
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  q text := btrim(coalesce(p_query, ''));
  c text := btrim(coalesce(p_city, ''));
  lim integer := least(greatest(coalesce(p_limit, 13), 1), 25);
  off integer := greatest(coalesce(p_offset, 0), 0);
  tokens text[];
begin
  select coalesce(array_agg(left(token, 40) order by token), '{}')
    into tokens
    from (
      select distinct regexp_replace(lower(t), '[%_\\]', '', 'g') as token
        from regexp_split_to_table(q, '[^[:alnum:]]+') as t
       where char_length(t) >= 2
         and t not in (
           'the','and','for','with','which','what','who','that','this','guide','guides','covers','cover',
           'about','good','best','near','from','have','can','you','your','find','show','are','was','were',
           'will','would','should','could','does','did','but','not','any','all','out','our','their','there',
           'here','trip','travel','traveller','traveler','help','need','want','looking','look','tell','give',
           'some','why','how','when','where','it','its','be','been','if','of','on','at','by','or','as','to',
           'in','is','an','a'
         )
       limit 5
    ) words;

  return coalesce((
    select jsonb_agg(item order by score desc, published_at desc nulls last, id)
    from (
      select g.score, g.published_at, g.id,
             jsonb_build_object(
               'id', g.id, 'slug', g.slug, 'title', g.title, 'city', g.city,
               'summary', left(g.summary, 2000), 'cover_url', g.cover_url,
               'creator_handle', g.creator_handle, 'creator_name', g.creator_name,
               'published_at', g.published_at) as item
      from (
        select base.*, (
          coalesce((select sum(
              (case when base.title ilike '%' || token || '%' then 15 else 0 end) +
              (case when base.city ilike '%' || token || '%' then 8 else 0 end) +
              (case when base.summary ilike '%' || token || '%' then 5 else 0 end) +
              (case when base.creator_name ilike '%' || token || '%' then 3 else 0 end)
            ) from unnest(tokens) token), 0)
          + case when base.status = 'published' and not base.synthetic
                  and exists (select 1 from kinnso_internal.guide_version_attestations a where a.guide_id = base.id
              and a.version = kinnso_internal.public_guide_version(base.id))
                  and jsonb_array_length(base.source_refs) > 0
                  and base.place_verified_at is not null then 5 else 0 end
          + least((select count(*) from public.guide_saves s where s.guide_id = base.id), 20) * 0.5
        ) as score
        from public.guides base
        where base.status = 'published'
          and (c = '' or lower(base.city) = lower(c))
          and (cardinality(tokens) = 0 or exists (
            select 1 from unnest(tokens) token
             where base.title ilike '%' || token || '%'
                or base.summary ilike '%' || token || '%'
                or base.city ilike '%' || token || '%'
                or base.creator_name ilike '%' || token || '%'))
      ) g
      order by g.score desc, g.published_at desc nulls last, g.id
      limit lim offset off
    ) rows
  ), '[]'::jsonb);
end $$;
