-- Run in a disposable database. Each fixture is rolled back.
\set ON_ERROR_STOP on
\if :{?trip_intent_check}
\else
\set trip_intent_check all
\endif
begin;
select set_config('kinnso.trip_intent_check', :'trip_intent_check', true);

do $test$
declare
  test_case text := current_setting('kinnso.trip_intent_check');
  traveller uuid := gen_random_uuid();
  former_creator uuid := gen_random_uuid();
  tokyo_destination uuid := gen_random_uuid();
  osaka_destination uuid := gen_random_uuid();
  tokyo_place uuid := gen_random_uuid();
  osaka_place uuid := gen_random_uuid();
  temple uuid := gen_random_uuid();
  orphan uuid;
  itinerary jsonb := '{"title":"Fixture itinerary","timezone":"UTC","startDate":null,"days":[{"offset":0,"title":"Day 1","stops":[{"title":"Fixture stop","travellerNote":"","startMinuteOfDay":null,"durationMinutes":null}]}],"pendingPhotos":[]}';
  selection jsonb := jsonb_build_object('id',temple,'qid','Q94000000003');
  payload jsonb;
  imported jsonb;
  request_id uuid := gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (traveller,'trip-intent-r2-'||traveller||'@example.test',now()),
    (former_creator,'trip-intent-r2-'||former_creator||'@example.test',now());
  insert into public.destinations(id,slug,name,status,published_at) values
    (tokyo_destination,'trip-intent-r2-'||tokyo_destination,'Fixture Tokyo','published',now()),
    (osaka_destination,'trip-intent-r2-'||osaka_destination,'Fixture Osaka','published',now());
  insert into public.places(id,name,timezone,provider,provider_place_id,destination_id,created_by_user_id) values
    (tokyo_place,'Fixture Tokyo','UTC','manual','wikidata:Q94000000001',tokyo_destination,former_creator),
    (osaka_place,'Fixture Osaka','UTC','manual','wikidata:Q94000000002',osaka_destination,null),
    (temple,'Fixture Tokyo temple','UTC','manual','wikidata:Q94000000003',null,null);
  -- The two RED modes can run separately against the previous migration.
  if to_regclass('public.kinnso_trip_destination_approvals') is not null then
    insert into public.kinnso_trip_destination_approvals(city_qid,place_id,destination_id) values
      ('Q94000000001',tokyo_place,tokyo_destination),('Q94000000002',osaka_place,osaka_destination);
    insert into public.kinnso_world_place_cities(place_id,place_qid,city_qid)
      values(temple,'Q94000000003','Q94000000001');
  elsif test_case='all' then
    raise exception 'missing trusted approval and association tables';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',former_creator,'role','authenticated')::text,true);
  set local role authenticated;
  orphan := public.upsert_place(p_name=>'Unreviewed mapping',p_timezone=>'UTC',
    p_destination_id=>osaka_destination,p_provider_place_id=>'wikidata:Q94000000004');
  reset role;
  delete from auth.users where id=former_creator;
  if not exists(select from public.places p where p.id=orphan and p.created_by_user_id is null) then
    raise exception 'fixture did not exercise the ownership FK';
  end if;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',traveller,'role','authenticated')::text,true);
  set local role authenticated;
  if test_case in ('all','mismatch') then
    begin
      payload := itinerary || jsonb_build_object('destinationSelection',jsonb_build_object('cityId','Q94000000002','place',selection));
      perform public.import_local_trip(gen_random_uuid(),'local:fixture:mismatched',payload);
      raise exception 'direct RPC accepted a reviewed place under the wrong city';
    exception when raise_exception then
      if sqlerrm <> 'invalid_import' then raise; end if;
    end;
  end if;
  if test_case in ('all','orphan') then
    payload := itinerary || jsonb_build_object('destinationSelection',jsonb_build_object('cityId','Q94000000004'));
    imported := public.import_local_trip(gen_random_uuid(),'local:fixture:orphan',payload);
    if (imported->'destinationId') is distinct from 'null'::jsonb then
      raise exception 'creator deletion promoted an unreviewed mapping';
    end if;
  end if;

  if test_case='all' then
    if has_any_column_privilege(current_user,'public.kinnso_trip_destination_approvals','INSERT,UPDATE')
       or has_table_privilege(current_user,'public.kinnso_trip_destination_approvals','DELETE')
       or has_any_column_privilege(current_user,'public.kinnso_world_place_cities','INSERT,UPDATE')
       or has_table_privilege(current_user,'public.kinnso_world_place_cities','DELETE') then
      raise exception 'authenticated clients can change approval or membership';
    end if;
    payload := itinerary || jsonb_build_object('destinationSelection',jsonb_build_object('cityId','Q94000000001','place',selection));
    imported := public.import_local_trip(request_id,'local:fixture:matched',payload);
    if imported->>'destinationId' is distinct from tokyo_destination::text then
      raise exception 'matched reviewed import lost its destination';
    end if;
    if public.import_local_trip(gen_random_uuid(),'local:fixture:no-membership',
      itinerary||jsonb_build_object('destinationSelection',jsonb_build_object('cityId','Q94000000001',
        'place',jsonb_build_object('id',orphan,'qid','Q94000000004'))))->'destinationId'
        is distinct from 'null'::jsonb then
      raise exception 'place without reviewed membership received a destination';
    end if;
    reset role;
    update public.places set status='hidden' where id=temple;
    set local role authenticated;
    if public.import_local_trip(request_id,'local:fixture:matched',payload) is distinct from imported then
      raise exception 'withdrawal invalidated the original receipt';
    end if;
    if public.import_local_trip(gen_random_uuid(),'local:fixture:withdrawn',payload)->'destinationId'
        is distinct from 'null'::jsonb then
      raise exception 'withdrawn place received a destination';
    end if;
    reset role;
    set local role anon;
    if (select destination_id from public.kinnso_trip_destination_approvals where city_qid='Q94000000001')
        is distinct from tokyo_destination
      or exists(select destination_id from public.kinnso_trip_destination_approvals where city_qid='Q94000000004') then
      raise exception 'public destination lookup exposed an unapproved mapping or lost an approval';
    end if;
    reset role;
    update public.places set destination_id=osaka_destination where id=tokyo_place;
    set local role anon;
    if exists(select destination_id from public.kinnso_trip_destination_approvals where city_qid='Q94000000001') then
      raise exception 'changing the underlying mapping reused the old approval';
    end if;
  end if;
  reset role;
end $test$;
rollback;
