\set ON_ERROR_STOP on
begin;

do $$
declare
  admin_id constant uuid := gen_random_uuid();
  analyst_id constant uuid := gen_random_uuid();
  traveler_id constant uuid := gen_random_uuid();
  merchant_user constant uuid := gen_random_uuid();
  admin_session uuid := gen_random_uuid();
  analyst_session uuid := gen_random_uuid();
  traveler_session constant uuid := gen_random_uuid();
  merchant_profile constant uuid := gen_random_uuid();
  experience_id constant uuid := gen_random_uuid();
  slot_id constant uuid := gen_random_uuid();
  closed_slot constant uuid := gen_random_uuid();
  booking_id constant uuid := gen_random_uuid();
  result jsonb;
  console jsonb;
  terms jsonb;
  first_expires timestamptz;
  second_expires timestamptz;
  role_name text;
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use an isolated database with paid booking, fake checkout and email off';
  end if;
  foreach role_name in array array['anon', 'service_role'] loop
    if has_function_privilege(role_name, 'public.get_ops_booking_pilot_console()', 'execute')
      or has_function_privilege(role_name, 'public.admin_set_booking_pilot_approval(text,uuid,integer,text,integer,text)', 'execute')
      or has_function_privilege(role_name, 'public.admin_revoke_booking_pilot_approval(uuid,uuid,text)', 'execute')
      or has_function_privilege(role_name, 'public.get_booking_refund_verification_terms(uuid)', 'execute') then
      raise exception '% received a pilot operations grant', role_name;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'kinnso_internal.booking_pilot_approvals', 'SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'pilot approvals table was exposed';
  end if;

  insert into auth.users(id,email,email_confirmed_at) values
    (admin_id,'stage9-admin@example.invalid',now()), (analyst_id,'stage9-analyst@example.invalid',now()),
    (traveler_id,'Stage9-Traveler@Example.Invalid',now()), (merchant_user,'stage9-merchant@example.invalid',now());
  insert into auth.sessions(id,user_id) values
    (admin_session,admin_id), (analyst_session,analyst_id), (traveler_session,traveler_id);
  insert into public.kinnso_ops_members(user_id,display_name,role,status) values
    (admin_id,'Stage9 admin','admin','active'), (analyst_id,'Stage9 analyst','analyst','active');
  insert into public.merchant_profiles(id,user_id,company_name,contact_email)
    values (merchant_profile,merchant_user,'Stage9 merchant','stage9-merchant@example.invalid');
  insert into public.experiences(id,merchant_profile_id,slug,title,city,price_amount,currency,status,published_at)
    values (experience_id,merchant_profile,'stage9-pilot-ops','Stage9 pilot walk','Hong Kong',1200,'HKD','published',now());
  insert into public.experience_availability(id,experience_id,date,capacity,status) values
    (slot_id,experience_id,current_date + 9,4,'open'), (closed_slot,experience_id,current_date + 10,4,'closed');

  perform set_config('request.jwt.claims',jsonb_build_object('sub',analyst_id,'session_id',analyst_session)::text,true);
  set local role authenticated;
  console := public.get_ops_booking_pilot_console();
  if console->>'canManage' is distinct from 'false'
    or jsonb_array_length(console->'approvals') <> 0
    or not console->'slots' @> jsonb_build_array(jsonb_build_object('availabilityId',slot_id)) then
    raise exception 'analyst console snapshot incorrect';
  end if;
  begin
    perform public.admin_set_booking_pilot_approval('stage9-traveler@example.invalid',slot_id,1,'Stage9 denied',24,'Denied');
    raise exception 'analyst granted a pilot approval';
  exception when insufficient_privilege then if sqlerrm <> 'forbidden' then raise; end if; end;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'session_id',admin_session)::text,true);
  set local role authenticated;
  result := public.admin_set_booking_pilot_approval(
    'stage9-traveler@example.invalid',slot_id,2,'STAGE9-001',24,'Approved local rehearsal');
  if result->>'travelerUserId' is distinct from traveler_id::text or (result->>'replacedExisting')::boolean then
    raise exception 'admin grant returned unexpected facts';
  end if;
  reset role;
  select expires_at into first_expires from kinnso_internal.booking_pilot_approvals
    where traveler_user_id = traveler_id and availability_id = slot_id;
  if first_expires <= clock_timestamp() + interval '23 hours' or first_expires > clock_timestamp() + interval '25 hours' then
    raise exception 'approval expiry did not use the requested bounded duration';
  end if;
  set local role authenticated;
  result := public.admin_set_booking_pilot_approval(
    'STAGE9-TRAVELER@example.invalid',slot_id,3,'STAGE9-002',48,'Expanded after review');
  if not (result->>'replacedExisting')::boolean or (result->>'seatLimit')::int <> 3 then
    raise exception 'approval update was not idempotent on one key';
  end if;
  reset role;
  select expires_at into second_expires from kinnso_internal.booking_pilot_approvals
    where traveler_user_id = traveler_id and availability_id = slot_id;
  if second_expires <= first_expires + interval '23 hours' then raise exception 'approval expiry not extended'; end if;

  if (select count(*) from kinnso_internal.booking_pilot_approvals where traveler_user_id = traveler_id) <> 1
    or (select seat_limit from kinnso_internal.booking_pilot_approvals where traveler_user_id = traveler_id) <> 3
    or (select count(*) from public.ops_audit_log where entity_type = 'booking_pilot_approval'
      and entity_id = slot_id and action in ('booking_pilot.approval_granted','booking_pilot.approval_updated')) <> 2 then
    raise exception 'approval update or audit trail missing';
  end if;
  if not exists (select 1 from public.ops_audit_log where action = 'booking_pilot.approval_granted'
      and metadata->>'traveler_user_id' = traveler_id::text and metadata->>'approval_reference' = 'STAGE9-001') then
    raise exception 'approval audit missing acting operator identity or details';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'session_id',admin_session)::text,true);
  set local role authenticated;
  begin
    perform public.admin_set_booking_pilot_approval('missing-user@example.invalid',slot_id,1,'Stage9',24,'Invalid');
    raise exception 'unknown user was approved';
  exception when raise_exception then if sqlerrm <> 'pilot_traveler_not_eligible' then raise; end if; end;
  begin
    perform public.admin_set_booking_pilot_approval('stage9-traveler@example.invalid',closed_slot,1,'Stage9',24,'Invalid');
    raise exception 'closed slot was approved';
  exception when raise_exception then if sqlerrm <> 'pilot_slot_unavailable' then raise; end if; end;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',analyst_id,'session_id',analyst_session)::text,true);
  set local role authenticated;
  console := public.get_ops_booking_pilot_console();
  if jsonb_array_length(console->'approvals') <> 1 or console->'approvals'->0->>'travelerEmail' <> 'Stage9-Traveler@Example.Invalid'
    or console->'approvals'->0->>'status' <> 'active' then
    raise exception 'analyst could not see approval audit view';
  end if;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'session_id',admin_session)::text,true);
  set local role authenticated;
  if public.admin_revoke_booking_pilot_approval(traveler_id,slot_id,'Withdraw during local rehearsal') is distinct from true then
    raise exception 'approval did not revoke';
  end if;
  begin
    perform public.admin_revoke_booking_pilot_approval(traveler_id,slot_id,'Second revoke');
    raise exception 'duplicate revoke succeeded';
  exception when raise_exception then if sqlerrm <> 'approval_not_found' then raise; end if; end;
  reset role;
  if not exists (select 1 from kinnso_internal.booking_pilot_approvals
      where traveler_user_id = traveler_id and revoked_at is not null)
    or not exists (select 1 from public.ops_audit_log where action = 'booking_pilot.approval_revoked'
      and actor_ops_member_id = (select id from public.kinnso_ops_members where user_id = admin_id)) then
    raise exception 'revocation state or audit missing';
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',traveler_id,'session_id',traveler_session)::text,true);
  set local role authenticated;
  if exists (select 1 from public.list_my_booking_pilot_slots(experience_id)) then raise exception 'revoked approval still issued capacity'; end if;
  reset role;

  insert into public.bookings(id,experience_id,availability_id,traveler_user_id,qty,unit_amount,total_amount,currency,stripe_checkout_session_id)
    values (booking_id,experience_id,slot_id,traveler_id,1,1200,1200,'HKD','cs_stage9_terms');
  insert into public.booking_payment_exceptions(
    booking_id,reason,payment_intent_id,amount_total,currency,metadata
  ) values (booking_id,'capacity_exhausted','pi_stage9_terms',120000,'HKD',
    '{"stripe_checkout_session_id":"cs_stage9_terms"}');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'session_id',admin_session)::text,true);
  set local role authenticated;
  terms := public.get_booking_refund_verification_terms(booking_id);
  if terms->>'paymentIntentId' is distinct from 'pi_stage9_terms'
    or (terms->>'amountMinor')::bigint <> 120000 or terms->>'currency' is distinct from 'HKD' then
    raise exception 'admin received incomplete refund verification terms';
  end if;
  reset role;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',analyst_id,'session_id',analyst_session)::text,true);
  set local role authenticated;
  begin
    perform public.get_booking_refund_verification_terms(booking_id);
    raise exception 'analyst received refund verification terms';
  exception when insufficient_privilege then if sqlerrm <> 'forbidden' then raise; end if; end;
  reset role;
end;
$$;

rollback;
