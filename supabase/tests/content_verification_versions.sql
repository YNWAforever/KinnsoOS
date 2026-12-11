-- Restore-based regression: run ONLY on the named disposable local clone.
-- psql -X -v ON_ERROR_STOP=1 -f content_verification_versions.sql
-- Requires the 2026-11-13 private restore plus the candidate migration.
-- All fixtures, sessions and changes are rolled back. No external services.
\set ON_ERROR_STOP on
begin;
set local statement_timeout = '60s';
do $$ begin
  if current_database() <> 'kinnso_content_verification_20261113' or inet_server_addr() is not null then
    raise exception 'TEST_ABORT: dedicated local restore over Unix socket required';
  end if;
end $$;

create function pg_temp.check_that(ok boolean, message text) returns void
language plpgsql as $$ begin
  if ok is distinct from true then raise exception 'TEST_FAILED: %', message; end if;
end $$;
create temp table verification_test_context as
select '06ec038d-3d2d-d72f-051e-615f591fe21c'::uuid as guide,
       '1ce845e3-0880-2f56-a3b2-70f2e544ab21'::uuid as other_guide,
       (select creator_id from public.guides where id='06ec038d-3d2d-d72f-051e-615f591fe21c') as author,
       (select user_id from public.kinnso_ops_members where status='active' order by user_id limit 1) as ops,
       (select id from public.creators where status='active' and id in (select id from auth.users)
         and id<>(select creator_id from public.guides where id='06ec038d-3d2d-d72f-051e-615f591fe21c')
         and id not in (select user_id from public.kinnso_ops_members where status='active')
         order by id limit 1) as stranger,
       gen_random_uuid() as author_session,gen_random_uuid() as ops_session,gen_random_uuid() as stranger_session;
select pg_temp.check_that(author is not null and ops is not null and stranger is not null,'restore fixture actors exist') from verification_test_context;
grant select on verification_test_context to anon,authenticated;
insert into auth.sessions(id,user_id,created_at,updated_at)
select author_session,author,now(),now() from verification_test_context union all
select ops_session,ops,now(),now() from verification_test_context union all
select stranger_session,stranger,now(),now() from verification_test_context;
create function pg_temp.test_actor(which text) returns void language plpgsql as $$
declare c record; who uuid; sid uuid;
begin
  select * into c from verification_test_context;
  who:=case which when 'ops' then c.ops when 'author' then c.author else c.stranger end;
  sid:=case which when 'ops' then c.ops_session when 'author' then c.author_session else c.stranger_session end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',who,'session_id',sid,'role','authenticated')::text,true);
end $$;
create function pg_temp.check_corpus(v int,u int,s int,a int,ready boolean) returns void language plpgsql as $$
declare r jsonb; l jsonb; h jsonb;
begin
  perform pg_temp.test_actor('ops');
  r:=public.kinnso_content_readiness();l:=public.kinnso_ops_launch_state()->'content';h:=public.kinnso_public_health();
  perform pg_temp.check_that((r->>'verified')::int=v and (r->>'unverified')::int=u and (r->>'synthetic')::int=s and (r->>'attested')::int=a,'readiness classifications');
  perform pg_temp.check_that((l->>'verified')::int=v and (l->>'unverified')::int=u and (l->>'synthetic')::int=s and (l->>'ready')::boolean=ready,'launch classifications');
  perform pg_temp.check_that((h->>'verifiedGuides')::int=v and (h->>'syntheticGuides')::int=s and (h->>'attestedGuides')::int=v+a,'public health classifications');
end $$;

-- Only these two archived seed guides are changed inside the rolled-back fixture.
delete from kinnso_internal.guide_version_attestations where guide_id in (select guide from verification_test_context union all select other_guide from verification_test_context);
delete from public.guide_versions where guide_id in (select guide from verification_test_context union all select other_guide from verification_test_context);
update public.guides set status='draft',synthetic=false,source_refs='[{"title":"Test primary source","url":"https://example.com/evidence"}]',place_verified_at=now()
where id in (select guide from verification_test_context union all select other_guide from verification_test_context);
select pg_temp.check_corpus(0,0,0,0,false);

-- A real attestation for a future first version cannot verify summary-only content.
select pg_temp.test_actor('author');
select public.kinnso_attest_guide_version(guide,1,'original',repeat('Author evidence statement. ',3)) from verification_test_context;
update public.guides set status='published' where id=(select guide from verification_test_context);
select pg_temp.check_that((public.kinnso_guide_honesty(guide)->>'status')='unverified','missing public version fails closed') from verification_test_context;
select pg_temp.check_corpus(0,1,0,0,false);
insert into public.guide_versions(guide_id,version,content) select guide,1,'{"days":[]}'::jsonb from verification_test_context;
select pg_temp.check_that((public.kinnso_guide_honesty(guide)->>'status')='verified','matching first version verified') from verification_test_context;
select pg_temp.check_corpus(1,0,0,0,true);
set local role anon;
select pg_temp.check_that((public.kinnso_guide_honesty(guide)->>'status')='verified','anonymous public badge sees matching version') from verification_test_context;
reset role;

-- Saving a private draft and pre-attesting its next version leave live v1 verified.
insert into kinnso_internal.guide_drafts(guide_id,revision,payload,base_version)
select guide,1,'{}'::jsonb,1 from verification_test_context on conflict(guide_id) do update set revision=guide_drafts.revision+1;
select pg_temp.test_actor('author');
select public.kinnso_attest_guide_version(guide,2,'licensed',repeat('Future version licensed evidence. ',3)) from verification_test_context;
select pg_temp.check_that((public.kinnso_guide_honesty(guide)->>'latestAttestedVersion')::int=1,'future attestation does not replace current receipt') from verification_test_context;
select pg_temp.check_corpus(1,0,0,0,true);

-- A new version without its own receipt loses verification everywhere.
insert into public.guide_versions(guide_id,version,content) select guide,3,'{"days":[]}'::jsonb from verification_test_context;
select pg_temp.check_that((public.kinnso_guide_honesty(guide)->>'status')='unverified' and public.kinnso_guide_honesty(guide)->>'attestedAt' is null,'stale attestation rejected') from verification_test_context;
select pg_temp.check_corpus(0,1,0,0,false);
select pg_temp.test_actor('author');
select pg_temp.check_that(not (public.kinnso_creator_guide_performance()->'guides' @> jsonb_build_array(jsonb_build_object('id',guide,'verified',true))),'performance removes stale verification') from verification_test_context;
select public.kinnso_attest_guide_version(guide,3,'original',repeat('Current version evidence statement. ',3)) from verification_test_context;
select pg_temp.check_corpus(1,0,0,0,true);
select pg_temp.test_actor('author');
select pg_temp.check_that(public.kinnso_creator_guide_performance()->'guides' @> jsonb_build_array(jsonb_build_object('id',guide,'verified',true)),'performance restores current verification') from verification_test_context;

-- Full evidence is still required; historical version count keeps its meaning.
update public.guides set source_refs='[]' where id=(select guide from verification_test_context);
select pg_temp.check_corpus(0,0,0,1,false);
select pg_temp.check_that((public.kinnso_content_readiness()->>'attestedVersions')::int=3,'attestedVersions remains historical') from verification_test_context;
update public.guides set source_refs='[{"title":"Primary source"}]',place_verified_at=null where id=(select guide from verification_test_context);
select pg_temp.check_corpus(0,0,0,1,false);
update public.guides set place_verified_at=now(),synthetic=true where id=(select guide from verification_test_context);
select pg_temp.check_corpus(0,0,1,0,false);
update public.guides set synthetic=false where id=(select guide from verification_test_context);

-- Withdrawn latest version: verification must follow the version public.kinnso_guide reads.
update public.guide_versions set withdrawn_at=now() where guide_id=(select guide from verification_test_context) and version=3;
select pg_temp.check_that((public.kinnso_guide(guide)->>'version')::int=1 and (public.kinnso_guide_honesty(guide)->>'latestAttestedVersion')::int=1,'withdrawn latest selects live version 1') from verification_test_context;
select pg_temp.check_corpus(1,0,0,0,true);
update public.guide_versions set withdrawn_at=now() where guide_id=(select guide from verification_test_context);
select pg_temp.check_corpus(0,1,0,0,false);
update public.guide_versions set withdrawn_at=null where guide_id=(select guide from verification_test_context) and version=3;

-- Mixed published corpus blocks until the second guide has a current receipt.
update public.guides set status='published' where id=(select other_guide from verification_test_context);
insert into public.guide_versions(guide_id,version,content) select other_guide,1,'{"days":[]}'::jsonb from verification_test_context;
select pg_temp.check_corpus(1,1,0,0,false);
select pg_temp.test_actor('author');
select public.kinnso_attest_guide_version(other_guide,1,'original',repeat('Second real author evidence statement. ',3)) from verification_test_context;
update public.guides set source_refs='[]' where id=(select other_guide from verification_test_context);
select pg_temp.check_corpus(1,0,0,1,true); -- Existing policy permits attested alongside verified.
update public.guides set source_refs='[{"title":"Primary source"}]' where id=(select other_guide from verification_test_context);
select pg_temp.check_corpus(2,0,0,0,true);

-- Verified ranking boost follows current version, not any old/future receipt.
update public.guides set title='Version regression ranking',city='VersionTestCity',summary='',creator_name='Regression',published_at='2026-01-01'
where id in (select guide from verification_test_context union all select other_guide from verification_test_context);
insert into public.guide_versions(guide_id,version,content) select guide,4,'{"days":[]}'::jsonb from verification_test_context;
select pg_temp.check_that(public.search_kinnso_catalog('Version regression ranking','VersionTestCity',10,0)->0->>'id'=other_guide::text,'current verified guide outranks stale verified guide') from verification_test_context;

-- Exercise the existing source-rights visibility boundary without manufacturing
-- the entire licensed-ingestion domain. These transactional wrappers delegate
-- to the real checks unless a scoped denial is injected. This covers the
-- effects of revoked/expired grants, not the grants' own lifecycle implementation.
alter function kinnso_internal.discovery_guide_visible(uuid) rename to content_test_original_guide_visible;
alter function kinnso_internal.discovery_target_visible(text,uuid,integer) rename to content_test_original_target_visible;
create function kinnso_internal.discovery_guide_visible(p_guide uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select kinnso_internal.content_test_original_guide_visible(p_guide)
 and not (coalesce(current_setting('kinnso.test_deny_guide',true),'')=p_guide::text);
$$;
create function kinnso_internal.discovery_target_visible(p_kind text,p_id uuid,p_version integer) returns boolean
language sql stable security definer set search_path='' as $$
 select kinnso_internal.content_test_original_target_visible(p_kind,p_id,p_version)
 and not (p_kind='guide_version' and coalesce(current_setting('kinnso.test_deny_version',true),'')=p_id::text||':'||p_version::text);
$$;
select pg_temp.test_actor('author');
select public.kinnso_attest_guide_version(guide,4,'original',repeat('Latest public version rights statement. ',3)) from verification_test_context;
select pg_temp.check_corpus(2,0,0,0,true);
select set_config('kinnso.test_deny_version',guide::text||':4',true) from verification_test_context;
select pg_temp.check_that(kinnso_internal.public_guide_version(guide) is null,'denied current version does not fall back to older visible version') from verification_test_context;
do $$ declare gid uuid;begin
 select guide into gid from verification_test_context;
 begin perform public.kinnso_guide(gid);raise exception 'TEST_FAILED: rights-denied version readable';exception when raise_exception then if sqlerrm<>'guide_not_found' then raise;end if;end;
end $$;
select pg_temp.check_corpus(1,1,0,0,false);
select pg_temp.check_that(public.search_kinnso_catalog('Version regression ranking','VersionTestCity',10,0)->0->>'id'=other_guide::text,'rights-denied guide loses verified ranking boost') from verification_test_context;
select pg_temp.test_actor('author');
select pg_temp.check_that(not (public.kinnso_creator_guide_performance()->'guides' @> jsonb_build_array(jsonb_build_object('id',guide,'verified',true))),'rights-denied performance not verified') from verification_test_context;
select set_config('kinnso.test_deny_version','',true);
select set_config('kinnso.test_deny_guide',guide::text,true) from verification_test_context;
select pg_temp.check_that(kinnso_internal.public_guide_version(guide) is null,'guide source-rights denial fails closed') from verification_test_context;
do $$ declare gid uuid;begin
 select guide into gid from verification_test_context;
 begin perform public.kinnso_guide(gid);raise exception 'TEST_FAILED: rights-denied guide readable';exception when raise_exception then if sqlerrm<>'guide_not_found' then raise;end if;end;
end $$;
select pg_temp.check_corpus(1,1,0,0,false);
select set_config('kinnso.test_deny_guide','',true);
select pg_temp.check_corpus(2,0,0,0,true);

-- Access controls execute under actual client roles, not the local admin.
set local role anon;
do $$ begin
  begin perform public.kinnso_content_readiness();raise exception 'TEST_FAILED: anon readiness allowed';exception when insufficient_privilege then null;end;
  begin perform public.kinnso_attest_guide_version(null,1,'original',repeat('x',40));raise exception 'TEST_FAILED: anon attestation allowed';exception when insufficient_privilege then null;end;
  begin perform kinnso_internal.public_guide_version(null);raise exception 'TEST_FAILED: helper exposed';exception when insufficient_privilege then null;end;
end $$;
reset role;
select pg_temp.test_actor('stranger');
set local role authenticated;
do $$ declare gid uuid; begin
  select guide into gid from verification_test_context;
  begin perform public.kinnso_attest_guide_version(gid,4,'original',repeat('x',40));raise exception 'TEST_FAILED: foreign attestation allowed';exception when raise_exception then if sqlerrm<>'guide_not_found' then raise;end if;end;
  begin perform public.kinnso_content_readiness();raise exception 'TEST_FAILED: non-ops readiness allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
update public.guides set status='draft' where id=(select guide from verification_test_context);
set local role anon;
do $$ declare gid uuid; begin
  select guide into gid from verification_test_context;
  begin perform public.kinnso_guide_honesty(gid);raise exception 'TEST_FAILED: draft honesty exposed';exception when raise_exception then if sqlerrm<>'guide_not_found' then raise;end if;end;
end $$;
reset role;
select pg_temp.test_actor('ops');
set local role authenticated;
select pg_temp.check_that(public.kinnso_content_readiness() is not null,'real ops role can read readiness');
reset role;
rollback;
select 'PASS: version transitions, corpus/gate/health/performance/ranking, client-role permissions; all fixtures rolled back' as result;
