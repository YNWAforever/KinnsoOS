begin;

create or replace function public.creator_earnings_summary()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
begin
  if not exists (select 1 from public.creators where id = actor_id and status = 'active') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'mission_settlements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', settlement.id, 'mission_title', mission.title,
        'mission_type', mission.mission_type, 'mission_source', mission.mission_source,
        'currency', upper(coalesce(settlement.amount_currency, 'USD')),
        'amount', coalesce(settlement.creator_commission_amount, 0) + coalesce(settlement.paid_fee_amount, 0),
        'payout_status', coalesce(settlement.creator_payout_status, 'pending')
      ) order by settlement.updated_at desc)
      from public.mission_settlements as settlement
      join public.mission_participants as participant on participant.id = settlement.mission_participant_id
      join public.missions as mission on mission.id = settlement.mission_id
      where participant.creator_id = actor_id
    ), '[]'::jsonb),
    'booking_settlements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', settlement.id, 'experience_title', experience.title,
        'currency', upper(settlement.currency), 'amount', settlement.creator_commission_amount,
        'payout_status', coalesce(settlement.creator_commission_status, 'pending')
      ) order by settlement.updated_at desc)
      from public.booking_settlements as settlement
      join public.bookings as booking on booking.id = settlement.booking_id
      join public.experiences as experience on experience.id = booking.experience_id
      where booking.creator_id = actor_id
        and booking.status in ('confirmed', 'completed') and settlement.status <> 'disputed'
        and settlement.creator_commission_amount is not null
    ), '[]'::jsonb),
    'tracked_affiliate', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', event.id, 'mission_title', mission.title, 'currency', upper(coalesce(event.currency, 'USD')),
        'gross_amount', coalesce(event.profit_amount, 0), 'event_state', event.event_state
      ) order by event.external_updated_at desc nulls last)
      from public.affiliate_network_events as event
      left join public.missions as mission on mission.id = event.mission_id
      where event.creator_id = actor_id and event.event_state in ('processing','paid')
        and not exists (
          select 1 from public.mission_settlements as settlement where settlement.affiliate_network_event_id = event.id
        )
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.creator_earnings_summary() from public, anon, authenticated, service_role;
grant execute on function public.creator_earnings_summary() to authenticated;

create or replace function public.get_kinnso_creator_earnings(p_section text default 'settled', p_after text default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  actor uuid := kinnso_internal.actor();
  totals jsonb;
  items jsonb;
  cursor text;
  after_id uuid;
  after_kind text;
begin
  if not exists (select 1 from public.creators where id = actor and status = 'active') then raise exception 'creator_required'; end if;
  if p_section is null or p_section not in ('settled','tracked','payouts') then raise exception 'invalid_section'; end if;
  if p_after is not null then
    if p_after !~ '^(mission|booking|affiliate|payout_batch):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'invalid_cursor'; end if;
    after_kind := split_part(p_after, ':', 1);
    after_id := split_part(p_after, ':', 2)::uuid;
    if p_section = 'settled' and after_kind not in ('mission','booking')
      or p_section = 'tracked' and after_kind <> 'affiliate'
      or p_section = 'payouts' and after_kind <> 'payout_batch' then raise exception 'invalid_cursor'; end if;
  end if;
  with payable as (
    select upper(settlement.amount_currency) as currency,
      coalesce(settlement.creator_commission_amount, 0) + coalesce(settlement.paid_fee_amount, 0) as amount,
      settlement.creator_payout_status = 'paid' as paid
    from public.mission_settlements as settlement
    join public.mission_participants as participant on participant.id = settlement.mission_participant_id
    where participant.creator_id = actor
    union all
    select upper(settlement.currency), settlement.creator_commission_amount, settlement.creator_commission_status = 'paid'
    from public.booking_settlements as settlement join public.bookings as booking on booking.id = settlement.booking_id
    where booking.creator_id = actor and booking.status in ('confirmed', 'completed')
      and settlement.status <> 'disputed' and settlement.creator_commission_amount is not null
  ), grouped as (
    select currency, coalesce(sum(amount) filter (where paid), 0)::text as paid,
      coalesce(sum(amount) filter (where not coalesce(paid, false)), 0)::text as pending from payable group by currency
  )
  select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'paid', paid, 'pending', pending) order by currency), '[]')
    into totals from grouped;

  with records as (
    select settlement.id, 'mission'::text as kind, mission.title, mission.id as mission_id,
      (coalesce(settlement.creator_commission_amount, 0) + coalesce(settlement.paid_fee_amount, 0))::text as amount,
      upper(settlement.amount_currency) as currency, coalesce(settlement.creator_payout_status, 'pending') as status,
      settlement.updated_at, null::timestamptz as target_at
    from public.mission_settlements as settlement
    join public.mission_participants as participant on participant.id = settlement.mission_participant_id
    join public.missions as mission on mission.id = settlement.mission_id
    where participant.creator_id = actor and p_section = 'settled'
    union all
    select settlement.id, 'booking', experience.title, null, settlement.creator_commission_amount::text,
      upper(settlement.currency), coalesce(settlement.creator_commission_status, 'pending'), settlement.updated_at, null
    from public.booking_settlements as settlement join public.bookings as booking on booking.id = settlement.booking_id
    join public.experiences as experience on experience.id = booking.experience_id
    where booking.creator_id = actor and booking.status in ('confirmed', 'completed')
      and settlement.status <> 'disputed' and settlement.creator_commission_amount is not null and p_section = 'settled'
    union all
    select event.id, 'affiliate', coalesce(mission.title, ''), mission.id, event.profit_amount::text,
      upper(event.currency), event.event_state, event.external_updated_at, null
    from public.affiliate_network_events as event left join public.missions as mission on mission.id = event.mission_id
    where event.creator_id = actor and event.event_state in ('processing','paid') and p_section = 'tracked'
      and not exists (select 1 from public.mission_settlements as settlement where settlement.affiliate_network_event_id = event.id)
    union all
    select batch.id, 'payout_batch', 'Recorded payout batch', null, batch.amount::text, upper(batch.currency),
      batch.status, batch.created_at, batch.target_at
    from public.creator_payout_batches as batch where batch.creator_id = actor and p_section = 'payouts'
  ), bounded as (
    select *, row_number() over (order by id, kind) as row_number from records
    where p_after is null or (id, kind) > (after_id, after_kind) order by id, kind limit 31
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'title', title, 'missionId', mission_id,
    'amount', amount, 'currency', currency, 'status', status, 'updatedAt', updated_at, 'targetAt', target_at)
    order by id, kind) filter (where row_number <= 30), '[]'),
    case when count(*) > 30 then (array_agg(kind || ':' || id::text order by id, kind))[30] end
  into items, cursor from bounded;
  return jsonb_build_object('section', p_section, 'totals', totals, 'items', items, 'nextCursor', cursor);
end;
$$;
revoke all on function public.get_kinnso_creator_earnings(text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_creator_earnings(text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
