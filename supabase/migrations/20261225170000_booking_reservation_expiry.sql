begin;

-- A checkout holds its seats for 35 minutes. The database clock is the
-- authority; five minutes above Stripe's 30-minute minimum leaves room to
-- create a Checkout Session with expires_at equal to this deadline.
alter table public.booking_payment_exceptions
  drop constraint if exists booking_payment_exceptions_reason_check;
alter table public.booking_payment_exceptions
  add constraint booking_payment_exceptions_reason_check check (reason in (
    'capacity_exhausted',
    'availability_unavailable',
    'payment_amount_mismatch',
    'payment_intent_conflict',
    'payment_details_missing',
    'reservation_expired'
  ));

create table kinnso_internal.booking_reservations (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  availability_id uuid not null references public.experience_availability(id),
  qty integer not null check (qty > 0),
  status text not null default 'held'
    check (status in ('held', 'confirmed', 'expired', 'released')),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  constraint booking_reservations_closed_check
    check ((status = 'held') = (closed_at is null))
);

create index booking_reservations_deadline_idx
  on kinnso_internal.booking_reservations (expires_at, booking_id)
  where status = 'held';
create index booking_reservations_availability_active_idx
  on kinnso_internal.booking_reservations (availability_id, expires_at)
  where status = 'held';

alter table kinnso_internal.booking_reservations enable row level security;
revoke all on table kinnso_internal.booking_reservations
  from public, anon, authenticated, service_role;

create or replace function kinnso_internal.availability_held_qty(
  p_availability_id uuid,
  p_as_of timestamptz,
  p_exclude_booking_id uuid default null
) returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(reservation.qty), 0)::bigint
  from kinnso_internal.booking_reservations as reservation
  where reservation.availability_id = p_availability_id
    and reservation.status = 'held'
    and reservation.expires_at > p_as_of
    and (p_exclude_booking_id is null or reservation.booking_id <> p_exclude_booking_id);
$$;

revoke all on function kinnso_internal.availability_held_qty(uuid, timestamptz, uuid)
  from public, anon, authenticated, service_role;

create or replace function public.reserve_booking_checkout(
  p_experience_id uuid,
  p_availability_id uuid,
  p_qty integer,
  p_traveler_user_id uuid default null,
  p_guest_email text default null,
  p_source_surface text default 'experience_page',
  p_creator_id uuid default null,
  p_guide_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_expires_at timestamptz;
  v_booking_id uuid;
  v_availability public.experience_availability;
  v_price numeric(10,2);
  v_currency text;
  v_total numeric(12,2);
  v_guest_email text := nullif(btrim(coalesce(p_guest_email, '')), '');
  v_surface text := coalesce(nullif(btrim(p_source_surface), ''), 'experience_page');
  v_held_qty bigint;
begin
  if p_experience_id is null or p_availability_id is null
    or p_qty is null or p_qty not between 1 and 10 then
    raise exception 'invalid_booking' using errcode = '22023';
  end if;
  if v_surface not in ('guide', 'article', 'experience_page', 'direct', 'agent') then
    raise exception 'invalid_source_surface' using errcode = '22023';
  end if;
  if (p_creator_id is null) <> (p_guide_id is null)
    or (p_creator_id is not null and not exists (
      select 1 from public.guides as guide
      where guide.id = p_guide_id and guide.creator_id = p_creator_id
    )) then
    raise exception 'invalid_attribution' using errcode = '22023';
  end if;
  if p_traveler_user_id is null then
    if v_guest_email is null or char_length(v_guest_email) > 254
      or v_guest_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      raise exception 'invalid_guest_email' using errcode = '22023';
    end if;
    v_guest_email := lower(v_guest_email);
  else
    v_guest_email := null;
  end if;

  if not app_private.experience_is_bookable(p_experience_id) then
    raise exception 'experience_unavailable';
  end if;
  select price_amount, upper(currency) into v_price, v_currency
    from public.experiences where id = p_experience_id;
  if not found then raise exception 'experience_unavailable'; end if;

  select * into v_availability
    from public.experience_availability
    where id = p_availability_id
    for update;
  if not found or v_availability.experience_id <> p_experience_id
    or v_availability.status <> 'open' or v_availability.date < current_date then
    raise exception 'availability_unavailable';
  end if;

  v_held_qty := kinnso_internal.availability_held_qty(p_availability_id, v_now, null);
  if v_availability.booked_count::bigint + v_held_qty + p_qty > v_availability.capacity then
    raise exception 'not_enough_spots';
  end if;

  v_expires_at := date_trunc('second', v_now) + interval '35 minutes';
  v_total := round(v_price * p_qty, 2);
  insert into public.bookings (
    experience_id, availability_id, traveler_user_id, guest_email, qty,
    unit_amount, total_amount, currency, status, source_surface, creator_id, guide_id
  ) values (
    p_experience_id, p_availability_id, p_traveler_user_id, v_guest_email, p_qty,
    v_price, v_total, v_currency, 'pending_payment', v_surface, p_creator_id, p_guide_id
  ) returning id into v_booking_id;

  insert into kinnso_internal.booking_reservations (booking_id, availability_id, qty, expires_at)
    values (v_booking_id, p_availability_id, p_qty, v_expires_at);
  insert into public.booking_events (booking_id, event_type, metadata)
    values (v_booking_id, 'checkout_reserved', jsonb_build_object(
      'availability_id', p_availability_id, 'qty', p_qty,
      'expires_at', v_expires_at
    ));

  return jsonb_build_object(
    'bookingId', v_booking_id, 'expiresAt', extract(epoch from v_expires_at)::bigint,
    'unitAmount', v_price, 'totalAmount', v_total, 'currency', v_currency, 'qty', p_qty
  );
end;
$$;

revoke all on function public.reserve_booking_checkout(uuid, uuid, integer, uuid, text, text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_booking_checkout(uuid, uuid, integer, uuid, text, text, uuid, uuid)
  to service_role;

create or replace function public.attach_booking_checkout_session(
  p_booking_id uuid,
  p_stripe_checkout_session_id text,
  p_stripe_expires_at bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_reservation kinnso_internal.booking_reservations;
  v_now timestamptz := clock_timestamp();
begin
  if p_booking_id is null or p_stripe_expires_at is null
    or coalesce(p_stripe_checkout_session_id, '') !~ '^cs_[A-Za-z0-9_-]{1,252}$' then
    raise exception 'invalid_checkout_session' using errcode = '22023';
  end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  if v_booking.status <> 'pending_payment' or v_booking.stripe_checkout_session_id is not null then
    raise exception 'checkout_not_attachable';
  end if;
  select * into v_reservation from kinnso_internal.booking_reservations
    where booking_id = p_booking_id for update;
  if not found or v_reservation.status <> 'held' or v_reservation.expires_at <= v_now
    or extract(epoch from v_reservation.expires_at)::bigint <> p_stripe_expires_at then
    raise exception 'reservation_not_attachable';
  end if;

  update public.bookings
    set stripe_checkout_session_id = p_stripe_checkout_session_id, updated_at = v_now
    where id = p_booking_id;
  insert into public.booking_events (booking_id, event_type, metadata)
    values (p_booking_id, 'checkout_session_attached', jsonb_build_object(
      'stripe_checkout_session_id', p_stripe_checkout_session_id,
      'reservation_expires_at', v_reservation.expires_at
    ));
  return jsonb_build_object('bookingId', p_booking_id, 'expiresAt', p_stripe_expires_at);
end;
$$;

revoke all on function public.attach_booking_checkout_session(uuid, text, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.attach_booking_checkout_session(uuid, text, bigint)
  to service_role;

create or replace function public.release_booking_reservation(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  if v_booking.status <> 'pending_payment' or v_booking.stripe_checkout_session_id is not null then
    raise exception 'checkout_not_releasable';
  end if;
  update kinnso_internal.booking_reservations
    set status = 'released', closed_at = v_now
    where booking_id = p_booking_id and status = 'held';
  if not found then raise exception 'reservation_not_held'; end if;
  update public.bookings set status = 'cancelled', updated_at = v_now where id = p_booking_id;
  insert into public.booking_events (booking_id, event_type, metadata)
    values (p_booking_id, 'reservation_released', jsonb_build_object('reason', 'checkout_session_unavailable'));
  return jsonb_build_object('bookingId', p_booking_id, 'status', 'cancelled');
end;
$$;

revoke all on function public.release_booking_reservation(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.release_booking_reservation(uuid)
  to service_role;

create or replace function public.expire_booking_reservations(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expired bigint;
  v_now timestamptz := clock_timestamp();
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'invalid_limit' using errcode = '22023';
  end if;
  with due as (
    select reservation.booking_id, reservation.expires_at
    from kinnso_internal.booking_reservations as reservation
    where reservation.status = 'held' and reservation.expires_at <= v_now
    order by reservation.expires_at, reservation.booking_id
    limit p_limit
    for update skip locked
  ), expired as (
    update kinnso_internal.booking_reservations as reservation
      set status = 'expired', closed_at = v_now
      from due
      where reservation.booking_id = due.booking_id and reservation.status = 'held'
      returning reservation.booking_id, reservation.expires_at
  ), events as (
    insert into public.booking_events (booking_id, event_type, metadata)
      select booking_id, 'reservation_expired',
        jsonb_build_object('reservation_expires_at', expires_at, 'detected_at', v_now)
      from expired
      returning 1
  )
  select (select count(*) from expired) + (select count(*) * 0 from events) into v_expired;
  return jsonb_build_object('expired', v_expired);
end;
$$;

revoke all on function public.expire_booking_reservations(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.expire_booking_reservations(integer)
  to service_role;

-- Keep the existing confirmation checks, adding active holds to the capacity
-- calculation. Only an active hold or a pre-Stage-3 (no reservation) booking
-- can proceed to confirmation; the public wrapper rejects expired holds.
create or replace function kinnso_internal.confirm_booking_from_webhook(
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
  v_held_qty bigint;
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
  if not found then raise exception 'booking_not_found'; end if;
  if v_status <> 'pending_payment' then
    return jsonb_build_object('outcome', 'already_processed', 'status', v_status);
  end if;

  if exists (
    select 1 from public.bookings
    where stripe_payment_intent_id = p_stripe_payment_intent_id and id <> v_booking_id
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

  select * into v_availability from public.experience_availability
    where id = v_availability_id for update;
  if not found then raise exception 'availability_not_found'; end if;

  v_held_qty := kinnso_internal.availability_held_qty(v_availability_id, v_now, v_booking_id);
  v_reason := case
    when v_availability.experience_id <> v_experience_id then 'availability_unavailable'
    when v_availability.status <> 'open' or v_availability.date < current_date then 'availability_unavailable'
    when v_availability.booked_count::bigint + v_held_qty + v_qty > v_availability.capacity then 'capacity_exhausted'
    else null
  end;
  if v_reason is not null then
    v_metadata := jsonb_build_object(
      'availability_id', v_availability_id, 'qty', v_qty,
      'booked_count', v_availability.booked_count, 'held_qty', v_held_qty,
      'capacity', v_availability.capacity, 'availability_status', v_availability.status,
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
    set status = 'confirmed', stripe_payment_intent_id = p_stripe_payment_intent_id, updated_at = v_now
    where id = v_booking_id;
  update public.experience_availability
    set booked_count = booked_count + v_qty, updated_at = v_now
    where id = v_availability_id;
  insert into public.booking_events (booking_id, event_type, metadata)
    values (v_booking_id, 'webhook_confirmed', jsonb_build_object(
      'stripe_payment_intent_id', p_stripe_payment_intent_id,
      'amount_total', p_amount_total, 'currency', upper(p_currency)
    ));
  return jsonb_build_object('outcome', 'confirmed');
end;
$$;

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
  v_reservation kinnso_internal.booking_reservations;
  v_has_reservation boolean := false;
  v_reservation_active boolean := false;
  v_result jsonb;
  v_reviewing_missing_details boolean := false;
  v_now timestamptz := clock_timestamp();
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

  select * into v_reservation from kinnso_internal.booking_reservations
    where booking_id = v_booking.id for update;
  if found then
    v_has_reservation := true;
    v_reservation_active := v_reservation.status = 'held' and v_reservation.expires_at > clock_timestamp();
  end if;

  select * into v_exception from public.booking_payment_exceptions where booking_id = v_booking.id;
  if found then
    if v_exception.status <> 'open' or v_exception.reason <> 'payment_details_missing'
      or v_exception.payment_intent_id is distinct from p_stripe_payment_intent_id
      or v_exception.metadata->>'stripe_checkout_session_id' is distinct from p_stripe_checkout_session_id
      or p_amount_total is null or coalesce(btrim(p_currency), '') = '' then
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
  elsif v_has_reservation and not v_reservation_active
    and p_amount_total is not null and coalesce(btrim(p_currency), '') <> '' then
    perform kinnso_internal.record_booking_payment_exception(
      v_booking.id, 'reservation_expired', p_stripe_payment_intent_id,
      p_amount_total, upper(p_currency),
      jsonb_build_object(
        'stripe_checkout_session_id', p_stripe_checkout_session_id,
        'reservation_expires_at', v_reservation.expires_at,
        'reservation_status', v_reservation.status
      )
    );
    v_result := jsonb_build_object('outcome', 'payment_exception', 'reason', 'reservation_expired');
  else
    v_result := kinnso_internal.confirm_booking_from_webhook(
      p_stripe_payment_intent_id, p_stripe_checkout_session_id, p_amount_total, p_currency
    );
  end if;

  if v_has_reservation then
    if v_result->>'outcome' = 'confirmed' then
      update kinnso_internal.booking_reservations
        set status = 'confirmed', closed_at = v_now
        where booking_id = v_booking.id and status = 'held';
      if not found then raise exception 'reservation_not_held'; end if;
    elsif v_result->>'outcome' = 'payment_exception' then
      if v_result->>'reason' = 'payment_details_missing' then
        update kinnso_internal.booking_reservations
          set status = 'expired', closed_at = v_now
          where booking_id = v_booking.id and status = 'held' and expires_at <= v_now;
      else
        update kinnso_internal.booking_reservations
          set status = case when expires_at <= v_now then 'expired' else 'released' end,
              closed_at = coalesce(closed_at, v_now)
          where booking_id = v_booking.id and status = 'held';
      end if;
    end if;
  end if;

  if v_reviewing_missing_details then
    update public.booking_payment_exceptions
      set status = case when v_result->>'outcome' = 'confirmed' then 'resolved' else status end,
          resolved_at = case when v_result->>'outcome' = 'confirmed' then now() else resolved_at end,
          reason = coalesce(v_result->>'reason', reason),
          amount_total = p_amount_total, currency = upper(p_currency), updated_at = now()
      where booking_id = v_booking.id;
  end if;
  return v_result;
end;
$$;

revoke all on function public.confirm_booking_from_webhook(text, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.confirm_booking_from_webhook(text, text, bigint, text)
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
      and exception.reason in (
        'capacity_exhausted', 'availability_unavailable', 'payment_amount_mismatch', 'reservation_expired'
      )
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
