-- Pilot cohort report for the first two markets. Aggregates only; no traveller identity,
-- raw event ids or free text leaves the database.
create or replace function public.get_kinnso_pilot_report(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor_id_ uuid := kinnso_internal.actor(); member public.kinnso_ops_members;
  v_to date; v_from date; markets jsonb := '[]'::jsonb; row_market record;
  starts timestamptz; ends timestamptz;
begin
  select * into member from public.kinnso_ops_members where user_id = actor_id_ and status = 'active' and role in ('owner','admin');
  if not found then raise exception 'forbidden'; end if;
  v_to := coalesce(p_to, (clock_timestamp() at time zone 'UTC')::date);
  v_from := coalesce(p_from, v_to - 13);
  if v_from > v_to or v_to - v_from > 366 then raise exception 'invalid_window'; end if;
  starts := v_from::timestamptz;
  ends := (v_to + 1)::timestamptz;

  for row_market in
    select d.slug, d.name, min(p.approved_at) as first_approved
    from public.destinations d
    join kinnso_internal.walk_publications p on p.destination_slug = d.slug
    where d.status = 'published'
    group by d.slug, d.name
    order by min(p.approved_at), d.slug
  loop
    markets := markets || jsonb_build_array(jsonb_build_object(
      'destinationSlug', row_market.slug,
      'destinationName', row_market.name,
      'firstApprovedAt', row_market.first_approved,
      'publishedWalks', (
        select count(distinct p.walk_id) from kinnso_internal.walk_publications p
        where p.destination_slug = row_market.slug and p.status = 'approved'),
      'approvedInWindow', (
        select count(distinct p.walk_id) from kinnso_internal.walk_publications p
        where p.destination_slug = row_market.slug and p.status = 'approved'
          and p.approved_at >= starts and p.approved_at < ends),
      'approvalLatency', (
        select jsonb_build_object('sample', count(*),
          'medianHours', round(percentile_cont(0.5) within group (
            order by extract(epoch from (p.approved_at - v.published_at)) / 3600.0)::numeric, 2))
        from kinnso_internal.walk_publications p
        join public.guide_versions v on v.guide_id = p.guide_id and v.version = p.guide_version
        where p.destination_slug = row_market.slug and p.status = 'approved'
          and p.approved_at >= starts and p.approved_at < ends),
      'branchesWithCurrentNote', (
        select count(distinct s.branch_id)
        from kinnso_internal.walk_shop_stops s
        join kinnso_internal.walk_publications p on p.walk_id = s.walk_id and p.status = 'approved'
          and p.destination_slug = row_market.slug
        join kinnso_internal.branch_visitor_notes n on n.branch_id = s.branch_id
          and n.expires_at > clock_timestamp()),
      'savedSessions', (
        select count(distinct e.scope_digest) from kinnso_internal.pilot_events e
        where e.phase = 'walk_saved' and e.recorded_at >= starts and e.recorded_at < ends
          and e.walk_id in (select p.walk_id from kinnso_internal.walk_publications p
            where p.status = 'approved' and p.destination_slug = row_market.slug)),
      'firstStopAfterSaveSessions', (
        select count(*) from (
          select e.scope_digest
          from kinnso_internal.pilot_events e
          where e.phase in ('walk_saved','walk_stop_visited')
            and e.recorded_at >= starts and e.recorded_at < ends
            and e.walk_id in (select p.walk_id from kinnso_internal.walk_publications p
              where p.status = 'approved' and p.destination_slug = row_market.slug)
          group by e.scope_digest
          having bool_or(e.phase = 'walk_saved') and bool_or(e.phase = 'walk_stop_visited')
            and min(e.recorded_at) filter (where e.phase = 'walk_stop_visited')
              > min(e.recorded_at) filter (where e.phase = 'walk_saved')
        ) reached)
    ));
  end loop;

  return jsonb_build_object('from', v_from, 'to', v_to, 'windowDays', v_to - v_from + 1,
    'generatedAt', clock_timestamp(), 'markets', markets);
end $$;
revoke all on function public.get_kinnso_pilot_report(date,date) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_pilot_report(date,date) to authenticated;
notify pgrst, 'reload schema';
