-- Run against a disposable database with the app migrations applied.
\set ON_ERROR_STOP on
begin;

do $test$
declare
  creator uuid := gen_random_uuid();
  city uuid := gen_random_uuid();
  other_city uuid := gen_random_uuid();
  legacy_guide uuid := gen_random_uuid();
  versioned_guide uuid := gen_random_uuid();
  draft_guide uuid := gen_random_uuid();
begin
  insert into auth.users(id,email,email_confirmed_at)
    values (creator,'trip-guide-match-'||creator||'@example.test',now());
  insert into public.destinations(id,slug,name,match_terms,status,published_at) values
    (city,'task6-fixture-city','Task 6 Fixture City',array['旅程測試'],'published',now()),
    (other_city,'task6-other-city','Other Fixture City',array['旅程測試'],'draft',null);
  insert into public.guides(id,creator_id,creator_handle,creator_name,slug,title,summary,city,status,published_at)
  values
    (legacy_guide,creator,'task6-fixture','Fixture Creator','task6-legacy','Fixture guide','','旅程測試','published',now()),
    (versioned_guide,creator,'task6-fixture','Fixture Creator','task6-withdrawn','Fixture guide','',' ＴＡＳＫ 6 Fixture City ','published',now()),
    (draft_guide,creator,'task6-fixture','Fixture Creator','task6-draft','Fixture guide','','Task 6 Fixture City','draft',null);
  insert into public.guide_versions(guide_id,version,content,withdrawn_at)
    values (versioned_guide,1,'{}',now());

  set local role anon;
  if (select public.destination_id(g) from public.guides g where id=legacy_guide) is distinct from city
    or (select public.destination_id(g) from public.guides g where id=versioned_guide) is distinct from city
    or (select public.trip_match_city(g) from public.guides g where id=versioned_guide) is distinct from 'task 6 fixture city'
    or (select public.trip_match_visible(g) from public.guides g where id=legacy_guide) is distinct from true
    or (select public.trip_match_visible(g) from public.guides g where id=versioned_guide) is distinct from false
    or public.trip_match_visible(jsonb_populate_record(null::public.guides,jsonb_build_object('id',draft_guide))) is distinct from false
  then
    raise exception 'invalid anonymous destination, city or withdrawal projection';
  end if;

  reset role;
  update public.destinations set status='published',published_at=now() where id=other_city;
  insert into public.guide_versions(guide_id,version,content) values (versioned_guide,2,'{}');

  set local role anon;
  if (select public.destination_id(g) from public.guides g where id=legacy_guide) is not null
    or (select public.trip_match_visible(g) from public.guides g where id=versioned_guide) is distinct from true
  then
    raise exception 'ambiguous destination bound or current guide version hidden';
  end if;
  reset role;
end $test$;

rollback;
