\set ON_ERROR_STOP on
begin;

create function pg_temp.require_result(passed boolean, scenario text)
returns void language plpgsql as $$
begin
  if passed is not true then raise exception 'Failed %', scenario; end if;
end $$;

create function pg_temp.command(
  actor uuid, payload jsonb, expected_error text default null, request_key uuid default gen_random_uuid()
) returns jsonb language plpgsql as $$
declare
  response jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', actor, 'session_id', actor, 'role', 'authenticated', 'is_anonymous', false
  )::text, true);
  begin
    set local role authenticated;
    if payload->>'type' in ('claimInvite','acceptConsent','withdrawParticipation','submitContentIntake') then
      response := public.apply_kinnso_pilot_participant_command(
        request_key, payload || jsonb_build_object('requestId', request_key));
    else
      response := public.admin_apply_kinnso_pilot_command(request_key, payload);
    end if;
    reset role;
  exception when raise_exception then
    if sqlerrm = expected_error then return null; end if;
    raise;
  end;
  if expected_error is not null then raise exception 'Expected % for %', expected_error, payload->>'type'; end if;
  return response;
end $$;

create function pg_temp.transition(operator_id uuid, run_key uuid, target text, expected_error text default null)
returns jsonb language sql as $$
  select pg_temp.command(operator_id, jsonb_build_object(
    'type', 'setRunStatus', 'id', run_key, 'status', target, 'reason', 'Lifecycle test',
    'expectedRevision', (select revision from kinnso_internal.pilot_runs where id = run_key)
  ), expected_error)->'snapshot'
$$;

create function pg_temp.change_slot(operator_id uuid, slot_id uuid, target text, expected_error text default null)
returns void language plpgsql as $$
begin
  perform pg_temp.command(operator_id, jsonb_build_object(
    'type', 'setParticipantStatus', 'id', slot_id, 'status', target, 'reason', 'Lifecycle test',
    'expectedRevision', (select revision from kinnso_internal.pilot_participants where id = slot_id)
  ), expected_error);
end $$;

create function pg_temp.new_slot(
  operator_id uuid, run_key uuid, slot_role text default 'traveller',
  cohort text default 'required_traveller', expected_error text default null
) returns uuid language plpgsql as $$
declare
  slot_id uuid := gen_random_uuid();
begin
  perform pg_temp.command(operator_id, jsonb_build_object(
    'type', 'addParticipant', 'runId', run_key, 'id', slot_id, 'role', slot_role,
    'cohortRole', cohort, 'displayLabel', 'Fixture ' || slot_id
  ), expected_error);
  return slot_id;
end $$;

create function pg_temp.enrol(operator_id uuid, slot_id uuid, person uuid)
returns void language plpgsql as $$
declare
  invitation jsonb := jsonb_build_object(
    'type', 'createInvite', 'participantId', slot_id, 'id', gen_random_uuid(), 'expiresInHours', 1,
    'expectedRevision', (select revision from kinnso_internal.pilot_participants where id = slot_id));
  invite_key uuid := gen_random_uuid();
  consent_key uuid := gen_random_uuid();
  consent jsonb := jsonb_build_object('type', 'acceptConsent',
    'noticeVersion', 'participation-1', 'noticeDigest', repeat('b', 64),
    'privacyNoticeVersion', 'privacy-1', 'privacyNoticeDigest', repeat('c', 64));
  receipt jsonb;
  replay jsonb;
begin
  receipt := pg_temp.command(operator_id, invitation, null, invite_key);
  replay := pg_temp.command(operator_id, invitation, null, invite_key);
  perform pg_temp.require_result(receipt ? 'inviteCode' and replay->>'_pilotReplay' = 'true'
    and not (replay ? 'inviteCode'), 'one-time invitation and exact replay');
  perform pg_temp.command(operator_id, invitation || '{"expiresInHours":2}', 'REQUEST_ID_REUSED', invite_key);
  receipt := pg_temp.command(person, jsonb_build_object('type', 'claimInvite', 'code', receipt->>'inviteCode'));
  perform pg_temp.require_result(receipt #>> '{snapshot,run,runType}' = 'traveller'
    and receipt #>> '{snapshot,participant,id}' = slot_id::text
    and receipt #>> '{snapshot,nextStep,code}' = 'accept_consent'
    and not (receipt->'snapshot' ? 'walkAssignments'), 'claim returns the correct self view');
  perform pg_temp.change_slot(operator_id, slot_id, 'active', 'CONFLICT');
  perform pg_temp.command(person, consent || '{"privacyNoticeVersion":"old"}', 'CONFLICT');
  perform pg_temp.command(person, consent, null, consent_key);
  replay := pg_temp.command(person, consent, null, consent_key);
  perform pg_temp.require_result(replay->>'_pilotReplay' = 'true'
    and replay #>> '{snapshot,participant,status}' = 'joined', 'consent replay');
  perform pg_temp.change_slot(operator_id, slot_id, 'active');
  perform pg_temp.require_result((select count(*) = 2 and count(distinct command_type) = 2
    from kinnso_internal.pilot_participant_audit
    where participant_id = slot_id and actor_user_id = person and entity_id = slot_id
      and command_type in ('claimInvite','acceptConsent')), 'one claim and one consent audit per slot');
end $$;

do $test$
declare
  operator_id uuid := gen_random_uuid();
  people uuid[] := array(select gen_random_uuid() from generate_series(1, 8));
  rehearsal uuid := gen_random_uuid();
  real_run uuid := gen_random_uuid();
  collaboration uuid := gen_random_uuid();
  walk uuid := gen_random_uuid();
  other_release uuid := gen_random_uuid();
  legacy_real uuid := gen_random_uuid();
  collaboration_target uuid := gen_random_uuid();
  walk_target uuid := gen_random_uuid();
  intake_id uuid := gen_random_uuid();
  slots uuid[] := '{}';
  walk_participants uuid[] := '{}';
  replacement uuid;
  walk_slot_id uuid;
  target_config jsonb;
  create_command jsonb := jsonb_build_object('type', 'createRun', 'name', 'Registry test',
    'runType', 'traveller', 'dataClassification', 'synthetic', 'candidateReleaseSha', repeat('a', 40),
    'environmentOrigin', 'http://127.0.0.1');
  real_command jsonb := create_command || jsonb_build_object(
    'dataClassification', 'real', 'environmentOrigin', 'https://fixture.example.test');
  configuration jsonb := jsonb_build_object('type', 'configureRun', 'expectedRevision', 1,
    'participationNoticeVersion', 'participation-1', 'participationNoticeDigest', repeat('b', 64),
    'privacyNoticeVersion', 'privacy-1', 'privacyNoticeDigest', repeat('c', 64),
    'coordinatorReference', 'coordinator', 'supportOwnerReference', 'support',
    'privacyOwnerReference', 'privacy', 'alertOwnerReference', 'alerts',
    'privateChannelReference', 'channel', 'syntheticRehearsalRunId', null);
  content_pair jsonb := jsonb_build_object('contentConsentVersion', 'rights-1', 'contentConsentDigest', repeat('d', 64));
  snapshot jsonb;
  invitation jsonb;
  acceptance_start timestamptz;
  real_acceptance_start timestamptz;
  current_consent timestamptz;
  expected_codes text[] := array['alert_owner','nvda','physical_android','physical_ios',
                                  'privacy_support','traveller_usability','voiceover'];
  check_row kinnso_internal.pilot_checks;
  evidence jsonb;
  pass_check jsonb;
  check_count int := 0;
  initial_events bigint := (select count(*) from kinnso_internal.journey_flow_events);
begin
  perform pg_temp.require_result(not exists (
    select 1 from pg_proc routine
    where routine.pronamespace = 'kinnso_internal'::regnamespace
      and (routine.proname like 'pilot_traveller_%' or routine.proname like 'pilot_non_traveller_%'
        or routine.proname in ('pilot_guard_run_type','set_pilot_slot_type','pilot_rehearsal_matches',
          'pilot_reference_allowed','pilot_begin_ready','pilot_execution_complete','pilot_snapshot','pilot_self_snapshot',
          'pilot_base_snapshot','pilot_base_self_snapshot'))
      and (has_function_privilege('authenticated', routine.oid, 'execute')
        or has_function_privilege('anon', routine.oid, 'execute')
        or has_function_privilege('service_role', routine.oid, 'execute'))
  ), 'internal functions are private');
  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
    select id, id || '@example.test', now(), '{}', '{}' from unnest(array_append(people, operator_id)) id;
  insert into auth.sessions(id, user_id, created_at, updated_at)
    select id, id, now(), now() from unnest(array_append(people, operator_id)) id;
  insert into public.kinnso_ops_members(id, user_id, display_name, role) values (operator_id, operator_id, 'Test admin', 'admin');

  perform pg_temp.command(people[1], create_command || jsonb_build_object('id', rehearsal), 'FORBIDDEN');
  perform pg_temp.command(operator_id, real_command || jsonb_build_object('id', real_run, 'candidateReleaseSha', 'short'), 'INVALID');
  perform pg_temp.command(operator_id, real_command || jsonb_build_object('id', real_run, 'environmentOrigin', 'http://127.0.0.1'), 'INVALID');
  snapshot := pg_temp.command(operator_id, create_command || jsonb_build_object('id', rehearsal))->'snapshot';
  perform pg_temp.require_result(snapshot #>> '{run,runType}' = 'traveller'
    and snapshot #>> '{beginFacts,noticesPinned}' = 'false'
    and jsonb_array_length(snapshot->'checks') = 7
    and (select array_agg(code order by code) = expected_codes and bool_and(category = 'manual')
         from kinnso_internal.pilot_checks where run_id = rehearsal), 'traveller check seed');
  begin
    update kinnso_internal.pilot_runs set run_type = 'walk' where id = rehearsal;
    raise exception 'run type changed';
  exception when raise_exception then
    if sqlerrm <> 'CONFLICT' then raise; end if;
  end;
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('id', rehearsal, 'contentConsentVersion', 'rights'), 'INVALID');
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('id', rehearsal, 'contentConsentDigest', repeat('d',64)), 'INVALID');
  perform pg_temp.command(operator_id, configuration || content_pair || jsonb_build_object('id', rehearsal, 'contentConsentDigest', 'bad'), 'INVALID');
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('id', rehearsal, 'privacyNoticeDigest', 'bad'), 'INVALID');
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('id', rehearsal, 'alertOwnerReference', ''), 'INVALID');
  snapshot := pg_temp.command(operator_id, configuration || content_pair || jsonb_build_object('id', rehearsal))->'snapshot';
  perform pg_temp.require_result(snapshot #>> '{beginFacts,noticesPinned}' = 'true' and
    (select content_consent_version is null and content_consent_digest is null
     from kinnso_internal.pilot_runs where id = rehearsal), 'legacy content pair discarded');
  perform pg_temp.new_slot(operator_id, rehearsal, 'traveller', 'observer', 'INVALID');
  perform pg_temp.new_slot(operator_id, rehearsal, 'creator', 'required_creator', 'INVALID');
  perform pg_temp.new_slot(operator_id, rehearsal, 'merchant', 'required_merchant', 'INVALID');
  begin
    insert into kinnso_internal.pilot_participants(run_id, role, pilot_cohort_role, display_label, walk_slot)
      values (rehearsal, 'traveller', 'observer', 'Invalid observer', true);
    raise exception 'slot constraint bypassed';
  exception when check_violation then null;
  end;
  slots[1] := pg_temp.new_slot(operator_id, rehearsal);
  perform pg_temp.transition(operator_id, rehearsal, 'recruiting', 'CONFLICT');
  slots[2] := pg_temp.new_slot(operator_id, rehearsal);

  perform pg_temp.command(operator_id, (create_command - 'runType') || jsonb_build_object('id', collaboration));
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('id', collaboration), 'INVALID');
  perform pg_temp.command(operator_id, configuration || content_pair || jsonb_build_object('id', collaboration));
  perform pg_temp.new_slot(operator_id, collaboration);
  perform pg_temp.new_slot(operator_id, collaboration, 'traveller', 'required_traveller', 'CONFLICT');
  perform pg_temp.new_slot(operator_id, collaboration, 'traveller', 'observer');
  perform pg_temp.transition(operator_id, collaboration, 'recruiting', 'CONFLICT');
  perform pg_temp.new_slot(operator_id, collaboration, 'creator', 'required_creator');
  perform pg_temp.new_slot(operator_id, collaboration, 'merchant', 'required_merchant');
  perform pg_temp.require_result((select kinnso_internal.pilot_begin_ready(run) and run.run_type = 'collaboration'
    and run.content_consent_version = 'rights-1' from kinnso_internal.pilot_runs run where id = collaboration)
    and not kinnso_internal.pilot_reference_allowed(collaboration, 'traveller_usability', 'manual', collaboration),
    'collaboration retains the three roles and content consent');

  perform pg_temp.command(operator_id, create_command || jsonb_build_object('id', walk, 'runType', 'walk'));
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('id', walk), 'INVALID');
  perform pg_temp.command(operator_id, configuration || content_pair || jsonb_build_object('id', walk));
  walk_slot_id := pg_temp.new_slot(operator_id, walk);
  perform pg_temp.new_slot(operator_id, walk);
  perform pg_temp.new_slot(operator_id, walk, 'creator', 'required_creator');
  perform pg_temp.new_slot(operator_id, walk, 'merchant', 'required_merchant');
  snapshot := pg_temp.command(operator_id, jsonb_build_object('type','configureDistrictFieldPlan','runId',walk,
    'expectedRevision',2,'firstDay','2026-12-01','minimumUnaided',2,'criteriaRef','ref:42'))->'snapshot';
  perform pg_temp.require_result(snapshot #>> '{walk,fieldPlan,minimumUnaided}' = '2', 'district field plan retained');
  snapshot := pg_temp.command(operator_id, jsonb_build_object('type','assignWalkMarket','runId',walk,
    'participantId',walk_slot_id,'market','xinyi','branch',null,'expectedRevision',3))->'snapshot';
  perform pg_temp.require_result(snapshot #>> '{run,runType}' = 'walk'
    and snapshot #>> '{walk,assignments,0,participantId}' = walk_slot_id::text
    and (select bool_and(walk_slot and not traveller_slot) from kinnso_internal.pilot_participants where run_id = walk),
    'walk allows multiple required slots and keeps assignments');
  perform pg_temp.transition(operator_id, walk, 'recruiting', 'CONFLICT');
  perform pg_temp.transition(operator_id, collaboration, 'recruiting');
  perform pg_temp.transition(operator_id, collaboration, 'running');
  perform pg_temp.transition(operator_id, collaboration, 'completed', 'CONFLICT');
  perform pg_temp.transition(operator_id, collaboration, 'cancelled');

  snapshot := pg_temp.transition(operator_id, rehearsal, 'recruiting');
  acceptance_start := (snapshot #>> '{run,acceptanceStartedAt}')::timestamptz;
  perform pg_temp.require_result(snapshot #> '{beginFacts,requiredRoles}' = '["traveller","traveller"]'::jsonb
    and acceptance_start is not null, 'two current slots allow recruitment');
  perform pg_temp.transition(operator_id, rehearsal, 'running', 'CONFLICT');
  invitation := pg_temp.command(operator_id, jsonb_build_object('type', 'createInvite', 'id', gen_random_uuid(),
    'participantId', slots[1], 'expectedRevision', 1, 'expiresInHours', 1));
  perform pg_temp.command(operator_id, jsonb_build_object('type', 'revokeInvite', 'id', invitation #>> '{invite,id}',
    'participantId', slots[1], 'expectedRevision', 2, 'reason', 'Revocation test'));
  perform pg_temp.command(people[1], jsonb_build_object('type','claimInvite','code',invitation->>'inviteCode'), 'CONFLICT');
  perform pg_temp.enrol(operator_id, slots[1], people[1]);
  perform pg_temp.transition(operator_id, rehearsal, 'running', 'CONFLICT');
  perform pg_temp.enrol(operator_id, slots[2], people[2]);
  perform pg_temp.transition(operator_id, rehearsal, 'running');
  perform pg_temp.command(people[1], '{"type":"submitContentIntake","intake":{}}', 'FORBIDDEN');
  perform pg_temp.command(operator_id, jsonb_build_object('type','bindCollaboration','id',gen_random_uuid(),
    'runId',rehearsal,'merchantParticipantId',slots[1],'creatorParticipantId',slots[2],'missionId',gen_random_uuid()), 'CONFLICT');
  perform pg_temp.command(operator_id, jsonb_build_object('type','assignWalkMarket','runId',rehearsal,
    'participantId',slots[1],'market','xinyi','branch',null,'expectedRevision',4), 'CONFLICT');
  perform pg_temp.transition(operator_id, rehearsal, 'paused');
  perform pg_temp.command(people[2], jsonb_build_object('type','withdrawParticipation','runId',rehearsal,
    'participantId',slots[2],'expectedRevision',(select revision from kinnso_internal.pilot_participants where id = slots[2])));
  perform pg_temp.transition(operator_id, rehearsal, 'running', 'CONFLICT');
  snapshot := pg_temp.transition(operator_id, rehearsal, 'recruiting');
  perform pg_temp.require_result(jsonb_array_length(snapshot->'participants') = 1
    and jsonb_array_length(snapshot #> '{beginFacts,requiredRoles}') = 1
    and snapshot #>> '{readiness,readyToBegin}' = 'false'
    and (snapshot #>> '{run,acceptanceStartedAt}')::timestamptz = acceptance_start, 'paused withdrawal opens roster recovery');
  replacement := pg_temp.new_slot(operator_id, rehearsal);
  perform pg_temp.enrol(operator_id, replacement, people[3]);
  perform pg_temp.transition(operator_id, rehearsal, 'running');
  perform pg_temp.change_slot(operator_id, replacement, 'paused');
  perform pg_temp.transition(operator_id, rehearsal, 'completed', 'CONFLICT');
  perform pg_temp.change_slot(operator_id, replacement, 'active');
  snapshot := pg_temp.transition(operator_id, rehearsal, 'completed');
  perform pg_temp.require_result(snapshot #>> '{readiness,executionComplete}' = 'true'
    and (select count(*) = 2 from kinnso_internal.pilot_participants where run_id = rehearsal and status = 'completed')
    and (select bool_and(status = 'not_run') from kinnso_internal.pilot_checks where run_id = rehearsal),
    'rehearsal closes with eligible replacement and no manual checks');
  perform pg_temp.transition(operator_id, rehearsal, 'running', 'CONFLICT');

  perform pg_temp.command(operator_id, real_command || jsonb_build_object('id', legacy_real, 'runType', 'collaboration'));
  perform pg_temp.command(operator_id, configuration || content_pair ||
    jsonb_build_object('id', legacy_real, 'syntheticRehearsalRunId', rehearsal), 'CONFLICT');
  perform pg_temp.command(operator_id, real_command ||
    jsonb_build_object('id', other_release, 'candidateReleaseSha', repeat('f', 40)));
  perform pg_temp.command(operator_id, configuration ||
    jsonb_build_object('id', other_release, 'syntheticRehearsalRunId', rehearsal), 'CONFLICT');
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('id', other_release));
  for slot_number in 1..4 loop
    perform pg_temp.new_slot(operator_id, other_release);
  end loop;
  perform pg_temp.transition(operator_id, other_release, 'recruiting', 'CONFLICT');

  perform pg_temp.command(operator_id, real_command || jsonb_build_object('id', real_run));
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('id', real_run));
  for slot_number in 1..3 loop
    slots[slot_number] := pg_temp.new_slot(operator_id, real_run);
  end loop;
  perform pg_temp.command(operator_id, jsonb_build_object('type','createInvite','id',gen_random_uuid(),
    'participantId',slots[1],'expectedRevision',1,'expiresInHours',1), 'CONFLICT');
  configuration := configuration || jsonb_build_object('expectedRevision', 2, 'id', real_run);
  update kinnso_internal.pilot_runs set status = 'completed' where id in (collaboration, walk);
  target_config := configuration - 'id' - 'expectedRevision';
  perform pg_temp.command(operator_id, real_command ||
    jsonb_build_object('id', collaboration_target, 'runType', 'collaboration'));
  perform pg_temp.command(operator_id, target_config || content_pair || jsonb_build_object(
    'id', collaboration_target, 'expectedRevision', 1, 'syntheticRehearsalRunId', walk), 'CONFLICT');
  perform pg_temp.command(operator_id, target_config || content_pair || jsonb_build_object(
    'id', collaboration_target, 'expectedRevision', 1, 'syntheticRehearsalRunId', rehearsal), 'CONFLICT');
  perform pg_temp.command(operator_id, target_config || content_pair || jsonb_build_object(
    'id', collaboration_target, 'expectedRevision', 1, 'syntheticRehearsalRunId', collaboration));
  perform pg_temp.new_slot(operator_id, collaboration_target, 'creator', 'required_creator');
  perform pg_temp.new_slot(operator_id, collaboration_target);
  perform pg_temp.new_slot(operator_id, collaboration_target, 'merchant', 'required_merchant');
  perform pg_temp.require_result((select kinnso_internal.pilot_begin_ready(run)
    and (kinnso_internal.pilot_snapshot(run.id) #>> '{beginFacts,syntheticRehearsalPassed}') = 'true'
    from kinnso_internal.pilot_runs run where id = collaboration_target), 'collaboration accepts exact rehearsal');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = walk
    where id = collaboration_target;
  perform pg_temp.require_result((select not kinnso_internal.pilot_begin_ready(run)
    and (kinnso_internal.pilot_snapshot(run.id) #>> '{beginFacts,syntheticRehearsalPassed}') = 'false'
    from kinnso_internal.pilot_runs run where id = collaboration_target), 'collaboration rejects walk rehearsal');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = rehearsal
    where id = collaboration_target;
  perform pg_temp.require_result((select not kinnso_internal.pilot_begin_ready(run)
    and (kinnso_internal.pilot_snapshot(run.id) #>> '{beginFacts,syntheticRehearsalPassed}') = 'false'
    from kinnso_internal.pilot_runs run where id = collaboration_target), 'collaboration rejects traveller rehearsal');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = collaboration
    where id = collaboration_target;

  perform pg_temp.command(operator_id, real_command ||
    jsonb_build_object('id', walk_target, 'runType', 'walk'));
  perform pg_temp.command(operator_id, target_config || content_pair || jsonb_build_object(
    'id', walk_target, 'expectedRevision', 1, 'syntheticRehearsalRunId', collaboration), 'CONFLICT');
  perform pg_temp.command(operator_id, target_config || content_pair || jsonb_build_object(
    'id', walk_target, 'expectedRevision', 1, 'syntheticRehearsalRunId', rehearsal), 'CONFLICT');
  perform pg_temp.command(operator_id, target_config || content_pair || jsonb_build_object(
    'id', walk_target, 'expectedRevision', 1, 'syntheticRehearsalRunId', walk));
  for slot_number in 1..4 loop
    walk_participants[slot_number] := pg_temp.new_slot(operator_id, walk_target, 'creator', 'required_creator');
  end loop;
  walk_participants[5] := pg_temp.new_slot(operator_id, walk_target);
  walk_participants[6] := pg_temp.new_slot(operator_id, walk_target, 'merchant', 'required_merchant');
  for market_index in 0..1 loop
    for creator_index in 0..1 loop
      perform pg_temp.command(operator_id, jsonb_build_object('type', 'assignWalkMarket', 'runId', walk_target,
        'participantId', walk_participants[1 + market_index * 2 + creator_index],
        'market', case when market_index = 0 then 'xinyi' else 'west-kowloon' end, 'branch', null,
        'expectedRevision', (select revision from kinnso_internal.pilot_runs where id = walk_target)));
    end loop;
    for slot_position in 5..6 loop
      perform pg_temp.command(operator_id, jsonb_build_object('type', 'assignWalkMarket', 'runId', walk_target,
        'participantId', walk_participants[slot_position],
        'market', case when market_index = 0 then 'xinyi' else 'west-kowloon' end, 'branch', null,
        'expectedRevision', (select revision from kinnso_internal.pilot_runs where id = walk_target)));
    end loop;
  end loop;
  perform pg_temp.require_result((select kinnso_internal.pilot_begin_ready(run)
    and (kinnso_internal.pilot_snapshot(run.id) #>> '{beginFacts,syntheticRehearsalPassed}') = 'true'
    from kinnso_internal.pilot_runs run where id = walk_target), 'walk accepts exact rehearsal');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = collaboration
    where id = walk_target;
  perform pg_temp.require_result((select not kinnso_internal.pilot_begin_ready(run)
    and (kinnso_internal.pilot_snapshot(run.id) #>> '{beginFacts,syntheticRehearsalPassed}') = 'false'
    from kinnso_internal.pilot_runs run where id = walk_target), 'walk rejects collaboration rehearsal');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = rehearsal
    where id = walk_target;
  perform pg_temp.require_result((select not kinnso_internal.pilot_begin_ready(run)
    and (kinnso_internal.pilot_snapshot(run.id) #>> '{beginFacts,syntheticRehearsalPassed}') = 'false'
    from kinnso_internal.pilot_runs run where id = walk_target), 'walk rejects traveller rehearsal');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = walk
    where id = walk_target;

  perform pg_temp.command(operator_id, configuration || jsonb_build_object('syntheticRehearsalRunId', collaboration), 'CONFLICT');
  perform pg_temp.command(operator_id, configuration || jsonb_build_object('syntheticRehearsalRunId', walk), 'CONFLICT');
  snapshot := pg_temp.command(operator_id, configuration || jsonb_build_object('syntheticRehearsalRunId', rehearsal))->'snapshot';
  perform pg_temp.require_result(snapshot #>> '{beginFacts,syntheticRehearsalPassed}' = 'true'
    and snapshot #>> '{beginFacts,noticesPinned}' = 'true' and snapshot #>> '{run,candidateReleaseSha}' = repeat('a',40)
    and snapshot #>> '{run,contentConsentVersion}' is null, 'exact-release traveller rehearsal');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = collaboration
    where id = real_run;
  perform pg_temp.require_result(kinnso_internal.pilot_snapshot(real_run)
    #>> '{beginFacts,syntheticRehearsalPassed}' = 'false', 'traveller rejects collaboration rehearsal projection');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = walk
    where id = real_run;
  perform pg_temp.require_result(kinnso_internal.pilot_snapshot(real_run)
    #>> '{beginFacts,syntheticRehearsalPassed}' = 'false', 'traveller rejects walk rehearsal projection');
  update kinnso_internal.pilot_runs set synthetic_rehearsal_run_id = rehearsal
    where id = real_run;
  replacement := pg_temp.new_slot(operator_id, real_run);
  perform pg_temp.change_slot(operator_id, replacement, 'withdrawn');
  perform pg_temp.require_result((select not kinnso_internal.pilot_begin_ready(run)
    and (select count(*) = 4 from kinnso_internal.pilot_participants where run_id = real_run)
    and (select count(*) = 3 from kinnso_internal.pilot_participants where run_id = real_run and status <> 'withdrawn')
    from kinnso_internal.pilot_runs run where run.id = real_run), 'withdrawn slot excluded from real minimum');
  perform pg_temp.transition(operator_id, real_run, 'recruiting', 'CONFLICT');
  slots[4] := pg_temp.new_slot(operator_id, real_run);
  snapshot := kinnso_internal.pilot_snapshot(real_run);
  perform pg_temp.require_result(jsonb_array_length(snapshot #> '{beginFacts,requiredRoles}') = 4
    and jsonb_array_length(snapshot->'participants') = 4, 'requiredRoles projects current slots only');
  snapshot := pg_temp.transition(operator_id, real_run, 'recruiting');
  perform pg_temp.require_result(jsonb_array_length(snapshot #> '{beginFacts,requiredRoles}') = 4
    and jsonb_array_length(snapshot->'participants') = 4, 'four current slots allow real recruitment');
  for slot_number in 1..3 loop
    perform pg_temp.enrol(operator_id, slots[slot_number], people[slot_number + 3]);
  end loop;
  slots[5] := pg_temp.new_slot(operator_id, real_run);
  slots[6] := pg_temp.new_slot(operator_id, real_run);
  perform pg_temp.new_slot(operator_id, real_run, 'traveller', 'required_traveller', 'CONFLICT');
  replacement := slots[6];
  for rotation in 1..15 loop
    perform pg_temp.change_slot(operator_id, replacement, 'withdrawn');
    replacement := pg_temp.new_slot(operator_id, real_run);
  end loop;
  begin
    update kinnso_internal.pilot_participants
      set status = 'invited', traveller_slot = false, walk_slot = true where id = slots[6];
    raise exception 'reactivated seventh slot';
  exception when raise_exception then
    if sqlerrm <> 'CONFLICT' then raise; end if;
  end;
  perform pg_temp.require_result((select count(*) = 6 and bool_and(traveller_slot and not walk_slot)
    from kinnso_internal.pilot_participants where run_id = real_run and status <> 'withdrawn'), 'six current slots after replacement');
  perform pg_temp.enrol(operator_id, slots[4], people[7]);
  perform pg_temp.transition(operator_id, real_run, 'running', 'CONFLICT');
  perform pg_temp.change_slot(operator_id, replacement, 'withdrawn');
  perform pg_temp.change_slot(operator_id, slots[5], 'withdrawn');

  select consented_at into current_consent from kinnso_internal.pilot_participants where id = slots[1];
  update kinnso_internal.pilot_participants set consented_at = (
    select acceptance_started_at from kinnso_internal.pilot_runs where id = real_run) where id = slots[1];
  perform pg_temp.transition(operator_id, real_run, 'running', 'CONFLICT');
  update kinnso_internal.pilot_participants set consented_at = current_consent, consent_digest = repeat('0',64) where id = slots[1];
  perform pg_temp.transition(operator_id, real_run, 'running', 'CONFLICT');
  update kinnso_internal.pilot_participants set consent_digest = (
    select kinnso_internal.pilot_consent_identity(run) from kinnso_internal.pilot_runs run where id = real_run
  ), consent_version = 'old' where id = slots[1];
  perform pg_temp.transition(operator_id, real_run, 'running', 'CONFLICT');
  update kinnso_internal.pilot_participants set consent_version = 'participation-1' where id = slots[1];
  update auth.users set banned_until = now() + interval '1 hour' where id = people[4];
  perform pg_temp.transition(operator_id, real_run, 'running', 'CONFLICT');
  update auth.users set banned_until = null, deleted_at = now() where id = people[4];
  perform pg_temp.transition(operator_id, real_run, 'running', 'CONFLICT');
  update auth.users set deleted_at = null where id = people[4];
  update public.creators set status = 'suspended' where id = people[4];
  perform pg_temp.transition(operator_id, real_run, 'running', 'CONFLICT');
  update public.creators set status = 'onboarding' where id = people[4];
  select acceptance_started_at into real_acceptance_start
    from kinnso_internal.pilot_runs where id = real_run;
  perform pg_temp.transition(operator_id, real_run, 'paused');
  perform pg_temp.command(people[7], jsonb_build_object('type','withdrawParticipation','runId',real_run,
    'participantId',slots[4],'expectedRevision',(select revision from kinnso_internal.pilot_participants where id = slots[4])));
  snapshot := kinnso_internal.pilot_snapshot(real_run);
  perform pg_temp.require_result(snapshot #>> '{run,status}' = 'paused'
    and jsonb_array_length(snapshot #> '{beginFacts,requiredRoles}') = 3
    and snapshot #>> '{readiness,readyToBegin}' = 'false', 'real pause below minimum projects current slots only');
  snapshot := pg_temp.transition(operator_id, real_run, 'recruiting');
  perform pg_temp.require_result(snapshot #>> '{run,status}' = 'recruiting'
    and jsonb_array_length(snapshot #> '{beginFacts,requiredRoles}') = 3
    and snapshot #>> '{readiness,readyToBegin}' = 'false'
    and (snapshot #>> '{run,acceptanceStartedAt}')::timestamptz = real_acceptance_start,
    'real paused traveller can recover recruitment after withdrawal');
  perform pg_temp.transition(operator_id, real_run, 'running', 'CONFLICT');
  slots[4] := pg_temp.new_slot(operator_id, real_run);
  perform pg_temp.enrol(operator_id, slots[4], people[8]);
  snapshot := pg_temp.transition(operator_id, real_run, 'running');
  perform pg_temp.require_result(snapshot #>> '{run,status}' = 'running'
    and jsonb_array_length(snapshot #> '{beginFacts,requiredRoles}') = 4
    and (snapshot #>> '{run,acceptanceStartedAt}')::timestamptz = real_acceptance_start,
    'real replacement restores cohort and running eligibility');
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', people[4], 'session_id', people[4], 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.can_use_kinnso_traveller_pilot(real_run) is not true
    or public.get_kinnso_pilot_self() #>> '{run,runType}' is distinct from 'traveller' then
    raise exception 'real traveller access or self projection failed';
  end if;
  reset role;
  perform pg_temp.transition(operator_id, real_run, 'completed', 'CONFLICT');

  evidence := jsonb_build_object('type', 'addEvidenceReference', 'runId', real_run,
    'checkCode','traveller_usability','entityType','manual','entityId',real_run,'evidenceReference','ref:11');
  perform pg_temp.command(operator_id, evidence || jsonb_build_object('entityId', rehearsal), 'INVALID');
  perform pg_temp.command(operator_id, evidence || jsonb_build_object('participantId', slots[1]), 'INVALID');
  perform pg_temp.command(operator_id, evidence || '{"entityType":"trip"}', 'INVALID');
  perform pg_temp.command(operator_id, evidence || '{"evidenceReference":"invalid"}', 'INVALID');
  for check_row in select * from kinnso_internal.pilot_checks where run_id = real_run order by code loop
    check_count := check_count + 1;
    if check_count = 7 then
      delete from kinnso_internal.pilot_checks where id = check_row.id;
      perform pg_temp.transition(operator_id, real_run, 'completed', 'CONFLICT');
      insert into kinnso_internal.pilot_checks select (check_row).*;
    end if;
    evidence := evidence || jsonb_build_object('checkCode', check_row.code, 'evidenceReference', 'ref:' || check_count);
    pass_check := jsonb_build_object('type','setManualCheck','id',check_row.id,'expectedRevision',check_row.revision,
      'status','pass','observedSummary','Observed fixture result','evidenceReference',evidence->>'evidenceReference');
    perform pg_temp.command(operator_id, pass_check, 'CONFLICT');
    perform pg_temp.command(operator_id, evidence);
    perform pg_temp.command(operator_id, pass_check);
    if check_count < 7 then perform pg_temp.transition(operator_id, real_run, 'completed', 'CONFLICT'); end if;
  end loop;
  perform pg_temp.require_result(check_count = 7 and kinnso_internal.pilot_execution_complete(real_run),
    'all seven evidenced passes required');
  update kinnso_internal.pilot_evidence set captured_at = now() - interval '1 hour'
    where run_id = real_run and check_code = 'traveller_usability';
  perform pg_temp.transition(operator_id, real_run, 'completed', 'CONFLICT');
  update kinnso_internal.pilot_evidence set captured_at = (
    select updated_at from kinnso_internal.pilot_checks where run_id = real_run and code = 'traveller_usability'
  ) where run_id = real_run and check_code = 'traveller_usability';
  perform pg_temp.change_slot(operator_id, slots[1], 'paused');
  perform pg_temp.transition(operator_id, real_run, 'completed', 'CONFLICT');
  perform pg_temp.change_slot(operator_id, slots[1], 'active');
  update public.creators set status = 'banned' where id = people[4];
  perform pg_temp.transition(operator_id, real_run, 'completed', 'CONFLICT');
  update public.creators set status = 'onboarding' where id = people[4];
  insert into kinnso_internal.pilot_collaborations(run_id, merchant_participant_id, creator_participant_id)
    values (real_run, slots[1], slots[2]);
  perform pg_temp.transition(operator_id, real_run, 'completed', 'CONFLICT');
  delete from kinnso_internal.pilot_collaborations where run_id = real_run;
  insert into kinnso_internal.pilot_content_intakes(
    id, run_id, creator_participant_id, title, destination, authored_locale, source_summary, rights_basis,
    rights_evidence_reference, author_consent_version, author_consented_at, consent_digest
  ) values (intake_id, real_run, slots[1], 'Invalid intake', 'Test', 'en', 'Fixture', 'original',
    'ref:1', 'rights-1', clock_timestamp(), repeat('d', 64));
  perform pg_temp.command(operator_id, jsonb_build_object('type', 'bindGuide', 'intakeId', intake_id,
    'guideId', gen_random_uuid(), 'expectedRevision', 1), 'CONFLICT');
  perform pg_temp.transition(operator_id, real_run, 'completed', 'CONFLICT');
  delete from kinnso_internal.pilot_content_intakes where id = intake_id;
  snapshot := pg_temp.transition(operator_id, real_run, 'completed');
  perform pg_temp.require_result(snapshot #>> '{run,status}' = 'completed'
    and snapshot #>> '{readiness,executionComplete}' = 'true'
    and (select count(*) = 4 from kinnso_internal.pilot_participants where run_id = real_run and status = 'completed')
    and (select count(*) = 5 from kinnso_internal.pilot_participant_audit
         where run_id = real_run and command_type = 'acceptConsent')
    and (select count(*) = 7 from public.ops_audit_log
         where metadata->>'runId' = real_run::text and action = 'pilot.setManualCheck' and actor_ops_member_id = operator_id)
    and (select count(*) = 5 from public.ops_audit_log
         where entity_id = real_run and action = 'pilot.setRunStatus' and actor_ops_member_id = operator_id),
    'real completion, cohort and atomic audit');
  perform pg_temp.require_result((select count(*) from kinnso_internal.journey_flow_events) = initial_events,
    'registry lifecycle keeps journey measurement off');
end $test$;

rollback;
