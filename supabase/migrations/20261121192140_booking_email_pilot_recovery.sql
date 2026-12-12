-- Find a pilot that still needs attention even after its authorization ends.
-- Explicit reference lookup remains available for historical receipts.
create or replace function public.kinnso_ops_booking_email_pilot_status(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  if not public.is_active_ops() then raise exception 'forbidden' using errcode = '42501'; end if;
  select jsonb_build_object(
    'id', p.id,
    'guideId', p.guide_id,
    'startsOn', p.starts_on,
    'endsOn', p.ends_on,
    'armedAt', p.armed_at,
    'expiresAt', p.expires_at,
    'state', case when p.revoked_at is not null then 'revoked'
      when p.expires_at <= statement_timestamp() then 'expired' else 'active' end,
    'bookingId', b.id,
    'bookingStatus', b.status,
    'pending', count(o.id) filter (where o.status = 'pending'),
    'sending', count(o.id) filter (where o.status = 'sending'),
    'failed', count(o.id) filter (where o.status = 'failed'),
    'events', coalesce(jsonb_agg(jsonb_build_object('type', o.event_type, 'status', o.status,
      'providerId', o.provider_message_id) order by o.created_at, o.id) filter (where o.id is not null), '[]'::jsonb)
  ) into v_result
  from kinnso_internal.booking_email_pilots p
  left join public.booking_requests b on b.id = p.booking_id
  left join public.email_outbox o on o.booking_email_pilot_id = p.id
  where p.id = p_id or (p_id is null and (
    (p.revoked_at is null and p.expires_at > statement_timestamp()) or exists (
      select 1 from public.email_outbox outstanding
      where outstanding.booking_email_pilot_id = p.id and outstanding.status in ('pending', 'sending')
    )
  ))
  group by p.id, b.id
  order by (p.revoked_at is null and p.expires_at > statement_timestamp()) desc, p.armed_at desc, p.id
  limit 1;
  if v_result is null then raise exception 'pilot_not_found'; end if;
  return v_result;
end;
$$;
