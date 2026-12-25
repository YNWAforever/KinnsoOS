\set ON_ERROR_STOP on
begin;

do $$
declare
  owner_id constant uuid := gen_random_uuid();
  ops_id constant uuid := gen_random_uuid();
  ops_session uuid := gen_random_uuid();
  merchant_id constant uuid := gen_random_uuid();
  experience_id constant uuid := gen_random_uuid();
  slot_id constant uuid := gen_random_uuid();
  other_slot_id constant uuid := gen_random_uuid();
  slot_one_id constant uuid := gen_random_uuid();
  booking_a uuid;
  booking_b uuid;
  booking_c uuid;
  booking_d uuid;
  booking_e uuid;
  legacy_booking constant uuid := gen_random_uuid();
  held_booking uuid;
  pending_booking uuid;
  reservation_a jsonb;
  reservation_b jsonb;
  reservation_c jsonb;
  reservation_d jsonb;
  reservation_e jsonb;
  held_reservation jsonb;
  legacy_hold jsonb;
  outcome jsonb;
  failed boolean;
  fn text;
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use an isolated database with paid booking, fake checkout and email off';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'kinnso_internal.booking_reservations'::regclass) then
    raise exception 'reservation table requires RLS';
  end if;
  foreach fn in array array[
    'public.reserve_booking_checkout(uuid,uuid,integer,uuid,text,text,uuid,uuid)',
    'public.attach_booking_checkout_session(uuid,text,bigint)',
    'public.release_booking_reservation(uuid)',
    'public.expire_booking_reservations(integer)',
    'public.confirm_booking_from_webhook(text,text,bigint,text)'
  ] loop
    if not has_function_privilege('service_role', fn, 'EXECUTE')
      or has_function_privilege('anon', fn, 'EXECUTE')
      or has_function_privilege('authenticated', fn, 'EXECUTE') then
      raise exception 'unexpected RPC grant on %', fn;
    end if;
  end loop;
  if has_table_privilege('service_role', 'kinnso_internal.booking_reservations', 'SELECT')
    or has_table_privilege('anon', 'public.booking_payment_exceptions', 'INSERT')
    or has_table_privilege('authenticated', 'public.booking_payment_exceptions', 'INSERT') then
    raise exception 'unexpected table grants';
  end if;

  insert into auth.users(id, email, email_confirmed_at) values
    (owner_id, 'reservation-fixture@example.invalid', now()),
    (ops_id, 'reservation-ops@example.invalid', now());
  insert into auth.sessions(id, user_id) values (ops_session, ops_id);
  insert into public.kinnso_ops_members(user_id, display_name, role, status)
    values (ops_id, 'Reservation Ops', 'admin', 'active');
  insert into public.merchant_profiles(id, user_id, company_name, contact_email)
    values (merchant_id, owner_id, 'Reservation merchant', 'reservation-merchant@example.invalid');
  insert into public.experiences(id, merchant_profile_id, slug, title, city, price_amount, currency, status, published_at)
    values (experience_id, merchant_id, 'reservation-fixture', 'Reservation Walk', 'Hong Kong', 1200, 'HKD', 'published', now());
  insert into public.experience_availability(id, experience_id, date, capacity) values
    (slot_id, experience_id, current_date + 7, 2),
    (other_slot_id, experience_id, current_date + 8, 1),
    (slot_one_id, experience_id, current_date + 9, 1);
  insert into kinnso_internal.booking_pilot_approvals(
    traveler_user_id, experience_id, availability_id, slot_date, seat_limit, approval_reference, expires_at
  ) values
    (owner_id, experience_id, slot_id, current_date + 7, 2, 'reservation-fixture', now() + interval '1 hour'),
    (owner_id, experience_id, other_slot_id, current_date + 8, 1, 'reservation-fixture', now() + interval '1 hour'),
    (owner_id, experience_id, slot_one_id, current_date + 9, 1, 'reservation-fixture', now() + interval '1 hour');

  set local role service_role;
  reservation_a := public.reserve_booking_checkout(experience_id, slot_id, 1, owner_id);
  booking_a := (reservation_a->>'bookingId')::uuid;
  if reservation_a->>'currency' is distinct from 'HKD'
    or (reservation_a->>'unitAmount')::numeric <> 1200
    or (reservation_a->>'expiresAt')::bigint not between
      extract(epoch from clock_timestamp())::bigint + 2040 and extract(epoch from clock_timestamp())::bigint + 2160 then
    raise exception 'reserve did not create a 35-minute database-time hold';
  end if;
  reservation_b := public.reserve_booking_checkout(experience_id, slot_id, 1, owner_id);
  booking_b := (reservation_b->>'bookingId')::uuid;
  reset role;
  if (select remaining from public.list_public_availability(experience_id) where id = slot_id) <> 0 then
    raise exception 'active holds were not subtracted from public remaining seats';
  end if;
  set local role service_role;
  begin
    perform public.reserve_booking_checkout(experience_id, slot_id, 1, owner_id);
    raise exception 'active holds did not consume capacity';
  exception when raise_exception then
    if sqlerrm <> 'not_enough_spots' then raise; end if;
  end;
  begin
    perform public.reserve_booking_checkout(experience_id, slot_id, 1, null, 'not-an-email');
    raise exception 'invalid guest email accepted';
  exception when others then
    if sqlerrm <> 'invalid_guest_email' then raise; end if;
  end;

  begin
    perform public.attach_booking_checkout_session(booking_a, 'cs_reservation_a', (reservation_a->>'expiresAt')::bigint + 1);
    raise exception 'provider expiry mismatch accepted';
  exception when raise_exception then
    if sqlerrm <> 'reservation_not_attachable' then raise; end if;
  end;
  perform public.attach_booking_checkout_session(booking_a, 'cs_reservation_a', (reservation_a->>'expiresAt')::bigint);
  begin
    perform public.attach_booking_checkout_session(booking_a, 'cs_reservation_duplicate', (reservation_a->>'expiresAt')::bigint);
    raise exception 'second attach should not be allowed for same booking';
  exception when raise_exception then
    if sqlerrm <> 'checkout_not_attachable' then raise; end if;
  end;
  perform public.attach_booking_checkout_session(booking_b, 'cs_reservation_b', (reservation_b->>'expiresAt')::bigint);
  reset role;
  if not exists (select 1 from kinnso_internal.booking_reservations
    where booking_id = booking_a and status = 'held'
      and expires_at between clock_timestamp() + interval '34 minutes' and clock_timestamp() + interval '36 minutes') then
    raise exception 'reservation was not stored for 35 minutes';
  end if;

  update kinnso_internal.booking_reservations
    set expires_at = clock_timestamp() - interval '1 second'
    where booking_id = booking_a;
  set local role service_role;
  reservation_c := public.reserve_booking_checkout(experience_id, slot_id, 1, owner_id);
  booking_c := (reservation_c->>'bookingId')::uuid;
  perform public.attach_booking_checkout_session(booking_c, 'cs_reservation_c', (reservation_c->>'expiresAt')::bigint);
  outcome := public.expire_booking_reservations(100);
  if (outcome->>'expired')::int <> 1 then raise exception 'sweeper missed or over-expired a hold'; end if;
  outcome := public.expire_booking_reservations(100);
  if (outcome->>'expired')::int <> 0 then raise exception 'sweeper was not idempotent'; end if;
  reset role;
  if (select status from kinnso_internal.booking_reservations where booking_id = booking_a) <> 'expired'
    or (select status from public.bookings where id = booking_a) <> 'pending_payment'
    or (select count(*) from public.booking_events where booking_id = booking_a and event_type = 'reservation_expired') <> 1 then
    raise exception 'expiry did not close exactly one reservation audit record';
  end if;

  set local role service_role;
  outcome := public.confirm_booking_from_webhook('pi_reservation_b', 'cs_reservation_b', 120000, 'hkd');
  if outcome->>'outcome' is distinct from 'confirmed' then raise exception 'active hold did not confirm'; end if;
  outcome := public.confirm_booking_from_webhook('pi_reservation_b', 'cs_reservation_b', 120000, 'HKD');
  if outcome->>'outcome' is distinct from 'already_processed' then raise exception 'confirmed replay was not idempotent'; end if;
  outcome := public.confirm_booking_from_webhook('pi_reservation_c', 'cs_reservation_c', 120000, 'HKD');
  if outcome->>'outcome' is distinct from 'confirmed' then raise exception 'second active hold did not confirm'; end if;
  outcome := public.confirm_booking_from_webhook('pi_reservation_a', 'cs_reservation_a', null, null);
  if outcome->>'reason' is distinct from 'payment_details_missing' then raise exception 'legacy callback did not record missing details'; end if;
  outcome := public.confirm_booking_from_webhook('pi_reservation_a', 'cs_reservation_a', 120000, 'HKD');
  if outcome->>'reason' is distinct from 'reservation_expired' then raise exception 'late payment was not held as reservation_expired'; end if;
  reset role;

  if (select booked_count from public.experience_availability where id = slot_id) <> 2
    or (select count(*) from public.booking_settlements where booking_id in (booking_b, booking_c)) <> 2
    or exists (select 1 from public.booking_settlements where booking_id = booking_a)
    or (select status from public.bookings where id = booking_a) <> 'pending_payment'
    or not exists (select 1 from public.booking_payment_exceptions where booking_id = booking_a
      and reason = 'reservation_expired' and status = 'open' and amount_total = 120000 and currency = 'HKD'
      and payment_intent_id = 'pi_reservation_a')
    or (select count(*) from public.booking_events where booking_id = booking_a and event_type = 'payment_confirmation_exception') <> 1 then
    raise exception 'late payment changed capacity or failed to produce one durable refund exception';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_id, 'session_id', ops_session)::text, true);
  set local role authenticated;
  if public.get_booking_exception_refund_intent(booking_a) is distinct from 'pi_reservation_a' then
    raise exception 'verified late payment must be refundable from its exception intent';
  end if;
  perform public.admin_cancel_and_refund_booking(booking_a, 're_reservation_fixture', 'Late payment after reservation expiry');
  reset role;
  if (select status from public.bookings where id = booking_a) <> 'refunded'
    or (select status from public.booking_payment_exceptions where booking_id = booking_a) <> 'resolved'
    or (select booked_count from public.experience_availability where id = slot_id) <> 2 then
    raise exception 'refund did not resolve the expired-reservation exception without changing capacity';
  end if;
  perform set_config('request.jwt.claims', '{}', true);

  set local role service_role;
  begin
    perform public.reserve_booking_checkout(experience_id, other_slot_id, 1, null, 'Guest@Example.com');
    raise exception 'guest checkout was not denied by the pilot';
  exception when insufficient_privilege then
    if sqlerrm <> 'booking_pilot_denied' then raise; end if;
  end;
  reservation_d := public.reserve_booking_checkout(experience_id, other_slot_id, 1, owner_id);
  booking_d := (reservation_d->>'bookingId')::uuid;
  outcome := public.release_booking_reservation(booking_d);
  if outcome->>'status' is distinct from 'cancelled' then
    raise exception 'unsubmitted reservation was not released';
  end if;
  reservation_e := public.reserve_booking_checkout(experience_id, other_slot_id, 1, owner_id);
  booking_e := (reservation_e->>'bookingId')::uuid;
  perform public.attach_booking_checkout_session(booking_e, 'cs_reservation_e', (reservation_e->>'expiresAt')::bigint);
  outcome := public.confirm_booking_from_webhook('pi_reservation_e', 'cs_reservation_e', null, null);
  if outcome->>'reason' is distinct from 'payment_details_missing' then
    raise exception 'active hold legacy callback did not retain payment_details_missing';
  end if;
  reset role;
  if (select status from kinnso_internal.booking_reservations where booking_id = booking_d) <> 'released'
    or (select traveler_user_id from public.bookings where id = booking_d) is distinct from owner_id then
    raise exception 'released reservation state was not persisted';
  end if;
  if booking_e = booking_d then raise exception 'released capacity was not reusable'; end if;
  if (select status from public.booking_payment_exceptions where booking_id = booking_e) is distinct from 'open'
    or (select status from kinnso_internal.booking_reservations where booking_id = booking_e) <> 'held' then
    raise exception 'waiting missing-details callback must keep the active hold';
  end if;
  set local role service_role;
  outcome := public.confirm_booking_from_webhook('pi_reservation_e', 'cs_reservation_e', 120000, 'HKD');
  reset role;
  if outcome->>'outcome' is distinct from 'confirmed'
    or (select status from public.booking_payment_exceptions where booking_id = booking_e) is distinct from 'resolved'
    or (select status from kinnso_internal.booking_reservations where booking_id = booking_e) <> 'confirmed' then
    raise exception 'verified callback before deadline did not clear an active hold exception';
  end if;

  insert into public.bookings(id, experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, stripe_checkout_session_id)
    values (legacy_booking, experience_id, slot_one_id, 'reservation-legacy@example.invalid', 1, 1200, 1200, 'HKD', 'cs_reservation_legacy');
  set local role service_role;
  held_reservation := public.reserve_booking_checkout(experience_id, slot_one_id, 1, owner_id);
  held_booking := (held_reservation->>'bookingId')::uuid;
  perform public.attach_booking_checkout_session(held_booking, 'cs_reservation_held', (held_reservation->>'expiresAt')::bigint);
  legacy_hold := public.confirm_booking_from_webhook('pi_reservation_legacy', 'cs_reservation_legacy', 120000, 'HKD');
  if legacy_hold->>'reason' is distinct from 'capacity_exhausted' then
    raise exception 'legacy booking bypassed an active reservation hold';
  end if;
  reset role;
  if (select status from public.bookings where id = legacy_booking) <> 'pending_payment'
    or exists (select 1 from public.booking_settlements where booking_id = legacy_booking)
    or (select status from kinnso_internal.booking_reservations where booking_id = held_booking) <> 'held' then
    raise exception 'failed legacy confirmation damaged the active hold';
  end if;
  set local role service_role;
  outcome := public.confirm_booking_from_webhook('pi_reservation_held', 'cs_reservation_held', 120000, 'HKD');
  reset role;
  if outcome->>'outcome' is distinct from 'confirmed'
    or (select booked_count from public.experience_availability where id = slot_one_id) <> 1
    or (select count(*) from public.booking_settlements where booking_id in (booking_a, booking_b, booking_c, booking_d, booking_e, legacy_booking, held_booking)) <> 4 then
    raise exception 'final reservation or settlement state is inconsistent';
  end if;
end;
$$;

rollback;
