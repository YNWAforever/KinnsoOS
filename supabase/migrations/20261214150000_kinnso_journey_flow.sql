-- Only the service RPCs can access the private, short-lived ledger.
create table kinnso_internal.journey_flow_events (
  flow_digest text collate "C" not null check (flow_digest ~ '^[0-9a-f]{64}$'),
  stage text not null check (stage in ('plan_started','planner_opened','device_trip_saved',
    'account_trip_saved','matched_guide_opened','matched_guide_bookmarked','trip_returned','booking_interest')),
  subject_digest text collate "C" not null check (subject_digest ~ '^[0-9a-f]{64}$'),
  guide_id uuid,
  recorded_at timestamptz not null default statement_timestamp(),
  source text not null check (source in ('google','bing','yahoo','baidu','duckduckgo','yandex','naver',
    'chatgpt','perplexity','claude','gemini','copilot','grok','deepseek','meta','openai','anthropic','other_ai','unknown')),
  surface text not null check (surface in ('city','place','answer')),
  locale text not null check (locale in ('en','zh-HK','zh-tw','zh-cn','ja','ko','th')),
  -- A UUID beginning with a-f also fits the answer slug alphabet.
  content text collate "C" not null check (content !~ '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}'),
  outcome text not null default 'ok' check (outcome='ok'),
  primary key (flow_digest,stage,subject_digest),
  check ((guide_id is not null) = (stage in ('matched_guide_opened','matched_guide_bookmarked','booking_interest'))),
  check (case when surface='answer' then content ~ '^[a-z][a-z0-9_-]{0,115}$'
              else content ~ '^Q[1-9][0-9]{0,10}$' end)
);
create index journey_flow_expiry on kinnso_internal.journey_flow_events(recorded_at);
alter table kinnso_internal.journey_flow_events enable row level security;
revoke all on kinnso_internal.journey_flow_events from public, anon, authenticated, service_role;

create function public.record_kinnso_journey_flow(
  p_flow_id uuid, p_stage text, p_source text, p_surface text, p_locale text, p_content text,
  p_subject_id uuid default null, p_guide_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  flow_key text := kinnso_internal.request_digest(p_flow_id::text);
  subject_key text := kinnso_internal.request_digest(coalesce(p_subject_id::text,''));
  initial kinnso_internal.journey_flow_events%rowtype;
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
  if p_flow_id is null or p_flow_id::text !~ uuid_pattern or p_stage is null
    or p_subject_id::text !~ uuid_pattern or p_subject_id=p_flow_id
    or (p_subject_id is null) <> (p_stage in ('plan_started','planner_opened'))
    or (p_guide_id is not null) <> (p_stage in ('matched_guide_opened','matched_guide_bookmarked','booking_interest'))
    or (p_guide_id is not null and p_guide_id is distinct from p_subject_id)
  then raise exception 'invalid_journey_subject' using errcode='22023'; end if;

  -- Serialize transitions and withdrawal for this flow, including concurrent first writes.
  perform pg_advisory_xact_lock(hashtextextended(flow_key,0));
  select * into initial from kinnso_internal.journey_flow_events
    where flow_digest=flow_key and stage='plan_started';
  if found then
    if initial.recorded_at <= statement_timestamp()-interval '7 days'
      or initial.source is distinct from coalesce(p_source,initial.source)
      or initial.surface is distinct from p_surface or initial.locale is distinct from p_locale
      or initial.content is distinct from p_content
    then raise exception 'invalid_journey_context' using errcode='22023'; end if;
  -- Retention can remove the start before later stages. Never rebind those rows.
  elsif p_stage <> 'plan_started' or exists(
    select from kinnso_internal.journey_flow_events where flow_digest=flow_key
  ) then
    raise exception 'invalid_journey_start' using errcode='22023';
  end if;

  if exists(select from kinnso_internal.journey_flow_events
    where flow_digest=flow_key and stage=p_stage and subject_digest=subject_key)
  then return jsonb_build_object('accepted',true,'replayed',true); end if;

  if p_stage in ('device_trip_saved','account_trip_saved') and not exists(
    select from kinnso_internal.journey_flow_events where flow_digest=flow_key and stage='planner_opened')
  then raise exception 'invalid_journey_save' using errcode='22023'; end if;
  if p_stage='trip_returned' and not exists(
    select from kinnso_internal.journey_flow_events where flow_digest=flow_key
      and stage='account_trip_saved' and subject_digest=subject_key
      and recorded_at <= statement_timestamp()-interval '24 hours')
  then raise exception 'invalid_journey_return' using errcode='22023'; end if;
  if p_guide_id is not null then
    if not exists(select from public.guides g join public.creators c on c.id=g.creator_id
      where g.id=p_guide_id and g.status='published' and g.published_at <= statement_timestamp() and c.status='active')
      or not exists(select from kinnso_internal.journey_flow_events where flow_digest=flow_key
        and stage in ('device_trip_saved','account_trip_saved'))
      or (p_stage <> 'matched_guide_opened' and not exists(
        select from kinnso_internal.journey_flow_events where flow_digest=flow_key
          and stage='matched_guide_opened' and subject_digest=subject_key))
    then raise exception 'invalid_journey_guide' using errcode='22023'; end if;
  end if;

  insert into kinnso_internal.journey_flow_events
    (flow_digest,stage,subject_digest,guide_id,source,surface,locale,content)
  values (flow_key,p_stage,subject_key,p_guide_id,coalesce(p_source,initial.source),p_surface,p_locale,p_content)
  on conflict do nothing;
  return jsonb_build_object('accepted',true,'replayed',not found);
exception when check_violation or not_null_violation then
  raise exception 'invalid_journey_dimensions' using errcode='22023';
end $$;

create function public.delete_kinnso_journey_flow(p_flow_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare flow_key text := kinnso_internal.request_digest(p_flow_id::text);
begin
  if p_flow_id is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(flow_key,0));
  delete from kinnso_internal.journey_flow_events where flow_digest=flow_key;
  return true;
end $$;

create function public.prune_kinnso_journey_flow()
returns void language sql security definer set search_path='' as $$
  delete from kinnso_internal.journey_flow_events where recorded_at <= statement_timestamp()-interval '7 days';
$$;

revoke all on function public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid),
  public.delete_kinnso_journey_flow(uuid), public.prune_kinnso_journey_flow() from public, anon, authenticated;
grant execute on function public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid),
  public.delete_kinnso_journey_flow(uuid), public.prune_kinnso_journey_flow() to service_role;
