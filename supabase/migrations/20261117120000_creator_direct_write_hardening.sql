-- Creator write hardening: profile and DNA rows are RPC-owned.
--
-- `authenticated` still held INSERT/UPDATE/DELETE on public.creator_dna and
-- table/column UPDATE plus INSERT/DELETE on public.creators. The application
-- already reads these tables directly only; every creator profile, identity
-- and setup transition goes through the validated SECURITY DEFINER commands.
-- Leaving browser write grants in place allowed a caller to bypass handle,
-- display-name, draft-size, publication and moderation checks with a direct
-- PostgREST write.
--
-- Keep SELECT for the authenticated owner-facing reads. Revoke every browser
-- write, including the column-level UPDATE grants added by 20260805120100.
-- SECURITY DEFINER functions execute as their owner and are unaffected.

revoke insert, update, delete on public.creators from authenticated;
revoke update (
  id, display_name, status, created_at, updated_at, handle, bio, public_profile
) on public.creators from authenticated;
revoke insert, update, delete on public.creators from anon;

revoke insert, update, delete on public.creator_dna from authenticated;
revoke insert, update, delete on public.creator_dna from anon;

do $verify$
begin
  if has_table_privilege('authenticated', 'public.creators', 'INSERT')
     or has_table_privilege('authenticated', 'public.creators', 'UPDATE')
     or has_table_privilege('authenticated', 'public.creators', 'DELETE')
     or has_column_privilege('authenticated', 'public.creators', 'public_profile', 'UPDATE') then
    raise exception 'creator_write_grants_not_revoked';
  end if;
  if has_table_privilege('authenticated', 'public.creator_dna', 'INSERT')
     or has_table_privilege('authenticated', 'public.creator_dna', 'UPDATE')
     or has_table_privilege('authenticated', 'public.creator_dna', 'DELETE') then
    raise exception 'creator_dna_write_grants_not_revoked';
  end if;
end
$verify$;
