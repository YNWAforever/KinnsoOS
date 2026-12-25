\set ON_ERROR_STOP on
begin;

do $$
declare
  admin_id constant uuid := gen_random_uuid();
  analyst_id constant uuid := gen_random_uuid();
  visitor_id constant uuid := gen_random_uuid();
  creator_id_fixture constant uuid := gen_random_uuid();
  creator_session constant uuid := gen_random_uuid();
  admin_session constant uuid := gen_random_uuid();
  analyst_session constant uuid := gen_random_uuid();
  visitor_session constant uuid := gen_random_uuid();
  merchant_id constant uuid := gen_random_uuid();
  experience_ref constant uuid := gen_random_uuid();
  slot_id constant uuid := gen_random_uuid();
  booking_id_fixture constant uuid := gen_random_uuid();
  another_booking constant uuid := gen_random_uuid();
  historical_booking constant uuid := gen_random_uuid();
  missing_booking constant uuid := gen_random_uuid();
  yen_booking constant uuid := gen_random_uuid();
  yen_experience constant uuid := gen_random_uuid();
  yen_slot constant uuid := gen_random_uuid();
  settlement_id_fixture uuid;
  first_receipt jsonb;
  receipt jsonb;
  report jsonb;
  next_page uuid;
  statement text;
  legacy_rpc constant text := 'public.admin_set_booking_settlement_status(uuid,text,text,text,text,boolean,text)';
  writer_rpc constant text := 'public.record_booking_payout_receipt(uuid,text,text,text,bigint,text,text)';
  reader_rpc constant text := 'public.list_booking_payout_reconciliation(uuid,uuid)';
begin
  if kinnso_internal.payments_enabled() or kinnso_internal.fake_checkout_enabled()
    or kinnso_internal.email_outbox_enabled() then
    raise exception 'use a disposable database with payment, fake checkout and delivery off';
  end if;
  if not has_function_privilege('authenticated', writer_rpc, 'execute')
    or not has_function_privilege('authenticated', reader_rpc, 'execute')
    or has_function_privilege('authenticated', legacy_rpc, 'execute')
    or has_function_privilege('anon', reader_rpc, 'execute')
    or has_function_privilege('anon', writer_rpc, 'execute')
    or has_function_privilege('service_role', writer_rpc, 'execute')
    or has_table_privilege('authenticated', 'kinnso_internal.booking_payout_receipts', 'select,insert,update,delete')
    or has_table_privilege('service_role', 'kinnso_internal.booking_payout_receipts', 'select,insert,update,delete') then
    raise exception 'payout writer/read grants are incorrect';
  end if;

  insert into auth.users(id, email, email_confirmed_at) values
    (admin_id, 'stage4-admin@example.invalid', now()),
    (analyst_id, 'stage4-analyst@example.invalid', now()),
    (visitor_id, 'stage4-visitor@example.invalid', now()),
    (creator_id_fixture, 'stage4-creator@example.invalid', now());
  insert into auth.sessions(id, user_id) values
    (admin_session, admin_id), (analyst_session, analyst_id), (visitor_session, visitor_id), (creator_session, creator_id_fixture);
  insert into public.kinnso_ops_members(user_id, display_name, role, status) values
    (admin_id, 'Stage Four Administrator', 'admin', 'active'),
    (analyst_id, 'Stage Four Analyst', 'analyst', 'active');
  insert into public.creators(id, display_name, status) values (creator_id_fixture, 'Fixture Creator', 'active')
    on conflict (id) do update set status = 'active';
  insert into public.merchant_profiles(id, user_id, company_name, contact_email)
    values (merchant_id, visitor_id, 'Stage Four merchant', 'stage4-merchant@example.invalid');
  insert into public.experiences(id, merchant_profile_id, slug, title, city, price_amount, currency) values
    (experience_ref, merchant_id, 'settlement-reconciliation-fixture', 'Payment reconciliation fixture', 'Hong Kong', 1200, 'HKD'),
    (yen_experience, merchant_id, 'settlement-reconciliation-yen', 'Yen fixture', 'Tokyo', 1001, 'JPY');
  insert into public.experience_availability(id, experience_id, date, capacity) values
    (slot_id, experience_ref, current_date + 8, 10),
    (yen_slot, yen_experience, current_date + 8, 10);
  insert into public.bookings(id, experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, status, stripe_checkout_session_id, creator_id) values
    (booking_id_fixture, experience_ref, slot_id, 'stage4-first@example.invalid', 1, 1200, 1200, 'HKD', 'pending_payment', 'cs_recon_four_first', creator_id_fixture),
    (another_booking, experience_ref, slot_id, 'stage4-second@example.invalid', 1, 1200, 1200, 'HKD', 'pending_payment', 'cs_recon_four_second', null),
    (historical_booking, experience_ref, slot_id, 'stage4-legacy@example.invalid', 1, 1200, 1200, 'HKD', 'pending_payment', 'cs_recon_four_legacy', creator_id_fixture),
    (missing_booking, experience_ref, slot_id, 'stage4-missing@example.invalid', 1, 1200, 1200, 'HKD', 'completed', 'cs_recon_four_missing', null),
    (yen_booking, yen_experience, yen_slot, 'stage4-yen@example.invalid', 1, 1001, 1001, 'JPY', 'pending_payment', 'cs_recon_four_yen', creator_id_fixture);
  set local role service_role;
  perform public.confirm_booking_from_webhook('pi_recon_four_first', 'cs_recon_four_first', 120000, 'HKD');
  perform public.confirm_booking_from_webhook('pi_recon_four_second', 'cs_recon_four_second', 120000, 'HKD');
  perform public.confirm_booking_from_webhook('pi_recon_four_yen', 'cs_recon_four_yen', 1001, 'JPY');
  reset role;
  update public.bookings set status = 'confirmed', stripe_payment_intent_id = 'pi_recon_four_legacy'
    where id = historical_booking;
  update public.bookings set status = 'completed' where id in (another_booking, historical_booking);
  update public.booking_settlements set merchant_payout_status = 'paid' where booking_id = historical_booking;
  select id into strict settlement_id_fixture from public.booking_settlements where booking_id = booking_id_fixture;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', visitor_id, 'session_id', visitor_session)::text, true);
  set local role authenticated;
  begin
    perform public.list_booking_payout_reconciliation(null, booking_id_fixture);
    raise exception 'visitor read financial rows';
  exception when insufficient_privilege then null;
  end;
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', analyst_id, 'session_id', analyst_session)::text, true);
  set local role authenticated;
  report := public.list_booking_payout_reconciliation(null, booking_id_fixture);
  if report->>'canRecord' is distinct from 'false' or jsonb_array_length(report->'rows') <> 1 then
    raise exception 'analyst should have read-only reconciliation';
  end if;
  begin
    perform public.record_booking_payout_receipt(booking_id_fixture, 'merchant', 'paid', 'fps:analyst', 96000, 'HKD', 'fixture');
    raise exception 'analyst wrote payout result';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'session_id', admin_session)::text, true);
  set local role authenticated;
  report := public.list_booking_payout_reconciliation(null, missing_booking);
  if not report->'rows' @> '[{"issues":["settlement_missing"],"legs":[]}]'::jsonb
    or report->>'nextAfter' is not null then raise exception 'missing settlement is not visible'; end if;
  report := public.list_booking_payout_reconciliation(null, historical_booking);
  if not report->'rows' @> '[{"issues":["payment_evidence_missing"],"legs":[{"kind":"merchant","state":"legacy_paid","paidReference":null}]}]'::jsonb then
    raise exception 'legacy paid record was silently treated as verified';
  end if;
  report := public.list_booking_payout_reconciliation(null, another_booking);
  if jsonb_array_length(report->'rows'->0->'legs') <> 2 then raise exception 'a direct booking must not have a creator leg'; end if;
  report := public.list_booking_payout_reconciliation(null, yen_booking);
  if not report->'rows' @> '[{"currency":"JPY","grossMinor":"1001","legs":[{"kind":"merchant","amountMinor":"801"},{"kind":"creator","amountMinor":"100"},{"kind":"platform","amountMinor":"100"}]}]'::jsonb
    or jsonb_array_length(report->'rows'->0->'issues') <> 0 then
    raise exception 'zero-decimal commissions did not balance';
  end if;
  begin
    perform public.record_booking_payout_receipt(booking_id_fixture, 'merchant', 'paid', 'fps:early', 96000, 'HKD', 'fixture');
    raise exception 'early payout was accepted';
  exception when raise_exception then
    if sqlerrm <> 'payout_not_recordable' then raise; end if;
  end;
  begin
    perform public.record_booking_payout_receipt(historical_booking, 'creator', 'paid', 'fps:legacy', 12000, 'HKD', 'fixture');
    raise exception 'unverified historical payment accepted';
  exception when raise_exception then
    if sqlerrm <> 'settlement_review_required' then raise; end if;
  end;
  begin
    perform public.admin_set_booking_settlement_status(settlement_id_fixture, 'paid', 'paid', 'paid', 'paid', false, 'fixture');
    raise exception 'old mark-paid RPC bypassed evidence';
  exception when insufficient_privilege then null;
  end;
  reset role;
  update public.bookings set status = 'completed' where id = booking_id_fixture;
  update public.booking_settlements set merchant_payout_amount = 959.99 where id = settlement_id_fixture;
  set local role authenticated;
  report := public.list_booking_payout_reconciliation(null, booking_id_fixture);
  if not report->'rows' @> '[{"issues":["settlement_mismatch"]}]'::jsonb then raise exception 'unbalanced split hidden'; end if;
  begin
    perform public.record_booking_payout_receipt(booking_id_fixture, 'merchant', 'paid', 'fps:unbalanced', 95999, 'HKD', 'fixture');
    raise exception 'unbalanced ledger accepted';
  exception when raise_exception then
    if sqlerrm <> 'settlement_review_required' then raise; end if;
  end;
  reset role;
  update public.booking_settlements set merchant_payout_amount = 960 where id = settlement_id_fixture;
  alter table public.ops_audit_log add constraint stage4_fixture_audit_failure
    check (metadata->>'reference' is distinct from 'fps:force-rollback') not valid;
  set local role authenticated;
  begin
    perform public.record_booking_payout_receipt(booking_id_fixture, 'creator', 'paid', 'fps:force-rollback', 12000, 'HKD', 'fixture');
    raise exception 'expected an injected audit failure';
  exception when check_violation then
    if position('stage4_fixture_audit_failure' in sqlerrm) = 0 then raise; end if;
  end;
  reset role;
  if exists (select 1 from kinnso_internal.booking_payout_receipts where reference = 'fps:force-rollback')
    or (select creator_commission_status from public.booking_settlements where id = settlement_id_fixture) <> 'pending' then
    raise exception 'payout receipt or paid state committed without an audit record';
  end if;
  alter table public.ops_audit_log drop constraint stage4_fixture_audit_failure;
  set local role authenticated;

  foreach statement in array array[
    format('select public.record_booking_payout_receipt(%L, ''merchant'', ''paid'', ''fps:wrong'', 96001, ''HKD'', ''fixture'')', booking_id_fixture),
    format('select public.record_booking_payout_receipt(%L, ''merchant'', ''paid'', ''fps:wrong'', 96000, ''USD'', ''fixture'')', booking_id_fixture)
  ] loop
    begin
      execute statement;
      raise exception 'wrong amount or currency accepted';
    exception when raise_exception then
      if sqlerrm <> 'payout_amount_mismatch' then raise; end if;
    end;
  end loop;
  first_receipt := public.record_booking_payout_receipt(booking_id_fixture, 'creator', 'failed', 'fps:creator-failed', 12000, 'HKD', 'Verified rejected transfer');
  receipt := public.record_booking_payout_receipt(booking_id_fixture, 'creator', 'failed', 'fps:creator-failed', 12000, 'hkd', 'Verified rejected transfer');
  if receipt->>'receiptId' is distinct from first_receipt->>'receiptId' or receipt->>'replayed' is distinct from 'true' then
    raise exception 'failed transfer replay duplicated the receipt';
  end if;
  report := public.list_booking_payout_reconciliation(null, booking_id_fixture);
  if not report->'rows' @> '[{"legs":[{"kind":"creator","state":"retry_required","attempts":1}]}]'::jsonb then
    raise exception 'failed payout not exposed as eligible for reconciliation';
  end if;
  perform public.record_booking_payout_receipt(booking_id_fixture, 'creator', 'paid', 'fps:creator-retry', 12000, 'HKD', 'Verified bank statement');
  perform public.record_booking_payout_receipt(booking_id_fixture, 'merchant', 'paid', 'fps:merchant-clear', 96000, 'HKD', 'Verified bank statement');
  report := public.list_booking_payout_reconciliation(null, booking_id_fixture);
  if not report->'rows' @> '[{"settlementStatus":"partially_paid","legs":[{"kind":"creator","attempts":2,"paidReference":"fps:creator-retry"}]}]'::jsonb then
    raise exception 'retry did not update only its own leg';
  end if;
  perform public.record_booking_payout_receipt(booking_id_fixture, 'platform', 'paid', 'ledger:commission-clear', 12000, 'HKD', 'Verified internal posting');
  begin
    perform public.record_booking_payout_receipt(another_booking, 'merchant', 'paid', 'fps:merchant-clear', 108000, 'HKD', 'fixture');
    raise exception 'reference reused for another obligation';
  exception when unique_violation then
    if sqlerrm <> 'payout_reference_conflict' then raise; end if;
  end;
  begin
    perform public.record_booking_payout_receipt(booking_id_fixture, 'creator', 'paid', 'fps:duplicate', 12000, 'HKD', 'fixture');
    raise exception 'second paid receipt accepted';
  exception when raise_exception then
    if sqlerrm <> 'payout_not_recordable' then raise; end if;
  end;
  report := public.list_booking_payout_reconciliation(null, booking_id_fixture);
  if not report->'rows' @> '[{"settlementStatus":"paid"}]'::jsonb then raise exception 'aggregate did not reach paid'; end if;

  perform public.admin_cancel_and_refund_booking(booking_id_fixture, 're_stage4_fixture', 'Verified full refund');
  report := public.list_booking_payout_reconciliation(null, booking_id_fixture);
  if not report->'rows' @> '[{"bookingStatus":"refunded","settlementStatus":"disputed","refundId":"re_stage4_fixture","legs":[{"kind":"merchant","state":"recovery_required","paidReference":"fps:merchant-clear"}]}]'::jsonb then
    raise exception 'refund erased evidence or did not queue recovery';
  end if;
  begin
    perform public.record_booking_payout_receipt(booking_id_fixture, 'merchant', 'paid', 'fps:after-refund', 96000, 'HKD', 'fixture');
    raise exception 'payout accepted after refund';
  exception when raise_exception then
    if sqlerrm <> 'payout_not_recordable' then raise; end if;
  end;
  receipt := public.record_booking_payout_receipt(booking_id_fixture, 'merchant', 'recovered', 'fps:merchant-recovered', 96000, 'HKD', 'Verified returned transfer');
  if receipt->>'replayed' is distinct from 'false' then raise exception 'fresh recovery not recorded'; end if;
  receipt := public.record_booking_payout_receipt(booking_id_fixture, 'merchant', 'recovered', 'fps:merchant-recovered', 96000, 'HKD', 'Verified returned transfer');
  if receipt->>'replayed' is distinct from 'true' then raise exception 'recovery replay duplicated receipt'; end if;
  report := public.list_booking_payout_reconciliation(null, booking_id_fixture);
  if not report->'rows' @> '[{"settlementStatus":"disputed","legs":[{"kind":"merchant","state":"recovered","recordedStatus":"paid","paidReference":"fps:merchant-clear","recoveryReference":"fps:merchant-recovered"},{"kind":"creator","state":"recovery_required"}]}]'::jsonb then
    raise exception 'recovery did not preserve the original payout or affected a different leg';
  end if;
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_id_fixture, 'session_id', creator_session)::text, true);
  set local role authenticated;
  if public.creator_earnings_summary()->'booking_settlements' @> jsonb_build_array(jsonb_build_object('id', settlement_id_fixture))
    or public.get_kinnso_creator_earnings()->'items' @> jsonb_build_array(jsonb_build_object('id', settlement_id_fixture))
    or public.get_kinnso_creator_earnings()->'totals' @> '[{"currency":"HKD","paid":"120.00"}]'::jsonb then
    raise exception 'refunded commissions still counted as creator earnings';
  end if;
  if jsonb_array_length(public.creator_earnings_summary()->'booking_settlements') <> 2
    or jsonb_array_length(public.get_kinnso_creator_earnings()->'items') <> 2 then
    raise exception 'non-refunded creator earnings were lost';
  end if;
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'session_id', admin_session)::text, true);
  insert into public.bookings(experience_id, availability_id, guest_email, qty, unit_amount, total_amount, currency, status)
  select experience_ref, slot_id, 'stage4-page-' || sequence || '@example.invalid', 1, 1200, 1200, 'HKD', 'completed'
  from generate_series(1, 51) as sequence;
  set local role authenticated;
  report := public.list_booking_payout_reconciliation(null, null);
  next_page := (report->>'nextAfter')::uuid;
  if next_page is null or jsonb_array_length(report->'rows') <> 50 then raise exception 'first page was not bounded'; end if;
  report := public.list_booking_payout_reconciliation(next_page, null);
  if jsonb_array_length(report->'rows') = 0
    or exists (select 1 from jsonb_array_elements(report->'rows') as row where (row->>'bookingId')::uuid <= next_page) then
    raise exception 'cursor overlapped or dropped the next page';
  end if;
  reset role;
  if (select count(*) from kinnso_internal.booking_payout_receipts where settlement_id = settlement_id_fixture) <> 5
    or (select count(*) from public.ops_audit_log where entity_id = settlement_id_fixture and action = 'booking_settlement.payout_receipt') <> 5 then
    raise exception 'replays, refused results or missing audit affected the receipt total';
  end if;
  begin
    update kinnso_internal.booking_payout_receipts set reason = 'changed' where settlement_id = settlement_id_fixture;
    raise exception 'mutable payout evidence';
  exception when raise_exception then
    if sqlerrm <> 'immutable_payout_receipt' then raise; end if;
  end;
  delete from auth.sessions where id = admin_session;
  set local role authenticated;
  begin
    perform public.record_booking_payout_receipt(booking_id_fixture, 'merchant', 'recovered', 'fps:merchant-recovered', 96000, 'HKD', 'Verified returned transfer');
    raise exception 'a revoked session read a receipt replay';
  exception when raise_exception then
    if sqlerrm <> 'unauthenticated' then raise; end if;
  end;
  reset role;
end;
$$;

rollback;
