-- The old signatures accepted provider evidence from the traveller connection.
drop function public.kinnso_traveller_record_checkout(uuid, text, text, text);
drop function public.kinnso_traveller_confirm_fake_payment(uuid);

insert into kinnso_internal.runtime_flags (flag, enabled) values ('payments_fake_checkout', false)
  on conflict (flag) do nothing;

create function kinnso_internal.fake_checkout_enabled() returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from kinnso_internal.runtime_flags where flag = 'payments_fake_checkout' and enabled);
$$;
revoke all on function kinnso_internal.fake_checkout_enabled() from public, anon, authenticated, service_role;

-- Existing provider names, URLs and session IDs predate the server-only recorder.
alter table public.booking_payments add column checkout_server_recorded boolean not null default false;

create or replace function public.kinnso_traveller_payment(
  p_booking_request_id uuid default null, p_payment_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := kinnso_internal.actor();
  v_payment public.booking_payments;
  v_booking public.booking_requests;
  v_title text;
  v_current boolean;
begin
  if v_actor is null then raise exception 'actor_required' using errcode = '42501'; end if;
  if (p_booking_request_id is null) = (p_payment_id is null) then raise exception 'invalid_request'; end if;
  if p_payment_id is not null then
    select * into v_payment from public.booking_payments where id = p_payment_id;
  else
    select * into v_payment from public.booking_payments where booking_request_id = p_booking_request_id;
  end if;
  if not found then raise exception 'payment_not_found'; end if;
  select * into strict v_booking from public.booking_requests where id = v_payment.booking_request_id;
  if v_payment.traveler_user_id is distinct from v_actor or v_booking.traveler_user_id is distinct from v_actor then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select g.title into v_title from public.guides g where g.id = v_booking.guide_id;
  v_current := v_payment.checkout_server_recorded and v_payment.checkout_url is not null;
  return jsonb_build_object(
    'bookingRequestId', v_booking.id, 'paymentId', v_payment.id, 'bookingStatus', v_booking.status,
    'paymentStatus', v_payment.status, 'amountMinor', v_payment.amount_minor, 'currency', btrim(v_payment.currency::text),
    'provider', v_payment.provider, 'deadlineAt', v_payment.deadline_at, 'paidAt', v_payment.paid_at,
    'checkoutUrl', case when v_current then v_payment.checkout_url end,
    'checkoutSessionId', case when v_current then v_payment.provider_checkout_session_id end,
    'guideTitle', v_title, 'enabled', kinnso_internal.payments_enabled(),
    'fakeCheckoutEnabled', kinnso_internal.fake_checkout_enabled());
end $$;

-- Both commands lock the same payment and booking as the server-session owner.
create function kinnso_internal.lock_checkout_payment(p_actor uuid, p_payment_id uuid, p_provider text)
returns public.booking_payments language plpgsql set search_path = '' as $$
declare
  v_payment public.booking_payments;
  v_booking_status text;
begin
  if p_actor is null then raise exception 'actor_required' using errcode = '42501'; end if;
  if p_payment_id is null or p_provider is null or p_provider not in ('fake','stripe') then
    raise exception 'invalid_checkout';
  end if;
  if not kinnso_internal.payments_enabled() then raise exception 'payments_disabled'; end if;
  if p_provider = 'fake' and not kinnso_internal.fake_checkout_enabled() then raise exception 'fake_checkout_disabled'; end if;

  select * into v_payment from public.booking_payments
    where id = p_payment_id and traveler_user_id = p_actor for update;
  if not found then raise exception 'payment_not_found'; end if;
  select status into v_booking_status from public.booking_requests
    where id = v_payment.booking_request_id and traveler_user_id = p_actor for update;
  if not found then raise exception 'payment_not_found'; end if;
  if v_payment.status = 'paid' and v_booking_status in ('paid','completed') then return v_payment; end if;
  if v_payment.status not in ('requires_payment','processing') or v_booking_status <> 'awaiting_payment' then
    raise exception 'checkout_not_pending';
  end if;
  return v_payment;
end $$;
revoke all on function kinnso_internal.lock_checkout_payment(uuid,uuid,text) from public, anon, authenticated, service_role;

create function public.kinnso_record_fake_checkout(p_actor uuid, p_payment_id uuid, p_session_id text, p_url text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_payment public.booking_payments;
  v_path text := '/api/payments/fake/checkout/' || p_payment_id::text || '?locale=';
begin
  v_payment := kinnso_internal.lock_checkout_payment(p_actor, p_payment_id, 'fake');
  if v_payment.status <> 'processing' then raise exception 'checkout_not_pending'; end if;
  if v_payment.provider <> 'fake' then raise exception 'provider_mismatch'; end if;
  if p_session_id is distinct from ('fake_' || p_payment_id::text)
     or p_url is null or p_url not in (v_path || 'en', v_path || 'zh-HK') then raise exception 'invalid_checkout'; end if;
  if v_payment.deadline_at <= clock_timestamp() then
    if not kinnso_internal.expire_payment(v_payment.id) then raise exception 'payment_expired'; end if;
    return jsonb_build_object('paymentId', v_payment.id, 'status', 'expired', 'expired', true);
  end if;
  if v_payment.checkout_server_recorded then
    if v_payment.provider_checkout_session_id is distinct from p_session_id or v_payment.checkout_url is distinct from p_url then
      raise exception 'checkout_conflict';
    end if;
    return jsonb_build_object('paymentId', v_payment.id, 'checkoutUrl', v_payment.checkout_url, 'replayed', true);
  end if;
  update public.booking_payments set provider_checkout_session_id = p_session_id,
    checkout_url = p_url, checkout_started_at = now(), checkout_server_recorded = true, updated_at = now()
    where id = v_payment.id;
  return jsonb_build_object('paymentId', v_payment.id, 'checkoutUrl', p_url, 'replayed', false);
end $$;
revoke all on function public.kinnso_record_fake_checkout(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.kinnso_record_fake_checkout(uuid,uuid,text,text) to service_role;

create function public.kinnso_confirm_fake_checkout(p_actor uuid, p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_payment public.booking_payments;
begin
  v_payment := kinnso_internal.lock_checkout_payment(p_actor, p_payment_id, 'fake');
  if v_payment.provider <> 'fake' then raise exception 'fake_provider_required'; end if;
  -- Older fake confirmations minted the same form of intent ID. Their paid result is read-only.
  if v_payment.status = 'paid' and (v_payment.checkout_server_recorded or v_payment.provider_payment_intent_id ~ '^fake_[0-9a-f]{32}$') then
    return jsonb_build_object('paymentId', v_payment.id, 'status', 'paid', 'paidAt', v_payment.paid_at, 'replayed', true);
  end if;
  if v_payment.status <> 'processing' or not v_payment.checkout_server_recorded
     or v_payment.provider_checkout_session_id is distinct from ('fake_' || v_payment.id::text) then
    raise exception 'checkout_not_pending';
  end if;
  if v_payment.deadline_at <= clock_timestamp() then
    if not kinnso_internal.expire_payment(v_payment.id) then raise exception 'payment_expired'; end if;
    return jsonb_build_object('paymentId', v_payment.id, 'status', 'expired', 'paidAt', null, 'expired', true);
  end if;
  perform kinnso_internal.mark_payment_paid(v_payment.id, 'fake_' || replace(gen_random_uuid()::text, '-', ''));
  select * into strict v_payment from public.booking_payments where id = p_payment_id;
  return jsonb_build_object('paymentId', v_payment.id, 'status', v_payment.status, 'paidAt', v_payment.paid_at, 'replayed', false);
end $$;
revoke all on function public.kinnso_confirm_fake_checkout(uuid,uuid) from public, anon, authenticated;
grant execute on function public.kinnso_confirm_fake_checkout(uuid,uuid) to service_role;

create table kinnso_internal.stripe_checkout_attempts (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.booking_payments(id) on delete cascade,
  state text not null check (state in ('reserved','open','expired','complete')),
  provider_session_id text unique check (provider_session_id ~ '^cs_[A-Za-z0-9_]{1,197}$'),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  guide_title text not null check (char_length(guide_title) <= 120),
  locale text not null check (locale in ('en','zh-HK')),
  return_origin text not null check (char_length(return_origin) <= 255),
  expires_at timestamptz not null,
  legacy_session_hint text check (legacy_session_hint ~ '^cs_[A-Za-z0-9_]{1,197}$'),
  created_at timestamptz not null default clock_timestamp(),
  check (state = 'reserved' or provider_session_id is not null)
);
create unique index stripe_checkout_attempts_current_idx
  on kinnso_internal.stripe_checkout_attempts (payment_id) where state <> 'expired';
create index stripe_checkout_attempts_payment_idx on kinnso_internal.stripe_checkout_attempts (payment_id);
alter table kinnso_internal.stripe_checkout_attempts enable row level security;
revoke all on kinnso_internal.stripe_checkout_attempts from public, anon, authenticated, service_role;

-- The payment lock serializes reservations. Every retry uses the first request's price, title, locale, origin and expiry.
create function public.kinnso_reserve_stripe_checkout(p_actor uuid, p_booking uuid, p_locale text, p_origin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_payment public.booking_payments;
  v_attempt kinnso_internal.stripe_checkout_attempts;
  v_title text;
  v_hint text;
  v_now timestamptz;
  v_expires timestamptz;
begin
  if p_actor is null then raise exception 'actor_required' using errcode = '42501'; end if;
  if p_locale is null or p_locale not in ('en','zh-HK') or p_origin is null or char_length(p_origin) > 255
     or p_origin !~ '^https?://([A-Za-z0-9.-]+|\[[A-Fa-f0-9:]+\])(:[0-9]{1,5})?$' then raise exception 'invalid_checkout'; end if;
  select id into v_id from public.booking_payments where booking_request_id = p_booking and traveler_user_id = p_actor;
  if not found then raise exception 'payment_not_found'; end if;
  v_payment := kinnso_internal.lock_checkout_payment(p_actor, v_id, 'stripe');
  if v_payment.status = 'paid' then raise exception 'payment_already_paid'; end if;
  if v_payment.checkout_server_recorded and v_payment.provider <> 'stripe' then raise exception 'provider_mismatch'; end if;
  v_now := clock_timestamp();
  if v_payment.deadline_at <= v_now then
    if not kinnso_internal.expire_payment(v_id) then raise exception 'payment_expired'; end if;
    return jsonb_build_object('expired', true);
  end if;
  select * into v_attempt from kinnso_internal.stripe_checkout_attempts where payment_id = v_id and state <> 'expired';
  if not found then
    -- A pre-migration session ID is only a lookup hint until the provider independently confirms the booking and price.
    if v_payment.provider = 'stripe' and not exists (select 1 from kinnso_internal.stripe_checkout_attempts where payment_id = v_id) then
      v_hint := v_payment.provider_checkout_session_id;
      if v_hint is not null and v_hint !~ '^cs_[A-Za-z0-9_]{1,197}$' then raise exception 'checkout_reconciliation_required'; end if;
    end if;
    v_expires := date_trunc('second', least(v_payment.deadline_at, v_now + interval '23 hours'));
    if v_hint is null and v_expires <= v_now + interval '31 minutes' then raise exception 'checkout_window_short'; end if;
    select g.title into strict v_title from public.booking_requests b join public.guides g on g.id = b.guide_id where b.id = p_booking;
    insert into kinnso_internal.stripe_checkout_attempts(payment_id,state,amount_minor,currency,guide_title,locale,return_origin,expires_at,legacy_session_hint)
      values (v_id,'reserved',v_payment.amount_minor,btrim(v_payment.currency::text),left(v_title,120),p_locale,p_origin,v_expires,v_hint)
      returning * into v_attempt;
    update public.booking_payments set status = 'processing', provider = 'stripe', checkout_server_recorded = false,
      provider_checkout_session_id = null, checkout_url = null, checkout_started_at = null, updated_at = v_now where id = v_id;
  end if;
  -- An uncertain creation can be retried only within the attempt's idempotency window.
  if v_attempt.state = 'complete' or (v_attempt.state = 'reserved' and v_attempt.legacy_session_hint is null and v_attempt.expires_at <= v_now) then
    raise exception 'checkout_reconciliation_required';
  end if;
  return jsonb_build_object('attemptId',v_attempt.id,'paymentId',v_id,'sessionId',coalesce(v_attempt.provider_session_id,v_attempt.legacy_session_hint),
    'amountMinor',v_attempt.amount_minor,'currency',v_attempt.currency,'guideTitle',v_attempt.guide_title,'locale',v_attempt.locale,
    'returnOrigin',v_attempt.return_origin,'expiresAt',extract(epoch from v_attempt.expires_at)::bigint,'deadlineAt',v_payment.deadline_at,
    'legacy',v_attempt.legacy_session_hint is not null);
end $$;
revoke all on function public.kinnso_reserve_stripe_checkout(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.kinnso_reserve_stripe_checkout(uuid,uuid,text,text) to service_role;

create function public.kinnso_observe_stripe_checkout(p_actor uuid, p_attempt uuid, p_session text, p_state text, p_url text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_payment public.booking_payments;
  v_attempt kinnso_internal.stripe_checkout_attempts;
  v_known_session text;
begin
  if p_session is null or p_session !~ '^cs_[A-Za-z0-9_]{1,197}$' or p_state is null or p_state not in ('open','expired') then
    raise exception 'invalid_checkout';
  end if;
  if p_state = 'open' and (p_url is null or char_length(p_url) > 2000 or p_url ~ '[[:space:][:cntrl:]]' or position(chr(92) in p_url) > 0
    or split_part(split_part(p_url, '#', 1), '?', 1) not in ('https://checkout.stripe.com/c/pay/' || p_session,'https://checkout.stripe.com/pay/' || p_session))
    or (p_state = 'expired' and p_url is not null) then raise exception 'invalid_checkout'; end if;
  select payment_id into v_id from kinnso_internal.stripe_checkout_attempts where id = p_attempt;
  if not found then raise exception 'payment_not_found'; end if;
  v_payment := kinnso_internal.lock_checkout_payment(p_actor, v_id, 'stripe');
  select * into strict v_attempt from kinnso_internal.stripe_checkout_attempts where id = p_attempt;
  v_known_session := coalesce(v_attempt.provider_session_id,v_attempt.legacy_session_hint);
  if v_payment.provider <> 'stripe' or (v_known_session is not null and v_known_session <> p_session) then raise exception 'provider_mismatch'; end if;
  if v_attempt.state = 'complete' or v_payment.status = 'paid' then raise exception 'payment_already_paid'; end if;
  if v_attempt.state = 'expired' then return jsonb_build_object('state','expired'); end if;
  if p_state = 'open' then
    if v_payment.status <> 'processing' or v_payment.deadline_at <= clock_timestamp() then raise exception 'payment_expired'; end if;
    if v_attempt.legacy_session_hint is null and v_attempt.expires_at <= clock_timestamp() then raise exception 'checkout_reconciliation_required'; end if;
    if v_attempt.state = 'open' then
      if v_payment.checkout_url is distinct from p_url then raise exception 'checkout_conflict'; end if;
      return jsonb_build_object('state','open');
    end if;
  end if;
  update kinnso_internal.stripe_checkout_attempts set state = p_state, provider_session_id = p_session where id = p_attempt;
  update public.booking_payments set provider_checkout_session_id = p_session, checkout_url = p_url,
    checkout_server_recorded = true, checkout_started_at = coalesce(checkout_started_at, now()), updated_at = now() where id = v_id;
  return jsonb_build_object('state',p_state);
end $$;
revoke all on function public.kinnso_observe_stripe_checkout(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.kinnso_observe_stripe_checkout(uuid,uuid,text,text,text) to service_role;

-- Bind a verified Stripe event to its reserved attempt even if it arrives ahead of the route's observation.
alter function public.kinnso_payment_webhook_ingest(text,text,text,uuid,jsonb) set schema kinnso_internal;
revoke all on function kinnso_internal.kinnso_payment_webhook_ingest(text,text,text,uuid,jsonb) from public, anon, authenticated, service_role;

create function public.kinnso_payment_webhook_ingest(
  p_provider text, p_event_id text, p_event_type text, p_payment_id uuid, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_payload jsonb := coalesce(p_payload,'{}'::jsonb);
  v_payment public.booking_payments;
  v_attempt kinnso_internal.stripe_checkout_attempts;
  v_session text := v_payload->>'sessionId';
  v_attempt_ref text := v_payload->>'checkoutAttemptId';
  v_reason text;
  v_event uuid;
  v_result jsonb;
  v_paid boolean := p_event_type = 'checkout.session.completed';
  v_kind text;
begin
  if p_provider = 'fake' and not kinnso_internal.fake_checkout_enabled() then raise exception 'fake_checkout_disabled'; end if;
  if p_provider is null or p_provider not in ('stripe','fake') or p_event_type is null
    or p_event_type not in ('checkout.session.completed','checkout.session.expired') then
    return kinnso_internal.kinnso_payment_webhook_ingest(p_provider,p_event_id,p_event_type,p_payment_id,p_payload);
  end if;
  if p_event_id is null or btrim(p_event_id) = '' or char_length(p_event_id) > 200
    or octet_length(v_payload::text) > 20000 then raise exception 'invalid_webhook'; end if;
  v_kind := case when v_paid then 'payment.paid' else 'payment.expired' end;
  select * into v_payment from public.booking_payments where id = p_payment_id for update;
  if p_provider = 'fake' and (v_payment.id is null or v_payment.provider = 'fake') then
    return kinnso_internal.kinnso_payment_webhook_ingest(p_provider,p_event_id,p_event_type,p_payment_id,p_payload);
  end if;
  -- Before attempt metadata existed, a signed provider event was the independent source of truth.
  if p_provider = 'stripe' and v_attempt_ref is null and not coalesce(v_payment.checkout_server_recorded, false)
     and not exists (select 1 from kinnso_internal.stripe_checkout_attempts where payment_id = p_payment_id) then
    return kinnso_internal.kinnso_payment_webhook_ingest(p_provider,p_event_id,p_event_type,p_payment_id,p_payload);
  end if;
  if exists (select 1 from public.payment_events where provider_event_id = p_event_id) then
    return jsonb_build_object('received',true,'replayed',true);
  end if;
  if v_payment.id is null then
    v_reason := 'payment_not_found';
  elsif v_payment.provider <> p_provider then
    v_reason := 'provider_mismatch';
  elsif v_session is null or v_session !~ '^cs_[A-Za-z0-9_]{1,197}$' or v_payload->>'mode' is distinct from 'payment' then
    v_reason := 'checkout_fields_missing';
  else
    if v_attempt_ref ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
      select * into v_attempt from kinnso_internal.stripe_checkout_attempts where id = v_attempt_ref::uuid and payment_id = v_payment.id;
    elsif v_attempt_ref is null then
      select * into v_attempt from kinnso_internal.stripe_checkout_attempts
        where payment_id = v_payment.id and legacy_session_hint = v_session;
    end if;
    if coalesce(v_attempt.provider_session_id, v_attempt.legacy_session_hint, v_session) <> v_session then
      v_reason := 'session_mismatch';
    elsif v_attempt.id is null then
      v_reason := 'session_mismatch';
    elsif (v_payload->'amountTotal') is distinct from to_jsonb(v_payment.amount_minor) then
      v_reason := 'amount_mismatch';
    elsif upper(v_payload->>'currency') is distinct from btrim(v_payment.currency::text) then
      v_reason := 'currency_mismatch';
    elsif v_paid and (v_payload->>'sessionStatus' is distinct from 'complete' or v_payload->>'paymentStatus' is distinct from 'paid'
      or coalesce(v_payload->>'paymentIntentId','') !~ '^pi_[A-Za-z0-9_]{1,197}$') then
      v_reason := 'checkout_not_paid';
    elsif not v_paid and (v_payload->>'sessionStatus' is distinct from 'expired' or v_payload->>'paymentStatus' is distinct from 'unpaid') then
      v_reason := 'checkout_not_expired';
    elsif v_paid and (v_attempt.state = 'expired' or v_payment.status not in ('requires_payment','processing')
      or jsonb_typeof(v_payload->'eventCreated') is distinct from 'number'
      or (v_payload->>'eventCreated')::numeric > extract(epoch from least(v_payment.deadline_at,
        case when v_attempt.legacy_session_hint is null then v_attempt.expires_at end))) then
      v_reason := 'late';
    elsif not v_paid and (v_attempt.state = 'complete' or v_payment.status in ('paid','refunded')) then
      v_reason := 'already_paid';
    end if;
  end if;

  if v_reason is null and v_paid then
    -- Claim the provider event before a state write; another payment can race
    -- the same event id under a different row lock.
    v_result := kinnso_internal.mark_payment_paid(v_payment.id,v_payload->>'paymentIntentId',p_event_id);
    if coalesce((v_result->>'replayed')::boolean,false) then return jsonb_build_object('received',true,'replayed',true); end if;
    update kinnso_internal.stripe_checkout_attempts set state = 'complete', provider_session_id = v_session where id = v_attempt.id;
    update public.booking_payments set provider_checkout_session_id = v_session, checkout_server_recorded = true, checkout_url = null where id = v_payment.id;
    return jsonb_build_object('received',true,'replayed',false);
  end if;

  insert into public.payment_events(booking_payment_id,provider_event_id,kind,payload)
    values (v_payment.id,p_event_id,v_kind,
      v_payload || jsonb_strip_nulls(jsonb_build_object('provider',p_provider,'eventType',p_event_type,'ignored',v_reason)))
    on conflict (provider_event_id) do nothing returning id into v_event;
  if v_event is null then return jsonb_build_object('received',true,'replayed',true); end if;
  if v_reason is null then
    update kinnso_internal.stripe_checkout_attempts set state = 'expired', provider_session_id = v_session where id = v_attempt.id;
    update public.booking_payments set checkout_url = null where id = v_payment.id and provider_checkout_session_id = v_session;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('received',true,'replayed',false,'ignored',v_reason));
end;
$$;
revoke all on function public.kinnso_payment_webhook_ingest(text,text,text,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.kinnso_payment_webhook_ingest(text,text,text,uuid,jsonb) to service_role;
