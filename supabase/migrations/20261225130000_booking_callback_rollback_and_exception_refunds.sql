begin;

do $$
begin
  if to_regprocedure('kinnso_internal.confirm_booking_from_webhook(text,text,bigint,text)') is null then
    alter function public.confirm_booking_from_webhook(text, text, bigint, text)
      set schema kinnso_internal;
  end if;
end;
$$;

revoke all on function kinnso_internal.confirm_booking_from_webhook(text, text, bigint, text)
  from public, anon, authenticated, service_role;

create index if not exists booking_payment_exceptions_payment_intent_idx
  on public.booking_payment_exceptions (payment_intent_id)
  where reason <> 'payment_intent_conflict';

create or replace function kinnso_internal.booking_payment_intent_in_use(
  p_booking_id uuid,
  p_payment_intent_id text
) returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.bookings
    where id <> p_booking_id and stripe_payment_intent_id = p_payment_intent_id
  ) or exists (
    select 1 from public.booking_payment_exceptions
    where booking_id <> p_booking_id and payment_intent_id = p_payment_intent_id
      and reason <> 'payment_intent_conflict'
  );
$$;

revoke all on function kinnso_internal.booking_payment_intent_in_use(uuid, text)
  from public, anon, authenticated, service_role;

create or replace function public.confirm_booking_from_webhook(
  p_stripe_payment_intent_id text,
  p_stripe_checkout_session_id text,
  p_amount_total bigint,
  p_currency text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_exception public.booking_payment_exceptions;
  v_result jsonb;
  v_reviewing_missing_details boolean := false;
begin
  if coalesce(btrim(p_stripe_payment_intent_id), '') = ''
    or coalesce(btrim(p_stripe_checkout_session_id), '') = ''
    or char_length(p_stripe_payment_intent_id) > 256
    or char_length(p_stripe_checkout_session_id) > 256 then
    raise exception 'invalid_payment_reference';
  end if;

  select * into v_booking from public.bookings
    where stripe_checkout_session_id = p_stripe_checkout_session_id for update;
  if not found then raise exception 'booking_not_found'; end if;

  if v_booking.status <> 'pending_payment' then
    return jsonb_build_object('outcome', 'already_processed', 'status', v_booking.status);
  end if;

  select * into v_exception from public.booking_payment_exceptions where booking_id = v_booking.id;
  if found then
    if v_exception.status <> 'open'
      or v_exception.reason <> 'payment_details_missing'
      or v_exception.payment_intent_id is distinct from p_stripe_payment_intent_id
      or v_exception.metadata->>'stripe_checkout_session_id' is distinct from p_stripe_checkout_session_id
      or p_amount_total is null
      or coalesce(btrim(p_currency), '') = '' then
      return jsonb_build_object('outcome', 'payment_exception', 'reason', v_exception.reason);
    end if;
    v_reviewing_missing_details := true;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('booking-payment:' || p_stripe_payment_intent_id, 0));
  if (v_booking.stripe_payment_intent_id is not null
      and v_booking.stripe_payment_intent_id <> p_stripe_payment_intent_id)
    or kinnso_internal.booking_payment_intent_in_use(v_booking.id, p_stripe_payment_intent_id) then
    perform kinnso_internal.record_booking_payment_exception(
      v_booking.id, 'payment_intent_conflict', p_stripe_payment_intent_id,
      p_amount_total, upper(p_currency),
      jsonb_build_object('stripe_checkout_session_id', p_stripe_checkout_session_id)
    );
    v_result := jsonb_build_object('outcome', 'payment_exception', 'reason', 'payment_intent_conflict');
  else
    v_result := kinnso_internal.confirm_booking_from_webhook(
      p_stripe_payment_intent_id, p_stripe_checkout_session_id, p_amount_total, p_currency
    );
  end if;

  if v_reviewing_missing_details then
    update public.booking_payment_exceptions
      set status = case when v_result->>'outcome' = 'confirmed' then 'resolved' else status end,
          resolved_at = case when v_result->>'outcome' = 'confirmed' then now() else resolved_at end,
          reason = coalesce(v_result->>'reason', reason),
          amount_total = p_amount_total,
          currency = upper(p_currency),
          updated_at = now()
      where booking_id = v_booking.id;
  end if;

  return v_result;
end;
$$;

create or replace function public.confirm_booking_from_webhook(
  p_stripe_payment_intent_id text,
  p_stripe_checkout_session_id text
) returns void
language sql
set search_path = ''
as $$
  select public.confirm_booking_from_webhook(
    p_stripe_payment_intent_id, p_stripe_checkout_session_id, null::bigint, null::text
  );
$$;

revoke all on function public.confirm_booking_from_webhook(text, text, bigint, text)
  from public, anon, authenticated;
revoke all on function public.confirm_booking_from_webhook(text, text)
  from public, anon, authenticated;
grant execute on function public.confirm_booking_from_webhook(text, text, bigint, text)
  to service_role;
grant execute on function public.confirm_booking_from_webhook(text, text)
  to service_role;

create or replace function public.get_booking_exception_refund_intent(p_booking_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_payment_intent_id text;
begin
  if not public.is_active_ops_role('admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select exception.payment_intent_id into v_payment_intent_id
    from public.booking_payment_exceptions as exception
    join public.bookings as booking on booking.id = exception.booking_id
    where booking.id = p_booking_id
      and booking.status = 'pending_payment'
      and exception.status = 'open'
      and exception.reason in ('capacity_exhausted', 'availability_unavailable', 'payment_amount_mismatch')
      and exception.amount_total > 0
      and coalesce(btrim(exception.currency), '') <> ''
      and coalesce(btrim(exception.payment_intent_id), '') <> ''
      and exception.metadata->>'stripe_checkout_session_id' = booking.stripe_checkout_session_id
      and (booking.stripe_payment_intent_id is null or booking.stripe_payment_intent_id = exception.payment_intent_id)
      and not kinnso_internal.booking_payment_intent_in_use(booking.id, exception.payment_intent_id);

  return v_payment_intent_id;
end;
$$;

revoke all on function public.get_booking_exception_refund_intent(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_booking_exception_refund_intent(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
