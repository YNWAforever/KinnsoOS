begin;

create table kinnso_internal.booking_pilot_approvals (
  traveler_user_id uuid not null references auth.users(id) on delete cascade,
  experience_id uuid not null references public.experiences(id) on delete cascade,
  availability_id uuid not null references public.experience_availability(id) on delete cascade,
  slot_date date not null,
  seat_limit integer not null check (seat_limit between 1 and 10),
  approval_reference text not null check (char_length(btrim(approval_reference)) between 1 and 128),
  starts_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (traveler_user_id, availability_id),
  check (isfinite(starts_at) and isfinite(expires_at) and starts_at < expires_at)
);

alter table kinnso_internal.booking_pilot_approvals enable row level security;
revoke all on table kinnso_internal.booking_pilot_approvals from public, anon, authenticated, service_role;
create index booking_pilot_approvals_slot_idx on kinnso_internal.booking_pilot_approvals(availability_id);
create index booking_pilot_approvals_experience_idx on kinnso_internal.booking_pilot_approvals(experience_id);

create function kinnso_internal.booking_pilot_allowances(
  p_traveler uuid, p_experience uuid, p_exclude_booking uuid
) returns table (availability_id uuid, seats_left integer)
language sql set search_path = ''
as $$
  select approval.availability_id, (approval.seat_limit - consumed.qty)::integer
  from kinnso_internal.booking_pilot_approvals as approval
  join auth.users as account on account.id = approval.traveler_user_id
  join public.experience_availability as slot on slot.id = approval.availability_id
    and slot.experience_id = approval.experience_id and slot.date = approval.slot_date
  cross join lateral (
    select coalesce(sum(reservation.qty), 0) as qty
    from public.bookings as booking
    join kinnso_internal.booking_reservations as reservation on reservation.booking_id = booking.id
    where booking.traveler_user_id = approval.traveler_user_id
      and booking.availability_id = approval.availability_id and booking.id is distinct from p_exclude_booking
      and (reservation.status = 'confirmed'
        or (reservation.status = 'held' and reservation.expires_at > clock_timestamp())
        or (booking.status = 'refunded' and exists (
          select 1 from public.booking_settlements where booking_id = booking.id
        )))
  ) as consumed
  where approval.traveler_user_id = p_traveler and approval.experience_id = p_experience
    and not coalesce(account.is_anonymous, false) and account.deleted_at is null
    and (account.banned_until is null or account.banned_until <= clock_timestamp())
    and approval.revoked_at is null and approval.starts_at <= clock_timestamp()
    and approval.expires_at > clock_timestamp() and approval.seat_limit > consumed.qty
    and slot.status = 'open' and slot.date >= current_date
    and app_private.experience_is_bookable(approval.experience_id);
$$;
revoke all on function kinnso_internal.booking_pilot_allowances(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

create function public.list_my_booking_pilot_slots(p_experience_id uuid)
returns table (availability_id uuid, seats_left integer)
language sql security definer set search_path = ''
as $$
  select * from kinnso_internal.booking_pilot_allowances(kinnso_internal.actor(), p_experience_id, null);
$$;
revoke all on function public.list_my_booking_pilot_slots(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_my_booking_pilot_slots(uuid) to authenticated;

create function kinnso_internal.guard_booking_pilot()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  booking public.bookings;
begin
  if tg_op = 'INSERT' then
    select * into strict booking from public.bookings where id = new.booking_id;
  else
    booking := new;
    perform 1 from public.experience_availability where id = booking.availability_id for share;
  end if;

  perform 1 from kinnso_internal.booking_pilot_approvals
    where traveler_user_id = booking.traveler_user_id and availability_id = booking.availability_id
    for update;
  if not found or not exists (
    select 1 from kinnso_internal.booking_pilot_allowances(
      booking.traveler_user_id, booking.experience_id, booking.id
    ) as approved
    where approved.availability_id = booking.availability_id and approved.seats_left >= booking.qty
  ) then
    raise exception 'booking_pilot_denied' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and not exists (
    select 1 from kinnso_internal.booking_reservations as reservation
      where reservation.booking_id = booking.id and reservation.status = 'held'
        and reservation.expires_at > clock_timestamp()
  ) then
    raise exception 'reservation_not_attachable';
  end if;
  return new;
end;
$$;
revoke all on function kinnso_internal.guard_booking_pilot() from public, anon, authenticated, service_role;

create trigger booking_pilot_reserve
  before insert on kinnso_internal.booking_reservations
  for each row execute function kinnso_internal.guard_booking_pilot();
create trigger booking_pilot_attach
  before update of stripe_checkout_session_id on public.bookings
  for each row when (old.stripe_checkout_session_id is null and new.stripe_checkout_session_id is not null)
  execute function kinnso_internal.guard_booking_pilot();

create unique index booking_refund_receipt_once_idx
  on public.booking_events ((btrim(metadata->>'stripe_refund_id')))
  where event_type = 'ops_cancelled_refunded';

create function kinnso_internal.booking_refund_terms(booking public.bookings)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  intent text;
  amount_minor bigint;
  denomination text;
  booked integer;
begin
  if booking.status = 'pending_payment' then
    intent := public.get_booking_exception_refund_intent(booking.id);
    select exception.amount_total, upper(exception.currency) into amount_minor, denomination
      from public.booking_payment_exceptions as exception
      where exception.booking_id = booking.id and exception.payment_intent_id = intent for update;
  elsif booking.status in ('confirmed', 'completed') then
    if not exists (select 1 from public.booking_settlements where booking_id = booking.id) then
      raise exception 'settlement_not_found';
    end if;
    intent := booking.stripe_payment_intent_id;
    amount_minor := kinnso_internal.booking_amount_minor(booking.total_amount, booking.currency);
    denomination := booking.currency;
    if booking.status = 'confirmed' then
      select slot.booked_count into booked from public.experience_availability as slot
        where slot.id = booking.availability_id and slot.experience_id = booking.experience_id for update;
      if not found or booked < booking.qty or booked < (
        select sum(other.qty) from public.bookings as other
        where other.availability_id = booking.availability_id and other.status in ('confirmed', 'completed')
      ) or exists (
        select 1 from kinnso_internal.booking_reservations as reservation
        where reservation.booking_id = booking.id and (reservation.status <> 'confirmed'
          or reservation.availability_id <> booking.availability_id or reservation.qty <> booking.qty)
      ) then
        raise exception 'refund_capacity_mismatch';
      end if;
    end if;
  else
    raise exception 'booking_not_refundable';
  end if;
  if coalesce(intent, '') !~ '^pi_[A-Za-z0-9_-]{1,252}$'
    or coalesce(amount_minor, 0) not between 1 and 9007199254740991
    or coalesce(denomination, '') !~ '^[A-Z]{3}$' then
    raise exception 'refund_payment_unverified';
  end if;
  return jsonb_build_object('paymentIntentId', intent, 'amountMinor', amount_minor, 'currency', denomination);
end;
$$;
revoke all on function kinnso_internal.booking_refund_terms(public.bookings) from public, anon, authenticated, service_role;

create or replace function public.begin_booking_refund_attempt(p_booking_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := kinnso_internal.actor();
  member_id uuid;
  booking public.bookings;
  terms jsonb;
  attempt_id uuid;
  reason text := btrim(p_reason);
begin
  select member.id into member_id from public.kinnso_ops_members as member
    where member.user_id = actor_id and member.status = 'active' and member.role in ('admin', 'owner') for share;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(coalesce(reason, '')) not between 1 and 500 then
    raise exception 'invalid_refund_reason' using errcode = '22023';
  end if;
  select * into booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  terms := kinnso_internal.booking_refund_terms(booking);
  insert into kinnso_internal.booking_refund_attempts (booking_id, opened_by)
    values (booking.id, member_id)
    on conflict (booking_id) where closed_at is null do nothing returning id into attempt_id;
  if not found then raise exception 'refund_already_open'; end if;
  perform public.ops_audit_log_append('booking', booking.id, 'booking.refund_attempt_started', reason,
    jsonb_build_object('attempt_id', attempt_id));
  return terms || jsonb_build_object('attemptId', attempt_id);
end;
$$;

create or replace function public.admin_cancel_and_refund_booking(
  p_booking_id uuid, p_stripe_refund_id text, p_reason text
) returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := kinnso_internal.actor();
  member_id uuid;
  booking public.bookings;
  terms jsonb;
  released integer := 0;
begin
  select member.id into member_id from public.kinnso_ops_members as member
    where member.user_id = actor_id and member.status = 'active' and member.role in ('admin', 'owner') for share;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'reason_required'; end if;
  if length(btrim(p_reason)) > 500 then raise exception 'reason_too_long'; end if;
  if coalesce(p_stripe_refund_id, '') !~ '^re_[A-Za-z0-9_-]{1,252}$' then raise exception 'refund_id_required'; end if;
  select * into booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'not_found'; end if;
  if booking.status = 'refunded' then
    if kinnso_internal.booking_refund_reference(booking.id) = p_stripe_refund_id then return; end if;
    raise exception 'refund_reference_conflict';
  end if;
  terms := kinnso_internal.booking_refund_terms(booking);

  if booking.status = 'confirmed' then
    update public.experience_availability
      set booked_count = booked_count - booking.qty, updated_at = clock_timestamp()
      where id = booking.availability_id and experience_id = booking.experience_id and booked_count >= booking.qty;
    if not found then raise exception 'refund_capacity_mismatch'; end if;
    update kinnso_internal.booking_reservations
      set status = 'released', closed_at = clock_timestamp()
      where booking_id = booking.id and status = 'confirmed';
    released := booking.qty;
  end if;
  update public.bookings set status = 'refunded', updated_at = now() where id = booking.id;
  if booking.status = 'pending_payment' then
    update public.booking_payment_exceptions
      set status = 'resolved', resolved_at = now(), updated_at = now()
      where booking_id = booking.id and status = 'open';
    if not found then raise exception 'bad_transition'; end if;
  else
    update public.booking_settlements
      set status = 'disputed', ops_note = p_reason, updated_by_ops_member_id = member_id, updated_at = now()
      where booking_id = booking.id;
    if not found then raise exception 'settlement_not_found'; end if;
  end if;
  insert into public.booking_events (booking_id, event_type, metadata)
    values (booking.id, 'ops_cancelled_refunded', jsonb_build_object(
      'stripe_refund_id', p_stripe_refund_id, 'reason', p_reason,
      'availability_id', booking.availability_id, 'seats_released', released
    ));
  perform public.ops_audit_log_append('booking', booking.id, 'booking.refund', p_reason,
    jsonb_build_object('stripe_refund_id', p_stripe_refund_id, 'seats_released', released,
      'amount_minor', terms->'amountMinor', 'currency', terms->>'currency'));
end;
$$;

revoke all on function public.begin_booking_refund_attempt(uuid, text),
  public.admin_cancel_and_refund_booking(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.begin_booking_refund_attempt(uuid, text),
  public.admin_cancel_and_refund_booking(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
