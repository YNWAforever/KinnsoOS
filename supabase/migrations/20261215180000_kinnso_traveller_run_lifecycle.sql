begin;

alter table kinnso_internal.pilot_runs
  drop constraint pilot_runs_run_type_check,
  add constraint pilot_runs_run_type_check check (run_type in ('collaboration', 'walk', 'traveller'));

create function kinnso_internal.pilot_guard_run_type()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'CONFLICT';
end $$;

create trigger pilot_guard_run_type before update of run_type on kinnso_internal.pilot_runs
  for each row when (old.run_type is distinct from new.run_type)
  execute function kinnso_internal.pilot_guard_run_type();

alter table kinnso_internal.pilot_participants
  add column traveller_slot boolean not null default false,
  add constraint pilot_participants_traveller_slot_check check (
    not traveller_slot or (not walk_slot and role = 'traveller' and pilot_cohort_role = 'required_traveller')
  );

create or replace function kinnso_internal.set_pilot_slot_type()
returns trigger language plpgsql set search_path = '' as $$
begin
  select run_type = 'walk', run_type = 'traveller'
    into strict new.walk_slot, new.traveller_slot
    from kinnso_internal.pilot_runs where id = new.run_id;

  if new.traveller_slot and new.status <> 'withdrawn'
    and (tg_op = 'INSERT' or old.run_id is distinct from new.run_id or old.status = 'withdrawn') then
    perform 1 from kinnso_internal.pilot_runs where id = new.run_id for update;
    if (select count(*) from kinnso_internal.pilot_participants
        where run_id = new.run_id and status <> 'withdrawn') >= 6 then
      raise exception 'CONFLICT';
    end if;
  end if;
  return new;
end $$;

drop trigger pilot_slot_type on kinnso_internal.pilot_participants;
create trigger pilot_slot_type before insert or update of run_id, walk_slot, traveller_slot, status
  on kinnso_internal.pilot_participants for each row execute function kinnso_internal.set_pilot_slot_type();

drop index kinnso_internal.pilot_participants_required_slot_idx;
create unique index pilot_participants_required_slot_idx
  on kinnso_internal.pilot_participants(run_id, pilot_cohort_role)
  where not walk_slot and not traveller_slot and pilot_cohort_role <> 'observer' and status <> 'withdrawn';

create function kinnso_internal.pilot_traveller_checks()
returns text[] language sql immutable set search_path = '' as $$
  select array['traveller_usability', 'privacy_support', 'alert_owner',
               'physical_ios', 'physical_android', 'voiceover', 'nvda']
$$;

create or replace function kinnso_internal.pilot_manual(code text)
returns boolean language sql immutable set search_path = '' as $$
  select code in ('guide_discovered', 'trip_recovered')
      or code = any(kinnso_internal.pilot_traveller_checks())
$$;

alter function kinnso_internal.pilot_reference_allowed(uuid,text,text,uuid,uuid)
  rename to pilot_non_traveller_reference_allowed;

create function kinnso_internal.pilot_reference_allowed(
  rid uuid, code text, kind text, eid uuid, p_participant_id uuid default null
) returns boolean language plpgsql stable set search_path = '' as $$
begin
  if exists (select 1 from kinnso_internal.pilot_runs where id = rid and run_type = 'traveller') then
    return (kind = 'manual' and eid = rid and p_participant_id is null
            and code = any(kinnso_internal.pilot_traveller_checks())) is true;
  end if;
  return kinnso_internal.pilot_non_traveller_reference_allowed(rid, code, kind, eid, p_participant_id);
end $$;

create function kinnso_internal.pilot_rehearsal_matches(
  run_record kinnso_internal.pilot_runs, rehearsal_id uuid
) returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from kinnso_internal.pilot_runs rehearsal
    where rehearsal.id = rehearsal_id and rehearsal.status = 'completed'
      and rehearsal.data_classification = 'synthetic'
      and rehearsal.candidate_release_sha = run_record.candidate_release_sha
      and rehearsal.run_type = run_record.run_type
  )
$$;

create function kinnso_internal.pilot_traveller_minimum(run_record kinnso_internal.pilot_runs)
returns integer language sql immutable set search_path = '' as $$
  select case run_record.data_classification when 'synthetic' then 2 when 'real' then 4 end
$$;

alter function kinnso_internal.pilot_begin_ready(kinnso_internal.pilot_runs)
  rename to pilot_non_traveller_begin_ready;

create function kinnso_internal.pilot_traveller_setup_ready(run_record kinnso_internal.pilot_runs)
returns boolean language sql stable set search_path = '' as $$
  select (
    run_record.run_type = 'traveller'
    and kinnso_internal.pilot_consent_identity(run_record) is not null
    and run_record.coordinator_reference is not null and run_record.support_owner_reference is not null
    and run_record.privacy_owner_reference is not null and run_record.alert_owner_reference is not null
    and run_record.private_channel_reference is not null
    and (run_record.data_classification = 'synthetic'
         or kinnso_internal.pilot_rehearsal_matches(run_record, run_record.synthetic_rehearsal_run_id))
  ) is true
$$;

create function kinnso_internal.pilot_begin_ready(r kinnso_internal.pilot_runs)
returns boolean language plpgsql stable set search_path = '' as $$
begin
  if r.run_type <> 'traveller' then
    return kinnso_internal.pilot_non_traveller_begin_ready(r)
      and (r.data_classification = 'synthetic'
           or kinnso_internal.pilot_rehearsal_matches(r, r.synthetic_rehearsal_run_id));
  end if;
  return kinnso_internal.pilot_traveller_setup_ready(r) and (
    select count(*) between kinnso_internal.pilot_traveller_minimum(r) and 6
         from kinnso_internal.pilot_participants
         where run_id = r.id and role = 'traveller' and pilot_cohort_role = 'required_traveller'
           and status <> 'withdrawn'
  ) is true;
end $$;

create function kinnso_internal.pilot_traveller_cohort_ready(run_record kinnso_internal.pilot_runs)
returns boolean language sql stable set search_path = '' as $$
  select (run_record.run_type = 'traveller' and run_record.acceptance_started_at is not null
    and count(*) between kinnso_internal.pilot_traveller_minimum(run_record) and 6
    and count(distinct account.id) filter (
      where slot.role = 'traveller' and slot.pilot_cohort_role = 'required_traveller'
        and slot.status = case when run_record.status = 'completed' then 'completed' else 'active' end
        and slot.consented_at > run_record.acceptance_started_at
        and slot.consent_version = run_record.participation_notice_version
        and slot.consent_digest = kinnso_internal.pilot_consent_identity(run_record)
        and account.deleted_at is null and (account.banned_until is null or account.banned_until <= now())
        and account.email_confirmed_at is not null and nullif(btrim(account.email), '') is not null
        and not exists (select 1 from public.creators creator
                        where creator.id = slot.user_id and creator.status in ('suspended', 'banned'))
    ) = count(*)) is true
  from kinnso_internal.pilot_participants slot
  left join auth.users account on account.id = slot.user_id
  where slot.run_id = run_record.id and slot.status <> 'withdrawn'
$$;

alter function kinnso_internal.pilot_execution_complete(uuid)
  rename to pilot_non_traveller_execution_complete;

create function kinnso_internal.pilot_execution_complete(rid uuid)
returns boolean language plpgsql stable set search_path = '' as $$
declare
  run_record kinnso_internal.pilot_runs;
  expected_codes text[] := kinnso_internal.pilot_traveller_checks();
begin
  select * into run_record from kinnso_internal.pilot_runs where id = rid;
  if not found then return false; end if;
  if run_record.run_type <> 'traveller' then
    return kinnso_internal.pilot_non_traveller_execution_complete(rid);
  end if;
  if run_record.status not in ('running', 'completed')
    or not kinnso_internal.pilot_begin_ready(run_record)
    or not kinnso_internal.pilot_traveller_cohort_ready(run_record)
    or exists (select 1 from kinnso_internal.pilot_content_intakes where run_id = rid)
    or exists (select 1 from kinnso_internal.pilot_collaborations where run_id = rid) then
    return false;
  end if;
  if run_record.data_classification = 'synthetic' then return true; end if;
  return (select count(*) = cardinality(expected_codes)
            and bool_and(check_row.category = 'manual' and check_row.code = any(expected_codes)
                         and check_row.status = 'pass' and check_row.observed_summary is not null)
          from kinnso_internal.pilot_check_rows(rid) check_row);
end $$;

alter function kinnso_internal.pilot_snapshot(uuid) rename to pilot_non_traveller_snapshot;

create function kinnso_internal.pilot_snapshot(p_run uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  run_record kinnso_internal.pilot_runs;
  snapshot jsonb;
  begin_facts jsonb;
  ready boolean;
  complete boolean;
begin
  select * into run_record from kinnso_internal.pilot_runs where id = p_run;
  if not found then return kinnso_internal.pilot_non_traveller_snapshot(p_run); end if;
  if run_record.run_type is distinct from 'traveller' then
    snapshot := kinnso_internal.pilot_non_traveller_snapshot(p_run);
    return jsonb_set(snapshot, '{beginFacts,syntheticRehearsalPassed}',
      to_jsonb(kinnso_internal.pilot_rehearsal_matches(
        run_record, run_record.synthetic_rehearsal_run_id)));
  end if;
  snapshot := kinnso_internal.pilot_base_snapshot(p_run);
  begin_facts := (snapshot->'beginFacts') || jsonb_build_object(
    'noticesPinned', kinnso_internal.pilot_consent_identity(run_record) is not null,
    'syntheticRehearsalPassed', kinnso_internal.pilot_rehearsal_matches(
      run_record, run_record.synthetic_rehearsal_run_id),
    'requiredRoles', (select coalesce(jsonb_agg(role order by id), '[]'::jsonb)
      from kinnso_internal.pilot_participants where run_id = p_run
        and role = 'traveller' and pilot_cohort_role = 'required_traveller' and status <> 'withdrawn')
  );
  ready := run_record.status in ('draft', 'recruiting') and kinnso_internal.pilot_begin_ready(run_record);
  complete := kinnso_internal.pilot_execution_complete(p_run);
  return jsonb_set(snapshot, '{run,runType}', '"traveller"') || jsonb_build_object(
    'beginFacts', begin_facts,
    'readiness', jsonb_build_object(
      'stage', case
        when run_record.status = 'completed' then 'completed'
        when run_record.status in ('paused', 'cancelled') then 'blocked'
        when complete then 'execution_complete'
        when run_record.status = 'running' then 'executing'
        when ready then 'ready_to_begin'
        else 'setup_incomplete' end,
      'readyToBegin', ready, 'executionComplete', complete, 'blockers', '[]'::jsonb)
  );
end $$;

alter function kinnso_internal.pilot_self_snapshot(kinnso_internal.pilot_runs,kinnso_internal.pilot_participants)
  rename to pilot_non_traveller_self_snapshot;

create function kinnso_internal.pilot_self_snapshot(
  r kinnso_internal.pilot_runs, p kinnso_internal.pilot_participants
) returns jsonb language plpgsql stable set search_path = '' as $$
begin
  if r.run_type = 'traveller' then
    return jsonb_set(kinnso_internal.pilot_base_self_snapshot(r, p), '{run,runType}', '"traveller"');
  end if;
  return kinnso_internal.pilot_non_traveller_self_snapshot(r, p);
end $$;

revoke all on function
  kinnso_internal.pilot_guard_run_type(),
  kinnso_internal.set_pilot_slot_type(),
  kinnso_internal.pilot_traveller_checks(),
  kinnso_internal.pilot_manual(text),
  kinnso_internal.pilot_reference_allowed(uuid,text,text,uuid,uuid),
  kinnso_internal.pilot_non_traveller_reference_allowed(uuid,text,text,uuid,uuid),
  kinnso_internal.pilot_rehearsal_matches(kinnso_internal.pilot_runs,uuid),
  kinnso_internal.pilot_traveller_minimum(kinnso_internal.pilot_runs),
  kinnso_internal.pilot_traveller_setup_ready(kinnso_internal.pilot_runs),
  kinnso_internal.pilot_begin_ready(kinnso_internal.pilot_runs),
  kinnso_internal.pilot_non_traveller_begin_ready(kinnso_internal.pilot_runs),
  kinnso_internal.pilot_traveller_cohort_ready(kinnso_internal.pilot_runs),
  kinnso_internal.pilot_execution_complete(uuid),
  kinnso_internal.pilot_non_traveller_execution_complete(uuid),
  kinnso_internal.pilot_snapshot(uuid),
  kinnso_internal.pilot_non_traveller_snapshot(uuid),
  kinnso_internal.pilot_self_snapshot(kinnso_internal.pilot_runs,kinnso_internal.pilot_participants),
  kinnso_internal.pilot_non_traveller_self_snapshot(kinnso_internal.pilot_runs,kinnso_internal.pilot_participants)
  from public, anon, authenticated, service_role;

create or replace function public.admin_apply_kinnso_pilot_command(p_request_id uuid, p_command jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id_ uuid := kinnso_internal.pilot_actor();
  member_id uuid;
  kind text := p_command->>'type';
  fields text[];
  field_name text;
  run_id_ uuid;
  entity_id_ uuid;
  run_record kinnso_internal.pilot_runs;
  slot kinnso_internal.pilot_participants;
  intake kinnso_internal.pilot_content_intakes;
  draft kinnso_internal.guide_drafts;
  check_row kinnso_internal.pilot_checks;
  prior kinnso_internal.requests;
  command_digest text;
  result jsonb;
  raw_code text;
  reason text;
  origin text;
  rehearsal_id uuid;
  content_version text;
  content_digest_ text;
  check_codes text[];
  next_status text;
  decision text;
  reference text;
  observation text;
  evidence_code text;
  evidence_kind text;
begin
  if not public.is_active_ops_role('admin') then raise exception 'FORBIDDEN'; end if;
  select id into member_id from public.kinnso_ops_members
    where user_id = actor_id_ and status = 'active' and role in ('admin', 'owner') for share;
  if not found then raise exception 'FORBIDDEN'; end if;

  fields := case kind
    when 'configureDistrictFieldPlan' then array['type','runId','expectedRevision','firstDay','minimumUnaided','criteriaRef']
    when 'assignWalkMarket' then array['type','runId','participantId','market','branch','expectedRevision']
    when 'bindWalkApproval' then array['type','runId','participantId','market','publicationId','expectedRevision']
    when 'decideWalkMarket' then array['type','runId','market','decision','reason','from','to','expectedRevision','reportDigest']
    when 'createRun' then array['type','id','name','dataClassification','candidateReleaseSha','environmentOrigin']
    when 'configureRun' then array['type','id','expectedRevision','participationNoticeVersion','privacyNoticeVersion',
      'participationNoticeDigest','privacyNoticeDigest','coordinatorReference','supportOwnerReference',
      'privacyOwnerReference','alertOwnerReference','privateChannelReference','syntheticRehearsalRunId']
    when 'setRunStatus' then array['type','id','expectedRevision','status','reason']
    when 'addParticipant' then array['type','id','runId','role','cohortRole','displayLabel']
    when 'setParticipantStatus' then array['type','id','expectedRevision','status','reason']
    when 'createInvite' then array['type','id','participantId','expectedRevision','expiresInHours']
    when 'revokeInvite' then array['type','id','participantId','expectedRevision','reason']
    when 'reviewContentIntake' then array['type','id','expectedRevision','decision','reason']
    when 'bindGuide' then array['type','intakeId','guideId','expectedRevision']
    when 'bindCollaboration' then array['type','id','runId','merchantParticipantId','creatorParticipantId','missionId']
    when 'setManualCheck' then array['type','id','expectedRevision','status','evidenceReference','observedSummary']
    when 'addEvidenceReference' then array['type','runId','checkCode','entityType','entityId','evidenceReference']
  end;
  if fields is null or p_request_id is null then raise exception 'INVALID'; end if;
  if kind = 'createRun' and p_command ? 'runType' then fields := array_append(fields, 'runType'); end if;
  if kind = 'decideWalkMarket' and p_command ? 'fieldReview' then fields := array_append(fields, 'fieldReview'); end if;
  if kind = 'addEvidenceReference' and p_command ? 'participantId' then fields := array_append(fields, 'participantId'); end if;
  if kind = 'configureRun' then
    if p_command ?| array['contentConsentVersion','contentConsentDigest'] then
      fields := fields || array['contentConsentVersion','contentConsentDigest'];
      content_version := kinnso_internal.pilot_text(p_command, 'contentConsentVersion', 1, 120);
      content_digest_ := p_command->>'contentConsentDigest';
    end if;
    foreach field_name in array array['participationNoticeDigest','privacyNoticeDigest','contentConsentDigest'] loop
      if field_name = 'contentConsentDigest' and content_version is null then continue; end if;
      if jsonb_typeof(p_command->field_name) is distinct from 'string'
         or length(p_command->>field_name) <> 64
         or (p_command->>field_name) !~ '^[0-9a-f]{64}$' then raise exception 'INVALID'; end if;
    end loop;
  end if;
  if kind = 'reviewContentIntake' and p_command->>'decision' = 'approve' then
    fields := fields || array['expectedDraftRevision','expectedContentDigest'];
    if jsonb_typeof(p_command->'expectedDraftRevision') is distinct from 'number'
       or coalesce(p_command->>'expectedDraftRevision','') !~ '^[1-9][0-9]{0,8}$'
       or jsonb_typeof(p_command->'expectedContentDigest') is distinct from 'string'
       or coalesce(p_command->>'expectedContentDigest','') !~ '^[a-f0-9]{64}$' then raise exception 'INVALID'; end if;
  end if;
  perform kinnso_internal.pilot_keys(p_command, fields);
  foreach field_name in array fields loop
    if field_name = 'id' or field_name like '%Id' then
      if p_command->field_name = 'null'::jsonb and (field_name = 'syntheticRehearsalRunId'
         or (field_name = 'participantId' and kind = 'addEvidenceReference')) then continue; end if;
      perform (kinnso_internal.pilot_text(p_command, field_name, 36, 36))::uuid;
    end if;
  end loop;
  if p_command ? 'expectedRevision' and (jsonb_typeof(p_command->'expectedRevision') <> 'number'
    or (p_command->>'expectedRevision') !~ '^[1-9][0-9]{0,8}$') then raise exception 'INVALID'; end if;
  if p_command ? 'reason' then reason := kinnso_internal.pilot_text(p_command, 'reason', 1, 1000); end if;

  perform pg_advisory_xact_lock(hashtextextended(actor_id_::text || p_request_id::text, 0));
  command_digest := kinnso_internal.request_digest(jsonb_build_array('pilot.ops', p_command)::text);
  select * into prior from kinnso_internal.requests where actor_id = actor_id_ and request_id = p_request_id;
  if found then
    if prior.digest <> command_digest then raise exception 'REQUEST_ID_REUSED'; end if;
    return prior.result || jsonb_build_object('_pilotReplay', true);
  end if;
  entity_id_ := coalesce((p_command->>'id')::uuid, (p_command->>'intakeId')::uuid, (p_command->>'entityId')::uuid);
  if kind = 'createRun' then
    origin := kinnso_internal.pilot_text(p_command, 'environmentOrigin', 1, 2048);
    if origin !~ '^https?://[^/@?#[:space:]]+$' then raise exception 'INVALID'; end if;
    insert into kinnso_internal.pilot_runs(
      id, name, data_classification, candidate_release_sha, environment_origin, created_by_ops_member_id, run_type
    ) values (
      entity_id_, kinnso_internal.pilot_text(p_command, 'name', 1, 200),
      kinnso_internal.pilot_text(p_command, 'dataClassification', 1, 20),
      kinnso_internal.pilot_text(p_command, 'candidateReleaseSha', 1, 80),
      origin, member_id, coalesce(p_command->>'runType', 'collaboration')
    ) returning * into run_record;
    check_codes := case when run_record.run_type = 'traveller' then kinnso_internal.pilot_traveller_checks()
      else array['creator_public','merchant_approved','mission_published','application_active','submission_approved',
        'notification_acknowledged','guide_discovered','guide_saved','trip_adopted','trip_revised','trip_recovered',
        'support_resolved','support_acknowledged','privacy_support','alert_owner','physical_ios','physical_android',
        'voiceover','nvda'] end;
    insert into kinnso_internal.pilot_checks(run_id, code, category)
      select run_record.id, code, case when kinnso_internal.pilot_manual(code) then 'manual' else 'derived' end
      from unnest(check_codes) code;
  else
    run_id_ := case when kind in ('configureRun','setRunStatus') then entity_id_ else (p_command->>'runId')::uuid end;
    if kind in ('createInvite','revokeInvite','setParticipantStatus') then
      select run_id into run_id_ from kinnso_internal.pilot_participants
        where id = case when kind = 'setParticipantStatus' then entity_id_ else (p_command->>'participantId')::uuid end;
    elsif kind in ('reviewContentIntake','bindGuide') then
      select run_id into run_id_ from kinnso_internal.pilot_content_intakes where id = entity_id_;
    elsif kind = 'setManualCheck' then
      select run_id into run_id_ from kinnso_internal.pilot_checks where id = entity_id_;
    end if;
    select * into run_record from kinnso_internal.pilot_runs where id = run_id_ for update;
    if not found then raise exception 'NOT_FOUND'; end if;
    if run_record.status in ('completed','cancelled') then raise exception 'CONFLICT'; end if;
    if run_record.status = 'paused' and kind not in ('setRunStatus','revokeInvite','setParticipantStatus') then
      raise exception 'CONFLICT';
    end if;
    if kind in ('configureRun','setRunStatus') and run_record.revision <> (p_command->>'expectedRevision')::integer then
      raise exception 'CONFLICT';
    end if;
    if run_record.run_type = 'traveller' and kind not in (
      'configureRun','setRunStatus','addParticipant','setParticipantStatus','createInvite','revokeInvite',
      'setManualCheck','addEvidenceReference'
    ) then raise exception 'CONFLICT'; end if;

    case kind
    when 'configureDistrictFieldPlan' then
      perform kinnso_internal.configure_district_field_plan(run_record, p_command);
    when 'assignWalkMarket','bindWalkApproval','decideWalkMarket' then
      perform kinnso_internal.apply_walk_field_command(run_record, p_command || jsonb_build_object('branchId', p_command->'branch'));
    when 'configureRun' then
      if run_record.status <> 'draft' or exists (
        select 1 from kinnso_internal.pilot_participants where run_id = run_record.id and user_id is not null
      ) then raise exception 'CONFLICT'; end if;
      if run_record.run_type = 'traveller' then
        content_version := null;
        content_digest_ := null;
      elsif content_version is null then
        raise exception 'INVALID';
      end if;
      rehearsal_id := (p_command->>'syntheticRehearsalRunId')::uuid;
      if rehearsal_id is not null and not kinnso_internal.pilot_rehearsal_matches(run_record, rehearsal_id) then
        raise exception 'CONFLICT';
      end if;
      update kinnso_internal.pilot_runs set
        participation_notice_digest = p_command->>'participationNoticeDigest',
        privacy_notice_digest = p_command->>'privacyNoticeDigest',
        content_consent_digest = content_digest_,
        participation_notice_version = kinnso_internal.pilot_text(p_command, 'participationNoticeVersion', 1, 120),
        privacy_notice_version = kinnso_internal.pilot_text(p_command, 'privacyNoticeVersion', 1, 120),
        content_consent_version = content_version,
        coordinator_reference = kinnso_internal.pilot_text(p_command, 'coordinatorReference', 1, 200),
        support_owner_reference = kinnso_internal.pilot_text(p_command, 'supportOwnerReference', 1, 200),
        privacy_owner_reference = kinnso_internal.pilot_text(p_command, 'privacyOwnerReference', 1, 200),
        alert_owner_reference = kinnso_internal.pilot_text(p_command, 'alertOwnerReference', 1, 200),
        private_channel_reference = kinnso_internal.pilot_text(p_command, 'privateChannelReference', 1, 200),
        synthetic_rehearsal_run_id = rehearsal_id, revision = revision + 1, updated_at = clock_timestamp()
      where id = run_record.id;
    when 'setRunStatus' then
      next_status := kinnso_internal.pilot_text(p_command, 'status', 1, 20);
      if not ((run_record.status = 'draft' and next_status in ('recruiting','cancelled'))
        or (run_record.status = 'recruiting' and next_status in ('running','paused','cancelled'))
        or (run_record.status = 'running' and next_status in ('paused','completed','cancelled'))
        or (run_record.status = 'paused' and next_status in ('recruiting','running','cancelled'))) then
        raise exception 'CONFLICT';
      end if;
      if next_status in ('recruiting','running') then
        if run_record.run_type = 'traveller' and run_record.status = 'paused' and next_status = 'recruiting'
          and run_record.acceptance_started_at is not null
          and kinnso_internal.pilot_traveller_setup_ready(run_record) then
          null;
        elsif kinnso_internal.pilot_begin_ready(run_record) is not true then
          raise exception 'CONFLICT';
        end if;
      end if;
      if next_status = 'completed' and run_record.run_type <> 'traveller' then
        perform 1 from public.guides guide
          join kinnso_internal.pilot_content_intakes source on source.guide_id = guide.id
          where source.run_id = run_record.id and source.status <> 'withdrawn' order by guide.id for share of guide;
        perform 1 from kinnso_internal.guide_drafts guide_draft
          join kinnso_internal.pilot_content_intakes source on source.guide_id = guide_draft.guide_id
          where source.run_id = run_record.id and source.status <> 'withdrawn' order by guide_draft.guide_id for share of guide_draft;
      end if;
      if next_status = 'completed' or (next_status = 'running' and run_record.run_type = 'traveller') then
        perform 1 from auth.users account
          join kinnso_internal.pilot_participants participant on participant.user_id = account.id
          where participant.run_id = run_record.id order by account.id for share of account;
        perform 1 from public.creators creator
          join kinnso_internal.pilot_participants participant on participant.user_id = creator.id
          where participant.run_id = run_record.id order by creator.id for share of creator;
      end if;
      if next_status = 'running' and run_record.run_type = 'traveller'
        and not kinnso_internal.pilot_traveller_cohort_ready(run_record) then raise exception 'CONFLICT'; end if;
      if next_status = 'completed' then
        if run_record.run_type <> 'traveller' then
          perform 1 from public.missions mission
            join kinnso_internal.pilot_collaborations binding on binding.mission_id = mission.id
            where binding.run_id = run_record.id and binding.status = 'active' for share of mission;
          perform 1 from public.mission_participants applicant
            join kinnso_internal.pilot_collaborations binding on binding.mission_id = applicant.mission_id
            where binding.run_id = run_record.id and binding.status = 'active' order by applicant.id for share of applicant;
          perform 1 from public.mission_milestone_submissions submission
            join public.mission_participants applicant on applicant.id = submission.mission_participant_id
            join kinnso_internal.pilot_collaborations binding on binding.mission_id = applicant.mission_id
            where binding.run_id = run_record.id and binding.status = 'active' order by submission.id for share of submission;
        elsif run_record.data_classification = 'real' then
          perform 1 from public.kinnso_ops_members operator_record
            where operator_record.id in (select captured_by_ops_member_id from kinnso_internal.pilot_evidence
                                         where run_id = run_record.id)
            order by operator_record.id for share;
        end if;
        if kinnso_internal.pilot_execution_complete(run_record.id) is not true then raise exception 'CONFLICT'; end if;
        update kinnso_internal.pilot_participants set status = 'completed', revision = revision + 1, updated_at = clock_timestamp()
          where run_id = run_record.id and pilot_cohort_role <> 'observer' and status = 'active';
      end if;
      update kinnso_internal.pilot_runs set status = next_status, revision = revision + 1,
        acceptance_started_at = case when next_status in ('recruiting','running')
          then coalesce(acceptance_started_at, clock_timestamp()) else acceptance_started_at end,
        updated_at = clock_timestamp() where id = run_record.id;
    when 'addParticipant' then
      if run_record.run_type = 'traveller' then
        if p_command->>'role' is distinct from 'traveller'
          or p_command->>'cohortRole' is distinct from 'required_traveller' then raise exception 'INVALID'; end if;
      elsif (select count(*) from kinnso_internal.pilot_participants where run_id = run_record.id) >= 20 then
        raise exception 'CONFLICT';
      end if;
      insert into kinnso_internal.pilot_participants(id, run_id, role, pilot_cohort_role, display_label)
        values (entity_id_, run_record.id, kinnso_internal.pilot_text(p_command, 'role', 1, 20),
          kinnso_internal.pilot_text(p_command, 'cohortRole', 1, 30), kinnso_internal.pilot_text(p_command, 'displayLabel', 1, 80));
    when 'setParticipantStatus' then
      select * into slot from kinnso_internal.pilot_participants where id = entity_id_ for update;
      next_status := kinnso_internal.pilot_text(p_command, 'status', 1, 20);
      if slot.revision <> (p_command->>'expectedRevision')::integer or slot.status in ('withdrawn','completed')
        or next_status not in ('active','paused','withdrawn') or next_status = slot.status
        or (next_status = 'active' and (slot.user_id is null or slot.consented_at is null
          or slot.consent_version is distinct from run_record.participation_notice_version
          or slot.consent_digest is null
          or slot.consent_digest is distinct from kinnso_internal.pilot_consent_identity(run_record))) then
        raise exception 'CONFLICT';
      end if;
      update kinnso_internal.pilot_participants set status = next_status, revision = revision + 1,
        updated_at = clock_timestamp() where id = slot.id;
      if next_status = 'withdrawn' then
        update kinnso_internal.pilot_invites set status = 'revoked' where participant_id = slot.id and status = 'active';
        if slot.role in ('creator','merchant') then
          update kinnso_internal.pilot_collaborations set status = 'retired', revision = revision + 1,
            updated_at = clock_timestamp() where run_id = run_record.id and status = 'active'
              and (creator_participant_id = slot.id or merchant_participant_id = slot.id);
        end if;
        if slot.role = 'creator' then
          update kinnso_internal.pilot_content_intakes set status = 'withdrawn', revision = revision + 1,
            updated_at = clock_timestamp()
            where run_id = run_record.id and creator_participant_id = slot.id and status <> 'withdrawn';
        end if;
      end if;
    when 'createInvite' then
      select * into slot from kinnso_internal.pilot_participants where id = (p_command->>'participantId')::uuid for update;
      if slot.revision is distinct from (p_command->>'expectedRevision')::integer
        or slot.status <> 'invited' or slot.user_id is not null then raise exception 'CONFLICT'; end if;
      if run_record.data_classification = 'real' and kinnso_internal.pilot_begin_ready(run_record) is not true then
        raise exception 'CONFLICT';
      end if;
      if jsonb_typeof(p_command->'expiresInHours') <> 'number' or (p_command->>'expiresInHours') !~ '^[0-9]{1,3}$'
        or (p_command->>'expiresInHours')::int not between 1 and 168 then raise exception 'INVALID'; end if;
      update kinnso_internal.pilot_invites set status = 'revoked' where participant_id = slot.id and status = 'active';
      update kinnso_internal.pilot_participants set revision = revision + 1, updated_at = clock_timestamp() where id = slot.id;
      raw_code := encode(extensions.gen_random_bytes(32), 'hex');
      insert into kinnso_internal.pilot_invites(id, participant_id, code_hash, expires_at, created_by_ops_member_id)
        values (entity_id_, slot.id, extensions.digest(raw_code, 'sha256'),
          clock_timestamp() + make_interval(hours => (p_command->>'expiresInHours')::int), member_id);
    when 'revokeInvite' then
      select * into slot from kinnso_internal.pilot_participants where id = (p_command->>'participantId')::uuid for update;
      if slot.revision is distinct from (p_command->>'expectedRevision')::integer then raise exception 'CONFLICT'; end if;
      update kinnso_internal.pilot_invites set status = 'revoked'
        where id = entity_id_ and participant_id = slot.id and status = 'active';
      if not found then raise exception 'CONFLICT'; end if;
      update kinnso_internal.pilot_participants set revision = revision + 1, updated_at = clock_timestamp() where id = slot.id;
    when 'bindGuide' then
      select * into intake from kinnso_internal.pilot_content_intakes where id = entity_id_ for update;
      if intake.revision <> (p_command->>'expectedRevision')::int or intake.status in ('published','withdrawn') then
        raise exception 'CONFLICT';
      end if;
      perform 1 from public.guides guide join kinnso_internal.pilot_participants participant
        on participant.id = intake.creator_participant_id and participant.user_id = guide.creator_id and participant.status = 'active'
        where guide.id = (p_command->>'guideId')::uuid and guide.status <> 'withdrawn' for update of guide;
      if not found then raise exception 'FORBIDDEN'; end if;
      if exists (select 1 from kinnso_internal.pilot_content_intakes
                 where guide_id = (p_command->>'guideId')::uuid and id <> intake.id) then raise exception 'CONFLICT'; end if;
      update kinnso_internal.pilot_content_intakes set guide_id = (p_command->>'guideId')::uuid, status = 'submitted',
        guide_draft_revision = null, content_digest = null, reviewed_guide_version = null, revision = revision + 1,
        updated_at = clock_timestamp() where id = intake.id;
    when 'reviewContentIntake' then
      select * into intake from kinnso_internal.pilot_content_intakes where id = entity_id_ for update;
      if intake.revision <> (p_command->>'expectedRevision')::int
        or intake.status not in ('submitted','rejected','approved','published') then raise exception 'CONFLICT'; end if;
      decision := kinnso_internal.pilot_text(p_command, 'decision', 1, 20);
      if decision not in ('approve','reject') then raise exception 'INVALID'; end if;
      if decision = 'approve' then
        perform 1 from public.guides guide join kinnso_internal.pilot_participants participant
          on participant.id = intake.creator_participant_id and participant.user_id = guide.creator_id and participant.status = 'active'
          join public.creators creator on creator.id = participant.user_id and creator.status = 'active'
          where guide.id = intake.guide_id and guide.status <> 'withdrawn' for update of guide;
        if not found or intake.author_consent_version <> run_record.content_consent_version then raise exception 'CONFLICT'; end if;
        select * into draft from kinnso_internal.guide_drafts where guide_id = intake.guide_id for update;
        if not found then raise exception 'CONFLICT'; end if;
        if exists (select 1 from public.guides where id = intake.guide_id and nullif(btrim(cover_url), '') is not null)
          and (intake.cover_rights_confirmed is distinct from true or nullif(btrim(intake.cover_rights_evidence_reference), '') is null)
          then raise exception 'CONFLICT'; end if;
        if draft.revision is distinct from (p_command->>'expectedDraftRevision')::integer
           or kinnso_internal.pilot_review_digest(draft.payload, intake) is distinct from p_command->>'expectedContentDigest' then
          raise exception 'CONFLICT';
        end if;
      end if;
      update kinnso_internal.pilot_content_intakes set
        status = case when decision = 'approve' then 'approved' else 'rejected' end,
        guide_draft_revision = case when decision = 'approve' then draft.revision end,
        content_digest = case when decision = 'approve' then kinnso_internal.pilot_review_digest(draft.payload, intake) end,
        reviewed_guide_version = (select max(version) from public.guide_versions where guide_id = intake.guide_id),
        review_reason = reason, reviewed_by_ops_member_id = member_id, reviewed_at = clock_timestamp(),
        revision = revision + 1, updated_at = clock_timestamp() where id = intake.id;
    when 'bindCollaboration' then
      if (p_command->>'merchantParticipantId')::uuid = (p_command->>'creatorParticipantId')::uuid then
        raise exception 'INVALID';
      end if;
      if not exists (
        select 1 from kinnso_internal.pilot_participants creator_slot
        join kinnso_internal.pilot_participants merchant_slot on merchant_slot.run_id = creator_slot.run_id
        join public.merchant_profiles merchant on merchant.user_id = merchant_slot.user_id and merchant.status = 'active'
        join public.missions mission on mission.merchant_profile_id = merchant.id
        where creator_slot.id = (p_command->>'creatorParticipantId')::uuid
          and merchant_slot.id = (p_command->>'merchantParticipantId')::uuid
          and creator_slot.run_id = run_record.id and creator_slot.role = 'creator' and merchant_slot.role = 'merchant'
          and creator_slot.status = 'active' and merchant_slot.status = 'active' and mission.id = (p_command->>'missionId')::uuid
      ) or exists (select 1 from kinnso_internal.pilot_collaborations
                   where mission_id = (p_command->>'missionId')::uuid
                     and (status = 'active' or run_id <> run_record.id)) then raise exception 'CONFLICT'; end if;
      insert into kinnso_internal.pilot_collaborations(id, run_id, merchant_participant_id, creator_participant_id, mission_id)
        values (entity_id_, run_record.id, (p_command->>'merchantParticipantId')::uuid,
          (p_command->>'creatorParticipantId')::uuid, (p_command->>'missionId')::uuid);
    when 'setManualCheck' then
      select * into check_row from kinnso_internal.pilot_checks where id = entity_id_ for update;
      if not kinnso_internal.pilot_manual(check_row.code) then raise exception 'INVALID'; end if;
      if run_record.status <> 'running' or run_record.acceptance_started_at is null
        or clock_timestamp() <= run_record.acceptance_started_at
        or check_row.revision <> (p_command->>'expectedRevision')::int then raise exception 'CONFLICT'; end if;
      next_status := kinnso_internal.pilot_text(p_command, 'status', 1, 20);
      reference := kinnso_internal.pilot_text(p_command, 'evidenceReference', 1, 500, true);
      observation := kinnso_internal.pilot_text(p_command, 'observedSummary', 1, 1000, true);
      if next_status not in ('not_run','pass','fail','blocked')
        or (next_status = 'pass' and (reference is null or observation is null)) then raise exception 'INVALID'; end if;
      if next_status = 'pass' and not kinnso_internal.pilot_manual_evidence(
        run_record.id, check_row.code, reference, clock_timestamp()
      ) then raise exception 'CONFLICT'; end if;
      update kinnso_internal.pilot_checks set status = next_status, evidence_reference = reference,
        observed_summary = observation, revision = revision + 1, updated_by_ops_member_id = member_id,
        updated_at = clock_timestamp() where id = entity_id_;
    when 'addEvidenceReference' then
      if run_record.status <> 'running' or run_record.acceptance_started_at is null
        or clock_timestamp() <= run_record.acceptance_started_at then raise exception 'CONFLICT'; end if;
      evidence_code := kinnso_internal.pilot_text(p_command, 'checkCode', 1, 100);
      evidence_kind := kinnso_internal.pilot_text(p_command, 'entityType', 1, 40);
      reference := kinnso_internal.pilot_text(p_command, 'evidenceReference', 1, 500, true);
      if not exists (select 1 from kinnso_internal.pilot_checks where run_id = run_record.id and code = evidence_code)
        or kinnso_internal.pilot_reference_allowed(run_record.id, evidence_code, evidence_kind, entity_id_,
             (p_command->>'participantId')::uuid) is not true
        or (kinnso_internal.pilot_manual(evidence_code) and reference is null) then raise exception 'INVALID'; end if;
      insert into kinnso_internal.pilot_evidence(run_id, check_code, entity_type, entity_id, participant_id,
        evidence_reference, captured_by_ops_member_id, captured_at)
        values (run_record.id, evidence_code, evidence_kind, entity_id_, (p_command->>'participantId')::uuid,
          reference, member_id, clock_timestamp());
    else raise exception 'INVALID';
    end case;
  end if;

  perform public.ops_audit_log_append('pilot', coalesce(entity_id_, run_record.id), 'pilot.' || kind, reason,
    jsonb_build_object('runId', run_record.id));
  result := jsonb_build_object('snapshot', kinnso_internal.pilot_snapshot(run_record.id));
  if kind = 'createInvite' then
    result := result || jsonb_build_object('invite', jsonb_build_object('id', entity_id_, 'participantId', slot.id,
      'expiresAt', (select expires_at from kinnso_internal.pilot_invites where id = entity_id_)));
  end if;
  insert into kinnso_internal.requests(actor_id, request_id, digest, result)
    values (actor_id_, p_request_id, command_digest, result);
  if raw_code is not null then result := result || jsonb_build_object('inviteCode', raw_code); end if;
  return result || jsonb_build_object('_pilotReplay', false);
exception
  when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation then
    raise exception 'INVALID';
  when unique_violation then raise exception 'CONFLICT';
end $$;

create or replace function public.can_use_kinnso_traveller_pilot(p_run_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  actor_id uuid;
begin
  actor_id := kinnso_internal.pilot_actor();
  return exists (
    select 1 from kinnso_internal.pilot_runs run
    join kinnso_internal.pilot_participants participant on participant.run_id = run.id
    where run.id = p_run_id and run.run_type = 'traveller' and run.status = 'running'
      and participant.user_id = actor_id and participant.status = 'active'
      and participant.role = 'traveller' and participant.pilot_cohort_role = 'required_traveller'
      and participant.consented_at > run.acceptance_started_at
      and participant.consent_version = run.participation_notice_version
      and participant.consent_digest = kinnso_internal.pilot_consent_identity(run)
  );
exception when raise_exception then
  if sqlerrm in ('unauthenticated', 'FORBIDDEN') then return false; end if;
  raise;
end $$;

notify pgrst, 'reload schema';
commit;
