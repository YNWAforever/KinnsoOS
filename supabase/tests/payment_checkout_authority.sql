-- Run with psql against an empty, isolated database with migrations applied.
\set ON_ERROR_STOP on
begin;

do $$
declare
  creator constant uuid := gen_random_uuid();
  traveller constant uuid := gen_random_uuid();
  session_id constant uuid := gen_random_uuid();
  guide constant uuid := gen_random_uuid();
  fake_booking constant uuid := gen_random_uuid();
  stripe_booking constant uuid := gen_random_uuid();
  legacy_booking constant uuid := gen_random_uuid();
  legacy_payment constant uuid := gen_random_uuid();
  expiry_booking constant uuid := gen_random_uuid();
  fake_payment constant uuid := gen_random_uuid();
  stripe_payment constant uuid := gen_random_uuid();
  expiry_payment constant uuid := gen_random_uuid();
  fake_url constant text := '/api/payments/fake/checkout/' || fake_payment || '?locale=en';
  stripe_session constant text := 'cs_test_checkout_authority_fixture';
  stripe_url constant text := 'https://checkout.stripe.com/c/pay/' || stripe_session;
  next_session constant text := 'cs_test_checkout_authority_next';
  next_url constant text := 'https://checkout.stripe.com/c/pay/' || next_session;
  first_attempt jsonb;
  next_attempt jsonb;
  stripe_event jsonb;
  first_result jsonb;
  result jsonb;
  client_role text;
  signature text;
  relation text;
begin
  -- Schema-only clones can omit the historical disabled flag row.
  insert into kinnso_internal.runtime_flags(flag,enabled) values ('payments',false) on conflict (flag) do nothing;
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled() or kinnso_internal.email_outbox_enabled()
     or exists (select 1 from public.booking_payments) then
    raise exception 'use an isolated database with payments and delivery disabled';
  end if;

  if to_regprocedure('public.kinnso_traveller_record_checkout(uuid,text,text,text)') is not null
     or to_regprocedure('public.kinnso_traveller_confirm_fake_payment(uuid)') is not null then
    raise exception 'obsolete checkout commands remain installed';
  end if;
  foreach signature in array array[
    'public.kinnso_record_fake_checkout(uuid,uuid,text,text)',
    'public.kinnso_reserve_stripe_checkout(uuid,uuid,text,text)',
    'public.kinnso_observe_stripe_checkout(uuid,uuid,text,text,text)',
    'public.kinnso_confirm_fake_checkout(uuid,uuid)',
    'public.kinnso_payment_webhook_ingest(text,text,text,uuid,jsonb)'] loop
    if not has_function_privilege('service_role', signature, 'EXECUTE') then raise exception 'missing service grant on %', signature; end if;
    foreach client_role in array array['anon','authenticated'] loop
      if has_function_privilege(client_role, signature, 'EXECUTE') then raise exception 'unexpected % grant on %', client_role, signature; end if;
    end loop;
  end loop;
  foreach signature in array array[
    'kinnso_internal.lock_checkout_payment(uuid,uuid,text)',
    'kinnso_internal.mark_payment_paid(uuid,text,text)',
    'kinnso_internal.kinnso_payment_webhook_ingest(text,text,text,uuid,jsonb)'] loop
    if has_function_privilege('anon', signature, 'EXECUTE') or has_function_privilege('authenticated', signature, 'EXECUTE') then
      raise exception 'unexpected client grant on %', signature;
    end if;
  end loop;
  foreach client_role in array array['anon','authenticated'] loop
    foreach relation in array array['public.booking_payments','public.payment_events','kinnso_internal.runtime_flags'] loop
      if has_any_column_privilege(client_role, relation, 'INSERT, UPDATE') or has_table_privilege(client_role, relation, 'DELETE, TRUNCATE') then
        raise exception 'unexpected % write grant on %', client_role, relation;
      end if;
    end loop;
  end loop;

  foreach client_role in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(client_role,'kinnso_internal.stripe_checkout_attempts','SELECT, INSERT, UPDATE')
       or has_table_privilege(client_role,'kinnso_internal.stripe_checkout_attempts','DELETE, TRUNCATE') then
      raise exception 'unexpected % access to the reservation table', client_role;
    end if;
  end loop;

  insert into auth.users(id,email,email_confirmed_at) values
    (creator,'creator@checkout-authority.example.test',now()), (traveller,'traveller@checkout-authority.example.test',now());
  insert into auth.sessions(id,user_id) values (session_id,traveller);
  insert into public.creators(id,status,handle,display_name,public_profile)
    values (creator,'active','checkout-authority','Checkout fixture','{"languages":["en"]}')
    on conflict (id) do update set status=excluded.status, handle=excluded.handle, display_name=excluded.display_name;
  insert into public.guides(id,creator_id,creator_handle,creator_name,slug,title,summary,city,status,price_minor)
    values (guide,creator,'checkout-authority','Checkout fixture','checkout-authority','Fixture guide','Synthetic checkout','fixture','draft',75050);
  insert into public.booking_requests(id,guide_id,creator_id,traveler_user_id,starts_on,party_size,status) values
    (fake_booking,guide,creator,traveller,current_date + 10,1,'awaiting_payment'),
    (stripe_booking,guide,creator,traveller,current_date + 11,1,'awaiting_payment'),
    (legacy_booking,guide,creator,traveller,current_date + 13,1,'awaiting_payment'),
    (expiry_booking,guide,creator,traveller,current_date + 12,1,'awaiting_payment');
  insert into public.booking_payments(id,booking_request_id,creator_id,traveler_user_id,amount_minor,deadline_at) values
    (fake_payment,fake_booking,creator,traveller,75050,now() + interval '1 day'),
    (stripe_payment,stripe_booking,creator,traveller,75050,now() + interval '1 day'),
    (legacy_payment,legacy_booking,creator,traveller,75050,now() + interval '1 day'),
    (expiry_payment,expiry_booking,creator,traveller,75050,now() + interval '1 day');

  -- Model an older checkout without granting its data server provenance.
  update public.booking_payments set provider_checkout_session_id = 'fake_' || fake_payment, checkout_url = fake_url
    where id = fake_payment;
  update public.booking_payments set provider = 'stripe', provider_checkout_session_id = 'cs_test_legacy_fixture', checkout_url = 'https://old.example/checkout' where id = legacy_payment;
  update kinnso_internal.runtime_flags set enabled = true where flag = 'payments';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',traveller,'session_id',session_id,'role','authenticated')::text,true);
  set local role authenticated;
  result := public.kinnso_traveller_payment(fake_booking, null);
  if result->>'fakeCheckoutEnabled' is distinct from 'false' or result->>'checkoutUrl' is not null or result->>'checkoutSessionId' is not null then
    raise exception 'legacy evidence or fake mode was trusted implicitly';
  end if;
  result := public.kinnso_traveller_start_checkout(fake_booking);
  if (result->>'amountMinor')::integer is distinct from 75050 or result->>'currency' is distinct from 'HKD' then
    raise exception 'owner checkout did not use the booking price';
  end if;
  perform public.kinnso_traveller_start_checkout(expiry_booking);
  reset role;

  set local role service_role;
  begin
    perform public.kinnso_record_fake_checkout(traveller,fake_payment,'fake_' || fake_payment,fake_url);
    raise exception 'fake recording requires database opt-in';
  exception when raise_exception then if sqlerrm <> 'fake_checkout_disabled' then raise; end if; end;
  begin
    perform public.kinnso_confirm_fake_checkout(traveller,fake_payment);
    raise exception 'fake confirmation requires database opt-in';
  exception when raise_exception then if sqlerrm <> 'fake_checkout_disabled' then raise; end if; end;
  begin
    perform public.kinnso_payment_webhook_ingest('fake','evt_fixture_fake_disabled','checkout.session.completed',fake_payment,'{}');
    raise exception 'fake webhook requires database opt-in';
  exception when raise_exception then if sqlerrm <> 'fake_checkout_disabled' then raise; end if; end;
  result := public.kinnso_reserve_stripe_checkout(traveller,legacy_booking,'en','https://journeys.example');
  if result->>'legacy' is distinct from 'true' or result->>'sessionId' is distinct from 'cs_test_legacy_fixture' then
    raise exception 'missing legacy lookup hint';
  end if;
  reset role;
  if exists (select 1 from kinnso_internal.stripe_checkout_attempts where payment_id = legacy_payment and provider_session_id is not null)
     or exists (select 1 from public.booking_payments where id = legacy_payment and (checkout_server_recorded or checkout_url is not null)) then
    raise exception 'legacy hint was promoted before provider verification';
  end if;
  set local role service_role;
  first_attempt := public.kinnso_reserve_stripe_checkout(traveller,stripe_booking,'zh-HK','https://journeys.example');
  if first_attempt->>'attemptId' is null or first_attempt->>'sessionId' is not null or first_attempt->>'legacy' is distinct from 'false'
     or first_attempt->>'amountMinor' is distinct from '75050' or first_attempt->>'currency' is distinct from 'HKD' then
    raise exception 'missing immutable hosted reservation';
  end if;
  reset role;
  update public.guides set title = 'Updated fixture title' where id = guide;
  set local role service_role;
  result := public.kinnso_reserve_stripe_checkout(traveller,stripe_booking,'en','https://second.example');
  if result is distinct from first_attempt then raise exception 'repeated reservation changed creation parameters'; end if;
  first_result := public.kinnso_observe_stripe_checkout(traveller,(first_attempt->>'attemptId')::uuid,stripe_session,'open',stripe_url);
  result := public.kinnso_observe_stripe_checkout(traveller,(first_attempt->>'attemptId')::uuid,stripe_session,'open',stripe_url);
  if first_result->>'state' is distinct from 'open' or result is distinct from first_result then raise exception 'hosted recording replay changed'; end if;
  begin
    perform public.kinnso_observe_stripe_checkout(traveller,(first_attempt->>'attemptId')::uuid,next_session,'open',next_url);
    raise exception 'current hosted evidence was replaced';
  exception when raise_exception then if sqlerrm <> 'provider_mismatch' then raise; end if; end;
  stripe_event := jsonb_build_object('checkoutAttemptId',first_attempt->>'attemptId','sessionId',stripe_session,'mode','payment',
    'sessionStatus','expired','paymentStatus','unpaid','amountTotal',75050,'currency','hkd');
  result := public.kinnso_payment_webhook_ingest('stripe','evt_fixture_expired','checkout.session.expired',stripe_payment,stripe_event);
  if result ? 'ignored' then raise exception 'signed expiry was ignored'; end if;
  reset role;
  set local role authenticated;
  result := public.kinnso_traveller_payment(stripe_booking, null);
  if result->>'checkoutUrl' is not null or result->>'checkoutSessionId' is not null then raise exception 'expired hosted session returned'; end if;
  reset role;
  set local role service_role;
  next_attempt := public.kinnso_reserve_stripe_checkout(traveller,stripe_booking,'en','https://journeys.example');
  if next_attempt->>'attemptId' is not distinct from first_attempt->>'attemptId' or next_attempt->>'sessionId' is not null
     or next_attempt->>'guideTitle' is distinct from 'Updated fixture title' then raise exception 'missing new attempt after confirmed expiry'; end if;
  result := public.kinnso_observe_stripe_checkout(traveller,(first_attempt->>'attemptId')::uuid,stripe_session,'open',stripe_url);
  if result->>'state' is distinct from 'expired' then raise exception 'late recording revived an expired attempt'; end if;
  reset role;

  update kinnso_internal.runtime_flags set enabled = true where flag = 'payments_fake_checkout';
  set local role service_role;
  begin
    perform public.kinnso_confirm_fake_checkout(traveller,fake_payment);
    raise exception 'legacy evidence requires fresh server recording';
  exception when raise_exception then if sqlerrm <> 'checkout_not_pending' then raise; end if; end;
  begin
    perform public.kinnso_record_fake_checkout(creator,fake_payment,'fake_' || fake_payment,fake_url);
    raise exception 'recorder accepted a different booking owner';
  exception when raise_exception then if sqlerrm <> 'payment_not_found' then raise; end if; end;
  perform public.kinnso_record_fake_checkout(traveller,fake_payment,'fake_' || fake_payment,fake_url);
  begin
    perform public.kinnso_confirm_fake_checkout(creator,fake_payment);
    raise exception 'confirmation accepted a different booking owner';
  exception when raise_exception then if sqlerrm <> 'payment_not_found' then raise; end if; end;
  begin
    perform public.kinnso_confirm_fake_checkout(traveller,stripe_payment);
    raise exception 'confirmation accepted a hosted payment';
  exception when raise_exception then if sqlerrm <> 'fake_provider_required' then raise; end if; end;
  result := public.kinnso_payment_webhook_ingest('fake','evt_fixture_provider','checkout.session.completed',stripe_payment,'{}');
  if result->>'ignored' is distinct from 'provider_mismatch' then raise exception 'test webhook did not preserve the hosted provider'; end if;
  first_result := public.kinnso_confirm_fake_checkout(traveller,fake_payment);
  result := public.kinnso_confirm_fake_checkout(traveller,fake_payment);
  if first_result->>'status' is distinct from 'paid' or first_result->>'replayed' is distinct from 'false'
     or first_result->>'paidAt' is null or result->>'paidAt' is distinct from first_result->>'paidAt'
     or result->>'replayed' is distinct from 'true' then raise exception 'unexpected fake settlement replay'; end if;
  perform public.kinnso_record_fake_checkout(traveller,expiry_payment,'fake_' || expiry_payment,
    '/api/payments/fake/checkout/' || expiry_payment || '?locale=zh-HK');
  reset role;

  update public.booking_payments set deadline_at = now() - interval '1 second' where id = expiry_payment;
  set local role service_role;
  result := public.kinnso_confirm_fake_checkout(traveller,expiry_payment);
  if result->>'expired' is distinct from 'true' then raise exception 'deadline did not expire checkout'; end if;
  reset role;

  update kinnso_internal.runtime_flags set enabled = false where flag in ('payments','payments_fake_checkout');
  -- Delivery before the second route records its session must bind the reserved attempt.
  stripe_event := jsonb_build_object('checkoutAttemptId',next_attempt->>'attemptId','sessionId',next_session,'mode','payment',
    'sessionStatus','complete','paymentStatus','paid','paymentIntentId','pi_test_authority','amountTotal',75050,'currency','hkd',
    'eventCreated',extract(epoch from now())::bigint);
  set local role service_role;
  result := public.kinnso_payment_webhook_ingest('stripe','evt_fixture_amount','checkout.session.completed',stripe_payment,
    stripe_event || '{"amountTotal":10}'::jsonb);
  if result->>'ignored' is distinct from 'amount_mismatch' then raise exception 'webhook lost the amount check'; end if;
  first_result := public.kinnso_payment_webhook_ingest('stripe','evt_fixture_paid','checkout.session.completed',stripe_payment,stripe_event);
  result := public.kinnso_payment_webhook_ingest('stripe','evt_fixture_paid','checkout.session.completed',stripe_payment,stripe_event);
  if first_result->>'replayed' is distinct from 'false' or first_result ? 'ignored' or result->>'replayed' is distinct from 'true' then
    raise exception 'in-flight signed payment or its replay changed';
  end if;
  reset role;

  if not exists (select 1 from kinnso_internal.stripe_checkout_attempts where id = (next_attempt->>'attemptId')::uuid
         and state = 'complete' and provider_session_id = next_session)
     or not exists (select 1 from public.booking_payments where id = stripe_payment and checkout_server_recorded and provider_checkout_session_id = next_session) then
    raise exception 'early signed settlement did not bind the reserved session';
  end if;
  if (select count(*) from public.booking_requests where id in (fake_booking,stripe_booking) and status = 'paid') <> 2
     or (select status from public.booking_requests where id = expiry_booking) is distinct from 'payment_expired'
     or (select count(*) from public.payment_events where booking_payment_id = fake_payment and kind = 'payment.paid') <> 1
     or (select count(*) from public.payment_events where booking_payment_id = expiry_payment and kind = 'payment.expired') <> 1 then
    raise exception 'unexpected booking or event transitions';
  end if;
end $$;

rollback;
