-- Run as migration owner on disposable local PostgreSQL after both newsroom migrations.
-- No fixtures, flag changes or test functions survive.
\set ON_ERROR_STOP on
begin;

create function pg_temp.expect_newsroom_error(act text, args jsonb, expected text)
returns void language plpgsql security invoker as $$
begin
  begin
    perform public.newsroom_edit(act,args);
  exception when others then
    if sqlerrm<>expected then raise; end if;
    return;
  end;
  raise exception 'newsroom_edit(%) accepted input, expected %',act,expected;
end $$;
grant execute on function pg_temp.expect_newsroom_error(text,jsonb,text) to authenticated;

do $permissions$
declare
  r text;
  t regclass;
  fn regprocedure;
  editor constant regprocedure := 'public.newsroom_edit(text,jsonb)';
  reader constant regprocedure := 'public.newsroom_public(jsonb)';
  visible constant regprocedure := 'public.newsroom_photo_live(uuid)';
  op uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  act text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    foreach t in array array['kinnso_internal.newsroom_articles'::regclass,
      'kinnso_internal.newsroom_editions'::regclass,'kinnso_internal.newsroom_versions'::regclass,
      'kinnso_internal.newsroom_releases'::regclass] loop
      if has_any_column_privilege(r,t,'SELECT,INSERT,UPDATE,REFERENCES')
        or has_table_privilege(r,t,'DELETE,TRUNCATE,TRIGGER')
        or exists (select from pg_class where oid=t and relkind='r' and not relrowsecurity)
        or exists (select from pg_policy where polrelid=t)
        then raise exception 'unsafe access to % for %',t,r; end if;
    end loop;
    if has_function_privilege(r,editor,'EXECUTE') is distinct from (r='authenticated')
      or has_function_privilege(r,reader,'EXECUTE') is distinct from (r='service_role')
      or has_function_privilege(r,visible,'EXECUTE') is distinct from (r='service_role')
      then raise exception 'unexpected RPC access for %',r; end if;
    foreach fn in array array['kinnso_internal.newsroom_immutable()'::regprocedure,
      'kinnso_internal.newsroom_guard_retirement()'::regprocedure,
      'kinnso_internal.newsroom_input(text,jsonb)'::regprocedure,
      'kinnso_internal.newsroom_check_draft(jsonb,boolean)'::regprocedure] loop
      if has_function_privilege(r,fn,'EXECUTE') then raise exception 'exposed % to %',fn,r; end if;
    end loop;
  end loop;
  if (select count(*) from pg_proc where oid in (editor,reader,visible)
    and prosecdef and 'search_path=pg_catalog'=any(proconfig))<>3 then raise exception 'unsafe RPC'; end if;
  if not exists (select from kinnso_internal.runtime_flags where flag='newsroom' and not enabled)
    then raise exception 'expected disabled newsroom on clean local DB'; end if;
  if exists (select from kinnso_internal.newsroom_articles)
    then raise exception 'expected empty local newsroom'; end if;

  set local role anon;
  begin perform public.newsroom_edit('get','{}'); raise exception 'anonymous editor';
  exception when insufficient_privilege then null; end;
  begin perform public.newsroom_public('{}'); raise exception 'anonymous public RPC';
  exception when insufficient_privilege then null; end;
  reset role;
  set local role service_role;
  begin perform public.newsroom_edit('get','{}'); raise exception 'service editor';
  exception when insufficient_privilege then null; end;
  begin perform draft from kinnso_internal.newsroom_versions; raise exception 'service read versions';
  exception when insufficient_privilege then null; end;
  reset role;

  insert into auth.users(id,email,email_confirmed_at) values(op,'newsroom-role@example.test',now());
  insert into auth.sessions(id,user_id) values(sid,op);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',op,'session_id',sid)::text,true);
  set local role authenticated;
  begin perform public.newsroom_public('{}'); raise exception 'authenticated public RPC';
  exception when insufficient_privilege then null; end;
  begin perform public.newsroom_photo_sources(gen_random_uuid()); raise exception 'authenticated photo sources RPC';
  exception when insufficient_privilege then null; end;
  begin perform public.newsroom_photo_live(gen_random_uuid()); raise exception 'authenticated visibility RPC';
  exception when insufficient_privilege then null; end;
  begin update kinnso_internal.runtime_flags set enabled=true where flag='newsroom'; raise exception 'client rollout';
  exception when insufficient_privilege then null; end;
  reset role;
  update kinnso_internal.runtime_flags set enabled=true where flag='newsroom';
  set local role authenticated;
  foreach act in array array['list','get','history','languages','photo','save','review','publish','withdraw','restore'] loop
    perform pg_temp.expect_newsroom_error(act,'{}','forbidden');
  end loop;
  reset role;
  insert into public.kinnso_ops_members(user_id,display_name,role,status)
    values(op,'Newsroom permission fixture','analyst','paused');
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('get','{}','forbidden');
  reset role;
  update public.kinnso_ops_members set status='active' where user_id=op;
  update auth.users set banned_until=now()+interval '1 hour' where id=op;
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('save','{}','forbidden');
  reset role;
  update auth.users set banned_until=null,deleted_at=now() where id=op;
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('photo','{}','forbidden');
  reset role;
  update auth.users set deleted_at=null,is_anonymous=true where id=op;
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('history','{}','forbidden');
  reset role;
  update auth.users set is_anonymous=false where id=op;
  update auth.sessions set not_after=now()-interval '1 hour' where id=sid;
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('publish','{}','unauthenticated');
  reset role;
  delete from auth.sessions where id=sid;
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('review','{}','unauthenticated');
  reset role;
end $permissions$;

do $lifecycle$
declare
  op uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  photo uuid := gen_random_uuid();
  photo_key jsonb := jsonb_build_object('id',photo);
  k jsonb := '{"category":"dining","slug":"Newsroom_1-test","locale":"en"}';
  translated jsonb := k || '{"locale":"zh-HK"}';
  page jsonb := '{"locale":"en","offset":0,"limit":10}';
  d jsonb := jsonb_build_object('title','Live title','description','Summary','author','Fixture',
    'body',E'## Heading\n\nPlain text.\n\n### Subtitle\n\nAnother paragraph.','photoId',photo,'alt','A bowl');
  save_args jsonb := k || jsonb_build_object('revision',0,'imported',false,'draft',d);
  newer jsonb := d || '{"title":"Secret working title","body":"Secret body","photoId":null,"alt":""}';
  draft_save jsonb := k || jsonb_build_object('revision',4,'imported',false,'draft',newer);
  result jsonb;
  published jsonb;
  catalog jsonb;
  info jsonb;
  bad jsonb;
  item record;
  i integer;
begin
  insert into auth.users(id,email,email_confirmed_at) values(op,'newsroom-editor@example.test',now());
  insert into auth.sessions(id,user_id) values(sid,op);
  insert into public.kinnso_ops_members(user_id,display_name,role,status)
    values(op,'Newsroom lifecycle fixture','analyst','active');
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',op,'session_id',sid)::text,true);
  insert into public.newsroom_photos(id,filename,credit,source,license,width,height,payload)
    values(photo,'sample.jpg','Fixture','example.test','Fixture rights',100,80,
      decode('ffd8ff'||repeat('00',32)||'ffd9','hex'));
  update kinnso_internal.runtime_flags set enabled=false where flag='newsroom';
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('save',save_args,'forbidden');
  reset role;
  update kinnso_internal.runtime_flags set enabled=true where flag='newsroom';
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('other',k,'invalid_action');
  perform pg_temp.expect_newsroom_error(null,k,'invalid_action');
  perform pg_temp.expect_newsroom_error('get',null,'invalid_input');
  perform pg_temp.expect_newsroom_error('history','[]','invalid_input');
  perform pg_temp.expect_newsroom_error('get',k||'{"actorId":"fake"}','invalid_input');
  perform pg_temp.expect_newsroom_error('get',k||'{"category":"other"}','invalid_category');
  perform pg_temp.expect_newsroom_error('get',k||'{"locale":"zh-hk"}','invalid_locale');
  perform pg_temp.expect_newsroom_error('photo','{"id":"bad"}','invalid_photo');
  perform pg_temp.expect_newsroom_error('list',page,'invalid_query');
  perform pg_temp.expect_newsroom_error('list',page||'{"limit":0,"q":""}','invalid_page');
  perform pg_temp.expect_newsroom_error('list',page||'{"offset":-1,"q":""}','invalid_page');
  foreach bad in array array['null'::jsonb,'123','""','"-bad"','"x/y"','"Taipei-101"',
    '"tips-travel-taiwan-taipei-101-info"','"X-TIPS-TRAVEL-TAIWAN-TAIPEI-101-INFO-y"',to_jsonb(repeat('x',117))] loop
    perform pg_temp.expect_newsroom_error('save',save_args||jsonb_build_object('slug',bad),'invalid_slug');
  end loop;
  foreach bad in array array['null'::jsonb,'-1','1.1','"0"','1000000000000000'] loop
    perform pg_temp.expect_newsroom_error('save',save_args||jsonb_build_object('revision',bad),'invalid_revision');
  end loop;
  perform pg_temp.expect_newsroom_error('save',save_args-'imported','invalid_import');
  perform pg_temp.expect_newsroom_error('save',save_args||'{"imported":true}','invalid_import');
  perform pg_temp.expect_newsroom_error('save',save_args-'draft','invalid_draft');
  perform pg_temp.expect_newsroom_error('save',save_args||'{"revision":1}','article_not_found');
  perform pg_temp.expect_newsroom_error('review',k||'{"revision":1}','article_not_found');
  for item in select * from (values ('title',311),('description',501),('author',257),
      ('body',150001),('alt',301)) as limits(field,n) loop
    perform pg_temp.expect_newsroom_error('save',jsonb_set(save_args,array['draft',item.field],
      to_jsonb(repeat('x',item.n))),'invalid_draft');
  end loop;
  foreach bad in array array[d-'alt',d-'photoId',d||'{"author":null}',d||'{"title":4}',
    d||'{"private":"leak"}',d||'{"title":"a\nb"}',d||'{"alt":"<img>"}',
    d||'{"body":"a\u0001b"}','null'::jsonb] loop
    perform pg_temp.expect_newsroom_error('save',save_args||jsonb_build_object('draft',bad),'invalid_draft');
  end loop;
  perform pg_temp.expect_newsroom_error('save',jsonb_set(save_args,'{draft,photoId}','"bad"'),'invalid_photo');
  perform pg_temp.expect_newsroom_error('save',jsonb_set(save_args,'{draft,photoId}',to_jsonb(gen_random_uuid())),'invalid_photo');
  if public.newsroom_edit('get',k) is not null or public.newsroom_edit('history',k)<>'[]'::jsonb
    or public.newsroom_edit('languages',k)<>'[]'::jsonb then raise exception 'unexpected workspace'; end if;
  info := public.newsroom_edit('photo',photo_key);
  if info is null or info-'updatedAt' is distinct from photo_key||'{"filename":"sample.jpg",
      "credit":"Fixture","source":"example.test","license":"Fixture rights","width":100,"height":80,"retired":false}'
    or info->>'updatedAt' is null then raise exception 'photo metadata'; end if;

  result := public.newsroom_edit('save',jsonb_set(save_args,'{draft,alt}','" "'));
  if result->>'updatedAt' is null or result-'updatedAt' is distinct from
    k||jsonb_build_object('revision',1,'state','draft','live',false,'draft',d||'{"alt":" "}','imported',false)
    then raise exception 'wrong draft'; end if;
  perform pg_temp.expect_newsroom_error('save',save_args,'revision_conflict');
  perform pg_temp.expect_newsroom_error('review',k||'{"revision":1}','invalid_draft');
  perform pg_temp.expect_newsroom_error('publish',k||'{"revision":1,"confirm":true}','invalid_state');
  perform pg_temp.expect_newsroom_error('withdraw',k||'{"revision":1,"confirm":true}','invalid_state');
  begin perform public.newsroom_photo_ops('retire',photo_key); raise exception 'retired draft photo';
  exception when raise_exception then if sqlerrm<>'photo_in_use' then raise; end if; end;
  perform public.newsroom_edit('save',save_args||'{"revision":1}');
  result := public.newsroom_edit('review',k||'{"revision":2}');
  if result->>'state' is distinct from 'review' or result->>'revision' is distinct from '3'
    or result->'live' is distinct from 'false'::jsonb then raise exception 'review auto-published'; end if;
  perform pg_temp.expect_newsroom_error('review',k||'{"revision":3}','invalid_state');
  perform pg_temp.expect_newsroom_error('publish',k||'{"revision":3}','invalid_confirmation');
  perform pg_temp.expect_newsroom_error('publish',k||'{"revision":3,"confirm":"true"}','invalid_confirmation');
  perform pg_temp.expect_newsroom_error('publish',k||'{"revision":3,"confirm":true,"draft":{}}','invalid_input');
  reset role;
  set local role service_role;
  if public.newsroom_public(k) is not null or public.newsroom_photo_live(photo)
    or public.newsroom_photo_public(photo) is not null
    or public.newsroom_public(page) is distinct from '{"items":[],"total":0}'::jsonb
    then raise exception 'review visible'; end if;
  begin perform public.newsroom_public(page||'{"limit":"1"}'); raise exception 'invalid public page';
  exception when raise_exception then if sqlerrm<>'invalid_page' then raise; end if; end;
  reset role;

  -- One active editor can review and explicitly publish. No worker or second actor.
  set local role authenticated;
  result := public.newsroom_edit('publish',k||'{"revision":3,"confirm":true}');
  if result is distinct from public.newsroom_edit('get',k) or result-'updatedAt' is distinct from
    k||jsonb_build_object('revision',4,'state','published','live',true,'draft',d,'imported',false)
    then raise exception 'wrong published edition'; end if;
  reset role;
  set local role service_role;
  published := public.newsroom_public(k);
  catalog := public.newsroom_public(page);
  if published is distinct from jsonb_build_object('withdrawn',false,'draft',d,'imported',false,
      'photo',info,'updatedAt',result->'updatedAt','publishedAt',result->'updatedAt')
    or catalog is distinct from jsonb_build_object('items',jsonb_build_array(
      (result-'draft')||jsonb_build_object('title',d->>'title','publishedAt',result->'updatedAt')),'total',1)
    or public.newsroom_public(translated) is not null
    or public.newsroom_public(k||'{"category":"shopping"}') is not null
    or public.newsroom_public(page||'{"offset":1}') is distinct from '{"total":1,"items":[]}'::jsonb
    or public.newsroom_photo_live(photo) is not true or public.newsroom_photo_public(photo) is null
    or public.newsroom_photo_sources(photo) is distinct from jsonb_build_array(k)
    then raise exception 'wrong service publication'; end if;
  reset role;
  set local role authenticated;
  result := public.newsroom_edit('save',draft_save);
  if result->'draft' is distinct from newer or result->'live' is distinct from 'true'::jsonb
    or result->>'state' is distinct from 'draft' then raise exception 'draft replaced release'; end if;
  perform pg_temp.expect_newsroom_error('save',draft_save,'revision_conflict');
  perform pg_temp.expect_newsroom_error('review',k||'{"revision":4}','revision_conflict');
  perform pg_temp.expect_newsroom_error('publish',k||'{"revision":4,"confirm":true}','revision_conflict');
  perform pg_temp.expect_newsroom_error('withdraw',k||'{"revision":4,"confirm":true}','revision_conflict');
  perform pg_temp.expect_newsroom_error('restore',k||'{"revision":4,"fromRevision":1}','revision_conflict');
  perform pg_temp.expect_newsroom_error('restore',k||'{"revision":5,"fromRevision":6}','invalid_revision');
  perform pg_temp.expect_newsroom_error('restore',k||'{"revision":5}','invalid_revision');
  perform pg_temp.expect_newsroom_error('publish',k||'{"revision":5,"confirm":true}','invalid_state');
  perform pg_temp.expect_newsroom_error('withdraw',k||'{"revision":5,"confirm":false}','invalid_confirmation');
  begin perform public.newsroom_photo_ops('retire',photo_key); raise exception 'retired live-only photo';
  exception when raise_exception then if sqlerrm<>'photo_in_use' then raise; end if; end;
  if public.newsroom_edit('list',page||'{"q":"sEcReT"}') is distinct from
      jsonb_build_object('items',jsonb_build_array((result-array['draft','imported'])
        ||jsonb_build_object('title',newer->>'title')),'total',1)
    or public.newsroom_edit('list',page||'{"q":"%"}') is distinct from '{"items":[],"total":0}'::jsonb
    then raise exception 'private search'; end if;
  result := public.newsroom_edit('restore',k||'{"revision":5,"fromRevision":2}');
  if result->'draft' is distinct from d or result->>'state' is distinct from 'draft'
    or result->>'revision' is distinct from '6' or result->>'live' is distinct from 'true'
    then raise exception 'restore did not copy snapshot'; end if;
  perform public.newsroom_edit('restore',k||'{"revision":6,"fromRevision":5}');
  reset role;

  -- Closing authoring must leave service reads alone.
  update kinnso_internal.runtime_flags set enabled=false where flag='newsroom';
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('get',k,'forbidden');
  perform pg_temp.expect_newsroom_error('withdraw',k||'{"revision":7,"confirm":true}','forbidden');
  reset role;
  set local role service_role;
  if public.newsroom_public(k) is distinct from published or public.newsroom_public(page) is distinct from catalog
    or public.newsroom_photo_live(photo) is not true then raise exception 'release drifted'; end if;
  reset role;
  update kinnso_internal.runtime_flags set enabled=true where flag='newsroom';
  set local role authenticated;
  result := public.newsroom_edit('withdraw',k||'{"revision":7,"confirm":true}');
  if result->'draft' is distinct from newer or result->>'state' is distinct from 'withdrawn'
    or result->>'live' is distinct from 'false' then raise exception 'wrong withdrawal'; end if;
  perform pg_temp.expect_newsroom_error('withdraw',k||'{"revision":8,"confirm":true}','invalid_state');
  perform public.newsroom_edit('save',draft_save||'{"revision":8}');
  reset role;
  set local role service_role;
  if public.newsroom_public(k) is distinct from '{"withdrawn":true}'::jsonb
    or public.newsroom_public(page) is distinct from jsonb_build_object('total',1,'items',jsonb_build_array(
      (result-'draft')||'{"publishedAt":null,"title":""}'))
    or public.newsroom_photo_live(photo) or public.newsroom_photo_public(photo) is not null
    or public.newsroom_photo_sources(photo) is distinct from '[]'::jsonb
    then raise exception 'withdrawal leaked a snapshot'; end if;
  reset role;
  set local role authenticated;
  perform public.newsroom_photo_ops('retire',photo_key);
  if public.newsroom_edit('photo',photo_key) is not null then raise exception 'retired picker result'; end if;
  perform pg_temp.expect_newsroom_error('restore',k||'{"revision":9,"fromRevision":2}','invalid_photo');
  perform pg_temp.expect_newsroom_error('save',save_args||'{"revision":9}','invalid_photo');
  perform public.newsroom_edit('review',k||'{"revision":9}');
  reset role;
  set local role service_role;
  if public.newsroom_public(k) is distinct from '{"withdrawn":true}'::jsonb then raise exception 'review resurrected'; end if;
  reset role;
  set local role authenticated;
  result := public.newsroom_edit('publish',k||'{"revision":10,"confirm":true}');
  reset role;
  set local role service_role;
  if public.newsroom_public(k)->'draft' is distinct from newer
    or public.newsroom_public(k)->'photo' is distinct from 'null'::jsonb
    or public.newsroom_public(k)->'publishedAt' is distinct from published->'publishedAt'
    or public.newsroom_public(k)->'updatedAt' is distinct from result->'updatedAt'
    or public.newsroom_public(page)#>'{items,0,publishedAt}' is distinct from published->'publishedAt'
    then raise exception 'republish lost original date or served old draft'; end if;
  reset role;

  -- Private actor binding and immutability, including restores and rejected requests.
  if (select count(*) from kinnso_internal.newsroom_versions where slug=k->>'slug'
      and locale='en' and actor_id=op)<>11
    or not exists(select from kinnso_internal.newsroom_versions where slug=k->>'slug'
      and locale='en' and revision=6 and restored_from=2 and action='restore' and draft=d)
    then raise exception 'audit mismatch'; end if;
  begin update kinnso_internal.newsroom_versions set draft='{}' where slug=k->>'slug';
    raise exception 'modified history';
  exception when raise_exception then if sqlerrm<>'immutable_version' then raise; end if; end;
  begin delete from kinnso_internal.newsroom_versions where slug=k->>'slug';
    raise exception 'deleted history';
  exception when raise_exception then if sqlerrm<>'immutable_version' then raise; end if; end;
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('save',draft_save||translated||'{"category":"shopping","revision":0}','invalid_category');
  perform pg_temp.expect_newsroom_error('save',draft_save||translated||'{"slug":"newsroom_1-test","revision":0}','invalid_slug');
  perform public.newsroom_edit('save',draft_save||translated||'{"revision":0}');
  if public.newsroom_edit('languages',k) is distinct from '["zh-HK"]'::jsonb
    or public.newsroom_edit('languages',translated) is distinct from '["en"]'::jsonb
    or public.newsroom_edit('languages',k||'{"category":"shopping"}') is distinct from '[]'::jsonb
    or public.newsroom_edit('get',translated)->>'imported' is distinct from 'false'
    then raise exception 'locale linkage'; end if;
  for i in 1..31 loop
    perform public.newsroom_edit('save',draft_save||translated||jsonb_build_object('revision',i));
  end loop;
  result := public.newsroom_edit('history',translated);
  if jsonb_array_length(result)<>30 or result#>>'{29,revision}' is distinct from '3'
    or (result->0)-'updatedAt' is distinct from '{"revision":32,"action":"save","title":"Secret working title"}'::jsonb
    or result#>>'{0,updatedAt}' is null or jsonb_array_length(public.newsroom_edit('history',k))<>11
    then raise exception 'history order, scope or projection'; end if;
  reset role;

  -- Exact lower-case source edition, cross-category collision and revocation
  -- after review and again after publication. A revoked photo loses public bytes.
  k := '{"category":"shopping","slug":"newsroom-source","locale":"zh-HK"}';
  photo := gen_random_uuid();
  insert into public.newsroom_photos(id,filename,credit,source,license,width,height,payload)
    values(photo,'import.jpg','Fixture','example.test','Fixture rights',100,80,
      decode('ffd8ff'||repeat('00',32)||'ffd9','hex'));
  insert into public.editorial_copies(edition,slug,category,source_id,digest,payload,active)
    values('zh-hk',k->>'slug','shopping',4000000000,
      'f50b040fc9c72d4d231d717b3be0c3a03be4103a66dc44b4f5ba2fcc50b91cae',
      decode('1f8b08000000000002ffab562ac92cc94955b25272cbac28292d4a55aa0500f35290f513000000','hex'),true);
  save_args := k||jsonb_build_object('revision',0,'draft',d||jsonb_build_object('photoId',photo),'imported',true);
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('save',save_args||'{"category":"dining","locale":"ja","imported":false}','invalid_category');
  perform pg_temp.expect_newsroom_error('save',save_args||'{"imported":false}','invalid_import');
  perform pg_temp.expect_newsroom_error('save',save_args||'{"slug":"NEWSROOM-source","imported":false}','invalid_slug');
  result := public.newsroom_edit('save',save_args);
  page := '{"locale":"zh-HK","offset":0,"limit":10}';
  if result->'imported' is distinct from 'true'::jsonb or result->'live' is distinct from 'true'::jsonb
    or public.newsroom_edit('get',k) is distinct from result
    or public.newsroom_edit('list',page||'{"q":"newsroom-source"}')#>>'{items,0,live}' is distinct from 'true'
    then raise exception 'active original lost while drafting'; end if;
  result := public.newsroom_edit('review',k||'{"revision":1}');
  if result->'live' is distinct from 'true'::jsonb or public.newsroom_edit('get',k) is distinct from result
    or public.newsroom_edit('list',page||'{"q":"newsroom-source"}')#>>'{items,0,live}' is distinct from 'true'
    then raise exception 'active original lost during review'; end if;
  reset role;
  set local role service_role;
  if public.newsroom_public(k) is not null or public.newsroom_photo_live(photo)
    or public.newsroom_public(page) is distinct from '{"items":[],"total":0}'::jsonb
    then raise exception 'review shadowed original'; end if;
  reset role;
  update public.editorial_copies set active=false where slug=k->>'slug' and edition='zh-hk';
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('publish',k||'{"revision":2,"confirm":true}','invalid_import');
  perform pg_temp.expect_newsroom_error('save',save_args||'{"revision":2,"imported":false}','invalid_import');
  reset role;
  update public.editorial_copies set active=true where slug=k->>'slug' and edition='zh-hk';
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('withdraw',k||'{"revision":2}','invalid_confirmation');
  result := public.newsroom_edit('withdraw',k||'{"revision":2,"confirm":true}');
  if result->>'live' is distinct from 'false' then raise exception 'original still live'; end if;
  perform public.newsroom_edit('save',save_args||'{"revision":3}');
  result := public.newsroom_edit('review',k||'{"revision":4}');
  if result->>'live' is distinct from 'false' or public.newsroom_edit('get',k) is distinct from result
    or public.newsroom_edit('list',page||'{"q":"newsroom-source"}')#>>'{items,0,live}' is distinct from 'false'
    then raise exception 'resurrected original'; end if;
  reset role;
  set local role service_role;
  if public.newsroom_public(k) is distinct from '{"withdrawn":true}'::jsonb
    or public.newsroom_public(page)#>>'{items,0,title}' is distinct from ''
    or public.newsroom_photo_live(photo) then raise exception 'original tombstone missing'; end if;
  reset role;
  set local role authenticated;
  perform public.newsroom_edit('publish',k||'{"revision":5,"confirm":true}');
  reset role;
  set local role service_role;
  if public.newsroom_public(k)->'imported' is distinct from 'true'::jsonb
    or public.newsroom_photo_live(photo) is not true then raise exception 'missing import'; end if;
  reset role;
  update public.editorial_copies set active=false where slug=k->>'slug' and edition='zh-hk';
  set local role service_role;
  if public.newsroom_public(k) is distinct from '{"withdrawn":true}'::jsonb
    or public.newsroom_public(page||'{"locale":"zh-HK"}')#>>'{items,0,state}' is distinct from 'withdrawn'
    or public.newsroom_photo_live(photo) or public.newsroom_photo_public(photo) is not null
    then raise exception 'revoked edition still public'; end if;
  reset role;
  delete from public.editorial_copies where slug=k->>'slug' and edition='zh-hk';
  set local role authenticated;
  perform pg_temp.expect_newsroom_error('restore',k||'{"revision":6,"fromRevision":1}','invalid_import');
  reset role;
end $lifecycle$;

rollback;
