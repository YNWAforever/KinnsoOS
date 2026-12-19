-- Run against a disposable database with the app migrations applied.
\set ON_ERROR_STOP on
begin;

do $test$
declare
  creator uuid := gen_random_uuid();
  place_a uuid := gen_random_uuid();
  place_b uuid := gen_random_uuid();
  ranked uuid[] := array(select gen_random_uuid() from generate_series(1,29));
  one_place jsonb;
  two_places jsonb;
  actual uuid[];
  city uuid := gen_random_uuid();
  other_city uuid := gen_random_uuid();
  legacy_guide uuid := gen_random_uuid();
  versioned_guide uuid := gen_random_uuid();
  draft_guide uuid := gen_random_uuid();
  company uuid := gen_random_uuid();
  merchant_link uuid := gen_random_uuid();
  offer_import uuid := gen_random_uuid();
  publication uuid := gen_random_uuid();
  grant_id uuid := gen_random_uuid();
  thread uuid := gen_random_uuid();
  source_id uuid := gen_random_uuid();
  artifact uuid := gen_random_uuid();
  content_hash text := repeat('a', 64);
  basis text := 'task6-fixture-' || grant_id;
begin
  insert into auth.users(id,email,email_confirmed_at)
    values (creator,'trip-guide-match-'||creator||'@example.test',now());
  insert into public.creators(id,status,handle,display_name,public_profile)
    values (creator,'active','task6-fixture','Fixture Creator','{"languages":["en"]}')
    on conflict(id) do update set status='active',handle=excluded.handle,
      display_name=excluded.display_name,public_profile=excluded.public_profile;
  insert into public.destinations(id,slug,name,match_terms,status,published_at) values
    (city,'task6-fixture-city','Task 6 Fixture City',array['旅程測試'],'published',now()),
    (other_city,'task6-other-city','Other Fixture City',array['旅程測試'],'draft',null);
  insert into public.places(id,destination_id,name,timezone,status) values
    (place_a,city,'First','Asia/Hong_Kong','active'), (place_b,city,'Second','Asia/Hong_Kong','active');
  -- Equal stop counts, but only the older guide covers two distinct Places.
  select jsonb_build_object('days',jsonb_build_array(jsonb_build_object(
    'id',gen_random_uuid(),'title','Day','offset',0,'stops',jsonb_agg(jsonb_build_object(
      'id',gen_random_uuid(),'position',n,'title','Stop','description','','source',null,
      'startMinuteOfDay',null,'durationMinutes',null,'placeId',p) order by n))))
    into two_places from unnest(array[place_a,place_a,place_b]) with ordinality as stops(p,n);
  one_place := jsonb_set(two_places,'{days,0,stops,2,placeId}',to_jsonb(place_a));
  insert into public.guides(id,creator_id,creator_handle,creator_name,slug,title,summary,city,status,published_at)
  values
    (legacy_guide,creator,'task6-fixture','Fixture Creator','task6-legacy','Fixture guide','','旅程測試','published',now()),
    (versioned_guide,creator,'task6-fixture','Fixture Creator','task6-withdrawn','Fixture guide','',' ＴＡＳＫ 6 Fixture City ','published',now()),
    (draft_guide,creator,'task6-fixture','Fixture Creator','task6-draft','Fixture guide','','Task 6 Fixture City','draft',null);
  insert into public.guide_versions(guide_id,version,content,withdrawn_at)
    values (versioned_guide,1,two_places,now());

  -- 26 more recent one-Place guides put the best match beyond a recent page of 25.
  insert into public.guides(id,creator_id,creator_handle,creator_name,slug,title,summary,city,status,published_at)
    select ranked[i],creator,'task6-fixture','Fixture Creator','task6-ranked-'||i,'Guide','','Test City','published',
      now() - case when i=1 then interval '3 days' when i in (2,3) then interval '1 day' else interval '2 days' end
    from generate_series(1,29) i;
  insert into public.guide_versions(guide_id,version,content)
    select ranked[i],1,case when i in (1,2,28,29) then two_places else one_place end
    from generate_series(1,29) i;
  insert into public.guide_versions(guide_id,version,content,published_at,withdrawn_at) values
    (draft_guide,1,two_places,now(),null),
    (ranked[2],2,one_place,now(),null),
    (ranked[28],2,two_places,now(),now()),
    (ranked[29],2,two_places,now()+interval '1 day',null);

  set local role anon;
  select array_agg(id order by ordinality) into actual
    from public.kinnso_trip_guides_by_places(array[place_a,place_b,place_a],3) with ordinality;
  if actual is distinct from array[ranked[1],least(ranked[2],ranked[3]),greatest(ranked[2],ranked[3])]
    or (select matched_place_ids from public.kinnso_trip_guides_by_places(array[place_a,place_b],1))
       is distinct from array[least(place_a,place_b),greatest(place_a,place_b)]
    or (select array_agg(id) from public.kinnso_trip_guides_by_places(array[place_b],25))
       is distinct from array[ranked[1]]
    or (select version from public.kinnso_trip_guides_by_places(array[place_a,place_b],25) where id=ranked[1])
       is distinct from 1
    or (select version from public.kinnso_trip_guides_by_places(array[place_a],25) where id=ranked[2])
       is distinct from 2
    or (select matched_place_ids from public.kinnso_trip_guides_by_places(array[place_a],25) where id=ranked[2])
       is distinct from array[place_a]
    or (select version from public.kinnso_trip_guides_by_places(array[place_a],25) where id=ranked[3])
       is distinct from 1
    or exists(select from public.kinnso_trip_guides_by_places(array[place_b],25) where id=ranked[2])
  then raise exception 'incorrect overlap, ranking, visibility or current version'; end if;
  if exists(select from public.kinnso_trip_guides_by_places(null,1))
    or exists(select from public.kinnso_trip_guides_by_places('{}',1))
    or exists(select from public.kinnso_trip_guides_by_places(array_fill(place_a,array[201]),1))
    or exists(select from unnest(array[null,-1,0,26]) lim
      cross join lateral public.kinnso_trip_guides_by_places(array[place_a],lim))
  then raise exception 'invalid Place list or limit accepted'; end if;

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
  insert into public.guide_versions(guide_id,version,content) values (versioned_guide,2,one_place);

  set local role anon;
  if (select public.destination_id(g) from public.guides g where id=legacy_guide) is not null
    or (select public.trip_match_visible(g) from public.guides g where id=versioned_guide) is distinct from true
    or (select version from public.kinnso_trip_guides_by_places(array[place_a],25) where id=versioned_guide)
       is distinct from 2
    or (select matched_place_ids from public.kinnso_trip_guides_by_places(array[place_a],25) where id=versioned_guide)
       is distinct from array[place_a]
    or exists(select from public.kinnso_trip_guides_by_places(array[place_b],25) where id=versioned_guide)
  then
    raise exception 'ambiguous destination bound or current guide version hidden';
  end if;
  reset role;

  -- Give only the newest version a licensed source. The guide row and previous
  -- version remain public after the grant is revoked.
  insert into public.guide_versions(guide_id,version,content) values (versioned_guide,3,two_places);
  insert into public.merchant_profiles(id,user_id,company_name,contact_email)
    values (company,creator,'Fixture merchant','fixture@example.test');
  insert into public.merchant_links(id,company_id,sme_workspace_id,location_ids,status,proof_digest,
    verified_at,read_refresh_allowed,source_scope_version)
    values (merchant_link,company,'task6-workspace',array['task6-location'],'active',content_hash,now(),true,1);
  insert into public.offer_imports(id,link_id,external_offer_id,source_revision,source_hash,applied_location_id,
    source_scope_version,observed_at,fields)
    values (offer_import,merchant_link,'task6-offer',1,content_hash,'task6-location',1,now(),
      '{"sourceStatus":"confirmed","validUntil":"2099-01-01"}');
  insert into kinnso_internal.discovery_source_checks(import_id,link_version,scope_version,checked_at)
    values (offer_import,1,1,now());
  insert into public.offer_publications(id,company_id,import_id,revision,content_version,content_hash,
    preview_digest,status,published_at)
    values (publication,company,offer_import,1,1,content_hash,content_hash,'published',now());
  insert into public.offer_publication_versions(publication_id,content_version,content_hash,body)
    values (publication,1,content_hash,'{"displayFields":["title"]}');
  insert into kinnso_internal.discovery_rights_approvals(basis_ref,company_id,source_hash,allowed_fields,purposes,expires_at)
    values (basis,company,content_hash,array['title'],array['public_guide'],now()+interval '1 day');
  insert into public.studio_source_grants(id,publication_id,publication_content_version,content_hash,grant_version,
    grantor_company_id,issuer_actor_id,allowed_fields,purpose,expires_at,rights_basis_ref,verification_state)
    values (grant_id,publication,1,content_hash,1,company,creator,array['title'],'public_guide',
      now()+interval '1 day',basis,'approved');
  insert into public.studio_threads(id,owner_actor_id,topic,template_id,title)
    values (thread,creator,'creation','C1','Fixture thread');
  insert into public.studio_sources(id,thread_id,owner_actor_id,title,body,revision,acl_version,content_hash,rights_state)
    values (source_id,thread,creator,'Fixture source','Fixture body',1,1,content_hash,'own');
  -- Simulate a previously licensed source inside this rolled-back fixture.
  alter table kinnso_internal.discovery_source_provenance disable trigger discovery_block_source_ingestion;
  insert into kinnso_internal.discovery_source_provenance
    (source_id,publication_id,content_version,content_hash,import_hash,checked_at,source_scope_version,grant_refs)
    values (source_id,publication,1,content_hash,content_hash,now(),1,
      jsonb_build_array(jsonb_build_object('id',grant_id,'version',1,'purpose','public_guide')));
  alter table kinnso_internal.discovery_source_provenance enable trigger discovery_block_source_ingestion;
  insert into kinnso_internal.discovery_derivative_bindings
    (target_kind,target_id,target_version,field_path,source_id,grant_id,grant_version,publication_id,publication_content_version)
    values ('guide_version',versioned_guide,3,'title',source_id,grant_id,1,publication,1);

  set local role anon;
  if public.kinnso_guide(versioned_guide)->>'version' is distinct from '3'
    or (select public.trip_match_visible(g) from public.guides g where id=versioned_guide) is distinct from true
    or (select version from public.kinnso_trip_guides_by_places(array[place_a,place_b],25) where id=versioned_guide)
       is distinct from 3
    or (select matched_place_ids from public.kinnso_trip_guides_by_places(array[place_a,place_b],25) where id=versioned_guide)
       is distinct from array[least(place_a,place_b),greatest(place_a,place_b)]
    or public.kinnso_guide(legacy_guide)->>'kind' is distinct from 'summary'
    or (select public.trip_match_visible(g) from public.guides g where id=legacy_guide) is distinct from true
  then
    raise exception 'valid licensed version or legacy summary is hidden';
  end if;

  reset role;
  perform kinnso_internal.discovery_revoke_grant(grant_id);

  set local role anon;
  if exists(select from public.kinnso_trip_guides_by_places(array[place_b],25) where id=versioned_guide)
    or not exists(select from public.guide_versions where guide_id=versioned_guide and version=2)
    or exists(select from public.guide_versions where guide_id=versioned_guide and version=3)
  then
    raise exception 'revocation did not isolate the current version';
  end if;
  begin
    perform public.kinnso_guide(versioned_guide);
    raise exception 'public reader accepted the revoked version';
  exception when raise_exception then
    if sqlerrm <> 'guide_not_found' then raise; end if;
  end;
  if (select public.trip_match_visible(g) from public.guides g where id=versioned_guide) is distinct from false then
    raise exception 'match accepted a current guide version with revoked source permissions';
  end if;

  reset role;
  insert into public.studio_artifacts(id,thread_id,owner_actor_id,revision) values (artifact,thread,creator,1);
  insert into public.studio_artifact_versions(artifact_id,revision,body) values (artifact,1,'{}');
  insert into kinnso_internal.studio_guide_bindings
    (guide_id,owner_actor_id,artifact_id,artifact_revision,thread_id,selected_block_ids,source_refs)
    values (legacy_guide,creator,artifact,1,thread,'[]',jsonb_build_array(jsonb_build_object('sourceId',source_id)));

  set local role anon;
  if exists(select from public.guides where id=legacy_guide)
    or public.trip_match_visible(jsonb_populate_record(null::public.guides,jsonb_build_object('id',legacy_guide)))
      is distinct from false
  then
    raise exception 'match accepted a guide with revoked guide-level source permissions';
  end if;
  reset role;
end $test$;

rollback;
