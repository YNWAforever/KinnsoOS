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
  if v_from > v_to or v_to - v_from >= 366 then raise exception 'invalid_window'; end if;
  starts := v_from::timestamp at time zone 'UTC';
  ends := (v_to + 1)::timestamp at time zone 'UTC';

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
        select count(*) from kinnso_internal.walk_publications p
        where p.destination_slug = row_market.slug and p.approved_at >= starts and p.approved_at < ends),
      'creatorsInWindow', (
        select count(distinct g.creator_id)
        from kinnso_internal.walk_publications p join public.guides g on g.id = p.guide_id
        where p.destination_slug = row_market.slug and p.approved_at >= starts and p.approved_at < ends),
      'approvalLatency', (
        select jsonb_build_object('sample', count(*),
          'medianHours', round(percentile_cont(0.5) within group (
            order by extract(epoch from (p.approved_at - v.published_at)) / 3600.0)::numeric, 2))
        from kinnso_internal.walk_publications p
        join public.guide_versions v on v.guide_id = p.guide_id and v.version = p.guide_version
        where p.destination_slug = row_market.slug
          and p.approved_at >= starts and p.approved_at < ends),
      'branchesWithCurrentNote', (
        select count(distinct s.branch_id)
        from kinnso_internal.walk_shop_stops s
        join kinnso_internal.walk_publications p on p.walk_id = s.walk_id and p.status = 'approved'
          and p.destination_slug = row_market.slug
        join kinnso_internal.branch_visitor_notes n on n.branch_id = s.branch_id
          and n.expires_at > clock_timestamp())
    ) || (
      with events as (
        select e.session_id, e.walk_id, e.phase, e.recorded_at,
          coalesce(e.publication_id, (
            -- Two candidates already make a legacy event ambiguous.
            select (array_agg(candidate.id))[1] from (
              select p.id from kinnso_internal.walk_publications p
              where p.walk_id = e.walk_id and p.approved_at <= e.recorded_at
                and (e.guide_id is null or p.guide_id = e.guide_id)
                and (e.walk_version is null or p.guide_version = e.walk_version)
              limit 2
            ) candidate having count(*) = 1
          )) as publication_id
        from kinnso_internal.pilot_events e
        where e.phase in ('walk_saved','walk_stop_visited')
          and e.recorded_at >= starts and e.recorded_at < ends
          and exists (select 1 from kinnso_internal.walk_publications known
            where known.walk_id = e.walk_id and known.destination_slug = row_market.slug)
      ), sessions_by_approval as (
        select e.session_id, e.publication_id,
          min(e.recorded_at) filter (where e.phase = 'walk_saved') as first_save,
          max(e.recorded_at) filter (where e.phase = 'walk_stop_visited') as last_visit
        from events e join kinnso_internal.walk_publications p on p.id = e.publication_id
        where p.destination_slug = row_market.slug
        group by e.session_id, e.publication_id
      )
      select jsonb_build_object(
        'savedSessions', count(distinct s.session_id) filter (where s.first_save is not null),
        'firstStopAfterSaveSessions', count(distinct s.session_id) filter (where s.last_visit > s.first_save),
        'unattributedSavedSessions', (select count(distinct e.session_id) from events e
          where e.publication_id is null and e.phase = 'walk_saved'
            and exists (select 1 from kinnso_internal.walk_publications known
              where known.walk_id = e.walk_id and known.destination_slug = row_market.slug and known.approved_at < ends))
      ) from sessions_by_approval s));
  end loop;

  return jsonb_build_object('from', v_from, 'to', v_to, 'windowDays', v_to - v_from + 1,
    'generatedAt', clock_timestamp(), 'markets', markets);
end $$;
revoke all on function public.get_kinnso_pilot_report(date,date) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_pilot_report(date,date) to authenticated;
notify pgrst, 'reload schema';
