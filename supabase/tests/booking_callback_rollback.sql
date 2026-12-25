\set ON_ERROR_STOP on
begin;

do $$
declare
  operator_id constant uuid := gen_random_uuid();
  operator_session constant uuid := gen_random_uuid();
  outsider_id constant uuid := gen_random_uuid();
  outsider_session constant uuid := gen_random_uuid();
  merchant_id constant uuid := gen_random_uuid();
  experience_id_fixture constant uuid := gen_random_uuid();
  slot_id constant uuid := gen_random_uuid();
  legacy_booking constant uuid := gen_random_uuid();
  excess_booking constant uuid := gen_random_uuid();
  conflict_booking constant uuid := gen_random_uuid();
  result jsonb;
  signature text;
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use an isolated database with paid booking and email disabled';
  end if;

  foreach signature in array array[
    'public.confirm_booking_from_webhook(text,text)',
    'public.confirm_booking_from_webhook(text,text,bigint,text)'
  ] loop
    if not has_function_privilege('service_role', signature, 'EXECUTE')
      or has_function_privilege('anon', signature, 'EXECUTE')
      or has_function_privilege('authenticated', signature, 'EXECUTE') then
      raise exception 'unexpected callback grants on %', signature;
    end if;
  end loop;
  if has_function_privilege('service_role', 'kinnso_internal.confirm_booking_from_webhook(text,text,bigint,text)', 'EXECUTE')
    or has_function_privilege('anon', 'public.get_booking_exception_refund_intent(uuid)', 'EXECUTE') then
    raise exception 'unexpected direct confirmation or refund lookup authority';
  end if;

  insert into auth.users(id, email, email_confirmed_at) values
    (operator_id, 'stage-one-ops@example.invalid', now()),
    (outsider_id, 'stage-one-outsider@example.invalid', now());
  insert into auth.sessions(id, user_id) values
    (operator_session, operator_id), (outsider_session, outsider_id);
  insert into public.kinnso_ops_members(user_id, display_name, role, status)
    values (operator_id, 'Fixture operator', 'admin', 'active');
  insert into public.merchant_profiles(id, user_id, company_name, contact_email)
    values (merchant_id, operator_id, 'Fixture merchant', 'stage-one-merchant@example.invalid');
  insert into public.experiences(id, merchant_profile_id, slug, title, city, price_amount, currency)
    values (experience_id_fixture, merchant_id, 'stage-one-rollback-fixture', 'Fixture experience', 'Hong Kong', 200, 'HKD');
  insert into public.experience_availability(id, experience_id, date, capacity)
    values (slot_id, experience_id_fixture, current_date + 7, 1);
  insert into public.bookings(id, experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, stripe_checkout_session_id)
    values
      (legacy_booking, experience_id_fixture, slot_id, 'stage-one-first@example.invalid', 1, 200, 200, 'HKD', 'cs_stage_one_legacy'),
      (excess_booking, experience_id_fixture, slot_id, 'stage-one-excess@example.invalid', 1, 200, 200, 'HKD', 'cs_stage_one_excess'),
      (conflict_booking, experience_id_fixture, slot_id, 'stage-one-conflict@example.invalid', 1, 200, 200, 'HKD', 'cs_stage_one_conflict');

  set local role service_role;
  perform public.confirm_booking_from_webhook(
    p_stripe_checkout_session_id => 'cs_stage_one_legacy', p_stripe_payment_intent_id => 'pi_stage_one_legacy');
  perform public.confirm_booking_from_webhook(
    p_stripe_checkout_session_id => 'cs_stage_one_legacy', p_stripe_payment_intent_id => 'pi_stage_one_legacy');
  reset role;

  if not exists (
    select 1 from public.bookings as booking
    join public.booking_payment_exceptions as exception on exception.booking_id = booking.id
    where booking.id = legacy_booking and booking.status = 'pending_payment'
      and booking.stripe_payment_intent_id is null and exception.status = 'open'
      and exception.reason = 'payment_details_missing' and exception.amount_total is null
      and exception.payment_intent_id = 'pi_stage_one_legacy'
  ) or (select booked_count from public.experience_availability where id = slot_id) <> 0
    or (select count(*) from public.booking_events where booking_id = legacy_booking and event_type = 'payment_confirmation_exception') <> 1
    or exists (select 1 from public.booking_settlements where booking_id = legacy_booking) then
    raise exception 'legacy callback must hold, not confirm, and retries must not duplicate records';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', operator_id, 'session_id', operator_session)::text, true);
  set local role authenticated;
  if public.get_booking_exception_refund_intent(legacy_booking) is not null then
    raise exception 'missing provider details must not authorize an automatic refund';
  end if;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);

  set local role service_role;
  result := public.confirm_booking_from_webhook('pi_stage_one_other', 'cs_stage_one_legacy', 20000, 'hkd');
  if result->>'reason' is distinct from 'payment_details_missing' then
    raise exception 'a different reference must not resolve the legacy hold';
  end if;
  result := public.confirm_booking_from_webhook('pi_stage_one_legacy', 'cs_stage_one_legacy', 20000, 'hkd');
  if result->>'outcome' is distinct from 'confirmed' then
    raise exception 'a verified callback must be able to resolve the legacy hold';
  end if;
  perform public.confirm_booking_from_webhook('pi_stage_one_legacy', 'cs_stage_one_legacy');
  perform public.confirm_booking_from_webhook('pi_stage_one_excess', 'cs_stage_one_excess');
  result := public.confirm_booking_from_webhook('pi_stage_one_excess', 'cs_stage_one_excess', 20000, 'hkd');
  if result->>'reason' is distinct from 'capacity_exhausted' then
    raise exception 'verified legacy replay must enforce capacity';
  end if;
  result := public.confirm_booking_from_webhook('pi_stage_one_excess', 'cs_stage_one_conflict', 20000, 'hkd');
  if result->>'reason' is distinct from 'payment_intent_conflict' then
    raise exception 'an exception-held payment cannot be assigned to another booking';
  end if;
  reset role;

  if (select status from public.booking_payment_exceptions where booking_id = legacy_booking) is distinct from 'resolved'
    or (select booked_count from public.experience_availability where id = slot_id) <> 1 then
    raise exception 'legacy replay did not resolve exactly one confirmation';
  end if;
  update public.experience_availability set capacity = 2 where id = slot_id;
  set local role service_role;
  result := public.confirm_booking_from_webhook('pi_stage_one_excess', 'cs_stage_one_excess', 20000, 'HKD');
  if result->>'reason' is distinct from 'capacity_exhausted' then
    raise exception 'a refund-eligible exception must hold even if capacity reopens';
  end if;
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', outsider_id, 'session_id', outsider_session)::text, true);
  set local role authenticated;
  begin
    perform public.get_booking_exception_refund_intent(excess_booking);
    raise exception 'a non-admin read a refund reference';
  exception when insufficient_privilege then
    null;
  end;
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', operator_id, 'session_id', operator_session)::text, true);
  set local role authenticated;
  if public.get_booking_exception_refund_intent(excess_booking) is distinct from 'pi_stage_one_excess'
    or public.get_booking_exception_refund_intent(conflict_booking) is not null then
    raise exception 'refund lookup must use only the verified reference bound to the pending booking';
  end if;
  perform public.admin_cancel_and_refund_booking(excess_booking, 're_stage_one_mocked', 'Fixture refund receipt');
  if public.get_booking_exception_refund_intent(excess_booking) is not null then
    raise exception 'the resolved exception must no longer be refundable';
  end if;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);

  if (select status from public.bookings where id = excess_booking) is distinct from 'refunded'
    or (select status from public.booking_payment_exceptions where booking_id = excess_booking) is distinct from 'resolved'
    or exists (select 1 from public.booking_settlements where booking_id = excess_booking)
    or (select booked_count from public.experience_availability where id = slot_id) <> 1 then
    raise exception 'recording the fixture refund must not book capacity or mint a settlement';
  end if;
end;
$$;

rollback;
