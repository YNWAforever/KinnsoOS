-- Keep the existing booking command for legacy callers. The replay wrapper calls
-- it once inside the same transaction as the traveller's private receipt.
create table kinnso_internal.booking_request_receipts (
  traveller_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  intent_hash bytea not null check (octet_length(intent_hash) = 32),
  booking_id uuid references public.booking_requests(id) on delete set null,
  primary key (traveller_id, request_id)
);
create index booking_request_receipts_booking on kinnso_internal.booking_request_receipts (booking_id)
  where booking_id is not null;

alter table kinnso_internal.booking_request_receipts enable row level security;
revoke all on kinnso_internal.booking_request_receipts from public, anon, authenticated, service_role;

create function public.kinnso_request_booking_once(
  p_request_id uuid, p_guide_id uuid, p_starts_on date, p_ends_on date, p_party_size integer, p_message text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := kinnso_internal.actor();
  v_hash bytea;
  v_receipt kinnso_internal.booking_request_receipts;
  v_booking public.booking_requests;
  v_result jsonb;
begin
  if v_actor is null then raise exception 'actor_required' using errcode = '42501'; end if;
  if p_request_id is null then raise exception 'invalid_request_id'; end if;
  if char_length(coalesce(p_message, '')) > 1000 then raise exception 'invalid_message'; end if;

  v_hash := sha256(convert_to(jsonb_build_array(p_guide_id, p_starts_on, p_ends_on, p_party_size,
    btrim(coalesce(p_message, '')))::text, 'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended('kinnso:booking-request:' || v_actor::text || ':' || p_request_id::text, 0));

  select * into v_receipt from kinnso_internal.booking_request_receipts
  where traveller_id = v_actor and request_id = p_request_id;
  if found then
    if v_receipt.intent_hash <> v_hash then raise exception 'idempotency_conflict'; end if;
    select * into v_booking from public.booking_requests where id = v_receipt.booking_id and traveler_user_id = v_actor;
    if not found then raise exception 'booking_not_found'; end if;
    return jsonb_build_object('id', v_booking.id, 'guideId', v_booking.guide_id,
      'startsOn', v_booking.starts_on, 'endsOn', v_booking.ends_on, 'partySize', v_booking.party_size,
      'message', v_booking.message, 'status', v_booking.status, 'createdAt', v_booking.created_at);
  end if;

  v_result := public.kinnso_request_booking(p_guide_id, p_starts_on, p_ends_on, p_party_size, p_message);
  insert into kinnso_internal.booking_request_receipts (traveller_id, request_id, intent_hash, booking_id)
    values (v_actor, p_request_id, v_hash, (v_result->>'id')::uuid);
  return v_result;
end;
$$;
revoke all on function public.kinnso_request_booking_once(uuid,uuid,date,date,integer,text) from public, anon, authenticated, service_role;
grant execute on function public.kinnso_request_booking_once(uuid,uuid,date,date,integer,text) to authenticated;

create function public.kinnso_creator_booking_response_state(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := kinnso_internal.actor();
  v_row public.booking_requests;
begin
  if not exists (select 1 from public.creators where id = v_actor and status = 'active') then
    raise exception 'creator_required' using errcode = '42501';
  end if;
  select * into v_row from public.booking_requests where id = p_id and creator_id = v_actor;
  if not found then raise exception 'booking_not_found'; end if;
  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'responseNote', v_row.response_note);
end;
$$;
revoke all on function public.kinnso_creator_booking_response_state(uuid) from public, anon, authenticated, service_role;
grant execute on function public.kinnso_creator_booking_response_state(uuid) to authenticated;
