-- Run with psql against an isolated database with migrations applied.
\set ON_ERROR_STOP on
begin;

do $$
declare
  owner_id constant uuid := gen_random_uuid();
  merchant_id constant uuid := gen_random_uuid();
  experience_id constant uuid := gen_random_uuid();
  slot_id constant uuid := gen_random_uuid();
  legacy_slot_id constant uuid := gen_random_uuid();
  legacy_booking constant uuid := gen_random_uuid();
  reserved jsonb;
  booking_id uuid;
  outcome jsonb;
  client_role text;
  denied boolean;
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use an isolated database with paid booking, fake checkout and email off';
  end if;

  foreach client_role in array array['anon', 'authenticated'] loop
    if has_table_privilege(client_role, 'public.bookings', 'INSERT')
      or has_table_privilege(client_role, 'public.bookings', 'UPDATE')
      or has_column_privilege(client_role, 'public.bookings', 'stripe_checkout_session_id', 'INSERT')
      or has_column_privilege(client_role, 'public.bookings', 'stripe_payment_intent_id', 'INSERT')
      or has_column_privilege(client_role, 'public.bookings', 'stripe_checkout_session_id', 'UPDATE')
      or has_column_privilege(client_role, 'public.bookings', 'stripe_payment_intent_id', 'UPDATE') then
      raise exception 'browser role % can still write booking provider references', client_role;
    end if;
    if has_function_privilege(client_role, 'public.reserve_booking_checkout(uuid,uuid,integer,uuid,text,text,uuid,uuid)', 'EXECUTE')
      or has_function_privilege(client_role, 'public.attach_booking_checkout_session(uuid,text,bigint)', 'EXECUTE')
      or has_function_privilege(client_role, 'public.confirm_booking_from_webhook(text,text)', 'EXECUTE')
      or has_function_privilege(client_role, 'public.confirm_booking_from_webhook(text,text,bigint,text)', 'EXECUTE') then
      raise exception 'browser role % can execute a checkout write RPC', client_role;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.reserve_booking_checkout(uuid,uuid,integer,uuid,text,text,uuid,uuid)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.attach_booking_checkout_session(uuid,text,bigint)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.confirm_booking_from_webhook(text,text)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.confirm_booking_from_webhook(text,text,bigint,text)', 'EXECUTE') then
    raise exception 'service role lost a required checkout RPC';
  end if;
  if exists (
    select 1 from pg_policy
    where polrelid = 'public.bookings'::regclass
      and polname in ('bookings_owner_insert', 'bookings_guest_insert')
  ) then
    raise exception 'browser booking insert policies remain';
  end if;

  insert into auth.users(id, email, email_confirmed_at)
    values (owner_id, 'provider-reference@example.invalid', now());
  insert into public.merchant_profiles(id, user_id, company_name, contact_email)
    values (merchant_id, owner_id, 'Provider reference merchant', 'provider-reference-merchant@example.invalid');
  insert into public.experiences(id, merchant_profile_id, slug, title, city, price_amount, currency, status, published_at)
    values (experience_id, merchant_id, 'provider-reference-fixture', 'Provider Walk', 'Hong Kong', 1200, 'HKD', 'published', now());
  insert into public.experience_availability(id, experience_id, date, capacity) values
    (slot_id, experience_id, current_date + 7, 1),
    (legacy_slot_id, experience_id, current_date + 8, 1);
  insert into kinnso_internal.booking_pilot_approvals(
    traveler_user_id, experience_id, availability_id, slot_date, seat_limit, approval_reference, expires_at
  ) values (owner_id, experience_id, slot_id, current_date + 7, 1, 'provider-fixture', now() + interval '1 hour');

  foreach client_role in array array['anon', 'authenticated'] loop
    denied := false;
    begin
      execute format('set local role %I', client_role);
      insert into public.bookings(
        experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency,
        stripe_checkout_session_id, stripe_payment_intent_id
      ) values (
        experience_id, slot_id, 'claimed@example.invalid', 1, 1200, 1200, 'HKD',
        'cs_client_claimed', 'pi_client_claimed'
      );
    exception
      when insufficient_privilege then denied := true;
      when others then
        if sqlerrm not in ('booking_insert_forbidden', 'booking_provider_reference_forbidden') then raise; end if;
        denied := true;
    end;
    reset role;
    if not denied then raise exception '% inserted a booking provider reference', client_role; end if;
  end loop;
  if exists (select 1 from public.bookings where stripe_checkout_session_id = 'cs_client_claimed') then
    raise exception 'denied client insert left a booking row';
  end if;

  set local role service_role;
  reserved := public.reserve_booking_checkout(experience_id, slot_id, 1, owner_id);
  booking_id := (reserved->>'bookingId')::uuid;
  perform public.attach_booking_checkout_session(
    booking_id, 'cs_provider_owned', (reserved->>'expiresAt')::bigint);
  outcome := public.confirm_booking_from_webhook('pi_provider_owned', 'cs_provider_owned', 120000, 'HKD');
  reset role;
  if outcome->>'outcome' is distinct from 'confirmed'
    or (select stripe_checkout_session_id from public.bookings where id = booking_id) is distinct from 'cs_provider_owned'
    or (select stripe_payment_intent_id from public.bookings where id = booking_id) is distinct from 'pi_provider_owned' then
    raise exception 'trusted checkout attachment or confirmation failed';
  end if;

  insert into public.bookings(
    id, experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, stripe_checkout_session_id
  ) values (
    legacy_booking, experience_id, legacy_slot_id, 'legacy-callback@example.invalid', 1, 1200, 1200, 'HKD', 'cs_provider_legacy'
  );
  set local role service_role;
  perform public.confirm_booking_from_webhook(
    p_stripe_checkout_session_id => 'cs_provider_legacy',
    p_stripe_payment_intent_id => 'pi_provider_legacy');
  reset role;
  if (select status from public.bookings where id = legacy_booking) is distinct from 'pending_payment'
    or (select stripe_payment_intent_id from public.bookings where id = legacy_booking) is not null
    or (select exception.reason from public.booking_payment_exceptions as exception where exception.booking_id = legacy_booking) is distinct from 'payment_details_missing'
    or (select exception.payment_intent_id from public.booking_payment_exceptions as exception where exception.booking_id = legacy_booking) is distinct from 'pi_provider_legacy' then
    raise exception 'legacy two-argument callback compatibility changed';
  end if;
end $$;

rollback;
