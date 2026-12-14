-- Read-only aggregates over the retained ledger. The caller keeps their authenticated role.
create function public.get_kinnso_journey_flow_report(p_days integer, p_day date default null)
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

  -- A weekly start window is followed by seven days of lookahead. The 28-day
  -- event window includes every retained stage, including those with pruned starts.
  -- Include the exact maturity cutoff in the earlier cohort for adjacent weeks.
  from_day := report_day-case when complete then 14 else 28 end;
  report_start := from_day::timestamp at time zone 'UTC';
  report_end := report_day::timestamp at time zone 'UTC';

  with observed as materialized (
    select e.flow_digest,e.stage,e.source,e.surface,e.locale,e.content,e.guide_id
    from kinnso_internal.journey_flow_events e
    where not complete and e.recorded_at>=report_start and e.recorded_at<report_end
    union all
    select e.flow_digest,e.stage,s.source,s.surface,s.locale,s.content,e.guide_id
    from kinnso_internal.journey_flow_events s
    join kinnso_internal.journey_flow_events e on e.flow_digest=s.flow_digest
      and e.recorded_at>=s.recorded_at and e.recorded_at<s.recorded_at+interval '168 hours'
      and e.recorded_at<report_end
    where complete and s.stage='plan_started'
      and s.recorded_at>report_start and s.recorded_at<=report_end-interval '168 hours'
  ), fixed_stages as (
    select * from unnest(array['plan_started','planner_opened','device_trip_saved','account_trip_saved',
      'matched_guide_opened','matched_guide_bookmarked','trip_returned','booking_interest'])
      with ordinality as stage_list(stage,position)
  ), dimensions as (
    select stage,source,surface,locale,count(distinct flow_digest) as flows
    from observed group by grouping sets ((stage),(stage,source),(stage,surface),(stage,locale))
  ), content_rank as (
    select surface,locale,content from observed
    where content !~ '[0-9a-f]{64}'
    group by surface,locale,content
    order by count(distinct flow_digest) desc,surface,locale,content
    limit 30
  ), content_counts as (
    select o.surface,o.locale,o.content,o.stage,count(distinct o.flow_digest) as flows
    from observed o join content_rank using (surface,locale,content)
    group by o.surface,o.locale,o.content,o.stage
  ), guide_counts as (
    select guide_id,count(distinct flow_digest) filter(where stage='matched_guide_opened') as opens,
      count(distinct flow_digest) filter(where stage='matched_guide_bookmarked') as bookmarks,
      count(distinct flow_digest) filter(where stage='booking_interest') as booking_requests
    from observed where guide_id is not null group by guide_id
  ), guides as (
    select * from guide_counts order by opens+bookmarks+booking_requests desc,guide_id limit 30
  )
  select jsonb_build_object(
    'from',from_day,'to',report_day,'cohortComplete',complete,
    'stages',(select jsonb_agg(jsonb_build_object('stage',s.stage,'flows',coalesce(d.flows,0)) order by s.position)
      from fixed_stages s left join dimensions d on d.stage=s.stage and d.source is null and d.surface is null and d.locale is null),
    'bySource',coalesce((select jsonb_agg(jsonb_build_object('source',source,'stage',stage,'flows',flows) order by source,stage)
      from dimensions where source is not null),'[]'::jsonb),
    'bySurface',coalesce((select jsonb_agg(jsonb_build_object('surface',surface,'stage',stage,'flows',flows) order by surface,stage)
      from dimensions where surface is not null),'[]'::jsonb),
    'byLocale',coalesce((select jsonb_agg(jsonb_build_object('locale',locale,'stage',stage,'flows',flows) order by locale,stage)
      from dimensions where locale is not null),'[]'::jsonb),
    'byContent',coalesce((select jsonb_agg(to_jsonb(c) order by c.surface,c.locale,c.content,c.stage)
      from content_counts c),'[]'::jsonb),
    'topGuides',coalesce((select jsonb_agg(jsonb_build_object('guideId',guide_id,'opens',opens,'bookmarks',bookmarks,
      'bookingRequests',booking_requests) order by opens+bookmarks+booking_requests desc,guide_id) from guides),'[]'::jsonb)
  ) into result;
  return result;
end $$;

revoke all on function public.get_kinnso_journey_flow_report(integer,date) from public,anon,authenticated,service_role;
grant execute on function public.get_kinnso_journey_flow_report(integer,date) to authenticated;
