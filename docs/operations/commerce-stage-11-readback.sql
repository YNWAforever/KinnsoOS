BEGIN READ ONLY;
SET LOCAL ROLE postgres;
SET LOCAL search_path = pg_catalog;

DO $$
DECLARE
  browser_role text;
  function_name text;
  relation_name text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_any_column_privilege(browser_role, 'public.bookings', 'INSERT')
      OR has_column_privilege(browser_role, 'public.bookings', 'stripe_checkout_session_id', 'UPDATE')
      OR has_column_privilege(browser_role, 'public.bookings', 'stripe_payment_intent_id', 'UPDATE')
    THEN RAISE EXCEPTION 'Unexpected bookings privilege for %', browser_role; END IF;
  END LOOP;
  FOREACH function_name IN ARRAY ARRAY[
    'public.confirm_booking_from_webhook(text,text)',
    'public.confirm_booking_from_webhook(text,text,bigint,text)',
    'public.ingest_stripe_booking_event(text,text,boolean,text,text,text,bigint,text)',
    'public.reserve_booking_checkout(uuid,uuid,integer,uuid,text,text,uuid,uuid)',
    'public.attach_booking_checkout_session(uuid,text,bigint)',
    'public.expire_booking_reservations(integer)',
    'public.get_commerce_alert_snapshot()'
  ] LOOP
    IF NOT has_function_privilege('service_role', function_name, 'EXECUTE')
      OR has_function_privilege('anon', function_name, 'EXECUTE')
      OR has_function_privilege('authenticated', function_name, 'EXECUTE')
    THEN RAISE EXCEPTION 'Unexpected service RPC grant: %', function_name; END IF;
  END LOOP;
  FOREACH function_name IN ARRAY ARRAY[
    'public.get_ops_booking_pilot_console()',
    'public.admin_set_booking_pilot_approval(text,uuid,integer,text,integer,text)',
    'public.admin_revoke_booking_pilot_approval(uuid,uuid,text)',
    'public.list_my_booking_pilot_slots(uuid)',
    'public.get_booking_refund_verification_terms(uuid)',
    'public.admin_cancel_and_refund_booking(uuid,text,text)',
    'public.close_booking_refund_alert(uuid,text)',
    'public.list_ops_commerce_attention()',
    'public.record_booking_payout_receipt(uuid,text,text,text,bigint,text,text)'
  ] LOOP
    IF NOT has_function_privilege('authenticated', function_name, 'EXECUTE')
      OR has_function_privilege('anon', function_name, 'EXECUTE')
      OR has_function_privilege('service_role', function_name, 'EXECUTE')
    THEN RAISE EXCEPTION 'Unexpected session RPC grant: %', function_name; END IF;
  END LOOP;
  FOREACH relation_name IN ARRAY ARRAY[
    'kinnso_internal.stripe_webhook_inbox', 'kinnso_internal.booking_pilot_approvals',
    'kinnso_internal.booking_reservations', 'kinnso_internal.booking_refund_attempts',
    'kinnso_internal.booking_payout_receipts'
  ] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = relation_name::regclass)
    THEN RAISE EXCEPTION 'Internal table missing RLS: %', relation_name; END IF;
    FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF has_any_column_privilege(browser_role, relation_name, 'SELECT,INSERT,UPDATE,REFERENCES')
        OR has_table_privilege(browser_role, relation_name, 'DELETE,TRUNCATE,TRIGGER')
      THEN RAISE EXCEPTION 'Unexpected internal table privilege for %: %', browser_role, relation_name; END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bookings'
      AND policyname IN ('bookings_owner_insert', 'bookings_guest_insert'))
  THEN RAISE EXCEPTION 'Legacy booking insert policy still present'; END IF;
  IF kinnso_internal.payments_enabled() OR kinnso_internal.fake_checkout_enabled()
    OR kinnso_internal.email_outbox_enabled()
  THEN RAISE EXCEPTION 'Unsafe database runtime flags'; END IF;
  IF EXISTS (SELECT 1 FROM kinnso_internal.stripe_webhook_inbox WHERE livemode)
  THEN RAISE EXCEPTION 'Live-mode event in staging ledger'; END IF;
END;
$$;

SELECT jsonb_build_object(
  'ledgerHead', (SELECT max(version) FROM supabase_migrations.schema_migrations),
  'ledgerCount', (SELECT count(*) FROM supabase_migrations.schema_migrations),
  'payments', kinnso_internal.payments_enabled(),
  'fakeCheckout', kinnso_internal.fake_checkout_enabled(),
  'emailOutboxEnabled', kinnso_internal.email_outbox_enabled(),
  'pilotApprovals', (SELECT count(*) FROM kinnso_internal.booking_pilot_approvals),
  'bookings', (SELECT count(*) FROM public.bookings),
  'webhookReceipts', (SELECT count(*) FROM kinnso_internal.stripe_webhook_inbox),
  'notifications', (SELECT count(*) FROM public.notifications),
  'emailOutboxRows', (SELECT count(*) FROM public.email_outbox),
  'commerceAttention', public.get_commerce_alert_snapshot()
);

ROLLBACK;
