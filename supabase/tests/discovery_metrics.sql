-- Disposable database only. All fixtures, flag changes and counters roll back.
\set ON_ERROR_STOP on
begin;
set local timezone = 'Pacific/Honolulu';
set local datestyle = 'SQL, DMY';

do $test$
declare
  writer regprocedure := 'public.record_discovery_metrics(jsonb)';
  reader regprocedure := 'public.get_discovery_metrics(integer)';
  activate regprocedure := 'kinnso_internal.enable_discovery_metrics()';
  r text; t regclass;
  op uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  today date := (statement_timestamp() at time zone 'Asia/Hong_Kong')::date;
  landing jsonb := '{"event":"landing","source":"google","surface":"city","locale":"zh-HK","outcome":"ok","content":"q1490"}';
  search_event jsonb := '{"event":"mcp_search","source":"unknown","surface":"articles","locale":"en","outcome":"partial","content":""}';
  exposure jsonb := search_event || '{"event":"mcp_result","outcome":"ok","content":"dining/A-1_b"}';
  starter_search jsonb := '{"event":"api_search","source":"unknown","surface":"starters","locale":"ja","outcome":"ok","content":""}';
  starter_mcp jsonb := starter_search || '{"event":"mcp_search","outcome":"empty"}';
  batch jsonb; bad jsonb; report jsonb; pending jsonb; n int;
begin
  if exists(select from kinnso_internal.discovery_daily)
    or exists(select from kinnso_internal.discovery_activation)
    or not exists(select from kinnso_internal.runtime_flags where flag='discovery_metrics' and not enabled)
    then raise exception 'expected clean disabled metrics database'; end if;

  foreach r in array array['anon','authenticated','service_role'] loop
    foreach t in array array['kinnso_internal.discovery_daily'::regclass,'kinnso_internal.discovery_activation'::regclass] loop
      if has_any_column_privilege(r,t,'SELECT,INSERT,UPDATE,REFERENCES')
        or has_table_privilege(r,t,'DELETE,TRUNCATE,TRIGGER')
        or not (select relrowsecurity from pg_class where oid=t)
        then raise exception 'unsafe table % for %',t,r; end if;
    end loop;
    if has_function_privilege(r,writer,'EXECUTE') is distinct from (r='service_role')
      or has_function_privilege(r,reader,'EXECUTE') is distinct from (r='authenticated')
      or has_function_privilege(r,activate,'EXECUTE')
      then raise exception 'unsafe discovery grants for %',r; end if;
  end loop;
  if (select count(*) from pg_proc where oid in (writer,reader) and prosecdef
      and 'search_path=pg_catalog'=any(proconfig)) <> 2 then raise exception 'unsafe RPC configuration'; end if;

  insert into auth.users(id,email,email_confirmed_at) values(op,'discovery@example.test',now());
  insert into auth.sessions(id,user_id) values(sid,op);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',op,'role','authenticated','session_id',sid)::text,true);
  set local role authenticated;
  begin perform public.get_discovery_metrics(7); raise exception 'non-member read';
  exception when insufficient_privilege then null; end;
  reset role;
  insert into public.kinnso_ops_members(user_id,display_name,role,status) values(op,'Test analyst','analyst','paused');
  set local role authenticated;
  begin perform public.get_discovery_metrics(7); raise exception 'paused member read';
  exception when insufficient_privilege then null; end;
  reset role;
  update public.kinnso_ops_members set status='active' where user_id=op;
  update auth.users set banned_until=now()+interval '1 hour' where id=op;
  set local role authenticated;
  begin perform public.get_discovery_metrics(7); raise exception 'banned member read';
  exception when insufficient_privilege then null; end;
  reset role;
  update auth.users set banned_until=null,deleted_at=now() where id=op;
  set local role authenticated;
  begin perform public.get_discovery_metrics(7); raise exception 'deleted member read';
  exception when insufficient_privilege then null; end;
  reset role;
  update auth.users set deleted_at=null,is_anonymous=true where id=op;
  set local role authenticated;
  begin perform public.get_discovery_metrics(7); raise exception 'anonymous member read';
  exception when insufficient_privilege then null; end;
  reset role;
  update auth.users set is_anonymous=false where id=op;
  update auth.sessions set not_after=now()-interval '1 hour' where id=sid;
  set local role authenticated;
  begin perform public.get_discovery_metrics(7); raise exception 'expired session read';
  exception when raise_exception then if sqlerrm <> 'unauthenticated' then raise; end if; end;
  reset role;
  update auth.sessions set not_after=null where id=sid;

  set local role service_role;
  if public.record_discovery_metrics(jsonb_build_array(landing)) is distinct from 0
    then raise exception 'accepted when disabled'; end if;
  reset role;
  set local role authenticated;
  foreach n in array array[null,0,1,8,30,91] loop
    begin perform public.get_discovery_metrics(n); raise exception 'invalid window accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  pending := jsonb_build_object('days',7,'from',today-6,'to',today,'timezone','Asia/Hong_Kong',
    'started',null,'rows','[]'::jsonb,'top','[]'::jsonb);
  if public.get_discovery_metrics(7) is distinct from pending then raise exception 'wrong pending report'; end if;
  reset role;

  -- Raw enable, with no start date yet. Invalid batches cannot mark activation.
  update kinnso_internal.runtime_flags set enabled=true where flag='discovery_metrics';
  set local role service_role;
  foreach bad in array array[null::jsonb,'null','{}','[]','[null]','[42]','[{}]',
    to_jsonb(array_fill(landing,array[12])),jsonb_build_array(exposure),
    jsonb_build_array(search_event,exposure,exposure),jsonb_build_array(search_event,search_event),
    jsonb_build_array(search_event,exposure||'{"locale":"th"}'),
    jsonb_build_array(search_event,exposure||'{"source":"chatgpt"}'),
    jsonb_build_array(search_event||'{"source":"google"}'),
    jsonb_build_array(search_event,landing),
    jsonb_build_array(search_event,exposure||'{"event":"api_result"}'),
    jsonb_build_array(search_event,exposure||'{"content":"q1"}'),
    jsonb_build_array(search_event,exposure||'{"content":"dining/../private"}'),
    jsonb_build_array(search_event,exposure||jsonb_build_object('content','shopping/'||repeat('x',117))),
    jsonb_build_array(search_event,exposure||'{"outcome":"empty"}'),
    jsonb_build_array(search_event||'{"outcome":"empty"}',exposure),
    jsonb_build_array(search_event||'{"surface":"guides"}',exposure||'{"surface":"guides"}'),
    jsonb_build_array(search_event||'{"surface":"city"}'),
    jsonb_build_array(search_event||'{"locale":"none"}'),
    jsonb_build_array(search_event||'{"event":"mcp_init"}'),
    jsonb_build_array(starter_search||'{"content":"starter:nara-kofukuji-yakushiji-rail:ja"}'),
    jsonb_build_array(starter_mcp||'{"content":"q123"}'),
    jsonb_build_array(starter_search||'{"locale":"none"}'),
    jsonb_build_array(starter_mcp||'{"locale":"none"}'),
    jsonb_build_array(starter_search||'{"event":"api_result"}'),
    jsonb_build_array(starter_mcp||'{"event":"mcp_result","content":"q123"}'),
    jsonb_build_array(starter_search,starter_search||'{"event":"api_result","content":"q123"}'),
    jsonb_build_array(starter_mcp||'{"outcome":"ok"}',starter_mcp||'{"event":"mcp_result","outcome":"ok","content":"q123"}'),
    jsonb_build_array(starter_search||'{"event":"landing","source":"google"}'),
    jsonb_build_array(starter_search||'{"event":"ai_crawl","source":"openai"}'),
    jsonb_build_array(starter_search||'{"event":"mcp_init"}')] loop
    begin perform public.record_discovery_metrics(bad); raise exception 'invalid batch accepted %',bad;
    exception when invalid_parameter_value then null; end;
  end loop;
  foreach bad in array array[landing-'content',landing||'{"content":null}',landing||'{"content":1}',
    landing||'{"event":"ai_crawl"}',landing||'{"event":"booking_entry","content":""}',landing||'{"event":"search_crawl","source":"claude"}',
    landing||'{"surface":"connect","locale":"ja","content":""}',landing||'{"surface":"robots","locale":"none","content":""}',
    landing||'{"event":"view"}',landing||'{"source":"direct"}',landing||'{"source":"unknown"}',
    landing||'{"surface":"admin"}',landing||'{"locale":"zh-hk"}',landing||'{"outcome":"fail"}',
    landing||'{"outcome":"invalid"}',landing||'{"surface":"guide"}',landing||'{"content":"q01"}',
    landing||'{"content":"Q1"}',landing||'{"content":"q123456789012"}',landing||'{"content":"q1\n"}',
    landing||'{"content":"https://example.test"}',landing||'{"count":99}',landing||'{"day":"2026-01-01"}',
    landing||'{"query":"private"}',landing||'{"content":"dining/test","surface":"articles"}'] loop
    begin perform public.record_discovery_metrics(jsonb_build_array(landing,bad)); raise exception 'accepted %',bad;
    exception when invalid_parameter_value then null; end;
  end loop;
  reset role;
  if exists(select from kinnso_internal.discovery_activation) or exists(select from kinnso_internal.discovery_daily)
    then raise exception 'invalid input changed state'; end if;

  -- Exercise both first-record activation and the owner's no-hit activation.
  begin
    set local role service_role;
    if public.record_discovery_metrics(jsonb_build_array(landing)) is distinct from 1
      then raise exception 'first event rejected'; end if;
    perform public.record_discovery_metrics(jsonb_build_array(
      exposure||jsonb_build_object('content','destinations/'||repeat('x',116)),search_event));
    perform public.record_discovery_metrics(jsonb_build_array(
      landing||'{"event":"ai_retrieval","source":"chatgpt","surface":"place","content":"q243"}',
      landing||'{"event":"ai_crawl","source":"openai","surface":"connect","locale":"ja","content":""}',
      landing||'{"event":"booking_entry","surface":"guide","content":""}',
      landing||'{"event":"mcp_init","source":"claude","surface":"catalog","locale":"none","content":""}'));
    reset role;
    if (select started from kinnso_internal.discovery_activation) is distinct from today
      then raise exception 'first record did not mark start'; end if;
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null; end;
  update kinnso_internal.runtime_flags set enabled=false where flag='discovery_metrics';
  perform kinnso_internal.enable_discovery_metrics();
  set local role authenticated;
  if public.get_discovery_metrics(7) is distinct from (pending || jsonb_build_object('started',today))
    then raise exception 'activation fabricated traffic'; end if;
  reset role;

  set local role service_role;
  if public.record_discovery_metrics(jsonb_build_array(landing,landing,landing||'{"content":"q2"}')) is distinct from 3
    then raise exception 'did not count each input'; end if;
  perform public.record_discovery_metrics(jsonb_build_array(landing||'{"locale":"ja"}'));
  reset role;
  set local role authenticated;
  report := public.get_discovery_metrics(7);
  if jsonb_array_length(report->'rows')<>2
    or not (report->'rows' @> jsonb_build_array((landing-'content')||jsonb_build_object('day',today,'count',3)))
    or exists(select from jsonb_array_elements(report->'rows') x where x ? 'content')
    or report->'top' is distinct from jsonb_build_array(
      jsonb_build_object('event','landing','surface','city','locale','zh-HK','content','q1490','count',2),
      jsonb_build_object('event','landing','surface','city','locale','ja','content','q1490','count',1),
      jsonb_build_object('event','landing','surface','city','locale','zh-HK','content','q2','count',1))
    then raise exception 'wrong daily or top aggregation %',report; end if;
  reset role;

  set local role service_role;
  for n in 0..3 loop
    select jsonb_build_array(search_event) || jsonb_agg(exposure||jsonb_build_object('content','shopping/item-'||i))
      into batch from generate_series(10*n+1,10*n+10) i;
    if public.record_discovery_metrics(batch) is distinct from 11 then raise exception 'max batch rejected'; end if;
  end loop;
  perform public.record_discovery_metrics(jsonb_build_array(
    search_event||'{"event":"api_search","surface":"places","outcome":"ok"}',
    exposure||'{"event":"api_result","surface":"places","content":"q12345678901"}'));
  perform public.record_discovery_metrics(jsonb_build_array(
    search_event||'{"event":"mcp_list","surface":"catalog","locale":"none","outcome":"ok"}'));
  perform public.record_discovery_metrics(jsonb_build_array(
    landing||'{"event":"search_crawl","surface":"robots","locale":"none","content":""}'));
  reset role;

  -- Simulate older days and more expired rows than one write should remove.
  update kinnso_internal.discovery_activation set started=today-120;
  update kinnso_internal.runtime_flags set enabled=false where flag='discovery_metrics';
  perform kinnso_internal.enable_discovery_metrics();
  insert into kinnso_internal.discovery_daily(day,event,source,surface,locale,outcome,content,hits)
    select today-i,'landing','google','city','zh-HK','ok','q1490',1 from unnest(array[-1,6,7,27,28,89]) i;
  insert into kinnso_internal.discovery_daily(day,event,source,surface,locale,outcome,content,hits)
    select today-90,'landing','google','city','zh-HK','ok','q'||i,1 from generate_series(1,101) i;
  set local role service_role;
  perform public.record_discovery_metrics(jsonb_build_array(search_event||'{"surface":"guides","outcome":"unavailable"}'));
  reset role;
  if (select count(*) from kinnso_internal.discovery_daily where day<today-89) <> 1
    then raise exception 'unexpected cleanup bound'; end if;
  set local role authenticated;
  foreach n in array array[7,28,90] loop
    report := public.get_discovery_metrics(n);
    if report-'rows'-'top' is distinct from jsonb_build_object('days',n,'from',today-(n-1),
      'to',today,'timezone','Asia/Hong_Kong','started',today-120)
      or (select count(*) from jsonb_array_elements(report->'rows') x where x->>'event'='landing')
        <> (case n when 7 then 3 when 28 then 5 else 7 end)
      or (select count(*) from jsonb_array_elements(report->'top') x where x->>'event'='mcp_result') <> 30
      or jsonb_array_length(report->'top') <> 34
      or not (report->'top' @> jsonb_build_array(jsonb_build_object('event','landing','content','q1490',
        'locale','zh-HK','count',case n when 7 then 3 when 28 then 5 else 7 end)))
      or not (report->'rows' @> '[{"event":"mcp_result","count":40},{"event":"mcp_search","count":4}]')
      then raise exception 'incorrect % day report %',n,report; end if;
  end loop;
  reset role;

  -- Starter searches are aggregate-only. Check them after the historical assertions.
  set local role service_role;
  if public.record_discovery_metrics(jsonb_build_array(starter_search)) is distinct from 1
    or public.record_discovery_metrics(jsonb_build_array(starter_mcp)) is distinct from 1
    then raise exception 'starter searches rejected'; end if;
  reset role;
  if (select count(*) from kinnso_internal.discovery_daily where surface='starters') <> 2
    or exists(select from kinnso_internal.discovery_daily where surface='starters' and content<>'')
    then raise exception 'unexpected stored starter dimensions'; end if;
  set local role authenticated;
  foreach n in array array[7,28,90] loop
    report := public.get_discovery_metrics(n);
    if (select count(*) from jsonb_array_elements(report->'rows') x where x->>'surface'='starters') <> 2
      or not (report->'rows' @> jsonb_build_array(
        (starter_search-'content')||jsonb_build_object('day',today,'count',1),
        (starter_mcp-'content')||jsonb_build_object('day',today,'count',1)))
      or exists(select from jsonb_array_elements(report->'rows') x where x ? 'content')
      or exists(select from jsonb_array_elements(report->'top') x where x->>'surface'='starters')
      or jsonb_array_length(report->'top') <> 34
      then raise exception 'incorrect % day starter report %',n,report; end if;
  end loop;
  reset role;
end $test$;
rollback;
