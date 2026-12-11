-- Creators see the last seven days of consented funnel for walks carrying their version.
create or replace function public.get_kinnso_creator_walks()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare creator uuid; v_day date := (now() at time zone 'UTC')::date; v_window constant integer := 7;
begin
  creator := auth.uid();
  if creator is null or not public.kinnso_session_valid() then raise exception 'unauthenticated'; end if;
  return (
    with walks as (
      select p.walk_id, p.destination_slug, p.locale, p.status, p.guide_id, p.guide_version,
        latest.version as current_version, g.status as guide_status, p.approved_at,
        p.status = 'approved' and (latest.version is distinct from p.guide_version or g.status <> 'published') as stale
      from kinnso_internal.walk_publications p
      join public.guides g on g.id = p.guide_id
      left join lateral (
        select max(v.version) as version from public.guide_versions v
        where v.guide_id = g.id and v.withdrawn_at is null
      ) latest on true
      where g.creator_id = creator
    ), events as (
      select e.walk_id,
        count(*) filter (where e.phase = 'walk_viewed') as views,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_viewed') as sessions,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_saved') as saves,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_stop_visited') as first_stops,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_completed') as completed,
        count(distinct e.scope_digest) filter (where e.phase = 'walk_trip_copy') as trip_copies
      from kinnso_internal.pilot_events e
      where e.walk_id in (select walk_id from walks)
        and (e.recorded_at at time zone 'UTC')::date between v_day - (v_window - 1) and v_day
      group by e.walk_id
    )
    select jsonb_build_object(
      'day', v_day,
      'windowDays', v_window,
      'walks', coalesce((select jsonb_agg(jsonb_build_object(
        'walkId', w.walk_id, 'destinationSlug', w.destination_slug, 'locale', w.locale, 'status', w.status,
        'guideId', w.guide_id, 'guideVersion', w.guide_version, 'currentVersion', w.current_version,
        'guideStatus', w.guide_status, 'approvedAt', w.approved_at, 'stale', w.stale
      ) order by w.approved_at desc) from walks w), '[]'::jsonb),
      'metrics', coalesce((select jsonb_agg(jsonb_build_object(
        'walkId', m.walk_id, 'views', m.views, 'sessions', m.sessions, 'saves', m.saves,
        'firstStops', m.first_stops, 'completed', m.completed, 'tripCopies', m.trip_copies
      ) order by m.walk_id) from events m), '[]'::jsonb)
    )
  );
end $$;
revoke all on function public.get_kinnso_creator_walks() from public, anon, service_role;
grant execute on function public.get_kinnso_creator_walks() to authenticated;
notify pgrst, 'reload schema';
