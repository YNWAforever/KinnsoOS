begin;

-- auth.sessions is readable by the function owner, but a clean replay does not
-- grant UPDATE. FOR SHARE requires UPDATE, so the previous lock made every
-- reconciliation fail before the booking could be checked. Read the live
-- session the same way as the other session-bound RPCs, then lock the Ops
-- membership and booking rows that this role can lock.
create or replace function public.reconcile_held_booking_callback(
  p_booking_id uuid,
  p_ops_session_id uuid,
  p_checkout_id text,
  p_payment_intent_id text,
  p_amount_total bigint,
  p_currency text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operator uuid;
  v_reference record;
  v_result jsonb;
begin
  select member.id into v_operator
    from auth.sessions as session
    join auth.users as account on account.id = session.user_id
    join public.kinnso_ops_members as member on member.user_id = session.user_id
    where session.id = p_ops_session_id
      and (session.not_after is null or session.not_after > clock_timestamp())
      and not coalesce(account.is_anonymous, false) and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= clock_timestamp())
      and member.status = 'active' and member.role in ('admin', 'owner');
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform 1 from public.kinnso_ops_members
    where id = v_operator and status = 'active' and role in ('admin', 'owner')
    for share;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(coalesce(btrim(p_reason), '')) not between 1 and 500 then
    raise exception 'invalid_reconciliation_reason';
  end if;
  if p_amount_total is null or p_amount_total <= 0
    or coalesce(p_currency, '') !~ '^[A-Za-z]{3}$' then
    raise exception 'invalid_reconciliation_payment';
  end if;

  perform 1 from public.bookings where id = p_booking_id for update;
  select * into v_reference from kinnso_internal.held_booking_callback_reference(p_booking_id);
  if not found then return jsonb_build_object('outcome', 'no_longer_held'); end if;
  if v_reference.checkout_id is distinct from p_checkout_id
    or v_reference.payment_intent_id is distinct from p_payment_intent_id then
    raise exception 'payment_reference_mismatch';
  end if;

  v_result := public.confirm_booking_from_webhook(
    p_payment_intent_id, p_checkout_id, p_amount_total, p_currency
  );
  insert into public.ops_audit_log (actor_ops_member_id, entity_type, entity_id, action, reason, metadata)
    values (v_operator, 'booking', p_booking_id, 'booking.callback_reconcile', btrim(p_reason), v_result);
  return v_result;
end;
$$;

revoke all on function public.reconcile_held_booking_callback(uuid, uuid, text, text, bigint, text, text)
  from public, anon, authenticated;
grant execute on function public.reconcile_held_booking_callback(uuid, uuid, text, text, bigint, text, text)
  to service_role;

notify pgrst, 'reload schema';

commit;
