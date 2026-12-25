\set ON_ERROR_STOP on
begin;

do $$
declare
  rpc constant text := 'public.ingest_stripe_booking_event(text,text,boolean,text,text,text,bigint,text)';
  inbox constant text := 'kinnso_internal.stripe_webhook_inbox';
  completed constant text := 'checkout.session.completed';
  delayed constant text := 'checkout.session.async_payment_succeeded';
  owner_id constant uuid := gen_random_uuid();
  merchant_id constant uuid := gen_random_uuid();
  experience_ref constant uuid := gen_random_uuid();
  slot_id constant uuid := gen_random_uuid();
  first_id constant uuid := gen_random_uuid();
  retry_id constant uuid := gen_random_uuid();
  excess_id constant uuid := gen_random_uuid();
  callback jsonb;
  original_processed_at timestamptz;
  access_role text;
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use an isolated database with paid booking, fake checkout and delivery off';
  end if;
  foreach access_role in array array['anon', 'authenticated', 'service_role'] loop
    if has_function_privilege(access_role, rpc, 'execute') is distinct from (access_role = 'service_role')
      or has_table_privilege(access_role, inbox, 'select,insert,update,delete,truncate') then
      raise exception 'unexpected inbox access for %', access_role;
    end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid = inbox::regclass) then
    raise exception 'inbox requires RLS';
  end if;

  insert into auth.users(id, email, email_confirmed_at) values (owner_id, 'stripe-inbox@example.invalid', now());
  insert into public.merchant_profiles(id, user_id, company_name, contact_email)
    values (merchant_id, owner_id, 'Inbox merchant', 'stripe-merchant@example.invalid');
  insert into public.experiences(id, merchant_profile_id, slug, title, city, price_amount, currency)
    values (experience_ref, merchant_id, 'stripe-inbox-fixture', 'Inbox fixture', 'Hong Kong', 200, 'HKD');
  insert into public.experience_availability(id, experience_id, date, capacity)
    values (slot_id, experience_ref, current_date + 7, 2);
  insert into public.bookings(id, experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, stripe_checkout_session_id)
    values
      (first_id, experience_ref, slot_id, 'stripe-first@example.invalid', 1, 200, 200, 'HKD', 'cs_inbox_first'),
      (excess_id, experience_ref, slot_id, 'stripe-excess@example.invalid', 1, 200, 200, 'HKD', 'cs_inbox_excess');

  set local role service_role;
  begin
    perform public.ingest_stripe_booking_event('', completed, false, 'cs_inbox_first', 'paid', 'pi_inbox_first', 20000, 'HKD');
    raise exception 'malformed event id accepted';
  exception when invalid_parameter_value then null;
  end;
  callback := public.ingest_stripe_booking_event('evt_inbox_wait', completed, false, 'cs_inbox_first', 'unpaid', null, 20000, 'hkd');
  if callback->>'outcome' is distinct from 'ignored' then raise exception 'unpaid completion not ignored'; end if;
  callback := public.ingest_stripe_booking_event('evt_inbox_wait', completed, false, 'cs_inbox_first', 'unpaid', null, 20000, 'HKD');
  if not callback @> '{"outcome":"ignored","replayed":true}' then raise exception 'unpaid event replay not deduplicated'; end if;
  callback := public.ingest_stripe_booking_event('evt_inbox_wait', completed, false, 'cs_inbox_first', 'unpaid', 'pi_other', 20000, 'HKD');
  if callback->>'outcome' is distinct from 'event_conflict' then raise exception 'a null intent was silently rebound'; end if;
  reset role;
  if (select booked_count from public.experience_availability where id = slot_id) <> 0
    or exists (select 1 from public.booking_payment_exceptions where booking_id = first_id) then
    raise exception 'unpaid completion mutated the booking';
  end if;

  set local role service_role;
  callback := public.ingest_stripe_booking_event('evt_inbox_paid', delayed, false, 'cs_inbox_first', 'paid', 'pi_inbox_first', 20000, 'hkd');
  if not callback @> '{"outcome":"confirmed","replayed":false}' then raise exception 'delayed success not confirmed'; end if;
  reset role;
  select processed_at into strict original_processed_at from kinnso_internal.stripe_webhook_inbox where event_id = 'evt_inbox_paid';
  set local role service_role;
  callback := public.ingest_stripe_booking_event('evt_inbox_paid', delayed, false, 'cs_inbox_first', 'paid', 'pi_inbox_first', 20000, 'HKD');
  if not callback @> '{"outcome":"confirmed","replayed":true}' then raise exception 'lost acknowledgement reran confirmation'; end if;
  callback := public.ingest_stripe_booking_event('evt_inbox_distinct', completed, false, 'cs_inbox_first', 'paid', 'pi_inbox_first', 20000, 'hkd');
  if not callback @> '{"outcome":"already_processed","replayed":false}' then raise exception 'distinct event lost booking idempotency'; end if;
  callback := public.ingest_stripe_booking_event('evt_inbox_paid', delayed, false, 'cs_inbox_excess', 'paid', 'pi_inbox_excess', 20000, 'HKD');
  if callback->>'outcome' is distinct from 'event_conflict' then raise exception 'event id reassigned to another booking'; end if;
  callback := public.ingest_stripe_booking_event('evt_inbox_paid', delayed, false, 'cs_inbox_first', 'paid', 'pi_inbox_first', 100, 'HKD');
  if callback->>'outcome' is distinct from 'event_conflict' then raise exception 'changed event amount accepted'; end if;
  callback := public.ingest_stripe_booking_event('evt_inbox_paid', completed, false, 'cs_inbox_first', 'paid', 'pi_inbox_first', 20000, 'HKD');
  if callback->>'outcome' is distinct from 'event_conflict' then raise exception 'changed event type accepted'; end if;
  reset role;
  if not exists (select 1 from kinnso_internal.stripe_webhook_inbox
      where event_id = 'evt_inbox_paid' and event_type = delayed and not livemode and checkout_session_id = 'cs_inbox_first'
        and payment_intent_id = 'pi_inbox_first' and amount_total = 20000 and currency = 'HKD'
        and delivery_count = 2 and processed_at = original_processed_at and outcome = 'confirmed')
    or (select booked_count from public.experience_availability where id = slot_id) <> 1
    or (select count(*) from public.booking_events where booking_id = first_id and event_type = 'webhook_confirmed') <> 1
    or (select count(*) from public.booking_settlements where booking_id = first_id) <> 1 then
    raise exception 'duplicate or conflicting event changed the original receipt or financial state';
  end if;

  set local role service_role;
  callback := public.ingest_stripe_booking_event('evt_inbox_retry', completed, false, 'cs_inbox_retry', 'paid', 'pi_inbox_retry', 20000, 'HKD');
  if not callback @> '{"outcome":"failed","reason":"booking_not_found"}' then raise exception 'early callback not retryable'; end if;
  callback := public.ingest_stripe_booking_event('evt_inbox_retry', completed, false, 'cs_inbox_retry', 'paid', 'pi_other', 20000, 'HKD');
  if callback->>'outcome' is distinct from 'event_conflict' then raise exception 'failed receipt lost its payment binding'; end if;
  reset role;
  insert into public.bookings(id, experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, stripe_checkout_session_id)
    values (retry_id, experience_ref, slot_id, 'stripe-retry@example.invalid', 1, 200, 200, 'HKD', 'cs_inbox_retry');
  alter table public.booking_events add constraint stripe_inbox_fixture_failure
    check (metadata->>'stripe_payment_intent_id' is distinct from 'pi_inbox_retry') not valid;
  set local role service_role;
  callback := public.ingest_stripe_booking_event('evt_inbox_retry', completed, false, 'cs_inbox_retry', 'paid', 'pi_inbox_retry', 20000, 'HKD');
  reset role;
  if not callback @> '{"outcome":"failed","reason":"processing_error"}'
    or not exists (select 1 from kinnso_internal.stripe_webhook_inbox where event_id = 'evt_inbox_retry'
      and outcome = 'failed' and processed_at is null and delivery_count = 2)
    or (select status from public.bookings where id = retry_id) <> 'pending_payment'
    or (select booked_count from public.experience_availability where id = slot_id) <> 1
    or exists (select 1 from public.booking_settlements where booking_id = retry_id) then
    raise exception 'failed confirmation must roll back every financial write and remain retryable';
  end if;
  alter table public.booking_events drop constraint stripe_inbox_fixture_failure;
  alter table kinnso_internal.stripe_webhook_inbox add constraint stripe_receipt_fixture_failure
    check (event_id <> 'evt_inbox_retry' or outcome <> 'confirmed') not valid;
  set local role service_role;
  begin
    perform public.ingest_stripe_booking_event('evt_inbox_retry', completed, false, 'cs_inbox_retry', 'paid', 'pi_inbox_retry', 20000, 'HKD');
    raise exception 'expected final receipt write to fail';
  exception when check_violation then
    if position('stripe_receipt_fixture_failure' in sqlerrm) = 0 then raise; end if;
  end;
  reset role;
  if not exists (select 1 from kinnso_internal.stripe_webhook_inbox where event_id = 'evt_inbox_retry'
      and outcome = 'failed' and delivery_count = 2 and reason = 'processing_error')
    or (select status from public.bookings where id = retry_id) <> 'pending_payment'
    or (select booked_count from public.experience_availability where id = slot_id) <> 1
    or exists (select 1 from public.booking_settlements where booking_id = retry_id)
    or exists (select 1 from public.booking_events where booking_id = retry_id and event_type = 'webhook_confirmed') then
    raise exception 'booking or delivery count committed without its final receipt';
  end if;
  alter table kinnso_internal.stripe_webhook_inbox drop constraint stripe_receipt_fixture_failure;
  set local role service_role;
  callback := public.ingest_stripe_booking_event('evt_inbox_retry', completed, false, 'cs_inbox_retry', 'paid', 'pi_inbox_retry', 20000, 'HKD');
  if not callback @> '{"outcome":"confirmed","replayed":false}' then raise exception 'failed receipt blocked retry'; end if;

  callback := public.ingest_stripe_booking_event('evt_inbox_no_intent', completed, false, 'cs_inbox_excess', 'paid');
  if not callback @> '{"outcome":"failed","reason":"missing_payment_intent"}' then raise exception 'missing intent acknowledged'; end if;
  perform public.confirm_booking_from_webhook('pi_inbox_excess', 'cs_inbox_excess');
  callback := public.ingest_stripe_booking_event('evt_inbox_excess', completed, false, 'cs_inbox_excess', 'paid', 'pi_inbox_excess', 20000, 'HKD');
  if not callback @> '{"outcome":"payment_exception","reason":"capacity_exhausted","replayed":false}' then
    raise exception 'legacy replay bypassed the capacity guard';
  end if;
  callback := public.ingest_stripe_booking_event('evt_inbox_excess', completed, false, 'cs_inbox_excess', 'paid', 'pi_inbox_excess', 20000, 'HKD');
  if not callback @> '{"outcome":"payment_exception","reason":"capacity_exhausted","replayed":true}' then
    raise exception 'exception receipt not deduplicated';
  end if;
  reset role;
  if not exists (select 1 from kinnso_internal.stripe_webhook_inbox where event_id = 'evt_inbox_retry'
      and outcome = 'confirmed' and delivery_count = 3 and processed_at is not null and reason is null)
    or (select booked_count from public.experience_availability where id = slot_id) <> 2
    or (select count(*) from public.booking_events where booking_id = retry_id and event_type = 'webhook_confirmed') <> 1
    or (select count(*) from public.booking_settlements where booking_id = retry_id) <> 1
    or exists (select 1 from public.booking_settlements where booking_id = excess_id)
    or not exists (select 1 from public.booking_payment_exceptions where booking_id = excess_id
      and status = 'open' and reason = 'capacity_exhausted' and payment_intent_id = 'pi_inbox_excess')
    or (select count(*) from public.booking_events where booking_id = excess_id and event_type = 'payment_confirmation_exception') <> 1 then
    raise exception 'failed retries, duplicates or a legacy callback corrupted booking state';
  end if;
end;
$$;

rollback;
