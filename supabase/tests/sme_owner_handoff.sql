-- Disposable database only. No fixture, grant or switch survives this transaction.
\set ON_ERROR_STOP on
begin;
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); successor uuid := gen_random_uuid();
  sa uuid := gen_random_uuid(); sb uuid := gen_random_uuid(); sc uuid := gen_random_uuid();
  m uuid := gen_random_uuid(); n uuid := gen_random_uuid();
  branch uuid := gen_random_uuid(); foreign_branch uuid := gen_random_uuid();
  d text := repeat('a',64); e text := repeat('b',64); g text := repeat('c',64);
  r text; fn record; result jsonb; bad jsonb; receipt uuid; grant_id uuid; company_id uuid;
  today date := (clock_timestamp() at time zone 'Asia/Hong_Kong')::date;
  snap jsonb := '{"businessName":"Tea","market":"hk","locationName":"Central","address":null,
    "district":null,"industry":null,"offer":null}';
  deal jsonb := snap || jsonb_build_object('offer',jsonb_build_object('title','Tea','details',E'A\nB',
    'terms','','priceAmount','0.50','currency','HKD','revision',1,'validFrom',today,'validUntil',today));
begin
  if exists(select from kinnso_internal.sme_handoffs) or not exists(
    select from kinnso_internal.runtime_flags where flag='sme_owner_handoff' and not enabled)
    then raise exception 'expected empty, disabled receiver'; end if;
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(r,'kinnso_internal.sme_handoffs','SELECT,INSERT,UPDATE,REFERENCES')
      or has_table_privilege(r,'kinnso_internal.sme_handoffs','DELETE,TRUNCATE,TRIGGER')
      or not (select relrowsecurity from pg_class where oid='kinnso_internal.sme_handoffs'::regclass)
      then raise exception 'unsafe table grants'; end if;
    for fn in select p.oid,p.proname,nspname from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace
      where (ns.nspname='public' and p.proname in ('kinnso_sme_issue','kinnso_sme_inbox',
        'kinnso_sme_manage','kinnso_sme_preview','kinnso_sme_deliver'))
        or (ns.nspname='kinnso_internal' and p.proname like 'sme_handoff_%')
    loop
      if has_function_privilege(r,fn.oid,'EXECUTE') is distinct from (fn.nspname='public' and
        case when fn.proname in ('kinnso_sme_inbox','kinnso_sme_manage') then r='authenticated' else r='service_role' end)
        then raise exception 'unsafe grant for % on %',r,fn.proname; end if;
    end loop;
  end loop;

  insert into auth.users(id,email,email_confirmed_at) values (a,'a@sme.example.test',now()),
    (b,'b@sme.example.test',now()),(successor,'c@sme.example.test',now());
  insert into auth.sessions(id,user_id) values(sa,a),(sb,b),(sc,successor);
  insert into public.merchant_profiles(id,user_id,company_name,contact_email)
    values(m,a,'Tea One','a@sme.example.test'),(n,b,'Tea Two','b@sme.example.test');
  insert into kinnso_internal.merchant_branches(id,merchant_id,name) values
    (branch,m,'Branch'),(foreign_branch,n,'Other');
  insert into kinnso_internal.merchant_members(merchant_id,user_id,role,branch_ids)
    values(m,b,'marketing',array[branch]);

  set local role service_role;
  begin perform public.kinnso_sme_issue(a,sa,m,branch,d); raise exception 'issued while disabled';
  exception when raise_exception then if sqlerrm<>'sme_disabled' then raise; end if; end;
  reset role;
  update kinnso_internal.runtime_flags set enabled=true where flag='sme_owner_handoff';
  set local role service_role;
  begin perform public.kinnso_sme_issue(a,sb,m,branch,d); raise exception 'foreign session';
  exception when raise_exception then if sqlerrm<>'unauthenticated' then raise; end if; end;
  begin perform public.kinnso_sme_issue(b,sb,m,branch,d); raise exception 'staff issued';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  begin perform public.kinnso_sme_issue(a,sa,m,foreign_branch,d); raise exception 'foreign branch';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  result := public.kinnso_sme_issue(a,sa,m,branch,d);
  grant_id := (result->>'id')::uuid;
  if (result->>'expiresAt')::timestamptz not between now()+interval '15 minutes' and clock_timestamp()+interval '15 minutes'
    or public.kinnso_sme_preview(d) is distinct from jsonb_build_object('recipient','Tea One',
      'branch','Branch','expiresAt',result->'expiresAt') then raise exception 'wrong preview'; end if;
  company_id := (public.kinnso_sme_issue(a,sa,m,null,e)->>'id')::uuid;
  if public.kinnso_sme_preview(e)->'branch' is distinct from 'null'::jsonb then raise exception 'wrong company'; end if;
  perform public.kinnso_sme_issue(a,sa,m,branch,g);
  begin perform public.kinnso_sme_issue(a,sa,m,null,repeat('d',64)); raise exception 'active quota';
  exception when raise_exception then if sqlerrm<>'sme_limit' then raise; end if; end;

  foreach bad in array array[snap-'address',snap||'{"customer":true}',snap||'{"market":null}',
    snap||'{"businessName":"a\u200bb"}',snap||'{"district":" "}',snap||'{"address":123}',
    jsonb_set(deal,'{offer,currency}','"TWD"'),jsonb_set(deal,'{offer,revision}','1.5'),
    jsonb_set(deal,'{offer,priceAmount}','"01"'),jsonb_set(deal,'{offer,terms}','null'),
    jsonb_set(deal,'{offer,validUntil}',to_jsonb(today-1)),jsonb_set(deal,'{offer,validFrom}',to_jsonb(today+1)),
    jsonb_set(deal,'{offer,validUntil}','"2026-02-30"'),jsonb_set(deal,'{offer,token}','"x"')] loop
    begin perform public.kinnso_sme_deliver(d,bad); raise exception 'accepted invalid snapshot';
    exception when raise_exception then if sqlerrm<>'invalid_snapshot' then raise; end if; end;
  end loop;
  receipt := public.kinnso_sme_deliver(d,deal);
  if receipt is null or public.kinnso_sme_deliver(d,deal) is distinct from receipt then raise exception 'bad retry'; end if;
  begin perform public.kinnso_sme_deliver(d,snap); raise exception 'accepted changed retry';
  exception when raise_exception then if sqlerrm<>'idempotency_conflict' then raise; end if; end;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','session_id',sb)::text,true);
  set local role authenticated;
  begin perform public.kinnso_sme_inbox(a,m); raise exception 'spoofed owner';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  begin perform public.kinnso_sme_inbox(b,m); raise exception 'staff read';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  foreach r in array array['discard','revoke','review'] loop
    begin perform public.kinnso_sme_manage(b,n,r,case when r='revoke' then grant_id else receipt end);
      raise exception 'cross-company change';
    exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  end loop;
  reset role;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','session_id',sa)::text,true);
  set local role authenticated;
  perform public.kinnso_sme_manage(a,m,'review',receipt);
  result := public.kinnso_sme_inbox(a,m);
  if result::text like '%'||d||'%' or result#>>'{receipts,0,reviewedAt}' is null
    or result#>'{receipts,0,snapshot}' is distinct from deal or jsonb_array_length(result->'receipts')<>1
    then raise exception 'wrong projection'; end if;
  reset role;
  update auth.users set banned_until=clock_timestamp()+interval '1 hour' where id=a;
  begin perform public.kinnso_sme_preview(g); raise exception 'banned owner preview';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  update auth.users set banned_until=null,is_anonymous=true where id=a;
  begin perform public.kinnso_sme_inbox(a,m); raise exception 'anonymous owner read';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  update auth.users set is_anonymous=false where id=a;
  update auth.sessions set not_after=now()-interval '1 minute' where id=sa;
  begin perform public.kinnso_sme_inbox(a,m); raise exception 'stale owner session';
  exception when raise_exception then if sqlerrm<>'unauthenticated' then raise; end if; end;
  update auth.sessions set not_after=null where id=sa;
  update kinnso_internal.merchant_branches set active=false where id=branch;
  if public.kinnso_sme_inbox(a,m)->'receipts'<>'[]'::jsonb then raise exception 'inactive branch listed'; end if;
  begin perform public.kinnso_sme_manage(a,m,'discard',receipt); raise exception 'inactive branch managed';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  begin perform public.kinnso_sme_preview(g); raise exception 'inactive branch preview';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  update kinnso_internal.merchant_branches set active=true,name='Changed' where id=branch;
  begin perform public.kinnso_sme_deliver(g,snap); raise exception 'renamed branch';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  update kinnso_internal.merchant_branches set name='Branch' where id=branch;
  update kinnso_internal.runtime_flags set enabled=false where flag='sme_owner_handoff';
  begin perform public.kinnso_sme_deliver(d,deal); raise exception 'disabled replay';
  exception when raise_exception then if sqlerrm<>'sme_disabled' then raise; end if; end;
  perform public.kinnso_sme_manage(a,m,'discard',receipt);
  if exists(select from kinnso_internal.sme_handoffs where receipt_id=receipt and snapshot is not null)
    then raise exception 'discard did not erase snapshot'; end if;
  perform public.kinnso_sme_manage(a,m,'revoke',company_id);
  update kinnso_internal.runtime_flags set enabled=true where flag='sme_owner_handoff';
  -- The sending owner rechecks the recipient before an identical lost-response retry.
  if public.kinnso_sme_preview(d)->>'recipient' is distinct from 'Tea One'
    or public.kinnso_sme_deliver(d,deal) is distinct from receipt
    or public.kinnso_sme_inbox(a,m)->'receipts'<>'[]'::jsonb then raise exception 'discard resurrected'; end if;
  begin perform public.kinnso_sme_deliver(e,snap); raise exception 'revoked delivery';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  update kinnso_internal.sme_handoffs set created_at=created_at-interval '16 minutes',
    expires_at=expires_at-interval '16 minutes' where id=grant_id;
  begin perform public.kinnso_sme_deliver(d,deal); raise exception 'expired retry';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  receipt := public.kinnso_sme_deliver(g,snap);
  perform public.kinnso_sme_issue(a,sa,m,null,repeat('e',64));
  update public.merchant_profiles set company_name='Renamed' where id=m;
  begin perform public.kinnso_sme_preview(repeat('e',64)); raise exception 'renamed preview';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  update public.merchant_profiles set user_id=successor where id=m;
  begin perform public.kinnso_sme_inbox(a,m); raise exception 'former owner';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',successor,'role','authenticated','session_id',sc)::text,true);
  result := public.kinnso_sme_inbox(successor,m);
  if result->'codes'<>'[]'::jsonb or result->'receipts'<>'[]'::jsonb then raise exception 'inherited private data'; end if;
  begin perform public.kinnso_sme_manage(successor,m,'review',receipt); raise exception 'inherited write';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  begin perform public.kinnso_sme_deliver(g,snap); raise exception 'owner changed';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  perform public.kinnso_sme_issue(successor,sc,m,null,repeat('f',64));
  receipt:=public.kinnso_sme_deliver(repeat('f',64),snap);
  update kinnso_internal.sme_handoffs set created_at=created_at-interval '31 days',
    expires_at=expires_at-interval '31 days',used_at=used_at-interval '31 days' where receipt_id=receipt;
  update kinnso_internal.runtime_flags set enabled=false where flag='sme_owner_handoff';
  result:=public.kinnso_sme_inbox(successor,m);
  if result->'receipts'<>'[]'::jsonb or exists(select from kinnso_internal.sme_handoffs where receipt_id=receipt)
    then raise exception 'stale history retained'; end if;

  -- Neither the former owner nor a paused company's owner can open the
  -- original inbox. Unrelated bridge use must still age out both histories.
  update kinnso_internal.runtime_flags set enabled=true where flag='sme_owner_handoff';
  perform public.kinnso_sme_issue(successor,sc,m,null,repeat('1',64));
  perform public.kinnso_sme_deliver(repeat('1',64),snap);
  update public.merchant_profiles set status='paused' where id=m;
  update kinnso_internal.sme_handoffs set created_at=created_at-interval '32 days',
    expires_at=expires_at-interval '32 days',used_at=used_at-interval '32 days'
    where code_digest in (g,repeat('1',64),repeat('e',64));
  insert into kinnso_internal.sme_handoffs(owner_id,merchant_id,company_name,profile_version,code_digest,
    created_at,expires_at,receipt_id,used_at,snapshot_digest,snapshot)
    select a,m,'Tea One',now(),encode(sha256(convert_to(i::text,'UTF8')),'hex'),
      now()-interval '31 days',now()-interval '31 days'+interval '15 minutes',
      gen_random_uuid(),now()-interval '31 days',sha256(convert_to(snap::text,'UTF8')),snap
    from generate_series(1,33) as series(i);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','session_id',sb)::text,true);
  update kinnso_internal.runtime_flags set enabled=false where flag='sme_owner_handoff';
  set local role authenticated;
  result:=public.kinnso_sme_inbox(b,n);
  reset role;
  if result->'receipts'<>'[]'::jsonb or result->'codes'<>'[]'::jsonb
    or exists(select from kinnso_internal.sme_handoffs where code_digest in (g,repeat('1',64),repeat('e',64)))
    or (select count(*) from kinnso_internal.sme_handoffs where merchant_id=m and snapshot is not null)<>3
    then raise exception 'unbounded, skipped or visible cross-company cleanup'; end if;
  update kinnso_internal.runtime_flags set enabled=true where flag='sme_owner_handoff';
  perform public.kinnso_sme_issue(b,sb,n,null,repeat('2',64));
  if exists(select from kinnso_internal.sme_handoffs where merchant_id=m and snapshot is not null)
    then raise exception 'expired backlog did not drain on issue'; end if;

  -- A full active inbox blocks both operations. When the branch closes,
  -- each operation must independently recover capacity without resurrecting data.
  insert into kinnso_internal.sme_handoffs(owner_id,merchant_id,branch_id,branch_name,branch_version,
    company_name,profile_version,code_digest,created_at,expires_at,receipt_id,used_at,snapshot_digest,snapshot,reviewed_at)
    select b,n,foreign_branch,'Other','fixture','Tea Two',now(),encode(sha256(convert_to('branch'||i::text,'UTF8')),'hex'),
      now()-interval '3 days',now()-interval '3 days'+interval '15 minutes',
      gen_random_uuid(),now()-interval '3 days',sha256(convert_to(snap::text,'UTF8')),snap,now()
    from generate_series(1,20) as series(i);
  begin perform public.kinnso_sme_issue(b,sb,n,null,repeat('3',64)); raise exception 'full inbox issued';
  exception when raise_exception then if sqlerrm<>'sme_limit' then raise; end if; end;
  begin perform public.kinnso_sme_deliver(repeat('2',64),snap); raise exception 'full inbox delivered';
  exception when raise_exception then if sqlerrm<>'sme_limit' then raise; end if; end;
  update kinnso_internal.merchant_branches set active=false where id=foreign_branch;
  begin
    perform public.kinnso_sme_issue(b,sb,n,null,repeat('3',64));
    if exists(select from kinnso_internal.sme_handoffs where branch_id=foreign_branch and snapshot is not null)
      then raise exception 'issue kept inaccessible content'; end if;
    raise exception 'rollback_issue_probe';
  exception when raise_exception then if sqlerrm<>'rollback_issue_probe' then raise; end if; end;
  receipt:=public.kinnso_sme_deliver(repeat('2',64),snap);
  if exists(select from kinnso_internal.sme_handoffs where branch_id=foreign_branch
      and (snapshot is not null or reviewed_at is not null))
    then raise exception 'delivery kept inaccessible content'; end if;
  update kinnso_internal.merchant_branches set active=true where id=foreign_branch;
  result:=public.kinnso_sme_inbox(b,n);
  if jsonb_array_length(result->'receipts')<>1 or (result#>>'{receipts,0,id}')::uuid is distinct from receipt
    then raise exception 'branch reactivation restored retired references'; end if;

  -- One used receipt, one explicit revocation, and three active codes.
  -- This transaction cannot naturally change xmin across commits, so vary
  -- just one stored branch stamp while keeping both destination names equal.
  company_id:=(public.kinnso_sme_issue(b,sb,n,null,repeat('3',64))->>'id')::uuid;
  perform public.kinnso_sme_manage(b,n,'revoke',company_id);
  grant_id:=(public.kinnso_sme_issue(b,sb,n,foreign_branch,repeat('4',64))->>'id')::uuid;
  perform public.kinnso_sme_issue(b,sb,n,null,repeat('5',64));
  perform public.kinnso_sme_issue(b,sb,n,foreign_branch,repeat('6',64));
  update kinnso_internal.sme_handoffs set branch_version='stale-fixture' where id=grant_id;
  begin perform public.kinnso_sme_preview(repeat('4',64)); raise exception 'stale branch stamp preview';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  result:=public.kinnso_sme_inbox(b,n);
  if result->'branches' is distinct from jsonb_build_array(jsonb_build_object('id',foreign_branch,'name','Other'))
    or jsonb_array_length(result->'codes')<>4
    or exists(select from jsonb_array_elements(result->'codes') c where c->>'id'=grant_id::text
      or c-array['id','branchId','branchName','createdAt','expiresAt','revokedAt','usedAt']<>'{}'::jsonb)
    then raise exception 'stale branch code or private fields listed'; end if;
  perform public.kinnso_sme_issue(b,sb,n,null,repeat('7',64));
  begin perform public.kinnso_sme_issue(b,sb,n,null,repeat('8',64)); raise exception 'active quota bypassed';
  exception when raise_exception then if sqlerrm<>'sme_limit' then raise; end if; end;

  -- An unrelated profile edit bumps updated_at without changing the display
  -- name. Issue before reading the inbox to check quota independently.
  update public.merchant_profiles set contact_name='Edited' where id=n;
  grant_id:=(public.kinnso_sme_issue(b,sb,n,foreign_branch,repeat('8',64))->>'id')::uuid;
  result:=public.kinnso_sme_inbox(b,n);
  if jsonb_array_length(result->'codes')<>3
    or not exists(select from jsonb_array_elements(result->'codes') c where c->>'id'=grant_id::text
      and c->>'usedAt' is null and c->>'revokedAt' is null)
    or not exists(select from jsonb_array_elements(result->'codes') c where c->>'id'=company_id::text
      and c->>'revokedAt' is not null)
    or not exists(select from jsonb_array_elements(result->'codes') c where c->>'usedAt' is not null)
    or (result#>>'{receipts,0,id}')::uuid is distinct from receipt
    then raise exception 'profile change left stale codes or lost private history'; end if;
end $$;
rollback;
