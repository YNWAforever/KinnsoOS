begin;

create table kinnso_internal.booking_payout_receipts (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.booking_settlements(id),
  leg text not null check (leg in ('merchant', 'creator', 'platform')),
  outcome text not null check (outcome in ('failed', 'paid', 'recovered')),
  reference text not null unique check (reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency in ('HKD','USD','SGD','JPY','KRW','THB','TWD','CNY')),
  recorded_by uuid not null references public.kinnso_ops_members(id),
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  recorded_at timestamptz not null default clock_timestamp()
);

create unique index booking_payout_receipts_terminal_idx
  on kinnso_internal.booking_payout_receipts (settlement_id, leg, outcome)
  where outcome in ('paid', 'recovered');
create index booking_payout_receipts_history_idx
  on kinnso_internal.booking_payout_receipts (settlement_id, leg, recorded_at desc, id desc);
create index booking_events_reconciliation_idx
  on public.booking_events (booking_id, event_type, created_at desc, id desc)
  where event_type in ('webhook_confirmed', 'ops_cancelled_refunded');

alter table kinnso_internal.booking_payout_receipts enable row level security;
revoke all on table kinnso_internal.booking_payout_receipts from public, anon, authenticated, service_role;

create function kinnso_internal.reject_payout_receipt_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'immutable_payout_receipt';
end;
$$;
revoke all on function kinnso_internal.reject_payout_receipt_change() from public, anon, authenticated, service_role;
create trigger booking_payout_receipts_immutable
  before update or delete on kinnso_internal.booking_payout_receipts
  for each row execute function kinnso_internal.reject_payout_receipt_change();

create function kinnso_internal.booking_amount_minor(p_amount numeric, p_currency text)
returns bigint
language sql immutable set search_path = ''
as $$
  select case when p_currency in ('HKD','USD','SGD','JPY','KRW','THB','TWD','CNY')
    and minor between 0 and 9007199254740991 and minor = trunc(minor) then minor::bigint end
  from (select p_amount * case when p_currency in ('JPY','KRW') then 1 else 100 end as minor) as scaled;
$$;
revoke all on function kinnso_internal.booking_amount_minor(numeric, text) from public, anon, authenticated, service_role;

create function kinnso_internal.booking_settlement_legs(p_settlement public.booking_settlements)
returns table (leg text, amount_minor bigint, status text)
language sql stable set search_path = ''
as $$
  select legs.leg, kinnso_internal.booking_amount_minor(legs.amount, p_settlement.currency), legs.status
  from (values
    ('merchant', p_settlement.merchant_payout_amount, p_settlement.merchant_payout_status),
    ('creator', p_settlement.creator_commission_amount, p_settlement.creator_commission_status),
    ('platform', p_settlement.kinnso_commission_amount, p_settlement.kinnso_commission_status)
  ) as legs(leg, amount, status)
  where legs.leg <> 'creator' or legs.amount is not null or legs.status is not null;
$$;
revoke all on function kinnso_internal.booking_settlement_legs(public.booking_settlements)
  from public, anon, authenticated, service_role;

create function kinnso_internal.booking_refund_reference(p_booking_id uuid)
returns text language sql stable set search_path = '' as $$
  select nullif(btrim(event.metadata->>'stripe_refund_id'), '')
  from public.booking_events as event
  where event.booking_id = p_booking_id and event.event_type = 'ops_cancelled_refunded'
  order by event.created_at desc, event.id desc limit 1;
$$;
revoke all on function kinnso_internal.booking_refund_reference(uuid) from public, anon, authenticated, service_role;

create function kinnso_internal.booking_settlement_issues(p_booking public.bookings, p_settlement public.booking_settlements)
returns text[]
language sql stable set search_path = ''
as $$
  select array_remove(array[
    case when p_settlement.id is null then 'settlement_missing' end,
    case when p_settlement.id is not null and (
      p_booking.currency is distinct from p_settlement.currency
      or kinnso_internal.booking_amount_minor(p_booking.total_amount, p_booking.currency) is null
      or p_booking.total_amount is distinct from
        p_settlement.merchant_payout_amount + p_settlement.kinnso_commission_amount + coalesce(p_settlement.creator_commission_amount, 0)
      or (p_booking.creator_id is null) <> (p_settlement.creator_commission_amount is null)
      or (p_settlement.creator_commission_amount is null) <> (p_settlement.creator_commission_status is null)
      or exists (
        select 1 from kinnso_internal.booking_settlement_legs(p_settlement) as leg where leg.amount_minor is null
      )
    ) then 'settlement_mismatch' end,
    case when p_settlement.id is not null and (
      coalesce(p_booking.stripe_payment_intent_id, '') !~ '^pi_[A-Za-z0-9_-]{1,252}$'
      or not exists (
        select 1 from public.booking_events as event
        where event.booking_id = p_booking.id and event.event_type = 'webhook_confirmed'
          and event.metadata @> jsonb_build_object(
            'stripe_payment_intent_id', p_booking.stripe_payment_intent_id,
            'amount_total', kinnso_internal.booking_amount_minor(p_booking.total_amount, p_booking.currency),
            'currency', p_booking.currency)
      )
    ) then 'payment_evidence_missing' end,
    case when exists (
      select 1 from public.booking_payment_exceptions as exception
      where exception.booking_id = p_booking.id and exception.status = 'open'
    ) then 'payment_exception_open' end,
    case when p_booking.status = 'refunded' and kinnso_internal.booking_refund_reference(p_booking.id) is null
      then 'refund_evidence_missing' end,
    case when p_booking.status not in ('confirmed', 'completed', 'refunded') then 'booking_status_mismatch' end,
    case when p_settlement.status = 'disputed' and p_booking.status <> 'refunded' then 'settlement_disputed' end,
    case when p_settlement.status = 'paid' and exists (
      select 1 from kinnso_internal.booking_settlement_legs(p_settlement) as leg
      where leg.amount_minor > 0 and leg.status is distinct from 'paid'
    ) then 'settlement_status_mismatch' end
  ], null);
$$;
revoke all on function kinnso_internal.booking_settlement_issues(public.bookings, public.booking_settlements)
  from public, anon, authenticated, service_role;

create or replace function public.create_booking_settlement_on_confirm()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  precision_digits integer := case when new.currency in ('JPY', 'KRW') then 0 else 2 end;
  platform_amount numeric;
  creator_amount numeric;
  merchant_amount numeric;
begin
  if new.status <> 'confirmed' or old.status <> 'pending_payment' then return new; end if;
  platform_amount := round(new.total_amount * 0.10, precision_digits);
  if new.creator_id is not null then
    creator_amount := round(new.total_amount * 0.10, precision_digits);
  end if;
  merchant_amount := new.total_amount - platform_amount - coalesce(creator_amount, 0);
  insert into public.booking_settlements (
    booking_id, merchant_payout_amount, creator_commission_amount, creator_commission_status,
    kinnso_commission_amount, currency
  ) values (
    new.id, merchant_amount, creator_amount, case when new.creator_id is not null then 'pending' end,
    platform_amount, new.currency
  ) on conflict (booking_id) do nothing;
  if found then
    insert into public.booking_events (booking_id, event_type, metadata)
    values (new.id, 'settlement_created', jsonb_build_object(
      'merchant_payout_amount', merchant_amount, 'creator_commission_amount', creator_amount,
      'kinnso_commission_amount', platform_amount));
  end if;
  return new;
end;
$$;
revoke all on function public.create_booking_settlement_on_confirm() from public, anon, authenticated, service_role;

create function public.record_booking_payout_receipt(
  p_booking_id uuid, p_leg text, p_outcome text, p_reference text,
  p_amount_minor bigint, p_currency text, p_reason text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := kinnso_internal.actor();
  member_id uuid;
  booking public.bookings;
  settlement public.booking_settlements;
  leg_record record;
  receipt kinnso_internal.booking_payout_receipts;
  v_reference text := btrim(p_reference);
  v_currency text := upper(btrim(p_currency));
  v_reason text := btrim(p_reason);
  issues text[];
  next_status text;
begin
  select member.id into member_id from public.kinnso_ops_members as member
    where member.user_id = actor_id and member.status = 'active' and member.role in ('admin', 'owner')
    for share;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_booking_id is null or coalesce(p_leg, '') not in ('merchant', 'creator', 'platform')
    or coalesce(p_outcome, '') not in ('failed', 'paid', 'recovered')
    or coalesce(v_reference, '') !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'
    or p_amount_minor is null or p_amount_minor not between 1 and 9007199254740991
    or coalesce(v_currency, '') !~ '^[A-Z]{3}$'
    or char_length(coalesce(v_reason, '')) not between 1 and 500 then
    raise exception 'invalid_payout_receipt' using errcode = '22023';
  end if;

  select * into booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'booking_not_found'; end if;
  select * into settlement from public.booking_settlements where booking_id = p_booking_id for update;
  if not found then raise exception 'settlement_not_found'; end if;

  select * into receipt from kinnso_internal.booking_payout_receipts as existing where existing.reference = v_reference;
  if found then
    if (receipt.settlement_id, receipt.leg, receipt.outcome, receipt.amount_minor, receipt.currency, receipt.reason)
      is distinct from (settlement.id, p_leg, p_outcome, p_amount_minor, v_currency, v_reason) then
      raise exception 'payout_reference_conflict' using errcode = '23505';
    end if;
    return jsonb_build_object('receiptId', receipt.id, 'outcome', receipt.outcome, 'replayed', true);
  end if;

  select * into leg_record from kinnso_internal.booking_settlement_legs(settlement) as leg where leg.leg = p_leg;
  if not found or leg_record.amount_minor is null or leg_record.amount_minor <= 0 then
    raise exception 'payout_leg_not_due';
  end if;
  if leg_record.amount_minor <> p_amount_minor or settlement.currency <> v_currency then
    raise exception 'payout_amount_mismatch';
  end if;
  issues := kinnso_internal.booking_settlement_issues(booking, settlement);
  if cardinality(issues) > 0 then raise exception 'settlement_review_required'; end if;
  if p_outcome = 'recovered' then
    if booking.status <> 'refunded' or leg_record.status is distinct from 'paid'
      or exists (select 1 from kinnso_internal.booking_payout_receipts as prior
        where prior.settlement_id = settlement.id and prior.leg = p_leg and prior.outcome = 'recovered') then
      raise exception 'payout_not_recoverable';
    end if;
  elsif booking.status <> 'completed' or leg_record.status is distinct from 'pending' then
    raise exception 'payout_not_recordable';
  end if;

  insert into kinnso_internal.booking_payout_receipts (
    settlement_id, leg, outcome, reference, amount_minor, currency, recorded_by, reason
  ) values (
    settlement.id, p_leg, p_outcome, v_reference, p_amount_minor, v_currency, member_id, v_reason
  )
  on conflict on constraint booking_payout_receipts_reference_key do nothing
  returning * into receipt;
  if not found then raise exception 'payout_reference_conflict' using errcode = '23505'; end if;

  if p_outcome = 'paid' then
    select case when bool_and(leg.leg = p_leg or leg.status = 'paid')
      then 'paid' else 'partially_paid' end into next_status
    from kinnso_internal.booking_settlement_legs(settlement) as leg where leg.amount_minor > 0;
    update public.booking_settlements set
      merchant_payout_status = case when p_leg = 'merchant' then 'paid' else merchant_payout_status end,
      creator_commission_status = case when p_leg = 'creator' then 'paid' else creator_commission_status end,
      kinnso_commission_status = case when p_leg = 'platform' then 'paid' else kinnso_commission_status end,
      status = next_status, updated_by_ops_member_id = member_id, updated_at = clock_timestamp()
      where id = settlement.id;
  end if;

  perform public.ops_audit_log_append('booking_settlement', settlement.id, 'booking_settlement.payout_receipt', v_reason,
    jsonb_build_object('booking_id', booking.id, 'receipt_id', receipt.id, 'leg', p_leg,
      'outcome', p_outcome, 'reference', v_reference, 'amount_minor', p_amount_minor::text, 'currency', v_currency));
  return jsonb_build_object('receiptId', receipt.id, 'outcome', receipt.outcome, 'replayed', false);
end;
$$;

revoke all on function public.record_booking_payout_receipt(uuid, text, text, text, bigint, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_booking_payout_receipt(uuid, text, text, text, bigint, text, text)
  to authenticated;

create function public.list_booking_payout_reconciliation(
  p_after uuid default null, p_booking_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := kinnso_internal.actor();
  member_role text;
  result jsonb;
begin
  select member.role into member_role from public.kinnso_ops_members as member
    where member.user_id = actor_id and member.status = 'active';
  if coalesce(member_role, '') not in ('analyst', 'moderator', 'admin', 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  with candidate as materialized (
    select booking.id
    from public.bookings as booking
    left join public.booking_settlements as settlement on settlement.booking_id = booking.id
    where (p_after is null or booking.id > p_after)
      and (p_booking_id is null or booking.id = p_booking_id)
      and (booking.status in ('confirmed', 'completed') or settlement.id is not null)
    order by booking.id limit 51
  ), page as (
    select booking, settlement, candidate.id, kinnso_internal.booking_settlement_issues(booking, settlement) as issues
    from candidate join public.bookings as booking on booking.id = candidate.id
    left join public.booking_settlements as settlement on settlement.booking_id = booking.id
    order by candidate.id limit 50
  )
  select jsonb_build_object(
    'canRecord', member_role in ('admin', 'owner'),
    'nextAfter', case when (select count(*) from candidate) > 50 then (select id from page order by id desc limit 1) end,
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'bookingId', page.id, 'bookingStatus', (page.booking).status,
      'settlementId', (page.settlement).id, 'settlementStatus', (page.settlement).status,
      'updatedAt', greatest((page.booking).updated_at, (page.settlement).updated_at),
      'currency', (page.booking).currency,
      'grossMinor', kinnso_internal.booking_amount_minor((page.booking).total_amount, (page.booking).currency)::text,
      'checkoutId', (page.booking).stripe_checkout_session_id, 'paymentIntentId', (page.booking).stripe_payment_intent_id,
      'refundId', kinnso_internal.booking_refund_reference(page.id), 'issues', page.issues,
      'legs', coalesce((
        select jsonb_agg(jsonb_build_object(
          'kind', leg.leg, 'amountMinor', leg.amount_minor::text, 'recordedStatus', leg.status,
          'state', case
            when coalesce(leg.amount_minor, 0) = 0 and leg.amount_minor is not null then 'not_due'
            when (page.booking).status = 'refunded' then case
              when history.recovery_reference is not null then 'recovered'
              when leg.status = 'paid' then 'recovery_required'
              else 'void' end
            when leg.status = 'paid' then case when history.paid_reference is null then 'legacy_paid' else 'paid' end
            when cardinality(page.issues) > 0 then 'review_required'
            when (page.booking).status <> 'completed' then 'awaiting_completion'
            when latest.outcome = 'failed' then 'retry_required'
            else 'pending' end,
          'attempts', history.attempts, 'lastOutcome', latest.outcome, 'lastReference', latest.reference,
          'paidReference', history.paid_reference, 'recoveryReference', history.recovery_reference
        ) order by leg.leg)
        from kinnso_internal.booking_settlement_legs(page.settlement) as leg
        cross join lateral (
          select count(*) as attempts,
            max(receipt.reference) filter (where receipt.outcome = 'paid') as paid_reference,
            max(receipt.reference) filter (where receipt.outcome = 'recovered') as recovery_reference
          from kinnso_internal.booking_payout_receipts as receipt
          where receipt.settlement_id = (page.settlement).id and receipt.leg = leg.leg
        ) as history
        left join lateral (
          select receipt.reference, receipt.outcome from kinnso_internal.booking_payout_receipts as receipt
          where receipt.settlement_id = (page.settlement).id and receipt.leg = leg.leg
          order by receipt.recorded_at desc, receipt.id desc limit 1
        ) as latest on true
        where (page.settlement).id is not null
      ), '[]'::jsonb)
    ) order by page.id), '[]'::jsonb)
  ) into result from page;
  return result;
end;
$$;

revoke all on function public.list_booking_payout_reconciliation(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_booking_payout_reconciliation(uuid, uuid) to authenticated;

revoke all on function public.admin_set_booking_settlement_status(uuid, text, text, text, text, boolean, text)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
