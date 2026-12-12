-- Authorize delivery for one real free booking while the global flag is off.
create table kinnso_internal.booking_email_pilots (
  id uuid primary key,
  guide_id uuid not null references public.guides(id) on delete cascade,
  traveller_id uuid not null references auth.users(id) on delete cascade,
  creator_id uuid not null references auth.users(id) on delete cascade,
  starts_on date not null,
  ends_on date not null,
  armed_by uuid references auth.users(id) on delete set null,
  armed_at timestamptz not null,
  expires_at timestamptz not null,
  booking_id uuid references public.booking_requests(id) on delete cascade,
  revoked_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz,
  check (traveller_id <> creator_id and ends_on >= starts_on),
  check (expires_at > armed_at and expires_at <= armed_at + interval '45 minutes')
);
alter table kinnso_internal.booking_email_pilots enable row level security;
revoke all on kinnso_internal.booking_email_pilots from public, anon, authenticated, service_role;

alter table public.email_outbox
  add column booking_email_pilot_id uuid references kinnso_internal.booking_email_pilots(id) on delete cascade;
create index email_outbox_booking_email_pilot on public.email_outbox (booking_email_pilot_id)
  where booking_email_pilot_id is not null;

create function kinnso_internal.booking_email_pilot_recipient(p_user uuid, p_event text)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_user and u.email_confirmed_at is not null
      and u.email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
      and u.email !~* '@[^@]+\.(internal|test|invalid|example|localhost)$'
      and split_part(lower(u.email), '@', 2) not in ('example.com', 'example.org', 'example.net')
  ) and not exists (
    select 1 from public.notification_mutes m where m.user_id = p_user and m.event_type = p_event and m.muted
  ) and not exists (
    select 1 from kinnso_internal.notification_preferences p
    where p.actor_id = p_user and p.channel = 'email' and not p.enabled
  );
$$;
revoke all on function kinnso_internal.booking_email_pilot_recipient(uuid,text) from public, anon, authenticated, service_role;

create function public.kinnso_ops_booking_email_pilot(
  p_action text, p_id uuid, p_guide uuid, p_traveller uuid, p_creator uuid,
  p_starts_on date, p_ends_on date, p_expires_at timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := kinnso_internal.actor();
  v_pilot kinnso_internal.booking_email_pilots;
  v_now timestamptz;
  v_global boolean;
begin
  if v_actor is null or not public.is_active_ops() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_id is null or p_action is null or p_action not in ('check', 'arm', 'revoke') then raise exception 'invalid_pilot'; end if;

  if p_action <> 'check' then
    -- Serialize global toggles and pilot administration on the existing flag row.
    select enabled into v_global from kinnso_internal.runtime_flags where flag = 'email_outbox' for update;
  else
    select enabled into v_global from kinnso_internal.runtime_flags where flag = 'email_outbox';
  end if;
  v_now := clock_timestamp();

  if p_action = 'revoke' then
    update kinnso_internal.booking_email_pilots
    set revoked_at = coalesce(revoked_at, v_now), revoked_by = coalesce(revoked_by, v_actor)
    where id = p_id returning * into v_pilot;
    if not found then raise exception 'pilot_not_found'; end if;
    update public.email_outbox set status = 'failed', updated_at = v_now, last_error = 'pilot-closed'
    where booking_email_pilot_id = p_id and status = 'pending';
    return jsonb_build_object('id', p_id, 'revokedAt', v_pilot.revoked_at, 'bookingId', v_pilot.booking_id,
      'sending', (select count(*) from public.email_outbox where booking_email_pilot_id = p_id and status = 'sending'));
  end if;

  if p_action = 'arm' then
    select * into v_pilot from kinnso_internal.booking_email_pilots where id = p_id;
    if found then
      if v_pilot.armed_by is distinct from v_actor or v_pilot.guide_id is distinct from p_guide
        or v_pilot.traveller_id is distinct from p_traveller or v_pilot.creator_id is distinct from p_creator
        or v_pilot.starts_on is distinct from p_starts_on or v_pilot.ends_on is distinct from p_ends_on
        or v_pilot.expires_at is distinct from p_expires_at then raise exception 'idempotency_conflict'; end if;
      return jsonb_build_object('id', p_id, 'expiresAt', v_pilot.expires_at,
        'active', v_pilot.revoked_at is null and v_pilot.expires_at > v_now, 'bookingId', v_pilot.booking_id);
    end if;
  end if;

  if p_guide is null or p_traveller is null or p_creator is null or p_traveller = p_creator
    or p_starts_on is null or p_ends_on is null or p_starts_on < current_date or p_ends_on < p_starts_on
    or (p_action = 'arm' and (p_expires_at is null or p_expires_at <= v_now or p_expires_at > v_now + interval '45 minutes'))
  then raise exception 'invalid_pilot'; end if;
  if v_global is distinct from false or exists (
    select 1 from kinnso_internal.booking_email_pilots p where p.revoked_at is null and p.expires_at > v_now
  ) or exists (
    select 1 from public.email_outbox o where o.status in ('pending', 'sending')
  ) then raise exception 'revision_conflict'; end if;

  if not exists (
    select 1 from public.guides g join public.creators c on c.id = g.creator_id
    where g.id = p_guide and g.creator_id = p_creator and g.status = 'published' and c.status = 'active'
      and not g.synthetic and g.price_minor is null and g.place_verified_at is not null
      and jsonb_array_length(g.source_refs) > 0
      and exists (select 1 from kinnso_internal.guide_version_attestations a
        where a.guide_id = g.id and a.version = kinnso_internal.public_guide_version(g.id))
      and not exists (select 1 from public.guide_unavailable_dates u
        where (u.guide_id = g.id or (u.guide_id is null and u.creator_id = p_creator))
          and u.starts_on <= p_ends_on and u.ends_on >= p_starts_on)
  ) then raise exception 'invalid_pilot_guide'; end if;
  if not kinnso_internal.booking_email_pilot_recipient(p_creator, 'booking.requested')
    or not kinnso_internal.booking_email_pilot_recipient(p_traveller, 'booking.accepted')
  then raise exception 'invalid_pilot_recipients'; end if;

  if p_action = 'check' then return jsonb_build_object('eligible', true); end if;
  insert into kinnso_internal.booking_email_pilots (
    id, guide_id, traveller_id, creator_id, starts_on, ends_on, armed_by, armed_at, expires_at
  ) values (p_id, p_guide, p_traveller, p_creator, p_starts_on, p_ends_on, v_actor, v_now, p_expires_at);
  return jsonb_build_object('id', p_id, 'expiresAt', p_expires_at, 'active', true, 'bookingId', null);
end;
$$;
revoke all on function public.kinnso_ops_booking_email_pilot(text,uuid,uuid,uuid,uuid,date,date,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.kinnso_ops_booking_email_pilot(text,uuid,uuid,uuid,uuid,date,date,timestamptz) to authenticated;

create or replace function public.kinnso_ops_set_email_outbox(p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active_ops() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_enabled is null then raise exception 'invalid_preference'; end if;
  perform 1 from kinnso_internal.runtime_flags where flag = 'email_outbox' for update;
  if p_enabled and exists (
    select 1 from kinnso_internal.booking_email_pilots p where p.revoked_at is null and p.expires_at > clock_timestamp()
  ) then raise exception 'revision_conflict'; end if;
  insert into kinnso_internal.runtime_flags (flag, enabled) values ('email_outbox', p_enabled)
    on conflict (flag) do update set enabled = excluded.enabled, updated_at = now();
  return jsonb_build_object('flag', 'email_outbox', 'enabled', p_enabled);
end;
$$;

create or replace function kinnso_internal.enqueue_booking_email(
  p_recipient uuid, p_event_type text, p_entity_type text, p_entity_id uuid, p_payload jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_pilot_id uuid;
begin
  if p_recipient is null or p_entity_id is null then return; end if;
  if exists (select 1 from public.notification_mutes m
    where m.user_id = p_recipient and m.event_type = p_event_type and m.muted) then return; end if;

  if not kinnso_internal.email_outbox_enabled() then
    if p_entity_type is distinct from 'booking_request' or p_event_type not in ('booking.requested', 'booking.accepted')
      or not kinnso_internal.booking_email_pilot_recipient(p_recipient, p_event_type) then return; end if;
    if p_event_type = 'booking.requested' then
      -- The lock and conditional update bind the first matching booking atomically.
      update kinnso_internal.booking_email_pilots p set booking_id = b.id
      from public.booking_requests b, public.guides g
      where b.id = p_entity_id and g.id = b.guide_id and g.price_minor is null and g.status = 'published'
        and p.guide_id = b.guide_id and p.traveller_id = b.traveler_user_id and p.creator_id = b.creator_id
        and p.creator_id = p_recipient and p.starts_on = b.starts_on and p.ends_on = coalesce(b.ends_on, b.starts_on)
        and b.created_at >= p.armed_at and p.revoked_at is null and p.expires_at > clock_timestamp()
        and (p.booking_id is null or p.booking_id = b.id)
      returning p.id into v_pilot_id;
    else
      select p.id into v_pilot_id from kinnso_internal.booking_email_pilots p
      join public.booking_requests b on b.id = p.booking_id
      join public.guides g on g.id = b.guide_id
      where b.id = p_entity_id and b.status = 'accepted' and p.traveller_id = p_recipient
        and g.price_minor is null and p.revoked_at is null and p.expires_at > clock_timestamp()
      for update of p;
    end if;
    if v_pilot_id is null then return; end if;
  end if;

  insert into public.email_outbox (recipient_user_id, event_type, entity_type, entity_id, payload, booking_email_pilot_id)
    values (p_recipient, p_event_type, coalesce(p_entity_type, 'booking_request'), p_entity_id, coalesce(p_payload, '{}'::jsonb), v_pilot_id)
    on conflict (recipient_user_id, event_type, entity_id) do nothing;
end;
$$;

create function public.kinnso_booking_email_worker_scope() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when kinnso_internal.email_outbox_enabled() then jsonb_build_object('mode', 'global')
    else coalesce((select jsonb_build_object('mode', 'pilot', 'id', p.id)
      from kinnso_internal.booking_email_pilots p where p.revoked_at is null and p.expires_at > statement_timestamp()),
      jsonb_build_object('mode', 'off')) end;
$$;
revoke all on function public.kinnso_booking_email_worker_scope() from public, anon, authenticated, service_role;
grant execute on function public.kinnso_booking_email_worker_scope() to service_role;

create function public.kinnso_claim_booking_pilot_email(p_pilot uuid, p_row uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_pilot kinnso_internal.booking_email_pilots;
begin
  select * into v_pilot from kinnso_internal.booking_email_pilots where id = p_pilot for update;
  if not found or v_pilot.booking_id is null or v_pilot.revoked_at is not null
    or v_pilot.expires_at <= clock_timestamp() or kinnso_internal.email_outbox_enabled() then return false; end if;
  if exists (select 1 from public.email_outbox o
    where o.booking_email_pilot_id = p_pilot and o.status in ('sending', 'failed')) then return false; end if;
  if not exists (
    select 1 from public.guides g join public.creators c on c.id = g.creator_id
    where g.id = v_pilot.guide_id and g.creator_id = v_pilot.creator_id and c.status = 'active'
      and g.status = 'published' and not g.synthetic and g.price_minor is null
  ) then return false; end if;

  update public.email_outbox o set status = 'sending', updated_at = clock_timestamp()
  where o.id = p_row and o.status = 'pending' and o.next_attempt_at <= clock_timestamp()
    and o.booking_email_pilot_id = p_pilot and o.entity_type = 'booking_request' and o.entity_id = v_pilot.booking_id
    and ((o.event_type = 'booking.requested' and o.recipient_user_id = v_pilot.creator_id)
      or (o.event_type = 'booking.accepted' and o.recipient_user_id = v_pilot.traveller_id and exists (
        select 1 from public.email_outbox r where r.booking_email_pilot_id = p_pilot
          and r.event_type = 'booking.requested' and r.status = 'sent'
      )))
    and kinnso_internal.booking_email_pilot_recipient(o.recipient_user_id, o.event_type);
  return found;
end;
$$;
revoke all on function public.kinnso_claim_booking_pilot_email(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.kinnso_claim_booking_pilot_email(uuid,uuid) to service_role;
