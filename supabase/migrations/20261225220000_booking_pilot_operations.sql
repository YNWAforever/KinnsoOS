begin;

create function public.get_ops_booking_pilot_console()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_active_ops() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'canManage', public.is_active_ops_role('admin'),
    'approvals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'travelerUserId', grant_row.traveler_user_id,
        'travelerEmail', grant_row.email,
        'experienceId', grant_row.experience_id,
        'experienceTitle', grant_row.title,
        'availabilityId', grant_row.availability_id,
        'slotDate', grant_row.slot_date,
        'seatLimit', grant_row.seat_limit,
        'approvalReference', grant_row.approval_reference,
        'expiresAt', grant_row.expires_at,
        'revokedAt', grant_row.revoked_at,
        'status', grant_row.status
      ) order by grant_row.status <> 'active', grant_row.expires_at, grant_row.availability_id)
      from (
        select approval.traveler_user_id, account.email, approval.experience_id,
          experience.title, approval.availability_id, approval.slot_date, approval.seat_limit,
          approval.approval_reference, approval.expires_at, approval.revoked_at,
          case when approval.revoked_at is not null then 'revoked'
            when approval.expires_at <= clock_timestamp() then 'expired' else 'active' end as status
        from kinnso_internal.booking_pilot_approvals as approval
        join auth.users as account on account.id = approval.traveler_user_id
        join public.experiences as experience on experience.id = approval.experience_id
        order by approval.expires_at desc, approval.availability_id
        limit 100
      ) as grant_row
    ), '[]'::jsonb),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object(
        'availabilityId', slot_row.id,
        'experienceId', slot_row.experience_id,
        'experienceTitle', slot_row.title,
        'slotDate', slot_row.date
      ) order by slot_row.date, slot_row.title, slot_row.id)
      from (
        select slot.id, slot.experience_id, experience.title, slot.date
        from public.experience_availability as slot
        join public.experiences as experience on experience.id = slot.experience_id
        where slot.status = 'open' and slot.date >= current_date
          and app_private.experience_is_bookable(slot.experience_id)
        order by slot.date, experience.title, slot.id
        limit 100
      ) as slot_row
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_ops_booking_pilot_console() from public, anon, authenticated, service_role;
grant execute on function public.get_ops_booking_pilot_console() to authenticated;

create function public.admin_set_booking_pilot_approval(
  p_traveler_email text,
  p_availability_id uuid,
  p_seat_limit integer,
  p_approval_reference text,
  p_expires_in_hours integer,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_traveler_email, '')));
  v_reference text := btrim(coalesce(p_approval_reference, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_traveler uuid;
  v_slot public.experience_availability;
  v_started timestamptz := clock_timestamp();
  v_expires timestamptz;
  v_existed boolean;
begin
  if not public.is_active_ops_role('admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(v_email) > 254 then
    raise exception 'invalid_pilot_traveler' using errcode = '22023';
  end if;
  if p_seat_limit is null or p_seat_limit not between 1 and 10 or p_expires_in_hours is null
    or p_expires_in_hours not between 1 and 168 or char_length(v_reference) not between 1 and 128
    or char_length(v_reason) not between 1 and 500 then
    raise exception 'invalid_pilot_approval' using errcode = '22023';
  end if;
  select account.id into v_traveler from auth.users as account
    where lower(account.email) = v_email and account.deleted_at is null
      and not coalesce(account.is_anonymous, false)
      and (account.banned_until is null or account.banned_until <= clock_timestamp());
  if not found then raise exception 'pilot_traveler_not_eligible'; end if;
  select * into v_slot from public.experience_availability as slot
    where slot.id = p_availability_id for share;
  if not found or v_slot.status <> 'open' or v_slot.date < current_date
    or not app_private.experience_is_bookable(v_slot.experience_id) then
    raise exception 'pilot_slot_unavailable';
  end if;
  v_expires := v_started + make_interval(hours => p_expires_in_hours);
  v_existed := exists (
    select 1 from kinnso_internal.booking_pilot_approvals
    where traveler_user_id = v_traveler and availability_id = v_slot.id
  );
  insert into kinnso_internal.booking_pilot_approvals (
    traveler_user_id, experience_id, availability_id, slot_date, seat_limit,
    approval_reference, starts_at, expires_at, revoked_at
  ) values (
    v_traveler, v_slot.experience_id, v_slot.id, v_slot.date, p_seat_limit,
    v_reference, v_started, v_expires, null
  )
  on conflict (traveler_user_id, availability_id) do update set
    experience_id = excluded.experience_id, slot_date = excluded.slot_date,
    seat_limit = excluded.seat_limit, approval_reference = excluded.approval_reference,
    starts_at = excluded.starts_at, expires_at = excluded.expires_at, revoked_at = null;
  perform public.ops_audit_log_append(
    'booking_pilot_approval', v_slot.id,
    case when v_existed then 'booking_pilot.approval_updated' else 'booking_pilot.approval_granted' end,
    v_reason,
    jsonb_build_object(
      'traveler_user_id', v_traveler, 'experience_id', v_slot.experience_id,
      'availability_id', v_slot.id, 'slot_date', v_slot.date, 'seat_limit', p_seat_limit,
      'approval_reference', v_reference, 'expires_at', v_expires, 'replaced_existing', v_existed
    )
  );
  return jsonb_build_object(
    'travelerUserId', v_traveler, 'availabilityId', v_slot.id,
    'seatLimit', p_seat_limit, 'expiresAt', v_expires, 'replacedExisting', v_existed
  );
end;
$$;

revoke all on function public.admin_set_booking_pilot_approval(text, uuid, integer, text, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_set_booking_pilot_approval(text, uuid, integer, text, integer, text)
  to authenticated;

create function public.admin_revoke_booking_pilot_approval(
  p_traveler_user_id uuid,
  p_availability_id uuid,
  p_reason text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_approval kinnso_internal.booking_pilot_approvals;
begin
  if not public.is_active_ops_role('admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(v_reason) not between 1 and 500 then
    raise exception 'invalid_revocation_reason' using errcode = '22023';
  end if;
  select * into v_approval from kinnso_internal.booking_pilot_approvals
    where traveler_user_id = p_traveler_user_id and availability_id = p_availability_id for update;
  if not found or v_approval.revoked_at is not null then raise exception 'approval_not_found'; end if;
  update kinnso_internal.booking_pilot_approvals set revoked_at = clock_timestamp()
    where traveler_user_id = p_traveler_user_id and availability_id = p_availability_id;
  perform public.ops_audit_log_append(
    'booking_pilot_approval', p_availability_id, 'booking_pilot.approval_revoked', v_reason,
    jsonb_build_object(
      'traveler_user_id', p_traveler_user_id, 'experience_id', v_approval.experience_id,
      'availability_id', p_availability_id, 'approval_reference', v_approval.approval_reference
    )
  );
  return true;
end;
$$;

revoke all on function public.admin_revoke_booking_pilot_approval(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_revoke_booking_pilot_approval(uuid, uuid, text) to authenticated;

create function public.get_booking_refund_verification_terms(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_booking public.bookings;
begin
  if not public.is_active_ops_role('admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_booking from public.bookings where id = p_booking_id for share;
  if not found then raise exception 'booking_not_found'; end if;
  return kinnso_internal.booking_refund_terms(v_booking);
end;
$$;

revoke all on function public.get_booking_refund_verification_terms(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_booking_refund_verification_terms(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
