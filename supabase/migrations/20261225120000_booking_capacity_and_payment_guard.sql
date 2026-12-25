-- A paid checkout must never silently overbook an availability slot. Confirm
-- only when the locked slot can still honour the reservation; otherwise keep
-- the booking unconfirmed and leave one idempotent exception for Ops to refund.

create table if not exists public.booking_payment_exceptions (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  reason text not null check (reason in (
    'capacity_exhausted',
    'availability_unavailable',
    'payment_amount_mismatch',
    'payment_intent_conflict',
    'payment_details_missing'
  )),
  payment_intent_id text,
  amount_total bigint,
  currency text,
  metadata jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.booking_payment_exceptions enable row level security;

drop policy if exists booking_payment_exceptions_ops_select on public.booking_payment_exceptions;
create policy booking_payment_exceptions_ops_select on public.booking_payment_exceptions
  for select to authenticated
  using (public.is_active_ops());

revoke all on table public.booking_payment_exceptions from public, anon, authenticated;
grant select on table public.booking_payment_exceptions to authenticated;

create or replace function kinnso_internal.record_booking_payment_exception(
  p_booking_id uuid,
  p_reason text,
  p_payment_intent_id text,
  p_amount_total bigint,
  p_currency text,
  p_metadata jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted boolean := false;
begin
  insert into public.booking_payment_exceptions (
    booking_id, reason, payment_intent_id, amount_total, currency, metadata
  ) values (
    p_booking_id, p_reason, p_payment_intent_id, p_amount_total, p_currency,
    coalesce(p_metadata, '{}'::jsonb)
  )
  on conflict (booking_id) do nothing
  returning true into v_inserted;

  if coalesce(v_inserted, false) then
    insert into public.booking_events (booking_id, event_type, metadata)
    values (
      p_booking_id,
      'payment_confirmation_exception',
      jsonb_build_object('reason', p_reason) || coalesce(p_metadata, '{}'::jsonb)
    );
  end if;
  return coalesce(v_inserted, false);
end;
$$;

revoke all on function kinnso_internal.record_booking_payment_exception(uuid, text, text, bigint, text, jsonb)
  from public, anon, authenticated;

drop function if exists public.confirm_booking_from_webhook(text, text);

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
  v_booking_id uuid;
  v_status text;
  v_availability_id uuid;
  v_experience_id uuid;
  v_qty integer;
  v_total_amount numeric;
  v_currency text;
  v_availability public.experience_availability;
  v_expected_minor bigint;
  v_reason text;
  v_metadata jsonb;
  v_now timestamptz := clock_timestamp();
begin
  if coalesce(btrim(p_stripe_payment_intent_id), '') = ''
    or coalesce(btrim(p_stripe_checkout_session_id), '') = ''
    or char_length(p_stripe_payment_intent_id) > 256
    or char_length(p_stripe_checkout_session_id) > 256 then
    raise exception 'invalid_payment_reference';
  end if;

  select id, status, availability_id, experience_id, qty, total_amount, currency
    into v_booking_id, v_status, v_availability_id, v_experience_id, v_qty, v_total_amount, v_currency
    from public.bookings
    where stripe_checkout_session_id = p_stripe_checkout_session_id
    for update;

  if not found then
    raise exception 'booking_not_found';
  end if;

  if v_status <> 'pending_payment' then
    return jsonb_build_object('outcome', 'already_processed', 'status', v_status);
  end if;

  if exists (
    select 1 from public.bookings
    where stripe_payment_intent_id = p_stripe_payment_intent_id
      and id <> v_booking_id
  ) then
    perform kinnso_internal.record_booking_payment_exception(
      v_booking_id, 'payment_intent_conflict', p_stripe_payment_intent_id,
      p_amount_total, upper(coalesce(p_currency, '')),
      jsonb_build_object('stripe_checkout_session_id', p_stripe_checkout_session_id)
    );
    return jsonb_build_object('outcome', 'payment_exception', 'reason', 'payment_intent_conflict');
  end if;

  if p_amount_total is null or coalesce(btrim(p_currency), '') = '' then
    perform kinnso_internal.record_booking_payment_exception(
      v_booking_id, 'payment_details_missing', p_stripe_payment_intent_id,
      p_amount_total, upper(coalesce(p_currency, '')),
      jsonb_build_object('stripe_checkout_session_id', p_stripe_checkout_session_id)
    );
    return jsonb_build_object('outcome', 'payment_exception', 'reason', 'payment_details_missing');
  end if;

  v_expected_minor := case
    when upper(v_currency) in ('JPY', 'KRW') then round(v_total_amount)::bigint
    else round(v_total_amount * 100)::bigint
  end;

  if p_amount_total <> v_expected_minor or upper(p_currency) <> upper(v_currency) then
    perform kinnso_internal.record_booking_payment_exception(
      v_booking_id, 'payment_amount_mismatch', p_stripe_payment_intent_id,
      p_amount_total, upper(p_currency),
      jsonb_build_object(
        'expected_amount_total', v_expected_minor,
        'expected_currency', upper(v_currency),
        'stripe_checkout_session_id', p_stripe_checkout_session_id
      )
    );
    return jsonb_build_object('outcome', 'payment_exception', 'reason', 'payment_amount_mismatch');
  end if;

  select * into v_availability
    from public.experience_availability
    where id = v_availability_id
    for update;
  if not found then
    raise exception 'availability_not_found';
  end if;

  v_reason := case
    when v_availability.experience_id <> v_experience_id then 'availability_unavailable'
    when v_availability.status <> 'open' or v_availability.date < current_date then 'availability_unavailable'
    when v_availability.booked_count + v_qty > v_availability.capacity then 'capacity_exhausted'
    else null
  end;

  if v_reason is not null then
    v_metadata := jsonb_build_object(
      'availability_id', v_availability_id,
      'qty', v_qty,
      'booked_count', v_availability.booked_count,
      'capacity', v_availability.capacity,
      'availability_status', v_availability.status,
      'availability_date', v_availability.date,
      'stripe_checkout_session_id', p_stripe_checkout_session_id
    );
    perform kinnso_internal.record_booking_payment_exception(
      v_booking_id, v_reason, p_stripe_payment_intent_id,
      p_amount_total, upper(p_currency), v_metadata
    );
    return jsonb_build_object('outcome', 'payment_exception', 'reason', v_reason);
  end if;

  update public.bookings
    set status = 'confirmed',
        stripe_payment_intent_id = p_stripe_payment_intent_id,
        updated_at = v_now
    where id = v_booking_id;

  update public.experience_availability
    set booked_count = booked_count + v_qty,
        updated_at = v_now
    where id = v_availability_id;

  insert into public.booking_events (booking_id, event_type, metadata)
  values (
    v_booking_id,
    'webhook_confirmed',
    jsonb_build_object(
      'stripe_payment_intent_id', p_stripe_payment_intent_id,
      'amount_total', p_amount_total,
      'currency', upper(p_currency)
    )
  );

  return jsonb_build_object('outcome', 'confirmed');
end;
$$;

revoke all on function public.confirm_booking_from_webhook(text, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.confirm_booking_from_webhook(text, text, bigint, text)
  to service_role;

create or replace function public.admin_cancel_and_refund_booking(
  p_booking_id uuid,
  p_stripe_refund_id text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_settlement_id uuid;
  v_exception_status text;
begin
  if not public.is_active_ops_role('admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'reason_required'; end if;
  if length(btrim(p_reason)) > 500 then raise exception 'reason_too_long'; end if;
  if coalesce(btrim(p_stripe_refund_id), '') = '' then raise exception 'refund_id_required'; end if;

  select status into v_status from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'not_found'; end if;

  if v_status = 'pending_payment' then
    select status into v_exception_status
      from public.booking_payment_exceptions
      where booking_id = p_booking_id
      for update;
    if not found or v_exception_status <> 'open' then raise exception 'bad_transition'; end if;

    update public.bookings
      set status = 'refunded', updated_at = now()
      where id = p_booking_id;

    update public.booking_payment_exceptions
      set status = 'resolved', resolved_at = now(), updated_at = now()
      where booking_id = p_booking_id;
  elsif v_status in ('confirmed', 'completed') then
    select id into v_settlement_id from public.booking_settlements where booking_id = p_booking_id for update;
    if not found then raise exception 'settlement_not_found'; end if;

    update public.bookings
      set status = 'refunded', updated_at = now()
      where id = p_booking_id;

    update public.booking_settlements
      set status = 'disputed',
          ops_note = p_reason,
          updated_by_ops_member_id = (select id from public.kinnso_ops_members where user_id = auth.uid() and status = 'active'),
          updated_at = now()
      where id = v_settlement_id;
  else
    raise exception 'bad_transition';
  end if;

  insert into public.booking_events (booking_id, event_type, metadata)
  values (p_booking_id, 'ops_cancelled_refunded', jsonb_build_object(
    'stripe_refund_id', p_stripe_refund_id, 'reason', p_reason
  ));

  perform public.ops_audit_log_append('booking', p_booking_id, 'booking.refund', p_reason,
    jsonb_build_object('stripe_refund_id', p_stripe_refund_id));
end;
$$;

revoke all on function public.admin_cancel_and_refund_booking(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_cancel_and_refund_booking(uuid, text, text)
  to authenticated;
