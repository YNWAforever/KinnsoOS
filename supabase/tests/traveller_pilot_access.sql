\set ON_ERROR_STOP on
begin;

create function pg_temp.expect_access(
  actor_id uuid, requested_run uuid, expected boolean, scenario text,
  session_id uuid default null, anonymous_user boolean default false
) returns void language plpgsql as $$
declare
  actual boolean;
begin
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', actor_id, 'role', 'authenticated', 'session_id', coalesce(session_id, actor_id),
    'is_anonymous', anonymous_user
  )::text, true);
  set local role authenticated;
  actual := public.can_use_kinnso_traveller_pilot(requested_run);
  reset role;
  if actual is distinct from expected then
    raise exception '% expected %, received %', scenario, expected, actual;
  end if;
end $$;

do $test$
declare
  permission regprocedure;
  running_run uuid := gen_random_uuid();
  completed_run uuid := gen_random_uuid();
  walk_run uuid := gen_random_uuid();
  traveller uuid := gen_random_uuid();
  former_member uuid := gen_random_uuid();
  creator uuid := gen_random_uuid();
  staff uuid := gen_random_uuid();
  slot uuid := gen_random_uuid();
  source_place uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  current_digest text;
  previous_digest text;
begin
  foreach permission in array array[
    'public.can_use_kinnso_traveller_pilot(uuid)'::regprocedure,
    'public.is_kinnso_traveller_pilot_place(uuid,text,uuid,text)'::regprocedure
  ] loop
    if has_function_privilege('anon', permission, 'execute')
      or has_function_privilege('service_role', permission, 'execute')
      or not has_function_privilege('authenticated', permission, 'execute') then
      raise exception 'unexpected grants for %', permission;
    end if;
  end loop;
  if has_any_column_privilege('authenticated', 'kinnso_internal.pilot_participants', 'select')
    or has_any_column_privilege('authenticated', 'public.kinnso_world_place_cities', 'select')
    or has_any_column_privilege('anon', 'public.kinnso_world_place_cities', 'select') then
    raise exception 'registry or place membership details exposed';
  end if;
  set local role anon;
  begin
    perform public.can_use_kinnso_traveller_pilot(running_run);
    raise exception 'anonymous role could execute the pilot check';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.is_kinnso_traveller_pilot_place(running_run, 'Q94000000001', gen_random_uuid(), 'Q94000000003');
    raise exception 'anonymous role could execute the place check';
  exception when insufficient_privilege then null;
  end;
  reset role;

  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
    select id, id || '@example.test', now(), '{}', '{}'
    from unnest(array[traveller, former_member, creator, staff]) as fixture(id);
  insert into auth.sessions(id, user_id, created_at, updated_at)
    select id, id, now(), now() from auth.users where id in (traveller, former_member, creator, staff);
  insert into public.kinnso_ops_members(id, user_id, display_name, role)
    values (staff, staff, 'Fixture admin', 'admin');
  insert into kinnso_internal.pilot_runs(
    id, name, run_type, status, data_classification, candidate_release_sha, environment_origin,
    created_by_ops_member_id, acceptance_started_at, participation_notice_version,
    participation_notice_digest, privacy_notice_version, privacy_notice_digest
  ) values
    (completed_run, 'Finished', 'collaboration', 'completed', 'synthetic', repeat('a', 40), 'http://127.0.0.1',
      staff, now() - interval '2 days', 'participation-v1', repeat('a', 64), 'privacy-v1', repeat('b', 64)),
    (running_run, 'Current', 'traveller', 'running', 'synthetic', repeat('b', 40), 'http://127.0.0.1',
      staff, now(), 'participation-v1', repeat('c', 64), 'privacy-v1', repeat('d', 64));
  select kinnso_internal.pilot_consent_identity(run) into current_digest
    from kinnso_internal.pilot_runs run where id = running_run;
  select kinnso_internal.pilot_consent_identity(run) into previous_digest
    from kinnso_internal.pilot_runs run where id = completed_run;
  insert into kinnso_internal.pilot_participants(
    run_id, user_id, role, pilot_cohort_role, display_label, status, consent_version, consent_digest, consented_at
  ) values
    (completed_run, traveller, 'traveller', 'observer', 'Returning', 'active', 'participation-v1', previous_digest, now()),
    (completed_run, former_member, 'traveller', 'required_traveller', 'Previous', 'active', 'participation-v1', previous_digest, now()),
    (completed_run, creator, 'creator', 'required_creator', 'Creator', 'active', 'participation-v1', previous_digest, now());
  insert into kinnso_internal.pilot_participants(id, run_id, role, pilot_cohort_role, display_label)
    values (slot, running_run, 'traveller', 'required_traveller', 'Invited');

  perform pg_temp.expect_access(traveller, running_run, false, 'unclaimed invitation');
  update kinnso_internal.pilot_participants set user_id = traveller, status = 'joined' where id = slot;
  set local role authenticated;
  perform public.apply_kinnso_pilot_participant_command(request_id, jsonb_build_object(
    'type', 'acceptConsent', 'requestId', request_id,
    'noticeVersion', 'participation-v1', 'noticeDigest', repeat('c', 64),
    'privacyNoticeVersion', 'privacy-v1', 'privacyNoticeDigest', repeat('d', 64)
  ));
  reset role;
  perform pg_temp.expect_access(traveller, running_run, false, 'accepted but inactive');
  update kinnso_internal.pilot_participants set status = 'active' where id = slot;
  perform pg_temp.expect_access(traveller, running_run, true, 'active traveller in both runs');
  update kinnso_internal.pilot_participants
    set consented_at = (select acceptance_started_at from kinnso_internal.pilot_runs where id = running_run)
    where id = slot;
  perform pg_temp.expect_access(traveller, running_run, false, 'consent at acceptance start');
  update kinnso_internal.pilot_participants
    set consented_at = (select acceptance_started_at + interval '1 microsecond'
      from kinnso_internal.pilot_runs where id = running_run)
    where id = slot;
  perform pg_temp.expect_access(traveller, running_run, true, 'consent after acceptance start');
  insert into public.places(id, name, timezone, provider, provider_place_id)
    values (source_place, 'Fixture place', 'UTC', 'manual', 'wikidata:Q94000000003');
  insert into public.kinnso_world_place_cities(place_id, place_qid, city_qid)
    values (source_place, 'Q94000000003', 'Q94000000001');
  set local role authenticated;
  if (public.get_kinnso_pilot_self() #>> '{run,id}')::uuid is distinct from running_run then
    raise exception 'fixture must exercise the general self-view preferring the running run';
  end if;
  if public.is_kinnso_traveller_pilot_place(running_run, 'Q94000000001', source_place, 'Q94000000003') is distinct from true
    or public.is_kinnso_traveller_pilot_place(completed_run, 'Q94000000001', source_place, 'Q94000000003') is distinct from false
    or public.is_kinnso_traveller_pilot_place(running_run, 'Q94000000002', source_place, 'Q94000000003') is distinct from false
    or public.is_kinnso_traveller_pilot_place(running_run, 'Q94000000001', source_place, 'Q94000000004') is distinct from false
    or public.is_kinnso_traveller_pilot_place(running_run, 'Q94000000001', gen_random_uuid(), 'Q94000000003') is distinct from false then
    raise exception 'place check did not bind run, city, UUID and provider QID';
  end if;
  reset role;
  update public.places set status = 'hidden' where id = source_place;
  set local role authenticated;
  if public.is_kinnso_traveller_pilot_place(running_run, 'Q94000000001', source_place, 'Q94000000003') is distinct from false then
    raise exception 'hidden place admitted';
  end if;
  reset role;
  update public.places set status = 'active', provider_place_id = 'wikidata:Q94000000004' where id = source_place;
  set local role authenticated;
  if public.is_kinnso_traveller_pilot_place(running_run, 'Q94000000001', source_place, 'Q94000000003') is distinct from false then
    raise exception 'superseded place identity admitted';
  end if;
  reset role;
  update public.places set provider_place_id = 'wikidata:Q94000000003' where id = source_place;
  delete from public.kinnso_world_place_cities where place_id = source_place;
  set local role authenticated;
  if public.is_kinnso_traveller_pilot_place(running_run, 'Q94000000001', source_place, 'Q94000000003') is distinct from false then
    raise exception 'active place without reviewed membership admitted';
  end if;
  reset role;
  perform pg_temp.expect_access(traveller, completed_run, false, 'completed run despite active slot');
  perform pg_temp.expect_access(traveller, gen_random_uuid(), false, 'unknown designated run');
  perform pg_temp.expect_access(traveller, null, false, 'missing run');
  perform pg_temp.expect_access(former_member, running_run, false, 'active only in a different run');
  perform pg_temp.expect_access(creator, running_run, false, 'creator outside the designated run');
  perform pg_temp.expect_access(staff, running_run, false, 'operations staff without membership');

  perform pg_temp.expect_access(traveller, running_run, false, 'another account session', creator);
  perform pg_temp.expect_access(traveller, running_run, false, 'anonymous Auth user', traveller, true);
  update auth.sessions set not_after = now() - interval '1 minute' where user_id = traveller;
  perform pg_temp.expect_access(traveller, running_run, false, 'expired session');
  update auth.sessions set not_after = null where user_id = traveller;
  update auth.users set banned_until = now() + interval '1 hour' where id = traveller;
  perform pg_temp.expect_access(traveller, running_run, false, 'banned account with a live session');
  update auth.users set banned_until = null, email_confirmed_at = null where id = traveller;
  perform pg_temp.expect_access(traveller, running_run, false, 'unconfirmed email');
  update auth.users set email_confirmed_at = now() where id = traveller;
  perform pg_temp.expect_access(traveller, running_run, true, 'restored actor');

  update kinnso_internal.pilot_participants set consent_digest = previous_digest where id = slot;
  perform pg_temp.expect_access(traveller, running_run, false, 'superseded digest with unchanged versions');
  update kinnso_internal.pilot_participants set consent_digest = null where id = slot;
  perform pg_temp.expect_access(traveller, running_run, false, 'legacy acceptance without digest');
  update kinnso_internal.pilot_participants set consent_digest = current_digest, consent_version = 'obsolete' where id = slot;
  perform pg_temp.expect_access(traveller, running_run, false, 'superseded notice version');
  update kinnso_internal.pilot_participants set consent_version = null, consented_at = null where id = slot;
  perform pg_temp.expect_access(traveller, running_run, false, 'missing acceptance');
  update kinnso_internal.pilot_participants
    set consent_version = 'participation-v1',
      consented_at = (select acceptance_started_at + interval '2 microseconds'
        from kinnso_internal.pilot_runs where id = running_run),
      status = 'paused' where id = slot;
  perform pg_temp.expect_access(traveller, running_run, false, 'paused membership');
  update kinnso_internal.pilot_participants set status = 'active' where id = slot;
  update kinnso_internal.pilot_runs set status = 'paused' where id = running_run;
  perform pg_temp.expect_access(traveller, running_run, false, 'paused run');
  update kinnso_internal.pilot_runs set status = 'running' where id = running_run;
  perform pg_temp.expect_access(traveller, running_run, true, 'resumed run');

  request_id := gen_random_uuid();
  set local role authenticated;
  perform public.apply_kinnso_pilot_participant_command(request_id, jsonb_build_object(
    'type', 'withdrawParticipation', 'requestId', request_id, 'runId', running_run,
    'participantId', slot, 'expectedRevision', 2
  ));
  reset role;
  perform pg_temp.expect_access(traveller, running_run, false, 'withdrawn membership');

  update kinnso_internal.pilot_runs set status = 'cancelled' where id = running_run;
  update kinnso_internal.pilot_runs set status = 'running' where id = completed_run;
  perform pg_temp.expect_access(former_member, completed_run, false, 'active required collaboration traveller');
  perform pg_temp.expect_access(traveller, completed_run, false, 'active collaboration observer');
  perform pg_temp.expect_access(creator, completed_run, false, 'active collaboration creator');
  update kinnso_internal.pilot_runs set status = 'completed' where id = completed_run;

  insert into kinnso_internal.pilot_runs(
    id, name, run_type, status, data_classification, candidate_release_sha, environment_origin,
    created_by_ops_member_id, acceptance_started_at, participation_notice_version,
    participation_notice_digest, privacy_notice_version, privacy_notice_digest
  )
    select walk_run, 'Walk', 'walk', 'running', data_classification, candidate_release_sha, environment_origin,
      created_by_ops_member_id, acceptance_started_at, participation_notice_version,
      participation_notice_digest, privacy_notice_version, privacy_notice_digest
    from kinnso_internal.pilot_runs where id = completed_run;
  insert into kinnso_internal.pilot_participants(
    run_id, user_id, role, pilot_cohort_role, display_label, status, consent_version, consent_digest, consented_at
  ) values (walk_run, traveller, 'traveller', 'required_traveller', 'Walker', 'active',
    'participation-v1', previous_digest, clock_timestamp());
  perform pg_temp.expect_access(traveller, walk_run, false, 'active required walk traveller');
end $test$;

rollback;
