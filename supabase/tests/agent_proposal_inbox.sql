-- psql, empty disposable stack only. All grants, sessions and flags roll back.
\set ON_ERROR_STOP on
begin;
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  sa uuid := gen_random_uuid(); sb uuid := gen_random_uuid();
  d text := repeat('a',64); g text := repeat('b',64); e text := repeat('c',64);
  req uuid := gen_random_uuid(); receipt uuid; connection uuid; expired uuid;
  v_draft jsonb := '{"version":1,"kind":"trip","title":"Walk","city":"Kyoto","summary":"Private","stops":[{"name":"Station","note":"Start","sourceUrl":"https://www.kinnso.ai/en/g/walk"}]}';
  guide jsonb := v_draft || '{"kind":"guide"}';
  bad jsonb; item jsonb; bad_label text; r text; rel text; fn record;
begin
  if exists(select from kinnso_internal.agent_connections)
    or exists(select from kinnso_internal.runtime_flags where flag='agent_delivery' and enabled)
    then raise exception 'expected empty inbox with delivery disabled'; end if;

  foreach r in array array['anon','authenticated','service_role'] loop
    foreach rel in array array['kinnso_internal.agent_connections','kinnso_internal.agent_receipts'] loop
      if has_any_column_privilege(r,rel,'SELECT, INSERT, UPDATE, REFERENCES')
        or has_table_privilege(r,rel,'DELETE, TRUNCATE, TRIGGER')
        or not (select relrowsecurity from pg_class where oid=rel::regclass)
        then raise exception 'bad table security for % on %',r,rel; end if;
    end loop;
    for fn in select p.oid, p.proname, n.nspname from pg_proc p join pg_namespace n on p.pronamespace=n.oid
      where (n.nspname='public' and p.proname like 'kinnso_agent_%'
        and p.proname in ('kinnso_agent_inbox','kinnso_agent_discard','kinnso_agent_revoke',
          'kinnso_agent_authorized','kinnso_agent_issue','kinnso_agent_submit'))
        or (n.nspname='kinnso_internal' and p.proname like 'agent_inbox_%')
    loop
      if has_function_privilege(r,fn.oid,'EXECUTE') is distinct from
        (fn.nspname='public' and case when fn.proname in ('kinnso_agent_inbox','kinnso_agent_revoke','kinnso_agent_discard')
          then r='authenticated' else r='service_role' end)
        then raise exception 'bad execute permission for % on %',r,fn.proname; end if;
    end loop;
  end loop;

  if not kinnso_internal.agent_inbox_source('"https://kinnso-os.vercel.app/ja/articles/destinations/%E4%BA%AC%E9%83%BD"')
    or kinnso_internal.agent_inbox_source('"https://www.kinnso.ai/en/g/%FF"')
    or kinnso_internal.agent_inbox_source('"https://www.kinnso.ai/en/g/%E2%80%AEwalk"')
    then raise exception 'canonical source URL checks failed'; end if;

  -- Same literal and escaped source URLs as the HTTP delivery test.
  v_draft := jsonb_set(v_draft,'{stops}',(v_draft->'stops') || '[
    {"name":"Delhi","note":"Hindi","sourceUrl":"https://www.kinnso.ai/en/g/दिल्ली"},
    {"name":"Delhi","note":"Encoded","sourceUrl":"https://www.kinnso.ai/en/g/%E0%A4%A6%E0%A4%BF%E0%A4%B2%E0%A5%8D%E0%A4%B2%E0%A5%80"},
    {"name":"Bangkok","note":"Thai","sourceUrl":"https://www.kinnso.ai/th/g/กรุงเทพฯ"},
    {"name":"Tokyo","note":"Japanese","sourceUrl":"https://kinnso-os.vercel.app/ja/g/か\u3099く"}
  ]'::jsonb);
  if not kinnso_internal.agent_inbox_valid(v_draft,'trip') then raise exception 'localized proposal rejected'; end if;
  if kinnso_internal.agent_inbox_source('"https://www.kinnso.ai/en/g/\u093fDelhi"')
    or kinnso_internal.agent_inbox_source('"https://www.kinnso.ai/en/g/a%E2%80%8Bb"')
    or kinnso_internal.agent_inbox_source('"https://www.kinnso.ai/en/g/a%2Fb"')
    then raise exception 'unsafe localized slug accepted'; end if;

  insert into auth.users(id,email,email_confirmed_at) values
    (a,'a@agent.example.test',now()),(b,'b@agent.example.test',now());
  insert into auth.sessions(id,user_id) values(sa,a),(sb,b);
  insert into public.creators(id,status,handle,display_name,public_profile)
    values(b,'active','inbox-fixture','Inbox fixture','{"languages":["en"]}')
    on conflict(id) do update set status='active';

  set local role service_role;
  begin perform public.kinnso_agent_issue(a,sa,'Planner','trip',d);
    raise exception 'issued while disabled';
  exception when raise_exception then if sqlerrm <> 'agent_disabled' then raise; end if; end;
  reset role;
  insert into kinnso_internal.runtime_flags(flag,enabled) values('agent_delivery',true)
    on conflict(flag) do update set enabled=true;
  set local role service_role;
  begin perform public.kinnso_agent_issue(a,sb,'Planner','trip',d);
    raise exception 'issued against foreign session';
  exception when raise_exception then if sqlerrm <> 'unauthenticated' then raise; end if; end;
  begin perform public.kinnso_agent_issue(a,sa,'Planner','guide',d);
    raise exception 'traveller received guide grant';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  begin perform public.kinnso_agent_issue(a,sa,E'bad\nlabel','trip',d);
    raise exception 'accepted control in label';
  exception when raise_exception then if sqlerrm <> 'invalid_grant' then raise; end if; end;
  foreach bad_label in array array[U&'Plan\200Bner',U&'\200B',U&'a\00ADb',U&'a\2028b',U&'a\2029b',U&'a\+0E0001b'] loop
    begin perform public.kinnso_agent_issue(a,sa,bad_label,'trip',d);
      raise exception 'accepted invisible grant label';
    exception when raise_exception then if sqlerrm <> 'invalid_grant' then raise; end if; end;
  end loop;
  item := public.kinnso_agent_issue(a,sa,'Planner','trip',d);
  connection := (item->>'id')::uuid;
  if (item->>'expiresAt')::timestamptz not between now()+interval '24 hours' and clock_timestamp()+interval '24 hours'
    then raise exception 'wrong expiry'; end if;
  perform public.kinnso_agent_issue(b,sb,'Author','guide',g);
  expired := (public.kinnso_agent_issue(a,sa,'Second','trip',e)->>'id')::uuid;
  perform public.kinnso_agent_issue(a,sa,'Third','trip',repeat('d',64));
  begin perform public.kinnso_agent_issue(a,sa,'Fourth','trip',repeat('e',64));
    raise exception 'active key limit bypassed';
  exception when raise_exception then if sqlerrm <> 'agent_limit' then raise; end if; end;

  foreach bad in array array[guide, v_draft || '{"publish":true}', v_draft || '{"stops":[]}', v_draft - 'city',
    v_draft || '{"title":null}', v_draft || '{"title":" "}', v_draft || '{"summary":"\u202e"}',
    v_draft || jsonb_build_object('title',repeat('a',121)), v_draft || jsonb_build_object('summary',repeat('a',66000)),
    jsonb_set(v_draft,'{stops,0,note}','123'),jsonb_set(v_draft,'{stops,0,verified}','true'),
    jsonb_set(v_draft,'{stops,0,sourceUrl}','"https://www.kinnso.ai/en/g/%2E%2E"'),
    jsonb_set(v_draft,'{stops,0,sourceUrl}','"https://www.kinnso.ai/en/g/test?token"'),
    jsonb_set(v_draft,'{stops,0,sourceUrl}','"https://www.kinnso.ai.example.test/en/g/test"')] loop
    begin perform public.kinnso_agent_submit(d,req,bad);
      raise exception 'invalid proposal passed validation';
    exception when raise_exception then if sqlerrm <> 'invalid_draft' then raise; end if; end;
  end loop;
  receipt := public.kinnso_agent_submit(d,req,v_draft);
  if receipt is null or public.kinnso_agent_submit(d,req,v_draft) is distinct from receipt
    or public.kinnso_agent_submit(g,req,guide) is not distinct from receipt
    then raise exception 'wrong receipt scope'; end if;
  begin perform public.kinnso_agent_submit(d,req,v_draft || '{"title":"Changed"}');
    raise exception 'changed retry succeeded';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  perform public.kinnso_agent_submit(e,req,v_draft);
  reset role;
  update public.creators set status='suspended' where id=b;
  update kinnso_internal.agent_connections ac set created_at=ac.created_at-interval '25 hours',
    expires_at=ac.expires_at-interval '25 hours' where ac.id=expired;
  set local role service_role;
  if public.kinnso_agent_authorized(g) or public.kinnso_agent_authorized(e)
    then raise exception 'stale grant authorized'; end if;
  begin perform public.kinnso_agent_submit(e,req,v_draft); raise exception 'expired replay';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  begin perform public.kinnso_agent_submit(g,req,guide); raise exception 'suspended creator replay';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','session_id',sb)::text,true);
  set local role authenticated;
  if public.kinnso_agent_inbox(b)::text like '%'||connection::text||'%' then raise exception 'foreign grant listed'; end if;
  begin perform public.kinnso_agent_inbox(a); raise exception 'read another account';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  begin perform public.kinnso_agent_revoke(b,connection); raise exception 'foreign revoke';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  begin perform public.kinnso_agent_discard(b,receipt); raise exception 'foreign discard';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  reset role;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',sa)::text,true);
  set local role authenticated;
  item := public.kinnso_agent_inbox(a);
  if jsonb_array_length(item->'drafts') is distinct from 2 or item::text like '%'||d||'%'
    or not (item->'drafts' @> jsonb_build_array(jsonb_build_object('id',receipt,'connectionId',connection,'draft',v_draft)))
    or not exists(select from jsonb_array_elements(item->'connections') c where c->>'id'=connection::text and c->>'lastUsedAt' is not null)
    then raise exception 'wrong inbox projection'; end if;
  perform public.kinnso_agent_discard(a,receipt);
  reset role;
  set local role service_role;
  if public.kinnso_agent_submit(d,req,v_draft) is distinct from receipt then raise exception 'lost discarded receipt'; end if;
  for i in 1..3 loop perform public.kinnso_agent_submit(d,gen_random_uuid(),v_draft); end loop;
  begin perform public.kinnso_agent_submit(d,gen_random_uuid(),v_draft); raise exception 'owner rate limit bypassed';
  exception when raise_exception then if sqlerrm <> 'agent_limit' then raise; end if; end;
  reset role;
  if exists(select from kinnso_internal.agent_receipts ar where ar.id=receipt and ar.draft is not null)
    then raise exception 'discarded draft resurrected'; end if;
  update kinnso_internal.runtime_flags set enabled=false where flag='agent_delivery';
  set local role service_role;
  if public.kinnso_agent_authorized(d) then raise exception 'authorized while disabled'; end if;
  begin perform public.kinnso_agent_submit(d,req,v_draft); raise exception 'disabled replay';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  reset role;
  set local role authenticated;
  perform public.kinnso_agent_revoke(a,connection);
  item := public.kinnso_agent_inbox(a);
  if (item->>'enabled')::boolean is distinct from false or jsonb_array_length(item->'drafts') is distinct from 4 then raise exception 'offline review failed'; end if;
  perform public.kinnso_agent_discard(a,(item#>>'{drafts,0,id}')::uuid);
  reset role;
  update kinnso_internal.runtime_flags set enabled=true where flag='agent_delivery';
  set local role service_role;
  begin perform public.kinnso_agent_submit(d,req,v_draft); raise exception 'revoked replay';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  reset role;
  -- Fill the pending quota using synthetic old receipts. Discarding one frees one slot.
  insert into kinnso_internal.agent_receipts(owner_id,connection_id,request_id,draft_digest,draft,created_at)
    select a,connection,gen_random_uuid(),sha256(convert_to(v_draft::text,'UTF8')),v_draft,now()-interval '1 hour'
    from generate_series(1,17);
  update kinnso_internal.agent_receipts ar set created_at=now()-interval '1 hour' where ar.owner_id=a;
  set local role service_role;
  begin perform public.kinnso_agent_submit(repeat('d',64),gen_random_uuid(),v_draft);
    raise exception 'pending limit bypassed';
  exception when raise_exception then if sqlerrm <> 'agent_limit' then raise; end if; end;
  reset role;
  set local role authenticated;
  perform public.kinnso_agent_discard(a,(public.kinnso_agent_inbox(a)#>>'{drafts,0,id}')::uuid);
  reset role;
  set local role service_role;
  perform public.kinnso_agent_submit(repeat('d',64),gen_random_uuid(),v_draft);
  reset role;
  delete from auth.sessions where id=sa;
  set local role authenticated;
  begin perform public.kinnso_agent_inbox(a); raise exception 'stale owner session';
  exception when raise_exception then if sqlerrm <> 'unauthenticated' then raise; end if; end;
  reset role;
end $$;
rollback;
