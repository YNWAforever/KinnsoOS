\set ON_ERROR_STOP on
begin;

do $$
declare
  admin_user constant uuid := gen_random_uuid();
  admin_session constant uuid := gen_random_uuid();
  analyst_user constant uuid := gen_random_uuid();
  analyst_session constant uuid := gen_random_uuid();
  visitor_user constant uuid := gen_random_uuid();
  visitor_session constant uuid := gen_random_uuid();
  admin_member constant uuid := gen_random_uuid();
  merchant_id constant uuid := gen_random_uuid();
  experience_id_fixture constant uuid := gen_random_uuid();
  slot_id constant uuid := gen_random_uuid();
  first_booking constant uuid := gen_random_uuid();
  second_booking constant uuid := gen_random_uuid();
  expired_booking constant uuid := gen_random_uuid();
  rpc constant text := 'public.reconcile_held_booking_callback(uuid,uuid,text,text,bigint,text,text)';
  result jsonb;
  reference record;
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use a disposable database with payments and delivery off';
  end if;
  if not has_function_privilege('service_role', rpc, 'execute')
    or has_function_privilege('anon', rpc, 'execute')
    or has_function_privilege('authenticated', rpc, 'execute') then
    raise exception 'only the trusted payment service may submit provider facts';
  end if;

  insert into auth.users(id, email, email_confirmed_at) values
    (admin_user, 'reconcile-admin@example.invalid', now()),
    (analyst_user, 'reconcile-analyst@example.invalid', now()),
    (visitor_user, 'reconcile-visitor@example.invalid', now());
  insert into auth.sessions(id, user_id) values
    (admin_session, admin_user), (analyst_session, analyst_user), (visitor_session, visitor_user);
  insert into public.kinnso_ops_members(id, user_id, display_name, role, status) values
    (admin_member, admin_user, 'Reconciliation admin', 'admin', 'active'),
    (gen_random_uuid(), analyst_user, 'Reconciliation analyst', 'analyst', 'active');
  insert into public.merchant_profiles(id, user_id, company_name, contact_email)
    values (merchant_id, admin_user, 'Fixture merchant', 'reconcile-merchant@example.invalid');
  insert into public.experiences(id, merchant_profile_id, slug, title, city, price_amount, currency)
    values (experience_id_fixture, merchant_id, 'ops-held-callback-fixture', 'Fixture', 'Hong Kong', 200, 'HKD');
  insert into public.experience_availability(id, experience_id, date, capacity)
    values (slot_id, experience_id_fixture, current_date + 7, 1);
  insert into public.bookings(id, experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, stripe_checkout_session_id) values
    (first_booking, experience_id_fixture, slot_id, 'reconcile-first@example.invalid', 1, 200, 200, 'HKD', 'cs_reconcile_first'),
    (second_booking, experience_id_fixture, slot_id, 'reconcile-second@example.invalid', 1, 200, 200, 'HKD', 'cs_reconcile_second'),
    (expired_booking, experience_id_fixture, slot_id, 'reconcile-expired@example.invalid', 1, 200, 200, 'HKD', 'cs_reconcile_expired');
  set local role service_role;
  perform public.confirm_booking_from_webhook('pi_reconcile_first', 'cs_reconcile_first');
  perform public.confirm_booking_from_webhook('pi_reconcile_second', 'cs_reconcile_second');
  perform public.confirm_booking_from_webhook('pi_reconcile_expired', 'cs_reconcile_expired');
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', visitor_user, 'session_id', visitor_session)::text, true);
  set local role authenticated;
  if exists (select 1 from public.booking_payment_exceptions where booking_id = first_booking) then
    raise exception 'non-Ops user can read the queue';
  end if;
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', analyst_user, 'session_id', analyst_session)::text, true);
  set local role authenticated;
  if not exists (select 1 from public.booking_payment_exceptions where booking_id = first_booking) then
    raise exception 'active Ops analyst should be able to read the queue';
  end if;
  begin
    perform public.get_held_booking_callback_reference(first_booking);
    raise exception 'an analyst reached the admin preflight';
  exception when insufficient_privilege then
    if sqlerrm <> 'forbidden' then raise; end if;
  end;
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_user, 'session_id', admin_session)::text, true);
  set local role authenticated;
  select * into reference from public.get_held_booking_callback_reference(first_booking);
  if reference.checkout_id is distinct from 'cs_reconcile_first'
    or reference.payment_intent_id is distinct from 'pi_reconcile_first' then
    raise exception 'preflight did not return the exact bound references';
  end if;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);

  set local role service_role;
  begin
    perform public.reconcile_held_booking_callback(first_booking, analyst_session, 'cs_reconcile_first', 'pi_reconcile_first', 20000, 'hkd', 'Fixture');
    raise exception 'trusted service accepted a non-admin session';
  exception when insufficient_privilege then
    if sqlerrm <> 'forbidden' then raise; end if;
  end;
  begin
    perform public.reconcile_held_booking_callback(first_booking, admin_session, 'cs_reconcile_first', 'pi_other', 20000, 'hkd', 'Fixture');
    raise exception 'expected local reference mismatch';
  exception when raise_exception then
    if sqlerrm <> 'payment_reference_mismatch' then raise; end if;
  end;
  result := public.reconcile_held_booking_callback(first_booking, admin_session, 'cs_reconcile_first', 'pi_reconcile_first', 20000, 'hkd', 'Fixture approved');
  if result->>'outcome' is distinct from 'confirmed' then raise exception 'expected held booking to confirm'; end if;
  result := public.reconcile_held_booking_callback(first_booking, admin_session, 'cs_reconcile_first', 'pi_reconcile_first', 20000, 'hkd', 'Fixture replay');
  if result->>'outcome' is distinct from 'no_longer_held' then raise exception 'duplicate reconciliation must not write'; end if;
  result := public.reconcile_held_booking_callback(second_booking, admin_session, 'cs_reconcile_second', 'pi_reconcile_second', 20000, 'hkd', 'Fixture capacity');
  if result->>'reason' is distinct from 'capacity_exhausted' then raise exception 'Ops path bypassed the capacity guard'; end if;
  reset role;

  update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = admin_session;
  set local role service_role;
  begin
    perform public.reconcile_held_booking_callback(expired_booking, admin_session, 'cs_reconcile_expired', 'pi_reconcile_expired', 20000, 'hkd', 'Fixture expired');
    raise exception 'a stale session changed a held booking';
  exception when insufficient_privilege then
    if sqlerrm <> 'forbidden' then raise; end if;
  end;
  reset role;

  if (select booked_count from public.experience_availability where id = slot_id) <> 1
    or not exists (select 1 from public.booking_payment_exceptions where booking_id = first_booking and status = 'resolved')
    or not exists (select 1 from public.booking_payment_exceptions where booking_id = second_booking and status = 'open' and reason = 'capacity_exhausted')
    or not exists (select 1 from public.booking_payment_exceptions where booking_id = expired_booking and status = 'open' and reason = 'payment_details_missing')
    or exists (select 1 from public.booking_settlements where booking_id in (second_booking, expired_booking)) then
    raise exception 'unexpected queue or booking state';
  end if;
  if (select count(*) from public.ops_audit_log
      where entity_id in (first_booking, second_booking, expired_booking) and action = 'booking.callback_reconcile') <> 2
    or (select count(*) from public.ops_audit_log
      where entity_id in (first_booking, second_booking) and action = 'booking.callback_reconcile' and actor_ops_member_id = admin_member) <> 2 then
    raise exception 'expected one attributed audit entry for each completed reconciliation decision';
  end if;
end;
$$;

rollback;
