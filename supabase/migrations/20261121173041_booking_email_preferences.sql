-- Report the existing account choice without creating preferences for users
-- who have never selected one. Only show pilot membership to a participant.
create function public.kinnso_booking_email_preferences() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := kinnso_internal.actor();
  v_enabled boolean;
begin
  if v_actor is null then raise exception 'actor_required' using errcode = '42501'; end if;
  select enabled into v_enabled from kinnso_internal.notification_preferences
    where actor_id = v_actor and channel = 'email';
  return jsonb_build_object(
    'emailEnabled', v_enabled,
    'automaticBookingEmail', kinnso_internal.email_outbox_enabled(),
    'participatingInPilot', exists (
      select 1 from kinnso_internal.booking_email_pilots p
      where (p.traveller_id = v_actor or p.creator_id = v_actor)
        and p.revoked_at is null and p.expires_at > statement_timestamp()
    )
  );
end;
$$;
revoke all on function public.kinnso_booking_email_preferences() from public, anon, authenticated, service_role;
grant execute on function public.kinnso_booking_email_preferences() to authenticated;
