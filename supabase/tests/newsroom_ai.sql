-- Disposable database as migration owner. All identities and usage roll back.
\set ON_ERROR_STOP on
begin;
do $test$
declare
  ledger regclass := 'kinnso_internal.newsroom_ai_usage';
  reserve regprocedure := 'public.newsroom_ai_reserve(uuid)';
  r text;
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  sa uuid := gen_random_uuid();
  sa2 uuid := gen_random_uuid();
  sb uuid := gen_random_uuid();
begin
  if not (select relrowsecurity from pg_class where oid = ledger)
    or not (select prosecdef and 'search_path=pg_catalog' = any(proconfig) from pg_proc where oid = reserve)
    then raise exception 'unsafe limiter configuration'; end if;
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(r,ledger,'SELECT,INSERT,UPDATE,REFERENCES')
      or has_table_privilege(r,ledger,'DELETE,TRUNCATE,TRIGGER')
      or has_function_privilege(r,reserve,'EXECUTE') is distinct from (r = 'authenticated')
      then raise exception 'unsafe permissions for %', r; end if;
  end loop;

  update kinnso_internal.runtime_flags set enabled = true where flag = 'newsroom';
  if not found then raise exception 'newsroom flag missing from fixture'; end if;

  insert into auth.users(id,email,email_confirmed_at) values
    (a,'assist-a@example.test',now()),(b,'assist-b@example.test',now());
  insert into auth.sessions(id,user_id) values (sa,a),(sa2,a),(sb,b);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',a,'session_id',sa)::text,true);
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(a); raise exception 'non-member accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  insert into public.kinnso_ops_members(user_id,display_name,role,status) values
    (a,'Test analyst','analyst','paused'),(b,'Test owner','owner','active');
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(a); raise exception 'paused member accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  update public.kinnso_ops_members set status = 'active' where user_id = a;
  update auth.users set banned_until = now() + interval '1 hour' where id = a;
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(a); raise exception 'banned member accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  update auth.users set banned_until = null, deleted_at = now() where id = a;
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(a); raise exception 'deleted member accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  update auth.users set deleted_at = null, is_anonymous = true where id = a;
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(a); raise exception 'anonymous member accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  update auth.users set is_anonymous = false where id = a;
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(b); raise exception 'foreign bucket accepted';
  exception when insufficient_privilege then null; end;

  reset role;
  update kinnso_internal.runtime_flags set enabled = false where flag = 'newsroom';
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(a); raise exception 'disabled newsroom accepted';
  exception when insufficient_privilege then if sqlerrm <> 'forbidden' then raise; end if; end;
  reset role;
  if exists (select from kinnso_internal.newsroom_ai_usage where actor_id = a)
    then raise exception 'disabled newsroom created a quota bucket'; end if;

  update kinnso_internal.runtime_flags set enabled = true where flag = 'newsroom';
  set local role authenticated;
  for n in 1..30 loop
    if public.newsroom_ai_reserve(a) is distinct from true then raise exception 'early limit at %',n; end if;
  end loop;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',a,'session_id',sa2)::text,true);
  if public.newsroom_ai_reserve(a) is distinct from false then raise exception 'session bypass'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',b,'session_id',sb)::text,true);
  if public.newsroom_ai_reserve(b) is distinct from true then raise exception 'accounts share quota'; end if;
  reset role;

  -- Closing the newsroom must take precedence even over an exhausted quota.
  update kinnso_internal.runtime_flags set enabled = false where flag = 'newsroom';
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',a,'session_id',sa)::text,true);
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(a); raise exception 'quota checked before flag';
  exception when insufficient_privilege then if sqlerrm <> 'forbidden' then raise; end if; end;
  reset role;
  update kinnso_internal.runtime_flags set enabled = true where flag = 'newsroom';
  update kinnso_internal.newsroom_ai_usage set started_at = now() - interval '1 hour' where actor_id = a;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',a,'session_id',sa)::text,true);
  set local role authenticated;
  if public.newsroom_ai_reserve(a) is distinct from true then raise exception 'window did not reset'; end if;
  reset role;
  update auth.sessions set not_after = now() - interval '1 hour' where id = sa;
  set local role authenticated;
  begin perform public.newsroom_ai_reserve(a); raise exception 'expired session accepted';
  exception when raise_exception then if sqlerrm <> 'unauthenticated' then raise; end if; end;
  reset role;
  if (select count(*) from kinnso_internal.newsroom_ai_usage where actor_id in (a,b) and attempts = 1) <> 2
    then raise exception 'wrong reservation counts'; end if;
end $test$;
rollback;
