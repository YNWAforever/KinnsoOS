begin;

create table kinnso_internal.stripe_webhook_inbox (
  event_id text primary key,
  event_type text not null,
  livemode boolean not null,
  checkout_session_id text not null,
  payment_status text not null,
  payment_intent_id text,
  amount_total bigint,
  currency text,
  delivery_count bigint not null default 1,
  first_received_at timestamptz not null default clock_timestamp(),
  last_received_at timestamptz not null default clock_timestamp(),
  processed_at timestamptz,
  outcome text not null default 'received' check (outcome in (
    'received', 'failed', 'ignored', 'confirmed', 'already_processed', 'payment_exception'
  )),
  reason text,
  check ((processed_at is null) = (outcome in ('received', 'failed')))
);

create index stripe_webhook_inbox_checkout_idx
  on kinnso_internal.stripe_webhook_inbox (checkout_session_id, first_received_at);
create index stripe_webhook_inbox_failed_idx
  on kinnso_internal.stripe_webhook_inbox (first_received_at) where outcome = 'failed';

alter table kinnso_internal.stripe_webhook_inbox enable row level security;
revoke all on table kinnso_internal.stripe_webhook_inbox from public, anon, authenticated, service_role;

create function public.ingest_stripe_booking_event(
  p_event_id text,
  p_event_type text,
  p_livemode boolean,
  p_checkout_session_id text,
  p_payment_status text,
  p_payment_intent_id text default null,
  p_amount_total bigint default null,
  p_currency text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  receipt kinnso_internal.stripe_webhook_inbox;
  result jsonb;
begin
  if coalesce(p_event_id, '') !~ '^evt_[A-Za-z0-9_-]{1,251}$'
    or coalesce(p_event_type, '') not in ('checkout.session.completed', 'checkout.session.async_payment_succeeded')
    or p_livemode is null
    or coalesce(p_checkout_session_id, '') !~ '^cs_[A-Za-z0-9_-]{1,252}$'
    or coalesce(p_payment_status, '') not in ('paid', 'unpaid', 'no_payment_required')
    or p_payment_intent_id !~ '^pi_[A-Za-z0-9_-]{1,252}$'
    or p_amount_total not between 0 and 9007199254740991
    or p_currency !~ '^[A-Za-z]{3}$' then
    raise exception 'invalid_stripe_booking_event' using errcode = '22023';
  end if;

  insert into kinnso_internal.stripe_webhook_inbox as inbox (
    event_id, event_type, livemode, checkout_session_id, payment_status, payment_intent_id, amount_total, currency
  ) values (
    p_event_id, p_event_type, p_livemode, p_checkout_session_id, p_payment_status, p_payment_intent_id, p_amount_total, upper(p_currency)
  )
  on conflict (event_id) do update
    set delivery_count = inbox.delivery_count + 1, last_received_at = clock_timestamp()
    where (inbox.event_type, inbox.livemode, inbox.checkout_session_id, inbox.payment_status,
           inbox.payment_intent_id, inbox.amount_total, inbox.currency)
      is not distinct from
          (excluded.event_type, excluded.livemode, excluded.checkout_session_id, excluded.payment_status,
           excluded.payment_intent_id, excluded.amount_total, excluded.currency)
  returning * into receipt;

  if not found then
    return jsonb_build_object('outcome', 'event_conflict');
  end if;
  if receipt.processed_at is not null then
    return jsonb_build_object('outcome', receipt.outcome, 'reason', receipt.reason, 'replayed', true);
  end if;

  if receipt.payment_status <> 'paid' then
    result := jsonb_build_object('outcome', 'ignored', 'reason', receipt.payment_status);
  elsif receipt.payment_intent_id is null then
    result := jsonb_build_object('outcome', 'failed', 'reason', 'missing_payment_intent');
  else
    begin
      result := public.confirm_booking_from_webhook(
        receipt.payment_intent_id, receipt.checkout_session_id, receipt.amount_total, receipt.currency
      );
      if coalesce(result->>'outcome', '') not in ('confirmed', 'already_processed', 'payment_exception') then
        raise exception 'unexpected_confirmation_result';
      end if;
    exception when others then
      result := jsonb_build_object('outcome', 'failed', 'reason',
        case when sqlerrm in ('booking_not_found', 'availability_not_found') then sqlerrm else 'processing_error' end);
    end;
  end if;

  update kinnso_internal.stripe_webhook_inbox
    set outcome = result->>'outcome', reason = result->>'reason',
        processed_at = case when result->>'outcome' <> 'failed' then clock_timestamp() end
    where event_id = receipt.event_id;
  return jsonb_build_object('outcome', result->>'outcome', 'reason', result->>'reason', 'replayed', false);
end;
$$;

revoke all on function public.ingest_stripe_booking_event(text, text, boolean, text, text, text, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ingest_stripe_booking_event(text, text, boolean, text, text, text, bigint, text)
  to service_role;

notify pgrst, 'reload schema';

commit;
