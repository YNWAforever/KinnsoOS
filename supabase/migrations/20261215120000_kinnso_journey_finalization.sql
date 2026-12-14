-- Only bounded public dimensions and integer counts survive the raw ledger.
alter table kinnso_internal.journey_flow_events
  add column city_id text check (city_id ~ '^Q[1-9][0-9]{0,10}$'),
  add column destination_id uuid,
  drop constraint journey_flow_events_stage_check,
  drop constraint journey_flow_events_outcome_check,
  add check (stage in ('plan_started','planner_opened','device_trip_saved','account_trip_saved',
    'matched_guide_opened','matched_guide_bookmarked','trip_returned','booking_interest','shelf_observed')),
  add check (case when stage='shelf_observed' then outcome in ('empty','ready') else outcome='ok' end);
-- A legacy place or answer without a verified mapping is never guessed.
update kinnso_internal.journey_flow_events set city_id=content where surface='city';

-- Match the anonymous reader's structured snapshot. A summary has no version.
create function kinnso_internal.readable_trip_guide(content jsonb, version_no integer)
returns boolean language plpgsql stable set search_path='' as $$
declare d jsonb; s jsonb; field text;
begin
  if jsonb_typeof(content->'days') is distinct from 'array' or jsonb_array_length(content->'days')>100
    then return false; end if;
  for d in select value from jsonb_array_elements(content->'days') loop
    if jsonb_typeof(d->'id') is distinct from 'string' or jsonb_typeof(d->'title') is distinct from 'string'
      or jsonb_typeof(d->'offset') is distinct from 'number' or d->>'offset' !~ '^[0-9]+$'
      or jsonb_typeof(d->'stops') is distinct from 'array' or jsonb_array_length(d->'stops')>200
      then return false; end if;
    if d ? 'fieldDirections' then perform kinnso_internal.check_field_directions(content,true); end if;
    for s in select value from jsonb_array_elements(d->'stops') loop
      if jsonb_typeof(s->'id') is distinct from 'string' or jsonb_typeof(s->'title') is distinct from 'string'
        or jsonb_typeof(s->'description') is distinct from 'string' or s->'source' is distinct from 'null'::jsonb
        or coalesce(jsonb_typeof(s->'placeId'),'') not in ('string','null')
        or jsonb_typeof(s->'position') is distinct from 'number' or s->>'position' !~ '^[0-9]+$'
        then return false; end if;
      foreach field in array array['startMinuteOfDay','durationMinutes'] loop
        if s->field is distinct from 'null'::jsonb and
          (jsonb_typeof(s->field) is distinct from 'number' or s->>field !~ '^[0-9]+$')
          then return false; end if;
      end loop;
      if s ?| array['walkStopId','walkOriginVersion'] and (
        coalesce(s->>'walkStopId','') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        or jsonb_typeof(s->'walkOriginVersion') is distinct from 'number'
        or s->>'walkOriginVersion' !~ '^[0-9]+$'
        or (s->>'walkOriginVersion')::integer not between 1 and version_no)
        then return false; end if;
    end loop;
  end loop;
  return true;
exception when others then return false;
end $$;
revoke all on function kinnso_internal.readable_trip_guide(jsonb,integer) from public,anon,authenticated,service_role;

-- Both PostgREST matching and guide-stage attribution call this same predicate.
-- Reload by id so a caller cannot supply a fabricated composite.
create or replace function public.trip_match_visible(public.guides)
returns boolean language sql stable strict security definer set search_path='' as $$
  select exists (
    select from public.guides g join public.creators c on c.id=g.creator_id
    where g.id=($1).id and g.status='published' and g.published_at<=statement_timestamp()
      and c.status='active' and c.public_profile is not null and g.synthetic is false
      and g.id not in ('9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a','b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d6e','7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e','3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f','4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f80')
      and lower(g.creator_handle) not in ('pilot-centralmidlevels','pilot-dadaocheng','pilot-marinabay','pilot-zhhk','pilot-zhtw')
      and g.creator_handle ~ '^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$'
      and length(btrim(g.title))>0 and length(g.title)<=500
      and length(btrim(g.city))>0 and length(g.city)<=500
      and length(g.summary)<=50000 and g.saves_count>=0
      and concat_ws(' ',g.city,g.title,g.summary) !~* '\msynthetic (network demo|pilot) route\M|合成示範|合成示范'
      and kinnso_internal.discovery_guide_visible(g.id)
      and coalesce((
        select v.withdrawn_at is null and v.published_at<=statement_timestamp()
          and kinnso_internal.discovery_target_visible('guide_version',g.id,v.version)
          and kinnso_internal.readable_trip_guide(v.content,v.version)
        from public.guide_versions v where v.guide_id=g.id order by v.version desc limit 1
      ),true)
  );
$$;

drop function public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid);
create function public.record_kinnso_journey_flow(
  p_flow_id uuid, p_stage text, p_source text, p_surface text, p_locale text, p_content text,
  p_subject_id uuid default null, p_guide_id uuid default null, p_city_id text default null, p_outcome text default 'ok'
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  flow_key text := kinnso_internal.request_digest(p_flow_id::text);
  subject_key text := kinnso_internal.request_digest(coalesce(p_subject_id::text,''));
  initial kinnso_internal.journey_flow_events%rowtype;
  city_key text := coalesce(p_city_id,case when p_surface='city' then p_content end);
  destination uuid;
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
  if p_flow_id is null or p_flow_id::text !~ uuid_pattern or p_stage is null
    or p_subject_id::text !~ uuid_pattern or p_subject_id=p_flow_id
    or (p_subject_id is null) <> (p_stage in ('plan_started','planner_opened'))
    or (p_guide_id is not null) <> (p_stage in ('matched_guide_opened','matched_guide_bookmarked','booking_interest'))
    or p_guide_id=p_flow_id or p_guide_id::text !~ uuid_pattern
    or (p_guide_id is not null and (p_stage='booking_interest') = (p_subject_id=p_guide_id))
    or city_key is null or (p_surface='city' and city_key is distinct from p_content)
    or p_content ~ '[0-9a-f]{64}'
    or p_outcome is null or (case when p_stage='shelf_observed' then p_outcome not in ('empty','ready') else p_outcome<>'ok' end)
  then raise exception 'invalid_journey_subject' using errcode='22023'; end if;

  -- A shared lock permits unrelated flows to advance in parallel but makes
  -- finalization, deletion and the last accepted stage mutually consistent.
  perform pg_advisory_xact_lock_shared(59721,714);
  perform pg_advisory_xact_lock(hashtextextended(flow_key,0));
  select * into initial from kinnso_internal.journey_flow_events
    where flow_digest=flow_key and stage='plan_started';
  if found then
    if initial.recorded_at <= statement_timestamp()-interval '168 hours'
      or initial.source is distinct from coalesce(p_source,initial.source)
      or initial.surface is distinct from p_surface or initial.locale is distinct from p_locale
      or initial.content is distinct from p_content or initial.city_id is distinct from city_key
    then raise exception 'invalid_journey_context' using errcode='22023'; end if;
  elsif p_stage <> 'plan_started' or exists(
    select from kinnso_internal.journey_flow_events where flow_digest=flow_key
  ) then raise exception 'invalid_journey_start' using errcode='22023';
  end if;

  if exists(select from kinnso_internal.journey_flow_events
    where flow_digest=flow_key and stage=p_stage and subject_digest=subject_key
      and guide_id is not distinct from p_guide_id)
  then return jsonb_build_object('accepted',true,'replayed',true); end if;

  if p_stage in ('device_trip_saved','account_trip_saved') or p_guide_id is not null or p_stage='shelf_observed' then
    select a.destination_id into destination from public.kinnso_trip_destination_approvals a
      join public.places p on p.id=a.place_id and p.destination_id=a.destination_id
      join public.destinations d on d.id=a.destination_id and d.status='published'
      where a.city_qid=city_key and p.provider='manual' and p.provider_place_id='wikidata:'||city_key and p.status='active';
  end if;
  if p_stage in ('device_trip_saved','account_trip_saved') and not exists(
    select from kinnso_internal.journey_flow_events where flow_digest=flow_key and stage='planner_opened')
  then raise exception 'invalid_journey_save' using errcode='22023'; end if;
  if p_stage='account_trip_saved' and not exists(
    select from public.trips t where t.id=p_subject_id and t.destination_id is not distinct from destination)
  then raise exception 'invalid_journey_destination' using errcode='22023'; end if;
  if p_stage='trip_returned' and (not exists(
    select from kinnso_internal.journey_flow_events where flow_digest=flow_key
      and stage='account_trip_saved' and subject_digest=subject_key)
    or not exists(select from public.trips t where t.id=p_subject_id
      and t.created_at <= statement_timestamp()-interval '24 hours'))
  then raise exception 'invalid_journey_return' using errcode='22023'; end if;

  if (p_stage='shelf_observed' or p_guide_id is not null) and not exists(
    select from kinnso_internal.journey_flow_events e where e.flow_digest=flow_key
      and e.stage in ('device_trip_saved','account_trip_saved') and e.destination_id=destination
      and (p_stage<>'shelf_observed' or e.subject_digest=subject_key))
  then raise exception 'invalid_journey_shelf' using errcode='22023'; end if;
  if p_guide_id is not null then
    if not exists(select from public.guides g where g.id=p_guide_id
      and public.trip_match_visible(g) and public.destination_id(g)=destination)
      or (p_stage <> 'matched_guide_opened' and not exists(
        select from kinnso_internal.journey_flow_events where flow_digest=flow_key
          and stage='matched_guide_opened' and guide_id=p_guide_id))
      or (p_stage='booking_interest' and not exists(
        select from public.booking_requests b where b.id=p_subject_id and b.guide_id=p_guide_id))
    then raise exception 'invalid_journey_guide' using errcode='22023'; end if;
  end if;

  insert into kinnso_internal.journey_flow_events
    (flow_digest,stage,subject_digest,guide_id,source,surface,locale,content,city_id,destination_id,outcome)
  values (flow_key,p_stage,subject_key,p_guide_id,coalesce(p_source,initial.source),p_surface,p_locale,p_content,
    city_key,case when p_stage in ('device_trip_saved','account_trip_saved') then destination end,p_outcome)
  on conflict do nothing;
  return jsonb_build_object('accepted',true,'replayed',not found);
exception when check_violation or not_null_violation then
  raise exception 'invalid_journey_dimensions' using errcode='22023';
end $$;
revoke all on function public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid,text,text) to service_role;

create or replace function public.delete_kinnso_journey_flow(p_flow_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare flow_key text := kinnso_internal.request_digest(p_flow_id::text);
begin
  if p_flow_id is null then return false; end if;
  perform pg_advisory_xact_lock_shared(59721,714);
  perform pg_advisory_xact_lock(hashtextextended(flow_key,0));
  delete from kinnso_internal.journey_flow_events where flow_digest=flow_key;
  return true;
end $$;

-- Store separate marginal counts. No flow/subject key or event timestamp,
-- and no joinable combination of attribution dimensions, survives pruning.
create table kinnso_internal.journey_daily_counts (
  cohort boolean not null, bucket date not null, stage text not null,
  dimension text not null, label text not null, locale text not null, surface text not null,
  observations bigint not null, events bigint not null,
  primary key (cohort,bucket,stage,dimension,label,locale,surface)
);
alter table kinnso_internal.journey_daily_counts enable row level security;
revoke all on kinnso_internal.journey_daily_counts from public,anon,authenticated,service_role;

-- A flow belongs to precisely one UTC start bucket (midnight, next midnight].
-- Event buckets use [midnight, next midnight). Distinct counts are additive
-- only for cohorts. Count each deduplicated event for the 28-day view.
create function kinnso_internal.journey_counts(p_cohort boolean, p_from timestamptz, p_until timestamptz)
returns setof kinnso_internal.journey_daily_counts language sql stable set search_path='' as $$
  with observed as (
    select ((s.recorded_at-interval '1 microsecond') at time zone 'UTC')::date as bucket,
      e.flow_digest,e.stage,e.guide_id,e.outcome,s.source,s.surface,s.locale,s.content,s.city_id
    from kinnso_internal.journey_flow_events s
    join kinnso_internal.journey_flow_events e on e.flow_digest=s.flow_digest
      and e.recorded_at>=s.recorded_at and e.recorded_at<s.recorded_at+interval '168 hours'
    where p_cohort and s.stage='plan_started' and s.recorded_at>p_from and s.recorded_at<=p_until
    union all
    select (e.recorded_at at time zone 'UTC')::date,e.flow_digest,e.stage,e.guide_id,e.outcome,
      e.source,e.surface,e.locale,e.content,e.city_id
    from kinnso_internal.journey_flow_events e
    where not p_cohort and e.recorded_at>=p_from and e.recorded_at<=p_until
  )
  select p_cohort,o.bucket,o.stage,d.dimension,d.label,d.locale,d.surface,
    case when p_cohort and d.dimension<>'shelf' then count(distinct o.flow_digest) else count(*) end,
    case when d.dimension='shelf' then count(*) filter(where o.outcome='empty') else count(*) end
  from observed o cross join lateral (values
    ('total','','',''),('source',o.source,'',''),('surface',o.surface,'',''),('locale',o.locale,'',''),
    ('city',o.city_id,'',''),('content',o.content,o.locale,o.surface),('guide',o.guide_id::text,'',''),
    ('shelf',o.city_id,o.locale,'')
  ) d(dimension,label,locale,surface)
  where d.label is not null and (o.stage='shelf_observed')=(d.dimension='shelf')
    and not (d.dimension='content' and d.label ~ '[0-9a-f]{64}')
  group by o.bucket,o.stage,d.dimension,d.label,d.locale,d.surface;
$$;
revoke all on function kinnso_internal.journey_counts(boolean,timestamptz,timestamptz)
  from public,anon,authenticated,service_role;

create or replace function public.prune_kinnso_journey_flow()
returns void language plpgsql security definer set search_path='' as $$
declare cutoff constant timestamptz := statement_timestamp()-interval '168 hours';
begin
  perform pg_advisory_xact_lock(59721,714);
  -- Consume each expiring start exactly once, with all its later stages.
  -- Consume individual events only at their own expiry. A rerun sees neither
  -- input again. Partial UTC buckets are combined by addition, never replaced.
  insert into kinnso_internal.journey_daily_counts as saved
    select * from kinnso_internal.journey_counts(true,'-infinity',cutoff)
    union all select * from kinnso_internal.journey_counts(false,'-infinity',cutoff)
  on conflict (cohort,bucket,stage,dimension,label,locale,surface) do update set
    observations=saved.observations+excluded.observations,events=saved.events+excluded.events;
  delete from kinnso_internal.journey_flow_events where recorded_at<=cutoff;
end $$;

create or replace function public.get_kinnso_journey_flow_report(p_days integer, p_day date default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  actor_id constant uuid := kinnso_internal.actor();
  today constant date := (statement_timestamp() at time zone 'UTC')::date;
  report_day constant date := coalesce(p_day,today);
  complete constant boolean := p_days=7;
  from_day date;
  report_start timestamptz;
  report_end timestamptz;
  result jsonb;
begin
  if not exists (
    select from public.kinnso_ops_members m join auth.users u on u.id=m.user_id
    where m.user_id=actor_id and m.status='active' and u.deleted_at is null
      and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
  ) then raise exception 'forbidden' using errcode='42501'; end if;
  if p_days is null or p_days not in (7,28) or report_day not between date '0001-02-01' and today
  then raise exception 'invalid_journey_report_window' using errcode='22023'; end if;

  from_day := report_day-case when complete then 14 else 28 end;
  report_start := from_day::timestamp at time zone 'UTC';
  report_end := (report_day-case when complete then 7 else 0 end)::timestamp at time zone 'UTC';

  -- One snapshot covers finalized counts and unconsumed raw inputs, including
  -- the interval between UTC midnight and the next retention job.
  with totals as materialized (
    select stage,dimension,label,locale,surface,sum(observations) as n,sum(events) as events
    from (
      select * from kinnso_internal.journey_daily_counts where cohort=complete
      union all
      select * from kinnso_internal.journey_counts(complete,report_start,report_end)
    ) u where bucket>=from_day and bucket<report_day-case when complete then 7 else 0 end
    group by stage,dimension,label,locale,surface
  ), fixed_stages as (
    select * from unnest(array['plan_started','planner_opened','device_trip_saved','account_trip_saved',
      'matched_guide_opened','matched_guide_bookmarked','trip_returned','booking_interest'])
      with ordinality as stage_list(stage,position)
  ), ranked as (
    select *,dense_rank() over(partition by dimension,(surface='city')
      order by activity desc,surface,locale,label) as pos
    from (
      select *,sum(n) over(partition by dimension,surface,locale,label) as activity
      from totals where dimension='content'
    ) counts
  ), guides as (
    select label,coalesce(sum(n) filter(where stage='matched_guide_opened'),0) as opens,
      coalesce(sum(n) filter(where stage='matched_guide_bookmarked'),0) as bookmarks,
      coalesce(sum(events) filter(where stage='booking_interest'),0) as requests
    from totals where dimension='guide' group by label order by sum(events) desc,label limit 30
  ), shelves as (
    select label,locale,n,events from totals where dimension='shelf' order by n desc,label,locale
  )
  select jsonb_build_object(
    'from',from_day,'to',report_day,'cohortComplete',complete,
    'stages',(select jsonb_agg(jsonb_build_object('stage',s.stage,'flows',coalesce(t.n,0)) order by s.position)
      from fixed_stages s left join totals t on t.stage=s.stage and t.dimension='total'),
    'bookingRequests',coalesce((select events from totals where dimension='total' and stage='booking_interest'),0),
    'bySource',coalesce((select jsonb_agg(jsonb_build_object('source',label,'stage',stage,'flows',n) order by label,stage)
      from totals where dimension='source'),'[]'::jsonb),
    'bySurface',coalesce((select jsonb_agg(jsonb_build_object('surface',label,'stage',stage,'flows',n) order by label,stage)
      from totals where dimension='surface'),'[]'::jsonb),
    'byLocale',coalesce((select jsonb_agg(jsonb_build_object('locale',label,'stage',stage,'flows',n) order by label,stage)
      from totals where dimension='locale'),'[]'::jsonb),
    'byCity',coalesce((select jsonb_agg(jsonb_build_object('cityId',label,'stage',stage,'flows',n) order by label,stage)
      from totals where dimension='city'),'[]'::jsonb),
    'shelves',coalesce((select jsonb_agg(jsonb_build_object('cityId',label,'locale',locale,'observations',n,'empty',events)
      order by label,locale) from shelves),'[]'::jsonb),
    'byContent',coalesce((select jsonb_agg(jsonb_build_object('surface',surface,'locale',locale,'content',label,
      'stage',stage,'flows',n) order by surface,locale,label,stage)
      from ranked where dimension='content' and pos<=30),'[]'::jsonb),
    'topGuides',coalesce((select jsonb_agg(jsonb_build_object('guideId',label,'opens',opens,'bookmarks',bookmarks,
      'bookingRequests',requests) order by opens+bookmarks+requests desc,label) from guides),'[]'::jsonb)
  ) into result;
  return result;
end $$;
notify pgrst, 'reload schema';
