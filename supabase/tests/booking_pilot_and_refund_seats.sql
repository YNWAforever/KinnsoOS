\set ON_ERROR_STOP on
begin;

do $$
declare
  buyer constant uuid := gen_random_uuid();
  buyer_session constant uuid := gen_random_uuid();
  outsider constant uuid := gen_random_uuid();
  outsider_session constant uuid := gen_random_uuid();
  operator_id constant uuid := gen_random_uuid();
  operator_session constant uuid := gen_random_uuid();
  merchant constant uuid := gen_random_uuid();
  experience constant uuid := gen_random_uuid();
  slot constant uuid := gen_random_uuid();
  other_slot constant uuid := gen_random_uuid();
  first_booking uuid;
  second_booking uuid;
  hold jsonb;
  terms jsonb;
  test_role text;
  scenario text;
  notice_count bigint := (select count(*) from public.notifications);
  outbox_count bigint := (select count(*) from public.email_outbox);
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use an isolated database with paid booking, simulated checkout and email off';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'kinnso_internal.booking_pilot_approvals'::regclass) then
    raise exception 'pilot approvals require RLS';
  end if;
  foreach test_role in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(test_role, 'kinnso_internal.booking_pilot_approvals', 'SELECT,INSERT,UPDATE')
      or has_table_privilege(test_role, 'kinnso_internal.booking_pilot_approvals', 'DELETE,TRUNCATE')
      or has_function_privilege(test_role, 'kinnso_internal.booking_pilot_allowances(uuid,uuid,uuid)', 'execute')
      or has_function_privilege(test_role, 'kinnso_internal.guard_booking_pilot()', 'execute')
      or has_function_privilege(test_role, 'kinnso_internal.booking_refund_terms(public.bookings)', 'execute')
      or has_function_privilege(test_role, 'public.list_my_booking_pilot_slots(uuid)', 'execute') <> (test_role = 'authenticated')
      or has_function_privilege(test_role, 'public.admin_cancel_and_refund_booking(uuid,text,text)', 'execute') <> (test_role = 'authenticated')
    then raise exception 'unexpected pilot or refund access for %', test_role; end if;
  end loop;

  insert into auth.users(id,email,email_confirmed_at) values
    (buyer,'pilot-buyer@example.invalid',now()), (outsider,'pilot-outsider@example.invalid',now()),
    (operator_id,'pilot-operator@example.invalid',now());
  insert into auth.sessions(id,user_id) values
    (buyer_session,buyer), (outsider_session,outsider), (operator_session,operator_id);
  insert into public.kinnso_ops_members(user_id,display_name,role,status)
    values (operator_id,'Fixture operator','admin','active');
  insert into public.merchant_profiles(id,user_id,company_name,contact_email)
    values (merchant,operator_id,'Pilot merchant','pilot-merchant@example.invalid');
  insert into public.experiences(id,merchant_profile_id,slug,title,city,price_amount,currency,status,published_at)
    values (experience,merchant,'booking-pilot-fixture','Pilot walk','Hong Kong',1200,'HKD','published',now());
  insert into public.experience_availability(id,experience_id,date,capacity)
    values (slot,experience,current_date + 7,5), (other_slot,experience,current_date + 8,5);

  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'session_id',buyer_session)::text,true);
  set local role authenticated;
  if exists (select 1 from public.list_my_booking_pilot_slots(experience)) then raise exception 'empty pilot allowed checkout'; end if;
  reset role;
  insert into kinnso_internal.booking_pilot_approvals(
    traveler_user_id,experience_id,availability_id,slot_date,seat_limit,approval_reference,expires_at
  ) values (buyer,experience,slot,current_date + 7,2,'stage8-fixture',now() + interval '1 hour');
  set local role authenticated;
  if (select count(*) from public.list_my_booking_pilot_slots(experience)) <> 1
    or (select seats_left from public.list_my_booking_pilot_slots(experience) where availability_id = slot) is distinct from 2
    or exists (select 1 from public.list_my_booking_pilot_slots(gen_random_uuid())) then
    raise exception 'approval was not bound to the expected supply';
  end if;
  reset role;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'session_id',outsider_session)::text,true);
  set local role authenticated;
  if exists (select 1 from public.list_my_booking_pilot_slots(experience)) then raise exception 'cross-user approval leaked'; end if;
  reset role;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'session_id',outsider_session)::text,true);
  set local role authenticated;
  begin
    perform public.list_my_booking_pilot_slots(experience);
    raise exception 'unmatched session accepted';
  exception when raise_exception then if sqlerrm <> 'unauthenticated' then raise; end if; end;
  reset role;
  perform set_config('request.jwt.claims','{}',true);

  foreach scenario in array array['outsider','guest','slot','quantity','early','expired','revoked','moved','anonymous','banned'] loop
    update kinnso_internal.booking_pilot_approvals set
      starts_at = case when scenario = 'early' then now() + interval '10 minutes' else now() - interval '1 hour' end,
      expires_at = case when scenario = 'expired' then now() else now() + interval '1 hour' end,
      revoked_at = case when scenario = 'revoked' then now() end,
      slot_date = current_date + case when scenario = 'moved' then 8 else 7 end
      where traveler_user_id = buyer;
    update auth.users set is_anonymous = scenario = 'anonymous',
      banned_until = case when scenario = 'banned' then now() + interval '1 hour' end where id = buyer;
    set local role service_role;
    begin
      perform public.reserve_booking_checkout(experience, case when scenario = 'slot' then other_slot else slot end,
        case when scenario = 'quantity' then 3 else 1 end,
        case scenario when 'guest' then null when 'outsider' then outsider else buyer end,
        case when scenario = 'guest' then 'pilot-guest@example.invalid' end);
      raise exception 'unexpected service approval: %', scenario;
    exception when insufficient_privilege then if sqlerrm <> 'booking_pilot_denied' then raise; end if; end;
    reset role;
  end loop;
  update auth.users set banned_until = null where id = buyer;
  if exists (select 1 from public.bookings where experience_id = experience) then
    raise exception 'rejected reservations left bookings';
  end if;

  set local role service_role;
  hold := public.reserve_booking_checkout(experience,slot,2,buyer);
  first_booking := (hold->>'bookingId')::uuid;
  begin
    perform public.reserve_booking_checkout(experience,slot,1,buyer);
    raise exception 'overlapping holds exceeded the approved volume';
  exception when insufficient_privilege then if sqlerrm <> 'booking_pilot_denied' then raise; end if; end;
  reset role;
  update kinnso_internal.booking_pilot_approvals set revoked_at = now() where traveler_user_id = buyer;
  set local role service_role;
  begin
    perform public.attach_booking_checkout_session(first_booking,'cs_pilot_revoked',(hold->>'expiresAt')::bigint);
    raise exception 'revoked approval attached a session';
  exception when insufficient_privilege then if sqlerrm <> 'booking_pilot_denied' then raise; end if; end;
  perform public.release_booking_reservation(first_booking);
  reset role;
  update kinnso_internal.booking_pilot_approvals set revoked_at = null where traveler_user_id = buyer;
  set local role service_role;
  hold := public.reserve_booking_checkout(experience,slot,2,buyer);
  first_booking := (hold->>'bookingId')::uuid;
  perform public.attach_booking_checkout_session(first_booking,'cs_pilot_paid',(hold->>'expiresAt')::bigint);
  reset role;
  update kinnso_internal.booking_pilot_approvals set revoked_at = now() where traveler_user_id = buyer;
  insert into public.bookings(experience_id,availability_id,guest_email,qty,unit_amount,total_amount,currency,stripe_checkout_session_id)
    values (experience,slot,'legacy-pilot@example.invalid',1,1200,1200,'HKD','cs_pilot_legacy') returning id into second_booking;
  set local role service_role;
  perform public.confirm_booking_from_webhook('pi_pilot_paid','cs_pilot_paid',240000,'HKD');
  perform public.confirm_booking_from_webhook('pi_pilot_legacy','cs_pilot_legacy',120000,'hkd');
  reset role;
  if (select booked_count from public.experience_availability where id = slot) <> 3 then
    raise exception 'closing approval broke an existing callback';
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'session_id',buyer_session)::text,true);
  set local role authenticated;
  begin
    perform public.admin_cancel_and_refund_booking(first_booking,'re_pilot_buyer','Not an operator');
    raise exception 'traveler recorded own refund';
  exception when insufficient_privilege then null; end;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',operator_id,'session_id',operator_session)::text,true);
  update public.experience_availability set booked_count = 2 where id = slot;
  set local role authenticated;
  begin
    perform public.begin_booking_refund_attempt(first_booking,'Inconsistent count');
    raise exception 'refund would consume seats belonging to another booking';
  exception when raise_exception then if sqlerrm <> 'refund_capacity_mismatch' then raise; end if; end;
  reset role;
  update public.experience_availability set booked_count = 3 where id = slot;
  set local role authenticated;
  terms := public.begin_booking_refund_attempt(first_booking,'Full cancellation');
  if not terms @> '{"paymentIntentId":"pi_pilot_paid","amountMinor":240000,"currency":"HKD"}'::jsonb then
    raise exception 'refund preflight lost original payment facts';
  end if;
  perform public.record_booking_refund_issue((terms->>'attemptId')::uuid,'provider_pending');
  reset role;
  alter table public.ops_audit_log add constraint stage8_reject_receipt
    check (metadata->>'stripe_refund_id' is distinct from 're_pilot_rollback') not valid;
  set local role authenticated;
  begin
    perform public.admin_cancel_and_refund_booking(first_booking,'re_pilot_rollback','Roll back with audit failure');
    raise exception 'injected failure did not abort refund';
  exception when check_violation then if position('stage8_reject_receipt' in sqlerrm) = 0 then raise; end if; end;
  reset role;
  if (select booked_count from public.experience_availability where id = slot) <> 3
    or (select status from public.bookings where id = first_booking) <> 'confirmed'
    or (select status from kinnso_internal.booking_reservations where booking_id = first_booking) <> 'confirmed'
    or not exists (select 1 from kinnso_internal.booking_refund_attempts where booking_id = first_booking and closed_at is null) then
    raise exception 'pending or unrecorded refund changed inventory';
  end if;
  set local role authenticated;
  perform public.admin_cancel_and_refund_booking(first_booking,'re_pilot_full','Full receipt verified');
  perform public.admin_cancel_and_refund_booking(first_booking,'re_pilot_full','Lost acknowledgement');
  begin
    perform public.admin_cancel_and_refund_booking(first_booking,'re_pilot_other','Different receipt');
    raise exception 'conflicting receipt accepted';
  exception when raise_exception then if sqlerrm <> 'refund_reference_conflict' then raise; end if; end;
  begin
    perform public.admin_cancel_and_refund_booking(second_booking,'re_pilot_full','Reused receipt');
    raise exception 'same refund recorded for another booking';
  exception when unique_violation then null; end;
  reset role;
  if (select remaining from public.list_public_availability(experience) where id = slot) is distinct from 4
    or (select status from kinnso_internal.booking_reservations where booking_id = first_booking) is distinct from 'released'
    or (select count(*) from public.booking_events where booking_id = first_booking and event_type = 'ops_cancelled_refunded') <> 1
    or (select count(*) from public.ops_audit_log where entity_id = first_booking and action = 'booking.refund'
      and metadata @> '{"seats_released":2}'::jsonb) <> 1
    or (select status from public.booking_settlements where booking_id = first_booking) is distinct from 'disputed'
    or exists (select 1 from kinnso_internal.booking_refund_attempts where booking_id = first_booking and closed_at is null) then
    raise exception 'refund was not atomic or did not release exactly two seats';
  end if;
  update kinnso_internal.booking_pilot_approvals set revoked_at = null where traveler_user_id = buyer;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'session_id',buyer_session)::text,true);
  set local role authenticated;
  if exists (select 1 from public.list_my_booking_pilot_slots(experience)) then raise exception 'refund reset pilot volume'; end if;
  reset role;
  update public.experience_availability set status = 'closed' where id = slot;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',operator_id,'session_id',operator_session)::text,true);
  set local role authenticated;
  perform public.admin_cancel_and_refund_booking(second_booking,'re_pilot_legacy','Legacy receipt verified');
  reset role;
  if not exists (select 1 from public.experience_availability where id = slot and status = 'closed' and booked_count = 0)
    or exists (select 1 from public.list_public_availability(experience) where id = slot)
    or (select count(*) from public.notifications) <> notice_count or (select count(*) from public.email_outbox) <> outbox_count
    or kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled() or kinnso_internal.email_outbox_enabled() then
    raise exception 'closed slot, payment or notification state changed';
  end if;
end;
$$;

rollback;
