\set ON_ERROR_STOP on
begin;

alter table kinnso_internal.agent_guide_imports add constraint reject_fixture_import
  check (proposal->>'title' <> 'Reject import') not valid;

do $test$
declare
  owner_id_fixture uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  owner_session uuid := gen_random_uuid();
  other_session uuid := gen_random_uuid();
  guide uuid := gen_random_uuid();
  localized_guide uuid := gen_random_uuid();
  ordinary uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  failed uuid := gen_random_uuid();
  retained uuid := gen_random_uuid();
  request_key uuid := gen_random_uuid();
  failed_key uuid := gen_random_uuid();
  tokyo_place uuid := '005bf5f4-35a4-5a6a-b206-039042ceec2c';
  paris_place uuid := '2d1b3c25-5788-59b3-acdb-04e9e4803799';
  unknown_place uuid := gen_random_uuid();
  proposal jsonb := '{"version":1,"kind":"guide","title":"Walk","city":"Tokyo","summary":"Private overview",
    "stops":[{"name":"Tower","note":"Private note","sourceUrl":"https://www.kinnso.ai/en/places/tokyo-tower"},
      {"name":"Second stop","note":"Second private note"}]}';
  links jsonb := jsonb_build_array(
    jsonb_build_object('stopIndex',0,'placeId',tokyo_place),
    jsonb_build_object('stopIndex',1,'placeId',paris_place));
  choices jsonb := jsonb_build_array(
    jsonb_build_object('stopIndex',0,'placeId',tokyo_place,
      'title','Tokyo Tower','city','Tokyo','cityId','Q1490','country','Japan'),
    jsonb_build_object('stopIndex',1,'placeId',paris_place,
      'title','Eiffel Tower','city','Paris','cityId','Q90','country','France'));
  localized_choices jsonb := jsonb_build_array(
    jsonb_build_object('stopIndex',0,'placeId',tokyo_place,
      'title','東京鐵塔','city','東京','cityId','Q1490','country','日本'),
    jsonb_build_object('stopIndex',1,'placeId',paris_place,
      'title','艾菲爾鐵塔','city','巴黎','cityId','Q90','country','法國'));
  unknown_choices jsonb;
  swapped_choices jsonb;
  unlinked_choices jsonb := '[]';
  bad_choice jsonb;
  payload jsonb := jsonb_build_object(
    'title','Walk','city','Tokyo','summary','Private overview',
    'content',jsonb_build_object('days',jsonb_build_array(jsonb_build_object('offset',0,'title','','stops',jsonb_build_array(
      jsonb_build_object('title','Tower','description','Private note','placeId',tokyo_place,
        'startMinuteOfDay',null,'durationMinutes',null),
      jsonb_build_object('title','Second stop','description','Second private note','placeId',paris_place,
        'startMinuteOfDay',null,'durationMinutes',null)
    )))));
  edited_payload jsonb := jsonb_build_object(
    'title','Kyoto harbour stroll','city','Kyoto','summary','Public river directions',
    'content',jsonb_build_object('days',jsonb_build_array(jsonb_build_object('offset',0,'title','Waterfront','stops',jsonb_build_array(
      jsonb_build_object('title','Bridge crossing','description','Meet by the north gate at ten','placeId',null,
        'startMinuteOfDay',null,'durationMinutes',null)
    )))));
  unlinked_payload jsonb;
  receipt jsonb;
  original jsonb;
  visible jsonb;
  api_role text;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(api_role,'kinnso_internal.agent_guide_imports','SELECT,INSERT,UPDATE,REFERENCES')
      or has_table_privilege(api_role,'kinnso_internal.agent_guide_imports','DELETE,TRUNCATE,TRIGGER')
      or has_any_column_privilege(api_role,'kinnso_internal.world_place_titles','SELECT,INSERT,UPDATE,REFERENCES')
      or has_table_privilege(api_role,'kinnso_internal.world_place_titles','DELETE,TRUNCATE,TRIGGER')
      or has_any_column_privilege(api_role,'kinnso_internal.world_city_displays','SELECT,INSERT,UPDATE,REFERENCES')
      or has_table_privilege(api_role,'kinnso_internal.world_city_displays','DELETE,TRUNCATE,TRIGGER')
      or has_function_privilege(api_role,'public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb)','EXECUTE')
        is distinct from (api_role='authenticated')
      or has_function_privilege(api_role,'public.get_kinnso_agent_guide_import(uuid)','EXECUTE')
        is distinct from (api_role='authenticated')
      or has_function_privilege(api_role,'public.resolve_kinnso_agent_guide_proposal_receipt(uuid,uuid,jsonb,jsonb)','EXECUTE')
        is distinct from (api_role='authenticated')
      or has_function_privilege(api_role,'kinnso_internal.agent_guide_proposal_receipt(uuid,uuid,uuid,jsonb,jsonb)','EXECUTE')
      or has_function_privilege(api_role,'kinnso_internal.agent_guide_proposal_links(jsonb)','EXECUTE')
      or has_function_privilege(api_role,'kinnso_internal.agent_guide_proposal_payload(jsonb,jsonb)','EXECUTE')
      then raise exception 'incorrect proposal grants for %',api_role; end if;
  end loop;

  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id_fixture,'owner-'||owner_id_fixture||'@example.test',now()),
    (other_id,'other-'||other_id||'@example.test',now());
  insert into auth.sessions(id,user_id) values(owner_session,owner_id_fixture),(other_session,other_id);
  insert into public.creators(id,status,handle,display_name,public_profile) values
    (owner_id_fixture,'active','proposal-owner','Proposal Owner','{"languages":["en"]}')
    on conflict(id) do update set status='active',handle=excluded.handle,display_name=excluded.display_name;

  -- Trusted catalogue rows mirror the reviewed world inventory, not the request.
  insert into public.places(id,name,country_code,lat,lng,timezone,provider,provider_place_id,status) values
    (tokyo_place,'Tokyo Tower','JP',35.658611,139.745556,'Asia/Tokyo','manual','wikidata:Q183536','active'),
    (paris_place,'Eiffel Tower','FR',48.8584,2.2945,'Europe/Paris','manual','wikidata:Q243','active'),
    (unknown_place,'Tokyo Tower','JP',35.658611,139.745556,'Asia/Tokyo','manual','wikidata:Q99000123456','active')
    on conflict(id) do nothing;
  insert into public.kinnso_world_place_cities(place_id,place_qid,city_qid) values
    (tokyo_place,'Q183536','Q1490'),(paris_place,'Q243','Q90')
    on conflict(place_id) do nothing;
  insert into kinnso_internal.world_place_titles(place_id,locale,title) values
    (tokyo_place,'en','Tokyo Tower'),(paris_place,'en','Eiffel Tower'),
    (tokyo_place,'zh-HK','東京鐵塔'),(paris_place,'zh-HK','艾菲爾鐵塔')
    on conflict(place_id,locale) do nothing;
  insert into kinnso_internal.world_city_displays(city_qid,locale,city,country_code,country) values
    ('Q1490','en','Tokyo','JP','Japan'),('Q90','en','Paris','FR','France'),
    ('Q1490','zh-HK','東京','JP','日本'),('Q90','zh-HK','巴黎','FR','法國')
    on conflict(city_qid,locale) do nothing;
  insert into public.guides(id,creator_id,creator_handle,creator_name,slug,title,summary,city,status)
    values(legacy,owner_id_fixture,'proposal-owner','Proposal Owner','guide-'||legacy,'Existing','','Tokyo','draft');

  perform set_config('request.jwt.claims',jsonb_build_object('sub',other_id,'role','authenticated','session_id',other_session)::text,true);
  set local role authenticated;
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,choices);
    raise exception 'non-creator created a guide';
  exception when raise_exception then if sqlerrm <> 'creator_required' then raise; end if; end;
  begin
    perform public.get_kinnso_agent_guide_import(guide);
    raise exception 'non-creator passed the private read gate';
  exception when raise_exception then if sqlerrm <> 'creator_required' then raise; end if; end;
  begin
    perform public.resolve_kinnso_agent_guide_proposal_receipt(guide,request_key,proposal,links);
    raise exception 'non-creator passed the receipt gate';
  exception when raise_exception then if sqlerrm <> 'creator_required' then raise; end if; end;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id_fixture,'role','authenticated','session_id',owner_session)::text,true);
  set local role authenticated;
  if public.resolve_kinnso_agent_guide_proposal_receipt(guide,request_key,proposal,links) is not null
    then raise exception 'unknown request resolved a receipt'; end if;
  begin
    perform public.create_kinnso_agent_guide_draft(legacy,gen_random_uuid(),payload,proposal,choices);
    raise exception 'existing guide with revision zero was overwritten';
  exception when raise_exception then if sqlerrm <> 'revision_conflict' then raise; end if; end;
  begin
    perform public.create_kinnso_agent_guide_draft(failed,failed_key,payload,proposal,'[]');
    raise exception 'unreviewed Place in the editable payload was accepted';
  exception when raise_exception then if sqlerrm <> 'invalid_proposal' then raise; end if; end;

  unknown_choices := jsonb_set(choices,'{0,placeId}',to_jsonb(unknown_place));
  begin
    perform public.create_kinnso_agent_guide_draft(failed,failed_key,payload,proposal,unknown_choices);
    raise exception 'unknown active Place accepted';
  exception when raise_exception then if sqlerrm <> 'invalid_proposal_association' then raise; end if; end;
  foreach bad_choice in array array[
    jsonb_set(choices,'{0,title}','"Invented Tower"'),
    jsonb_set(choices,'{0,city}','"Osaka"'),
    jsonb_set(choices,'{0,cityId}','"Q90"'),
    jsonb_set(choices,'{0,country}','"France"'),
    jsonb_set(choices,'{0,title}','"東京鐵塔"')
  ] loop
    begin
      perform public.create_kinnso_agent_guide_draft(failed,failed_key,payload,proposal,bad_choice);
      raise exception 'mismatched Place snapshot accepted';
    exception when raise_exception then if sqlerrm <> 'invalid_proposal_association' then raise; end if; end;
  end loop;
  begin
    perform public.create_kinnso_agent_guide_draft(failed,failed_key,
      payload || '{"title":"Reject import"}',proposal || '{"title":"Reject import"}',choices);
    raise exception 'fixture should have rejected the import';
  exception when check_violation then
    if position('reject_fixture_import' in sqlerrm)=0 then raise; end if;
  end;
  reset role;
  if exists(select from public.guides where id=failed)
    or exists(select from kinnso_internal.creator_requests where request_id=failed_key)
    or exists(select from kinnso_internal.guide_drafts where guide_id in (failed,legacy))
    then raise exception 'failed import left a guide, draft or receipt'; end if;

  update public.places set status='hidden' where id=tokyo_place;
  set local role authenticated;
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,choices);
    raise exception 'inactive Place accepted';
  exception when raise_exception then if sqlerrm <> 'invalid_proposal_association' then raise; end if; end;
  reset role;
  update public.places set status='active' where id=tokyo_place;
  set local role authenticated;
  receipt := public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,choices);
  original := public.get_kinnso_agent_guide_import(guide);
  if receipt->>'id' is distinct from guide::text or receipt->>'status' is distinct from 'draft'
    or receipt->'revision' is distinct from '1'::jsonb or receipt->'payload' is distinct from payload
    or original->>'guideId' is distinct from guide::text or original->>'ownerId' is distinct from owner_id_fixture::text
    or original->>'origin' is distinct from 'assistant-proposal'
    or original->'proposal' is distinct from proposal or original->'associations' is distinct from choices
    then raise exception 'draft or private snapshot mismatch'; end if;
  if public.resolve_kinnso_agent_guide_proposal_receipt(guide,request_key,proposal,links) is distinct from receipt
    then raise exception 'receipt lookup did not return the original result'; end if;
  if public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,choices) is distinct from receipt
    then raise exception 'exact retry changed the result'; end if;
  if public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,localized_choices) is distinct from receipt
    then raise exception 'changed-label retry did not return the original receipt'; end if;
  if public.get_kinnso_agent_guide_import(guide)->'associations' is distinct from choices
    then raise exception 'changed-label retry replaced the stored snapshot'; end if;
  perform public.create_kinnso_agent_guide_draft(localized_guide,gen_random_uuid(),payload,proposal,localized_choices);
  if public.get_kinnso_agent_guide_import(localized_guide)->'associations' is distinct from localized_choices
    then raise exception 'trusted localized labels were not accepted'; end if;
  perform public.discard_kinnso_guide_draft(localized_guide,1,gen_random_uuid());
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload || '{"title":"Changed"}',proposal,choices);
    raise exception 'changed payload replayed';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal #- '{stops,0,sourceUrl}',choices);
    raise exception 'changed proposal replayed';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  swapped_choices := jsonb_build_array(
    jsonb_set(choices->1,'{stopIndex}','0'),jsonb_set(choices->0,'{stopIndex}','1'));
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,swapped_choices);
    raise exception 'swapped stop associations replayed';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  begin
    perform public.resolve_kinnso_agent_guide_proposal_receipt(guide,request_key,proposal,
      jsonb_build_array(links->0,jsonb_set(links->1,'{placeId}',to_jsonb(tokyo_place))));
    raise exception 'changed Place links resolved a receipt';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  begin
    perform public.create_kinnso_agent_guide_draft(ordinary,request_key,payload,proposal,choices);
    raise exception 'retry created a different guide';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  perform public.save_kinnso_guide_draft(ordinary,0,gen_random_uuid(),payload);
  if public.get_kinnso_agent_guide_import(ordinary) is not null then raise exception 'ordinary save created an import'; end if;
  reset role;
  if (select count(*) from kinnso_internal.agent_guide_imports where owner_id=owner_id_fixture) <> 1
    or not exists(select from kinnso_internal.agent_guide_imports where guide_id=guide
      and proposal_digest=kinnso_internal.request_digest((original->'proposal')::text) and received_at is not null)
    or not exists(select from kinnso_internal.guide_drafts where guide_id=guide and revision=1)
    then raise exception 'unexpected draft or import after replay'; end if;

  insert into public.creators(id,status,handle,display_name,public_profile) values
    (other_id,'active','proposal-other','Other Creator','{"languages":["en"]}')
    on conflict(id) do update set status='active',handle=excluded.handle,display_name=excluded.display_name;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',other_id,'role','authenticated','session_id',other_session)::text,true);
  set local role authenticated;
  if public.get_kinnso_agent_guide_import(guide) is not null then raise exception 'other creator read import'; end if;
  if public.resolve_kinnso_agent_guide_proposal_receipt(guide,request_key,proposal,links) is not null
    then raise exception 'other creator resolved someone else receipt'; end if;
  reset role;
  set local role anon;
  begin
    perform public.kinnso_guide(guide);
    raise exception 'private draft publicly visible';
  exception when raise_exception then if sqlerrm <> 'guide_not_found' then raise; end if; end;
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id_fixture,'role','authenticated','session_id',owner_session)::text,true);
  set local role authenticated;
  perform public.discard_kinnso_guide_draft(guide,1,gen_random_uuid());
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,choices);
    raise exception 'stale retry restored a discarded guide';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  begin
    perform public.resolve_kinnso_agent_guide_proposal_receipt(guide,request_key,proposal,links);
    raise exception 'stale receipt resolved after discard';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  unlinked_payload := jsonb_set(jsonb_set(payload,
    '{content,days,0,stops,0,placeId}','null'),'{content,days,0,stops,1,placeId}','null');
  perform public.create_kinnso_agent_guide_draft(retained,gen_random_uuid(),unlinked_payload,proposal,unlinked_choices);
  perform public.save_kinnso_guide_draft(retained,1,gen_random_uuid(),edited_payload);
  if public.get_kinnso_agent_guide_import(retained)->'proposal' is distinct from proposal
    then raise exception 'editing changed the import'; end if;
  reset role;
  if exists(select from kinnso_internal.agent_guide_imports where guide_id=guide)
    then raise exception 'discard left an import'; end if;
  insert into public.guide_versions(guide_id,version,content)
    values(retained,1,kinnso_internal.guide_content(edited_payload->'content'));
  update public.guides set status='published',published_at=now() where id=retained;
  set local role anon;
  visible := public.kinnso_guide(retained);
  if visible->>'kind' is distinct from 'itinerary'
    or visible->>'version' is distinct from '1'
    or visible->>'title' is distinct from 'Kyoto harbour stroll'
    or visible->'days'->0->>'title' is distinct from 'Waterfront'
    or visible->'days'->0->'stops'->0->>'title' is distinct from 'Bridge crossing'
    or visible->'days'->0->'stops'->0->>'description' is distinct from 'Meet by the north gate at ten'
    or visible->'days'->0->'stops'->0->'placeId' is distinct from 'null'::jsonb
    or visible::text ~ 'assistant-proposal|Private overview|Private note|Second private note|sourceUrl|associations|tokyo-tower|proposal|Walk|Tower|Second stop|Tokyo'
    then raise exception 'public guide returned private material or missed the versioned itinerary'; end if;
  reset role;
  if not exists(select from kinnso_internal.agent_guide_imports i
    where i.guide_id=retained and i.proposal=proposal)
    then raise exception 'publication lost or changed the private import'; end if;
  delete from auth.users where id=owner_id_fixture;
  if exists(select from kinnso_internal.agent_guide_imports where guide_id=retained)
    then raise exception 'owner deletion left an import'; end if;
end $test$;
rollback;
