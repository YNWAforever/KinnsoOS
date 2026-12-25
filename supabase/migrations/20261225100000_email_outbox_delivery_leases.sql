-- Lease-based claims make outbox delivery recoverable after a worker crash or
-- an unacknowledged completion. Provider idempotency keys remain the row UUID.
alter table public.email_outbox
  add column if not exists claim_token uuid,
  add column if not exists lease_until timestamptz;

update public.email_outbox
set lease_until = updated_at + interval '5 minutes'
where status = 'sending' and lease_until is null;

create index if not exists email_outbox_sending_lease
  on public.email_outbox (lease_until) where status = 'sending';

create or replace function public.kinnso_claim_email_delivery(
  p_row uuid,
  p_claim_token uuid,
  p_pilot uuid default null,
  p_lease_seconds integer default 300
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_global boolean := kinnso_internal.email_outbox_enabled();
  v_count integer := 0;
begin
  if p_row is null or p_claim_token is null or p_lease_seconds is null
    or p_lease_seconds < 30 or p_lease_seconds > 900 then
    raise exception 'invalid_delivery_claim';
  end if;

  if p_pilot is null then
    if not v_global then return false; end if;
    update public.email_outbox
    set status = 'sending',
        claim_token = p_claim_token,
        lease_until = clock_timestamp() + make_interval(secs => p_lease_seconds),
        updated_at = clock_timestamp()
    where id = p_row and status = 'pending' and booking_email_pilot_id is null
      and next_attempt_at <= clock_timestamp();
    return found;
  end if;

  if v_global then return false; end if;
  if not public.kinnso_claim_booking_pilot_email(p_pilot, p_row) then return false; end if;
  update public.email_outbox
  set claim_token = p_claim_token,
      lease_until = clock_timestamp() + make_interval(secs => p_lease_seconds),
      updated_at = clock_timestamp()
  where id = p_row and status = 'sending' and claim_token is null;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

create or replace function public.kinnso_finish_email_delivery(
  p_row uuid,
  p_claim_token uuid,
  p_outcome text,
  p_attempts integer,
  p_provider_message_id text default null,
  p_last_error text default null,
  p_next_attempt_at timestamptz default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_row is null or p_claim_token is null
    or p_outcome not in ('sent', 'pending', 'failed')
    or p_attempts is null or p_attempts < 1 or p_attempts > 100 then
    raise exception 'invalid_delivery_completion';
  end if;
  if p_outcome = 'sent' and coalesce(btrim(p_provider_message_id), '') = '' then
    raise exception 'invalid_provider_receipt';
  end if;

  update public.email_outbox
  set status = p_outcome,
      attempts = p_attempts,
      provider_message_id = case when p_outcome = 'sent'
        then left(p_provider_message_id, 256) else provider_message_id end,
      last_error = case when p_outcome = 'sent'
        then null else left(coalesce(nullif(btrim(p_last_error), ''), 'delivery-failed'), 200) end,
      next_attempt_at = case when p_outcome = 'pending'
        then coalesce(p_next_attempt_at, clock_timestamp() + interval '60 seconds')
        else next_attempt_at end,
      claim_token = null,
      lease_until = null,
      updated_at = clock_timestamp()
  where id = p_row and status = 'sending' and claim_token = p_claim_token;
  return found;
end;
$$;

create or replace function public.kinnso_reap_email_deliveries(
  p_max_attempts integer default 5
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_max_attempts is null or p_max_attempts < 1 or p_max_attempts > 100 then
    raise exception 'invalid_max_attempts';
  end if;
  with expired as (
    select id
    from public.email_outbox
    where status = 'sending' and (lease_until is null or lease_until < clock_timestamp())
    for update skip locked
  ), updated as (
    update public.email_outbox o
    set attempts = o.attempts + 1,
        status = case when o.attempts + 1 >= p_max_attempts
          then 'failed' else 'pending' end,
        last_error = case when o.booking_email_pilot_id is not null
          then 'pilot-claim-expired' else 'delivery-lease-expired' end,
        next_attempt_at = case when o.attempts + 1 < p_max_attempts
          then clock_timestamp() + interval '60 seconds' else o.next_attempt_at end,
        claim_token = null,
        lease_until = null,
        updated_at = clock_timestamp()
    from expired e
    where o.id = e.id
    returning 1
  )
  select count(*) into v_count from updated;
  return v_count;
end;
$$;

create or replace function public.kinnso_email_outbox_health_v1()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'pending', count(*) filter (where status = 'pending'),
    'failed', count(*) filter (where status = 'failed'),
    'sending', count(*) filter (where status = 'sending'),
    'staleSending', count(*) filter (
      where status = 'sending' and (lease_until is null or lease_until < now())
    ),
    'oldestPendingHours', coalesce(
      floor(extract(epoch from now() - min(created_at)) / 3600), 0
    )::integer
  )
  from public.email_outbox;
$$;

create or replace function public.kinnso_ops_email_outbox_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_ops() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'enabled', kinnso_internal.email_outbox_enabled(),
    'pending', (select count(*) from public.email_outbox where status = 'pending'),
    'failed', (select count(*) from public.email_outbox where status = 'failed'),
    'sending', (select count(*) from public.email_outbox where status = 'sending'),
    'staleSending', (select count(*) from public.email_outbox
      where status = 'sending' and (lease_until is null or lease_until < now())),
    'oldestPendingAt', (select min(created_at) from public.email_outbox where status = 'pending')
  );
end;
$$;
revoke all on function public.kinnso_ops_email_outbox_status() from public, anon;
grant execute on function public.kinnso_ops_email_outbox_status() to authenticated;

revoke all on function public.kinnso_claim_email_delivery(uuid, uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.kinnso_claim_email_delivery(uuid, uuid, uuid, integer)
  to service_role;
revoke all on function public.kinnso_finish_email_delivery(uuid, uuid, text, integer, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.kinnso_finish_email_delivery(uuid, uuid, text, integer, text, text, timestamptz)
  to service_role;
revoke all on function public.kinnso_reap_email_deliveries(integer)
  from public, anon, authenticated;
grant execute on function public.kinnso_reap_email_deliveries(integer)
  to service_role;
revoke all on function public.kinnso_email_outbox_health_v1() from public;
grant execute on function public.kinnso_email_outbox_health_v1() to anon, authenticated, service_role;
