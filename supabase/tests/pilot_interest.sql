\set ON_ERROR_STOP on
begin;

create function pg_temp.require_result(passed boolean, scenario text)
returns void language plpgsql as $$
begin
  if passed is not true then raise exception 'Failed %', scenario; end if;
end $$;

create function pg_temp.call_as(actor uuid, statement text, expected_error text default null)
returns jsonb language plpgsql as $$
declare
  response jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
  begin
    set local role authenticated;
    execute statement into response;
    reset role;
  exception when raise_exception or insufficient_privilege then
    if sqlerrm = expected_error then return null; end if;
    raise;
  end;
  if expected_error is not null then raise exception 'Expected %', expected_error; end if;
  return response;
end $$;

do $$
declare
  first_user uuid := gen_random_uuid();
  second_user uuid := gen_random_uuid();
  preview_user uuid := gen_random_uuid();
  stale_user uuid := gen_random_uuid();
  withdrawn_user uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  digest text := repeat('a', 64);
  renewed_digest text := repeat('b', 64);
  get_own text := 'select public.get_kinnso_pilot_interest()';
  apply_call text := 'select public.apply_kinnso_pilot_interest';
  roster text := format('select public.get_kinnso_ops_pilot_interest(%L,%L)', 'current', renewed_digest);
  initial_join text := format('%s(''join'',0,''en'',''previous'',%L)', apply_call, digest);
  response jsonb;
  tombstone jsonb;
begin
  perform pg_temp.require_result(
    not exists (
      select 1 from unnest(array['anon','authenticated']) as roles(role_name)
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as privileges(privilege)
      where has_table_privilege(role_name, 'kinnso_internal.pilot_interest', privilege)
    ), 'private table ACL');

  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  select id, id || '@example.invalid', now(), '{}', '{}'
  from unnest(array[first_user,second_user,preview_user,stale_user,withdrawn_user,operator_id]) as ids(id);
  insert into public.kinnso_ops_members(id, user_id, display_name, role)
  values (operator_id, operator_id, 'Fixture operator', 'admin');

  perform pg_temp.require_result(pg_temp.call_as(first_user, get_own) @> '{"status":"none","revision":0}', 'empty status');
  perform pg_temp.require_result(pg_temp.call_as(first_user, initial_join) @>
    jsonb_build_object('status','interested','revision',1,'chosenLanguage','en','noticeVersion','previous','noticeDigest',digest), 'first join');
  perform pg_temp.call_as(first_user, initial_join, 'revision_conflict');
  perform pg_temp.call_as(first_user, format('%s(''updateLanguage'',0,''zh-HK'',''previous'',%L)', apply_call, digest), 'revision_conflict');
  perform pg_temp.call_as(first_user, format('%s(''updateLanguage'',1,''zh-HK'',''current'',%L)', apply_call, renewed_digest), 'notice_changed');
  perform pg_temp.require_result(pg_temp.call_as(first_user,
    format('%s(''updateLanguage'',1,''zh-HK'',''previous'',%L)', apply_call, digest)) @>
    '{"revision":2,"chosenLanguage":"zh-HK","noticeVersion":"previous"}', 'language update');
  perform pg_temp.require_result(pg_temp.call_as(first_user,
    format('%s(''join'',2,''zh-HK'',''current'',%L)', apply_call, renewed_digest)) @>
    jsonb_build_object('revision',3,'noticeVersion','current','noticeDigest',renewed_digest), 'explicit renewal');

  tombstone := pg_temp.call_as(first_user, apply_call || '(''withdraw'',3)');
  perform pg_temp.require_result(tombstone @>
    '{"status":"withdrawn","revision":4,"chosenLanguage":null,"noticeVersion":null,"noticeDigest":null}', 'minimal tombstone');
  perform pg_temp.call_as(first_user,
    format('%s(''join'',3,''en'',''current'',%L)', apply_call, renewed_digest), 'revision_conflict');
  perform pg_temp.require_result(pg_temp.call_as(first_user, get_own) = tombstone, 'delayed join leaves tombstone intact');
  perform pg_temp.require_result(pg_temp.call_as(first_user, apply_call || '(''withdraw'',4)') = tombstone, 'idempotent withdrawal');
  perform pg_temp.require_result(pg_temp.call_as(first_user,
    format('%s(''join'',4,''zh-HK'',''current'',%L)', apply_call, renewed_digest)) @>
    '{"status":"interested","revision":5}', 'deliberate rejoin');

  perform pg_temp.require_result(pg_temp.call_as(second_user, get_own) @> '{"status":"none","revision":0}', 'account isolation');
  perform pg_temp.call_as(second_user, initial_join);
  perform pg_temp.require_result(pg_temp.call_as(first_user, get_own) @> '{"revision":5,"chosenLanguage":"zh-HK"}', 'other account mutation is isolated');
  perform pg_temp.call_as(preview_user, format('%s(''join'',0,''en'',''preview-qa'',%L)', apply_call, renewed_digest));
  perform pg_temp.call_as(stale_user, format('%s(''join'',0,''en'',''current'',%L)', apply_call, digest));
  perform pg_temp.call_as(withdrawn_user, format('%s(''join'',0,''en'',''current'',%L)', apply_call, renewed_digest));
  perform pg_temp.call_as(withdrawn_user, apply_call || '(''withdraw'',1)');

  perform pg_temp.call_as(second_user, roster, 'forbidden');
  response := pg_temp.call_as(operator_id, roster);
  perform pg_temp.require_result(response @> jsonb_build_object(
    'total', 1, 'nextOffset', null::integer, 'rows', jsonb_build_array(jsonb_build_object('userId', first_user))
  ) and jsonb_array_length(response->'rows') = 1, 'only current production interest appears');
  update public.kinnso_ops_members set status = 'suspended' where user_id = operator_id;
  perform pg_temp.call_as(operator_id, roster, 'forbidden');

  delete from auth.users where id = first_user;
  perform pg_temp.require_result(not exists (
    select 1 from kinnso_internal.pilot_interest where user_id = first_user
  ), 'account deletion cascades');
end $$;

rollback;
