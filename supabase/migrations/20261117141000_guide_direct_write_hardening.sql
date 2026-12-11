-- C4b: guide rows are RPC-owned.
--
-- The app reads guides directly but creates, saves, publishes, unpublishes and
-- discards through SECURITY DEFINER commands. `authenticated` previously kept
-- INSERT and DELETE grants (UPDATE was already withdrawn). Revoke them so a
-- direct PostgREST write cannot bypass guide ownership, publication, version
-- and cleanup checks. Owner SELECT remains for the authenticated UI.
--
-- Test fixtures that used a browser client to seed/clean guides move to the
-- service role; production code has no direct guide write.

revoke insert, update, delete on public.guides from authenticated;
revoke insert, update, delete on public.guides from anon;

do $verify$
begin
  if has_table_privilege('authenticated', 'public.guides', 'INSERT')
     or has_table_privilege('authenticated', 'public.guides', 'UPDATE')
     or has_table_privilege('authenticated', 'public.guides', 'DELETE') then
    raise exception 'guide_write_grants_not_revoked';
  end if;
  if not has_table_privilege('authenticated', 'public.guides', 'SELECT') then
    raise exception 'guide_select_grant_missing';
  end if;
end
$verify$;
