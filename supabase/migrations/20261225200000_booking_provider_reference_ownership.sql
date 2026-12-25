begin;

-- Browser roles previously inherited INSERT on every bookings column, including
-- Stripe checkout and payment-intent references. Checkout creation and callback
-- confirmation now run only through service-role RPCs. Keep those RPCs, and the
-- two-argument callback used by already-open Checkout sessions, unchanged.
-- This migration does not rewrite existing payment rows.

do $$
begin
  if exists (
    select 1
    from public.bookings as booking
    where (booking.stripe_checkout_session_id is not null
        and booking.stripe_checkout_session_id !~ '^cs_[A-Za-z0-9_-]{1,252}$')
      or (booking.stripe_payment_intent_id is not null
        and booking.stripe_payment_intent_id !~ '^pi_[A-Za-z0-9_-]{1,252}$')
      or (booking.stripe_payment_intent_id is not null
        and booking.stripe_checkout_session_id is null)
  ) then
    raise exception 'booking_provider_reference_inconsistent';
  end if;

  if exists (
    select 1
    from public.booking_payment_exceptions as exception
    join public.bookings as booking on booking.id = exception.booking_id
    where exception.payment_intent_id is not null
      and booking.stripe_payment_intent_id is not null
      and booking.stripe_payment_intent_id <> exception.payment_intent_id
  ) or exists (
    select 1
    from public.booking_payment_exceptions as exception
    join public.bookings as booking on booking.id = exception.booking_id
    where nullif(exception.metadata->>'stripe_checkout_session_id', '') is not null
      and booking.stripe_checkout_session_id is not null
      and exception.metadata->>'stripe_checkout_session_id' <> booking.stripe_checkout_session_id
  ) then
    raise exception 'booking_provider_reference_inconsistent';
  end if;
end $$;

revoke insert, update on table public.bookings from public, anon, authenticated;
revoke insert (
  id, experience_id, availability_id, traveler_user_id, guest_email, qty,
  unit_amount, total_amount, currency, status, stripe_checkout_session_id,
  stripe_payment_intent_id, creator_id, guide_id, source_surface, created_at, updated_at
), update (
  stripe_checkout_session_id, stripe_payment_intent_id
) on table public.bookings from public, anon, authenticated;

drop policy if exists bookings_owner_insert on public.bookings;
drop policy if exists bookings_guest_insert on public.bookings;

create or replace function kinnso_internal.guard_booking_provider_references()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- current_setting('role') stays the caller role inside SECURITY DEFINER RPCs.
  -- Trusted maintenance and service_role writes are unchanged.
  if coalesce(current_setting('role', true), 'none') in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      raise exception 'booking_insert_forbidden' using errcode = '42501';
    end if;
    if new.stripe_checkout_session_id is distinct from old.stripe_checkout_session_id
      or new.stripe_payment_intent_id is distinct from old.stripe_payment_intent_id then
      raise exception 'booking_provider_reference_forbidden' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function kinnso_internal.guard_booking_provider_references()
  from public, anon, authenticated, service_role;

drop trigger if exists bookings_guard_provider_references on public.bookings;
create trigger bookings_guard_provider_references
  before insert or update of stripe_checkout_session_id, stripe_payment_intent_id
  on public.bookings
  for each row execute procedure kinnso_internal.guard_booking_provider_references();

commit;
