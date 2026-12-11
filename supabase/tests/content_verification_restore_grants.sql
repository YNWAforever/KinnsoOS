-- Optional setup ONLY for a disposable local restore created WITHOUT ACLs.
-- Replay the RPC grants used by content_verification_versions.sql from the
-- original content-honesty, launch, public-health, performance and search migrations.
-- A normal full migration-built local database already has these grants.
-- This does not claim to restore all production ACLs.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database()<>'kinnso_content_verification_20261113' or inet_server_addr() is not null then
    raise exception 'TEST_ABORT: dedicated local clone only';
  end if;
end $$;
revoke all on function kinnso_internal.guide_honesty_payload(uuid) from public, anon, authenticated, service_role;
revoke all on function public.kinnso_guide_honesty(uuid) from public, anon;
grant execute on function public.kinnso_guide_honesty(uuid) to anon, authenticated;
revoke all on function public.kinnso_content_readiness() from public, anon;
grant execute on function public.kinnso_content_readiness() to authenticated;
revoke all on function public.kinnso_attest_guide_version(uuid,integer,text,text) from public, anon;
grant execute on function public.kinnso_attest_guide_version(uuid,integer,text,text) to authenticated;
revoke all on function public.kinnso_ops_launch_state() from public, anon;
grant execute on function public.kinnso_ops_launch_state() to authenticated;
revoke all on function public.kinnso_creator_guide_performance() from public, anon;
grant execute on function public.kinnso_creator_guide_performance() to authenticated;
revoke all on function public.kinnso_public_health() from public;
grant execute on function public.kinnso_public_health() to anon, authenticated;
revoke all on function public.search_kinnso_catalog(text,text,integer,integer) from public;
grant execute on function public.search_kinnso_catalog(text,text,integer,integer) to anon, authenticated;
commit;
