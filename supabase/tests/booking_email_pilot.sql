-- Exercise real booking RPCs and worker claims. Run against an isolated database.
\set ON_ERROR_STOP on
begin;

do $$
declare
  creator constant uuid := gen_random_uuid();
  traveller constant uuid := gen_random_uuid();
  outsider constant uuid := gen_random_uuid();
  operator_id constant uuid := gen_random_uuid();
  creator_session constant uuid := gen_random_uuid();
  traveller_session constant uuid := gen_random_uuid();
  outsider_session constant uuid := gen_random_uuid();
  operator_session constant uuid := gen_random_uuid();
  guide constant uuid := gen_random_uuid();
  pilot constant uuid := gen_random_uuid();
  second_pilot constant uuid := gen_random_uuid();
  request_key constant uuid := gen_random_uuid();
  start_date constant date := current_date + 14;
  deadline constant timestamptz := clock_timestamp() + interval '40 minutes';
  booking uuid;
  duplicate uuid;
  requested uuid;
  accepted uuid;
  unrelated_row uuid;
  result jsonb;
begin
  if exists (select 1 from public.email_outbox) or kinnso_internal.email_outbox_enabled()
    or (select count(*) from kinnso_internal.booking_email_pilots) <> 0 then
    raise exception 'use an isolated database with an empty outbox and disabled delivery';
  end if;
  insert into auth.users (id,email,email_confirmed_at) values
    (creator,'fixture-creator@booking-pilot.example.org',now()),
    (traveller,'fixture-traveller@booking-pilot.example.org',now()),
    (outsider,'fixture-outsider@booking-pilot.example.org',now()),
    (operator_id,'fixture-operator@booking-pilot.example.org',now());
  insert into auth.sessions (id,user_id) values
    (creator_session,creator),(traveller_session,traveller),(outsider_session,outsider),(operator_session,operator_id);
  insert into public.kinnso_ops_members (user_id,display_name,role,status) values (operator_id,'Pilot fixture operator','owner','active');
  insert into public.creators (id,status,handle,display_name,public_profile)
    values (creator,'active','pilot-fixture-creator','Pilot creator','{"languages":["en"]}')
    on conflict (id) do update set status = excluded.status, handle = excluded.handle,
      display_name = excluded.display_name, public_profile = excluded.public_profile;
  insert into public.guides (id,creator_id,creator_handle,creator_name,slug,title,summary,city,status,synthetic,published_at,place_verified_at,source_refs)
    values (guide,creator,'pilot-fixture-creator','Pilot creator','pilot-fixture-guide','Pilot fixture guide','Verifies the booking email pilot.','fixture','published',false,now(),now(),
      '[{"url":"https://example.org/fixture"}]');
  insert into public.guide_versions (guide_id,version,content) values (guide,1,'{}');
  insert into kinnso_internal.guide_version_attestations (guide_id,version,attester_id,rights_basis,statement,statement_hash)
    values (guide,1,creator,'original','This is an attestation fixture for isolated tests.',repeat('0',64));

  if has_function_privilege('anon','public.kinnso_ops_booking_email_pilot(text,uuid,uuid,uuid,uuid,date,date,timestamptz)','execute')
    or has_function_privilege('authenticated','public.kinnso_booking_email_worker_scope()','execute')
    or has_function_privilege('authenticated','public.kinnso_claim_booking_pilot_email(uuid,uuid)','execute')
    or has_table_privilege('service_role','kinnso_internal.booking_email_pilots','select') then
    raise exception 'unexpected grants for pilot credentials';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'session_id',outsider_session,'role','authenticated')::text,true);
  begin
    perform public.kinnso_ops_booking_email_pilot('arm',pilot,guide,traveller,creator,start_date,start_date,deadline);
    raise exception 'non-operator armed a pilot';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.kinnso_ops_booking_email_pilot_status(pilot);
    raise exception 'non-operator read a pilot';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',operator_id,'session_id',operator_session,'role','authenticated')::text,true);
  if public.kinnso_ops_booking_email_pilot_creator(guide) is distinct from creator then
    raise exception 'no eligible creator resolved for the guide';
  end if;
  if public.kinnso_booking_email_preferences() is distinct from
    '{"emailEnabled":null,"automaticBookingEmail":false,"participatingInPilot":false}'::jsonb then
    raise exception 'unconfigured preferences were converted to an explicit choice';
  end if;
  insert into kinnso_internal.notification_preferences values (creator,'email',false);
  begin
    perform public.kinnso_ops_booking_email_pilot('check',pilot,guide,traveller,creator,start_date,start_date,null);
    raise exception 'opt-out was ignored by preflight';
  exception when raise_exception then
    if sqlerrm <> 'invalid_pilot_recipients' then raise; end if;
  end;
  delete from kinnso_internal.notification_preferences where actor_id = creator and channel = 'email';

  result := public.kinnso_ops_booking_email_pilot('arm',pilot,guide,traveller,creator,start_date,start_date,deadline);
  if result->>'active' is distinct from 'true' or public.kinnso_booking_email_worker_scope()->>'id' is distinct from pilot::text then
    raise exception 'worker did not recognize the scoped pilot';
  end if;
  result := public.kinnso_ops_booking_email_pilot_status(null);
  if result->>'id' is distinct from pilot::text or result->>'state' is distinct from 'active'
    or result->'events' is distinct from '[]'::jsonb or result ? 'travellerId' or result ? 'creatorId' then
    raise exception 'unexpected Ops pilot status projection';
  end if;
  result := public.kinnso_ops_booking_email_pilot('arm',pilot,guide,traveller,creator,start_date,start_date,deadline);
  if public.kinnso_ops_booking_email_pilot('arm',pilot,guide,traveller,creator,start_date,start_date,deadline) is distinct from result then
    raise exception 'arming the same pilot was not replay-safe';
  end if;
  begin
    perform public.kinnso_ops_set_email_outbox(true);
    raise exception 'global activation overlapped a pilot';
  exception when raise_exception then
    if sqlerrm <> 'revision_conflict' then raise; end if;
  end;

  -- The fixture shares a rollback transaction while the live request starts after arming.
  update kinnso_internal.booking_email_pilots set armed_at = transaction_timestamp() where id = pilot;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',creator,'session_id',creator_session,'role','authenticated')::text,true);
  perform public.apply_kinnso_inbox_command(gen_random_uuid(), '{"type":"setPreference","channel":"email","enabled":false}');
  if public.kinnso_booking_email_preferences() is distinct from
    '{"emailEnabled":false,"automaticBookingEmail":false,"participatingInPilot":true}'::jsonb then
    raise exception 'participant did not see their saved opt-out';
  end if;
  perform public.apply_kinnso_inbox_command(gen_random_uuid(), '{"type":"setPreference","channel":"email","enabled":true}');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'session_id',outsider_session,'role','authenticated')::text,true);
  if public.kinnso_booking_email_preferences()->>'participatingInPilot' is distinct from 'false' then
    raise exception 'an unrelated account could see an active pilot';
  end if;
  perform public.kinnso_request_booking(guide,start_date,null,1,'Unrelated traveller');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',traveller,'session_id',traveller_session,'role','authenticated')::text,true);
  perform public.kinnso_request_booking(guide,start_date + 1,null,1,'Unrelated dates');
  if exists (select 1 from public.email_outbox) then raise exception 'unrelated booking was enqueued'; end if;
  result := public.kinnso_request_booking_once(request_key,guide,start_date,null,1,'Scoped request');
  select booking_id into strict booking from kinnso_internal.booking_email_pilots where id = pilot;
  if booking is null or result->>'id' is distinct from booking::text then raise exception 'pilot did not bind the booking'; end if;
  if public.kinnso_request_booking_once(request_key,guide,start_date,null,1,'Scoped request') is distinct from result then
    raise exception 'identical retry did not recover the original booking';
  end if;
  begin
    perform public.kinnso_request_booking_once(request_key,guide,start_date,null,2,'Scoped request');
    raise exception 'changed retry was accepted';
  exception when raise_exception then
    if sqlerrm <> 'idempotency_conflict' then raise; end if;
  end;
  if (select count(*) from public.booking_requests where traveler_user_id = traveller and message = 'Scoped request') <> 1
    or (select count(*) from kinnso_internal.inbox_events where entity_id = booking and event_type = 'booking.requested') <> 1 then
    raise exception 'same-key replay duplicated a booking or inbox event';
  end if;
  perform public.kinnso_request_booking(guide,start_date,null,1,'Duplicate request');
  select id into strict duplicate from public.booking_requests where message = 'Duplicate request';

  perform set_config('request.jwt.claims',jsonb_build_object('sub',creator,'session_id',creator_session,'role','authenticated')::text,true);
  perform public.kinnso_respond_booking_request(booking,'accepted');
  if public.kinnso_creator_booking_response_state(booking)->>'status' is distinct from 'accepted' then
    raise exception 'creator reconciliation did not report the accepted booking';
  end if;
  perform public.kinnso_respond_booking_request(duplicate,'declined');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',traveller,'session_id',traveller_session,'role','authenticated')::text,true);
  if public.kinnso_request_booking_once(request_key,guide,start_date,null,1,'Scoped request')->>'status' is distinct from 'accepted' then
    raise exception 'traveller retry did not report the current booking status';
  end if;
  begin
    perform public.kinnso_creator_booking_response_state(booking);
    raise exception 'traveller read the creator reconciliation endpoint';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.email_outbox where booking_email_pilot_id = pilot and entity_id = booking) <> 2
    or (select count(*) from public.email_outbox) <> 2 then raise exception 'the pilot must queue exactly its two events'; end if;
  select id into strict requested from public.email_outbox where entity_id = booking and event_type = 'booking.requested' and recipient_user_id = creator;
  select id into strict accepted from public.email_outbox where entity_id = booking and event_type = 'booking.accepted' and recipient_user_id = traveller;
  insert into public.email_outbox (recipient_user_id,event_type,entity_type,entity_id)
    values (outsider,'booking.requested','booking_request',gen_random_uuid()) returning id into unrelated_row;
  if public.kinnso_claim_booking_pilot_email(pilot,unrelated_row) or public.kinnso_claim_booking_pilot_email(pilot,accepted) then
    raise exception 'worker claimed an unrelated or out-of-order email';
  end if;

  insert into public.notification_mutes (user_id,event_type,muted) values (creator,'booking.requested',true);
  if public.kinnso_claim_booking_pilot_email(pilot,requested) then raise exception 'worker ignored a new event mute'; end if;
  delete from public.notification_mutes where user_id = creator and event_type = 'booking.requested';
  if not public.kinnso_claim_booking_pilot_email(pilot,requested) then raise exception 'authorized request email was not claimed'; end if;
  if public.kinnso_claim_booking_pilot_email(pilot,requested) then raise exception 'duplicate claims were allowed'; end if;
  update public.email_outbox set status = 'sent', provider_message_id = 'fixture-request-receipt' where id = requested;
  insert into kinnso_internal.notification_preferences values (traveller,'email',false);
  if public.kinnso_claim_booking_pilot_email(pilot,accepted) then raise exception 'worker ignored a new opt-out'; end if;
  delete from kinnso_internal.notification_preferences where actor_id = traveller and channel = 'email';
  if not public.kinnso_claim_booking_pilot_email(pilot,accepted) then raise exception 'authorized acceptance email was not claimed'; end if;
  update public.email_outbox set status = 'sent', provider_message_id = 'fixture-acceptance-receipt' where id = accepted;
  delete from public.email_outbox where id = unrelated_row;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',operator_id,'session_id',operator_session,'role','authenticated')::text,true);
  perform public.kinnso_ops_booking_email_pilot('revoke',pilot,null,null,null,null,null,null);
  if public.kinnso_booking_email_worker_scope()->>'mode' is distinct from 'off'
    or public.kinnso_claim_booking_pilot_email(pilot,accepted) then raise exception 'revocation allowed another claim'; end if;
  perform public.kinnso_ops_booking_email_pilot('arm',second_pilot,guide,traveller,creator,start_date,start_date,deadline);
  update kinnso_internal.booking_email_pilots set armed_at = now() - interval '2 minutes', expires_at = now() - interval '1 minute', booking_id = booking
    where id = second_pilot;
  insert into public.email_outbox (recipient_user_id,event_type,entity_type,entity_id,booking_email_pilot_id)
    values (creator,'booking.requested','booking_request',duplicate,second_pilot) returning id into unrelated_row;
  if public.kinnso_booking_email_worker_scope()->>'mode' is distinct from 'off'
    or public.kinnso_claim_booking_pilot_email(second_pilot,unrelated_row) then raise exception 'expiry allowed another claim'; end if;
  result := public.kinnso_ops_booking_email_pilot_status(null);
  if result->>'id' is distinct from second_pilot::text or result->>'state' is distinct from 'expired'
    or result->>'pending' is distinct from '1' then raise exception 'expired pilot with queued mail could not be recovered'; end if;
  perform public.kinnso_ops_booking_email_pilot('revoke',second_pilot,null,null,null,null,null,null);
  if (select status from public.email_outbox where id = unrelated_row) is distinct from 'failed'
    or kinnso_internal.email_outbox_enabled() then raise exception 'pilot closure did not reconcile pending mail'; end if;
  begin
    perform public.kinnso_ops_booking_email_pilot_status(null);
    raise exception 'discovery returned a closed pilot without outstanding mail';
  exception when raise_exception then
    if sqlerrm <> 'pilot_not_found' then raise; end if;
  end;
  result := public.kinnso_ops_booking_email_pilot_status(second_pilot);
  if result->>'state' is distinct from 'revoked' or result->>'failed' is distinct from '1' then
    raise exception 'history lookup lost the closed pilot';
  end if;
  update public.email_outbox set status = 'sending' where id = unrelated_row;
  result := public.kinnso_ops_booking_email_pilot_status(null);
  if result->>'id' is distinct from second_pilot::text or result->>'state' is distinct from 'revoked'
    or result->>'sending' is distinct from '1' then raise exception 'closed pilot with in-flight mail could not be recovered'; end if;
end $$;

rollback;
