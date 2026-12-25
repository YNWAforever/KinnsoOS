begin;

create table kinnso_internal.booking_refund_attempts (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id),
  opened_by uuid not null references public.kinnso_ops_members(id),
  state text not null default 'started' check (state in (
    'started', 'provider_failed', 'provider_unknown', 'provider_pending', 'ledger_unrecorded'
  )),
  opened_at timestamptz not null default clock_timestamp(),
  observed_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz
);

create unique index booking_refund_attempts_one_open_idx
  on kinnso_internal.booking_refund_attempts (booking_id) where closed_at is null;
create index booking_refund_attempts_attention_idx
  on kinnso_internal.booking_refund_attempts (state, observed_at) where closed_at is null;
create index booking_payment_exceptions_open_age_idx
  on public.booking_payment_exceptions (created_at, booking_id) where status = 'open';
create index creator_payout_batches_pending_due_idx
  on public.creator_payout_batches (target_at, id) where status = 'pending';
create index booking_completed_event_due_idx
  on public.booking_events (booking_id, created_at desc) where event_type = 'merchant_completed';

alter table kinnso_internal.booking_refund_attempts enable row level security;
revoke all on table kinnso_internal.booking_refund_attempts from public, anon, authenticated, service_role;

create function public.begin_booking_refund_attempt(p_booking_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := kinnso_internal.actor();
  member_id uuid;
  booking public.bookings;
  payment_intent text;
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

  if booking.status = 'pending_payment' then
    payment_intent := public.get_booking_exception_refund_intent(booking.id);
  elsif booking.status in ('confirmed', 'completed') then
    if not exists (select 1 from public.booking_settlements where booking_id = booking.id) then
      raise exception 'settlement_not_found';
    end if;
    payment_intent := booking.stripe_payment_intent_id;
  else
    raise exception 'booking_not_refundable';
  end if;
  if coalesce(payment_intent, '') !~ '^pi_[A-Za-z0-9_-]{1,252}$' then
    raise exception 'refund_payment_unverified';
  end if;

  insert into kinnso_internal.booking_refund_attempts (booking_id, opened_by)
    values (booking.id, member_id)
    on conflict (booking_id) where closed_at is null do nothing returning id into attempt_id;
  if not found then raise exception 'refund_already_open'; end if;
  perform public.ops_audit_log_append('booking', booking.id, 'booking.refund_attempt_started', reason,
    jsonb_build_object('attempt_id', attempt_id));
  return jsonb_build_object('attemptId', attempt_id, 'paymentIntentId', payment_intent);
end;
$$;

create function public.record_booking_refund_issue(p_attempt_id uuid, p_state text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  booking_ref uuid;
  changed_id uuid;
begin
  if not public.is_active_ops_role('admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(p_state, '') not in ('provider_failed', 'provider_unknown', 'provider_pending', 'ledger_unrecorded') then
    raise exception 'invalid_refund_state' using errcode = '22023';
  end if;
  select attempt.booking_id into booking_ref from kinnso_internal.booking_refund_attempts as attempt where attempt.id = p_attempt_id;
  if not found then return false; end if;
  perform 1 from public.bookings where id = booking_ref and status <> 'refunded' for update;
  if not found then return false; end if;
  update kinnso_internal.booking_refund_attempts set state = p_state, observed_at = clock_timestamp()
    where id = p_attempt_id and closed_at is null and state = 'started' returning id into changed_id;
  if not found then return false; end if;
  perform public.ops_audit_log_append('booking', booking_ref, 'booking.refund_attempt_issue', null,
    jsonb_build_object('attempt_id', changed_id, 'state', p_state));
  return true;
end;
$$;

create function public.close_booking_refund_alert(p_attempt_id uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  booking_ref uuid;
  started_at timestamptz := statement_timestamp();
  reason text := btrim(p_reason);
begin
  if not public.is_active_ops_role('admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(coalesce(reason, '')) not between 1 and 500 then
    raise exception 'invalid_refund_reason' using errcode = '22023';
  end if;
  select attempt.booking_id into booking_ref from kinnso_internal.booking_refund_attempts as attempt where attempt.id = p_attempt_id;
  if not found then return false; end if;
  perform 1 from public.bookings where id = booking_ref and status <> 'refunded' for update;
  if not found then return false; end if;
  update kinnso_internal.booking_refund_attempts set closed_at = clock_timestamp()
    where id = p_attempt_id and closed_at is null and (
      state = 'provider_failed'
      or (state in ('started', 'provider_unknown') and observed_at <= started_at - interval '15 minutes')
      or (state = 'provider_pending' and observed_at <= started_at - interval '24 hours')
    );
  if not found then return false; end if;
  perform public.ops_audit_log_append('booking', booking_ref, 'booking.refund_attempt_closed_no_refund', reason,
    jsonb_build_object('attempt_id', p_attempt_id));
  return true;
end;
$$;

create function kinnso_internal.close_refund_attempt_after_recording()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update kinnso_internal.booking_refund_attempts set closed_at = clock_timestamp()
    where booking_id = new.id and closed_at is null;
  return new;
end;
$$;

create trigger booking_refunded_closes_attempt
  after update of status on public.bookings
  for each row when (old.status is distinct from new.status and new.status = 'refunded')
  execute function kinnso_internal.close_refund_attempt_after_recording();

revoke all on function kinnso_internal.close_refund_attempt_after_recording() from public, anon, authenticated, service_role;
revoke all on function public.begin_booking_refund_attempt(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.record_booking_refund_issue(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.close_booking_refund_alert(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.begin_booking_refund_attempt(uuid, text),
  public.record_booking_refund_issue(uuid, text), public.close_booking_refund_alert(uuid, text) to authenticated;

create function kinnso_internal.prevent_payout_with_open_refund()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.outcome = 'paid' and exists (
    select 1 from public.booking_settlements as settlement
    join kinnso_internal.booking_refund_attempts as attempt on attempt.booking_id = settlement.booking_id
    where settlement.id = new.settlement_id and attempt.closed_at is null
  ) then
    raise exception 'refund_reconciliation_required';
  end if;
  return new;
end;
$$;
create trigger booking_payout_receipt_refund_guard
  before insert on kinnso_internal.booking_payout_receipts
  for each row execute function kinnso_internal.prevent_payout_with_open_refund();
revoke all on function kinnso_internal.prevent_payout_with_open_refund() from public, anon, authenticated, service_role;

create function kinnso_internal.commerce_attention(p_as_of timestamptz)
returns table (kind text, state text, item_id uuid, booking_id uuid, due_at timestamptz, can_close boolean, booking_status text)
language sql stable set search_path = ''
as $$
  select 'payment_exception', exception.reason, exception.booking_id, exception.booking_id,
    exception.created_at + interval '24 hours', false, null::text
  from public.booking_payment_exceptions as exception
  where exception.status = 'open' and exception.created_at <= p_as_of - interval '24 hours'

  union all
  select 'refund_issue', attempt.state, attempt.id, attempt.booking_id,
    attempt.observed_at + case attempt.state
      when 'started' then interval '15 minutes' when 'provider_pending' then interval '24 hours' else interval '0' end,
    attempt.state in ('provider_failed', 'provider_pending') or (attempt.state in ('started', 'provider_unknown')
      and attempt.observed_at <= p_as_of - interval '15 minutes'), booking.status
  from kinnso_internal.booking_refund_attempts as attempt
  join public.bookings as booking on booking.id = attempt.booking_id
  where attempt.closed_at is null and booking.status <> 'refunded' and (
    (attempt.state = 'started' and attempt.observed_at <= p_as_of - interval '15 minutes')
    or (attempt.state = 'provider_pending' and attempt.observed_at <= p_as_of - interval '24 hours')
    or (attempt.state in ('provider_failed', 'provider_unknown', 'ledger_unrecorded') and attempt.observed_at <= p_as_of)
  )

  union all
  select 'payout_batch', 'pending', batch.id, null::uuid, batch.target_at, false, null::text
  from public.creator_payout_batches as batch
  where batch.status = 'pending' and batch.target_at <= p_as_of

  union all
  select 'booking_payout', leg.kind, settlement.id, booking.id, completion.completed_at + interval '168 hours', false, booking.status
  from public.bookings as booking
  join public.booking_settlements as settlement on settlement.booking_id = booking.id
  cross join lateral (
    select event.created_at as completed_at from public.booking_events as event
    where event.booking_id = booking.id and event.event_type = 'merchant_completed'
    order by event.created_at desc limit 1
  ) as completion
  cross join lateral (values
    ('merchant', settlement.merchant_payout_status, settlement.merchant_payout_amount),
    ('creator', settlement.creator_commission_status, settlement.creator_commission_amount)
  ) as leg(kind, status, amount)
  where booking.status = 'completed' and settlement.status <> 'disputed'
    and leg.status = 'pending' and leg.amount > 0
    and completion.completed_at <= p_as_of - interval '168 hours';
$$;
revoke all on function kinnso_internal.commerce_attention(timestamptz) from public, anon, authenticated, service_role;

create function kinnso_internal.commerce_attention_counts(p_as_of timestamptz)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'agingPaymentExceptions', count(*) filter (where kind = 'payment_exception'),
    'refundIssues', count(*) filter (where kind = 'refund_issue'),
    'overdueBookingPayouts', count(*) filter (where kind = 'booking_payout'),
    'overduePayoutBatches', count(*) filter (where kind = 'payout_batch')
  ) from kinnso_internal.commerce_attention(p_as_of);
$$;
revoke all on function kinnso_internal.commerce_attention_counts(timestamptz) from public, anon, authenticated, service_role;

create function public.get_commerce_alert_snapshot()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select kinnso_internal.commerce_attention_counts(statement_timestamp());
$$;
revoke all on function public.get_commerce_alert_snapshot() from public, anon, authenticated, service_role;
grant execute on function public.get_commerce_alert_snapshot() to service_role;

create function public.list_ops_commerce_attention()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := kinnso_internal.actor();
  member_role text;
  as_of timestamptz := statement_timestamp();
begin
  select member.role into member_role from public.kinnso_ops_members as member
    where member.user_id = actor_id and member.status = 'active';
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  return (
    with due as materialized (select * from kinnso_internal.commerce_attention(as_of)),
    ranked as (
      select *, row_number() over (partition by kind order by due_at, item_id, state) ordinal from due
    )
    select jsonb_build_object(
      'canClose', member_role in ('admin', 'owner'),
      'snapshot', (select jsonb_build_object(
        'agingPaymentExceptions', count(*) filter (where kind = 'payment_exception'),
        'refundIssues', count(*) filter (where kind = 'refund_issue'),
        'overdueBookingPayouts', count(*) filter (where kind = 'booking_payout'),
        'overduePayoutBatches', count(*) filter (where kind = 'payout_batch')
      ) from due),
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'kind', kind, 'state', state, 'id', item_id, 'bookingId', booking_id, 'bookingStatus', booking_status,
        'dueAt', due_at, 'canClose', can_close
      ) order by kind, ordinal), '[]'::jsonb)
    ) from ranked where ordinal <= 25
  );
end;
$$;
revoke all on function public.list_ops_commerce_attention() from public, anon, authenticated, service_role;
grant execute on function public.list_ops_commerce_attention() to authenticated;

notify pgrst, 'reload schema';
commit;
