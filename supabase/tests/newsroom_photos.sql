-- Disposable database only. Run after the photo migration alone or with workflow.
\set ON_ERROR_STOP on
begin;
do $test$
declare
  op uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  r text;
  action text;
  rights jsonb := '{"filename":"fixture.jpg","width":2,"height":3,"credit":"Fixture","source":"https://example.test/attribution","license":"CC BY 4.0","confirmed":true}';
  jpeg text := '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAADAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABykX//Z';
  item jsonb;
  ref jsonb;
  pid uuid;
  article jsonb := jsonb_build_object('slug','fixture-'||op,'category','dining','locale','en');
  draft jsonb := '{"title":"Fixture","description":"Test","author":"Fixture","body":"Example","alt":"Red"}';
  bad jsonb;
begin
  if not (select relrowsecurity from pg_class where oid='public.newsroom_photos'::regclass)
    then raise exception 'RLS missing'; end if;
  foreach r in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(r,'public.newsroom_photos','SELECT,INSERT,UPDATE,REFERENCES')
      or has_table_privilege(r,'public.newsroom_photos','DELETE,TRUNCATE,TRIGGER')
      or has_function_privilege(r,'public.newsroom_photo_upload(uuid,uuid,jsonb,text)','EXECUTE') <> (r='service_role')
      or has_function_privilege(r,'public.newsroom_photo_public(uuid)','EXECUTE') <> (r='service_role')
      or has_function_privilege(r,'public.newsroom_photo_ops(text,jsonb)','EXECUTE') <> (r='authenticated')
      then raise exception 'bad grants for %', r; end if;
  end loop;

  insert into auth.users(id,email,email_confirmed_at) values(op,op||'@photos.example.test',now());
  insert into auth.sessions(id,user_id) values(sid,op);
  insert into public.kinnso_ops_members(user_id,display_name,role,status) values(op,'Fixture','analyst','paused');
  insert into kinnso_internal.runtime_flags(flag,enabled) values('newsroom',true)
    on conflict(flag) do update set enabled=true;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',op,'session_id',sid,'role','authenticated')::text,true);
  set local role authenticated;
  begin perform public.newsroom_photo_ops('list','{}'); raise exception 'paused member listed';
  exception when insufficient_privilege then null; end;
  reset role;
  set local role service_role;
  begin perform public.newsroom_photo_upload(op,sid,rights,jpeg); raise exception 'paused member uploaded';
  exception when insufficient_privilege then null; end;
  reset role;
  update public.kinnso_ops_members set status='active' where user_id=op;
  set local role service_role;
  begin perform public.newsroom_photo_upload(op,gen_random_uuid(),rights,jpeg); raise exception 'bad session';
  exception when insufficient_privilege then null; end;
  foreach bad in array array[rights-'confirmed',rights||'{"confirmed":"true"}'::jsonb,
    rights||'{"source":"  "}'::jsonb,rights||'{"license":null}'::jsonb,rights||'{"credit":false}'::jsonb,
    rights||'{"width":2401}'::jsonb,rights||'{"source":"javascript:alert(1)"}'::jsonb] loop
    begin
      perform public.newsroom_photo_upload(op,sid,bad,jpeg);
      raise exception 'invalid rights or dimensions accepted';
    exception when check_violation then null;
      when raise_exception then if sqlerrm <> 'invalid_photo' then raise; end if;
    end;
  end loop;
  begin perform public.newsroom_photo_upload(op,sid,rights,encode(repeat('x',100)::bytea,'base64'));
    raise exception 'non-JPEG accepted'; exception when check_violation then null; end;
  item := public.newsroom_photo_upload(op,sid,rights,jpeg);
  pid := (item->>'id')::uuid;
  ref := jsonb_build_object('id',pid);
  if pid is null or item ?| array['payload','confirmed','actor'] or item->>'source' <> rights->>'source'
    or public.newsroom_photo_public(pid) is not null then raise exception 'unsafe upload projection'; end if;
  reset role;
  -- A valid session and active membership cannot override the database rollout.
  update kinnso_internal.runtime_flags set enabled=false where flag='newsroom';
  set local role authenticated;
  foreach action in array array['list','get','preview','edit','retire'] loop
    begin
      perform public.newsroom_photo_ops(action,case when action='list' then '{}'::jsonb
        when action='edit' then ref||(rights-array['filename','width','height']) else ref end);
      raise exception 'disabled newsroom allowed %', action;
    exception when insufficient_privilege then
      if sqlerrm <> 'forbidden' then raise; end if;
    end;
  end loop;
  reset role;
  set local role service_role;
  begin
    perform public.newsroom_photo_upload(op,sid,rights,jpeg);
    raise exception 'disabled newsroom allowed upload';
  exception when insufficient_privilege then
    if sqlerrm <> 'forbidden' then raise; end if;
  end;
  reset role;
  update kinnso_internal.runtime_flags set enabled=true where flag='newsroom';

  if not exists(select from public.ops_audit_log where entity_id=pid and metadata->'confirmed'='true')
    then raise exception 'missing rights confirmation'; end if;
  begin
    update public.newsroom_photos set payload=decode('ffd8ff','hex')||repeat('x',999996)::bytea||decode('ffd9','hex')
      where id=pid;
    raise exception 'oversized JPEG accepted';
  exception when check_violation then null; end;

  set local role authenticated;
  if public.newsroom_photo_ops('get',ref) is distinct from item
    or public.newsroom_photo_ops('list','{}')->0 is distinct from item
    or public.newsroom_photo_ops('preview',ref) is distinct from to_jsonb(jpeg)
    then raise exception 'private library mismatch'; end if;
  if to_regprocedure('public.newsroom_photo_live(uuid)') is null then
    begin perform public.newsroom_photo_ops('retire',ref); raise exception 'retired without workflow';
    exception when raise_exception then if sqlerrm <> 'photo_visibility_unavailable' then raise; end if; end;
    reset role;
    return;
  end if;

  begin perform public.newsroom_photo_ops('edit',ref||(rights-'confirmed')); raise exception 'no confirmation';
  exception when raise_exception then if sqlerrm <> 'invalid_photo' then raise; end if; end;
  item := public.newsroom_photo_ops('edit',ref||rights||'{"credit":"Changed"}'::jsonb);
  if item->>'credit' is distinct from 'Changed' then raise exception 'edit failed'; end if;
  perform public.newsroom_edit('save',article||jsonb_build_object('revision',0,'imported',false,
    'draft',draft||jsonb_build_object('photoId',pid)));
  perform public.newsroom_edit('review',article||'{"revision":1}'::jsonb);
  reset role;
  if public.newsroom_photo_public(pid) is not null then raise exception 'review exposed'; end if;
  set local role authenticated;
  perform public.newsroom_edit('publish',article||'{"revision":2,"confirm":true}'::jsonb);
  perform public.newsroom_edit('save',article||jsonb_build_object('revision',3,'imported',false,
    'draft',draft||'{"photoId":null}'::jsonb));
  foreach action in array array['retire','edit'] loop
    begin perform public.newsroom_photo_ops(action,ref||rights); raise exception 'live photo changed';
    exception when raise_exception then if sqlerrm <> 'photo_in_use' then raise; end if; end;
  end loop;
  reset role;
  set local role service_role;
  if public.newsroom_photo_public(pid) is distinct from jpeg then raise exception 'live photo missing'; end if;
  reset role;
  set local role authenticated;
  perform public.newsroom_edit('withdraw',article||'{"revision":4,"confirm":true}'::jsonb);
  reset role;
  if public.newsroom_photo_public(pid) is not null then raise exception 'withdrawn photo exposed'; end if;
  set local role authenticated;
  item := public.newsroom_photo_ops('retire',ref);
  if item->'retired' is distinct from 'true'::jsonb or public.newsroom_photo_ops('preview',ref) is not null
    or public.newsroom_photo_ops('list','{}') @> jsonb_build_array(ref)
    or public.newsroom_photo_ops('get',ref) is distinct from item then raise exception 'retirement failed'; end if;
  reset role;
end $test$;
rollback;
