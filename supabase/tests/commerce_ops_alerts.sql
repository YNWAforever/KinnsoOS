\set ON_ERROR_STOP on
begin;

alter table public.creator_payout_batches disable trigger notify_payout_batch_change_trg;

do $$
declare
  admin_id constant uuid := gen_random_uuid();
  viewer_id constant uuid := gen_random_uuid();
  outsider_id constant uuid := gen_random_uuid();
  creator_ref constant uuid := gen_random_uuid();
  admin_session constant uuid := gen_random_uuid();
  viewer_session constant uuid := gen_random_uuid();
  outsider_session constant uuid := gen_random_uuid();
  merchant_ref constant uuid := gen_random_uuid();
  experience_ref constant uuid := gen_random_uuid();
  slot_ref constant uuid := gen_random_uuid();
  overdue_booking constant uuid := gen_random_uuid();
  late_exception constant uuid := gen_random_uuid();
  pending_booking constant uuid := gen_random_uuid();
  old_pending_booking constant uuid := gen_random_uuid();
  stale_booking constant uuid := gen_random_uuid();
  ambiguous_booking constant uuid := gen_random_uuid();
  ledger_booking constant uuid := gen_random_uuid();
  fresh_booking constant uuid := gen_random_uuid();
  boundary_exception constant uuid := gen_random_uuid();
  fresh_exception constant uuid := gen_random_uuid();
  resolved_exception constant uuid := gen_random_uuid();
  no_completion constant uuid := gen_random_uuid();
  disputed_booking constant uuid := gen_random_uuid();
  batch_ref constant uuid := gen_random_uuid();
  as_of constant timestamptz := statement_timestamp();
  expected jsonb;
  result jsonb;
  payment_case record;
  refused_id uuid;
  pending_id uuid;
  old_pending_id uuid;
  stale_id uuid;
  ambiguous_id uuid;
  ledger_id uuid;
  initial_mail_count bigint := (select count(*) from public.email_outbox);
  initial_notice_count bigint := (select count(*) from public.notifications);
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use an isolated database with payment, fake checkout and notifications off';
  end if;
  if not has_function_privilege('service_role', 'public.get_commerce_alert_snapshot()', 'execute')
    or has_function_privilege('authenticated', 'public.get_commerce_alert_snapshot()', 'execute')
    or has_function_privilege('anon', 'public.get_commerce_alert_snapshot()', 'execute')
    or has_function_privilege('anon', 'public.list_ops_commerce_attention()', 'execute')
    or has_function_privilege('service_role', 'public.list_ops_commerce_attention()', 'execute')
    or has_function_privilege('anon', 'public.begin_booking_refund_attempt(uuid,text)', 'execute')
    or has_table_privilege('authenticated', 'kinnso_internal.booking_refund_attempts', 'select,insert,update,delete')
    or has_table_privilege('service_role', 'kinnso_internal.booking_refund_attempts', 'select,insert,update,delete') then
    raise exception 'alert or refund permissions are incorrect';
  end if;

  insert into auth.users(id, email, email_confirmed_at) values
    (admin_id, 'stage5-admin@example.invalid', now()), (viewer_id, 'stage5-analyst@example.invalid', now()),
    (outsider_id, 'stage5-visitor@example.invalid', now()), (creator_ref, 'stage5-creator@example.invalid', now());
  insert into auth.sessions(id, user_id) values (admin_session, admin_id), (viewer_session, viewer_id), (outsider_session, outsider_id);
  insert into public.kinnso_ops_members(user_id, display_name, status, role) values
    (admin_id, 'Stage5 admin', 'active', 'admin'), (viewer_id, 'Stage5 analyst', 'active', 'analyst');
  insert into public.creators(id, display_name, status) values (creator_ref, 'Stage5 creator', 'active')
    on conflict (id) do update set status = 'active';
  insert into public.merchant_profiles(id, user_id, company_name, contact_email) values
    (merchant_ref, outsider_id, 'Stage5 merchant', 'stage5-merchant@example.invalid');
  insert into public.experiences(id, merchant_profile_id, slug, title, city, price_amount, currency) values
    (experience_ref, merchant_ref, 'stage5-alerts', 'Commerce alerts fixture', 'Hong Kong', 1200, 'HKD');
  insert into public.experience_availability(id, experience_id, date, capacity) values
    (slot_ref, experience_ref, current_date + 7, 50);
  for payment_case in select * from (values
    (overdue_booking, 'overdue'), (late_exception, 'exception'), (pending_booking, 'pending'),
    (old_pending_booking, 'pending_old'), (stale_booking, 'stale'), (ambiguous_booking, 'unknown'),
    (ledger_booking, 'ledger'), (fresh_booking, 'fresh'), (boundary_exception, 'boundary'),
    (fresh_exception, 'fresh_exception'), (resolved_exception, 'resolved_exception'),
    (no_completion, 'no_completion'), (disputed_booking, 'disputed')
  ) as cases(id, name) loop
    insert into public.bookings(id, experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, stripe_checkout_session_id, creator_id)
      values (payment_case.id, experience_ref, slot_ref, 'stage5-' || payment_case.name || '@example.invalid', 1, 1200, 1200, 'HKD',
        'cs_stage5_' || payment_case.name, creator_ref);
    if payment_case.id not in (late_exception, boundary_exception, fresh_exception, resolved_exception) then
      set local role service_role;
      perform public.confirm_booking_from_webhook('pi_stage5_' || payment_case.name, 'cs_stage5_' || payment_case.name, 120000, 'HKD');
      reset role;
    end if;
  end loop;
  update public.bookings set status = 'completed' where id in (overdue_booking, disputed_booking, no_completion);
  update public.booking_settlements set status = 'disputed' where booking_id = disputed_booking;
  insert into public.booking_events(booking_id, event_type, created_at) values
    (overdue_booking, 'merchant_completed', as_of - interval '168 hours'),
    (disputed_booking, 'merchant_completed', as_of - interval '192 hours');

  insert into public.booking_payment_exceptions(booking_id, reason, status, payment_intent_id, amount_total, currency, created_at, metadata) values
    (late_exception, 'reservation_expired', 'open', 'pi_stage5_exception', 120000, 'HKD', as_of - interval '27 hours',
      '{"stripe_checkout_session_id":"cs_stage5_exception"}'),
    (boundary_exception, 'capacity_exhausted', 'open', 'pi_stage5_boundary', 120000, 'HKD', as_of - interval '24 hours', '{}'),
    (fresh_exception, 'capacity_exhausted', 'open', 'pi_stage5_fresh_exception', 120000, 'HKD', as_of - interval '23 hours', '{}'),
    (resolved_exception, 'capacity_exhausted', 'resolved', 'pi_stage5_resolved_exception', 120000, 'HKD', as_of - interval '10 days', '{}');
  insert into public.creator_payout_batches(id, creator_id, currency, amount, target_at, created_by_ops_member_id, status, paid_at, cancelled_at)
    select payout_id, creator_ref, denomination, 120, target, member.id, state, paid_at, cancelled_at
    from public.kinnso_ops_members as member cross join (values
      (batch_ref, 'HKD', as_of, 'pending', null::timestamptz, null::timestamptz),
      (gen_random_uuid(), 'USD', as_of + interval '1 hour', 'pending', null, null),
      (gen_random_uuid(), 'SGD', as_of - interval '8 days', 'paid', as_of, null),
      (gen_random_uuid(), 'JPY', as_of - interval '9 days', 'cancelled', null, as_of)
    ) as batches(payout_id, denomination, target, state, paid_at, cancelled_at) where member.user_id = admin_id;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', outsider_id, 'session_id', outsider_session)::text, true);
  set local role authenticated;
  begin
    perform public.list_ops_commerce_attention();
    raise exception 'ordinary user read private commerce details';
  exception when insufficient_privilege then
    if sqlerrm <> 'forbidden' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', viewer_id, 'session_id', viewer_session)::text, true);
  set local role authenticated;
  if (public.list_ops_commerce_attention()->>'canClose') is distinct from 'false' then raise exception 'analyst can close refund attempts'; end if;
  begin
    perform public.begin_booking_refund_attempt(late_exception, 'fixture');
    raise exception 'analyst started a refund';
  exception when insufficient_privilege then
    if sqlerrm <> 'forbidden' then raise; end if;
  end;
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'session_id', admin_session)::text, true);
  set local role authenticated;
  result := public.begin_booking_refund_attempt(late_exception, 'Verified original exception');
  if result->>'paymentIntentId' is distinct from 'pi_stage5_exception' then raise exception 'wrong exception payment intent'; end if;
  refused_id := (result->>'attemptId')::uuid;
  begin
    perform public.begin_booking_refund_attempt(late_exception, 'Another attempt');
    raise exception 'duplicate refund attempt opened';
  exception when raise_exception then
    if sqlerrm <> 'refund_already_open' then raise; end if;
  end;
  if not public.record_booking_refund_issue(refused_id, 'provider_failed') then raise exception 'could not record known provider failure'; end if;
  if public.record_booking_refund_issue(refused_id, 'provider_unknown') then raise exception 'stale write replaced known failure'; end if;

  pending_id := (public.begin_booking_refund_attempt(pending_booking, 'Refund pending')->>'attemptId')::uuid;
  old_pending_id := (public.begin_booking_refund_attempt(old_pending_booking, 'Refund delayed')->>'attemptId')::uuid;
  stale_id := (public.begin_booking_refund_attempt(stale_booking, 'Refund worker interrupted')->>'attemptId')::uuid;
  ambiguous_id := (public.begin_booking_refund_attempt(ambiguous_booking, 'Transport refund ambiguity')->>'attemptId')::uuid;
  ledger_id := (public.begin_booking_refund_attempt(ledger_booking, 'Refund local receipt not recorded')->>'attemptId')::uuid;
  perform public.begin_booking_refund_attempt(fresh_booking, 'Healthy in-flight request');
  perform public.record_booking_refund_issue(pending_id, 'provider_pending');
  perform public.record_booking_refund_issue(old_pending_id, 'provider_pending');
  perform public.record_booking_refund_issue(ambiguous_id, 'provider_unknown');
  perform public.record_booking_refund_issue(ledger_id, 'ledger_unrecorded');
  reset role;
  update kinnso_internal.booking_refund_attempts set observed_at = as_of
    where id in (refused_id, ambiguous_id, ledger_id);
  update kinnso_internal.booking_refund_attempts set observed_at = as_of - interval '15 minutes' where id = stale_id;
  update kinnso_internal.booking_refund_attempts set observed_at = as_of - interval '24 hours' where id = old_pending_id;

  expected := '{"agingPaymentExceptions":2,"refundIssues":5,"overdueBookingPayouts":2,"overduePayoutBatches":1}';
  set local role service_role;
  result := public.get_commerce_alert_snapshot();
  if result is distinct from expected then raise exception 'incorrect aggregate snapshot: %', result; end if;
  reset role;
  set local role authenticated;
  result := public.list_ops_commerce_attention();
  if result->'snapshot' is distinct from expected or result->>'canClose' is distinct from 'true'
    or jsonb_array_length(result->'items') <> 10
    or not result->'items' @> jsonb_build_array(jsonb_build_object('id', stale_id, 'state', 'started', 'canClose', true))
    or not result->'items' @> jsonb_build_array(jsonb_build_object('id', old_pending_id, 'state', 'provider_pending', 'canClose', true))
    or not result->'items' @> jsonb_build_array(jsonb_build_object('id', ambiguous_id, 'state', 'provider_unknown', 'canClose', false))
    or not result->'items' @> jsonb_build_array(jsonb_build_object('id', batch_ref, 'kind', 'payout_batch'))
    or result::text like '%example.invalid%' or result::text like '%pi_stage5%' then
    raise exception 'private queue did not reflect all thresholds or leaked a payment reference';
  end if;

  if public.close_booking_refund_alert(ledger_id, 'No provider refund verified')
    or public.close_booking_refund_alert(ambiguous_id, 'Too soon to know')
    or public.close_booking_refund_alert(pending_id, 'Pending cannot be dismissed') then
    raise exception 'a pending or externally successful refund was concealed';
  end if;
  if not public.close_booking_refund_alert(refused_id, 'Stripe confirmed no money was returned') then
    raise exception 'known failed refund could not be acknowledged';
  end if;
  if public.record_booking_refund_issue(refused_id, 'ledger_unrecorded') then raise exception 'closed receipt resurrected'; end if;
  perform public.admin_cancel_and_refund_booking(ledger_booking, 're_stage5_fixture', 'Provider receipt verified offline');
  if public.record_booking_refund_issue(ledger_id, 'ledger_unrecorded') then raise exception 'already recorded refund reopened'; end if;
  result := public.list_ops_commerce_attention();
  if result->'snapshot'->>'refundIssues' is distinct from '3'
    or result->'snapshot'->>'agingPaymentExceptions' is distinct from '2' then
    raise exception 'issue recovery incorrectly resolved an open payment exception';
  end if;

  perform public.begin_booking_refund_attempt(overdue_booking, 'Test money movement hold');
  begin
    perform public.record_booking_payout_receipt(overdue_booking, 'creator', 'paid', 'ledger:stage5-block',
      12000, 'HKD', 'Verified claim');
    raise exception 'payout accepted while a refund was open';
  exception when raise_exception then
    if sqlerrm <> 'refund_reconciliation_required' then raise; end if;
  end;
  reset role;
  if not exists (select 1 from kinnso_internal.booking_refund_attempts where id = ledger_id and closed_at is not null)
    or not exists (select 1 from public.ops_audit_log where entity_id = late_exception and action = 'booking.refund_attempt_closed_no_refund')
    or exists (select 1 from kinnso_internal.booking_payout_receipts where reference = 'ledger:stage5-block')
    or (select count(*) from public.email_outbox) <> initial_mail_count
    or (select count(*) from public.notifications) <> initial_notice_count then
    raise exception 'refund closure, audit or no-delivery invariant failed';
  end if;
end;
$$;

rollback;
