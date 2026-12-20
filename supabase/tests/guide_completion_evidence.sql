\set ON_ERROR_STOP on
begin;

do $test$
declare
  owner_fixture uuid := gen_random_uuid();
  other_fixture uuid := gen_random_uuid();
  owner_session uuid := gen_random_uuid();
  other_session uuid := gen_random_uuid();
  owner_claims text := jsonb_build_object('sub',owner_fixture,'role','authenticated','session_id',owner_session)::text;
  other_claims text := jsonb_build_object('sub',other_fixture,'role','authenticated','session_id',other_session)::text;
  guide uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  legacy_key uuid := gen_random_uuid();
  ordinary uuid := gen_random_uuid();
  malformed uuid := gen_random_uuid();
  draft_key uuid := gen_random_uuid();
  save_key uuid := gen_random_uuid();
  empty_key uuid := gen_random_uuid();
  reference_key uuid := gen_random_uuid();
  first_stop uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
  second_stop uuid := 'bbbbbbbb-0000-4000-8000-000000000002';
  payload jsonb := jsonb_build_object('title','Walk','city','Tokyo','summary','Draft',
    'content',jsonb_build_object('days',jsonb_build_array(jsonb_build_object('offset',0,'title','','stops',
      jsonb_build_array(
        jsonb_build_object('title','Tower','description','Start','placeId',null,'startMinuteOfDay',null,
          'durationMinutes',null,'walkStopId',first_stop),
        jsonb_build_object('title','Tower','description','End','placeId',null,'startMinuteOfDay',null,
          'durationMinutes',null,'walkStopId',second_stop))))));
  blank jsonb := '{"title":"Blank","city":"Tokyo","summary":"","content":{"days":[]}}';
  proposal jsonb := '{"version":1,"kind":"guide","title":"Walk","city":"Tokyo","summary":"Original",
    "stops":[{"name":"Tower","note":"First","sourceUrl":"https://www.kinnso.ai/en/places/tokyo-tower"},
      {"name":"Tower","note":"No link"},
      {"name":"Park","note":"Third","sourceUrl":"https://www.kinnso.ai/en/places/park"},
      {"name":"River","note":"Fourth","sourceUrl":"https://www.kinnso.ai/en/places/river"}]}';
  bad_proposal jsonb := jsonb_set(proposal,'{stops,0,sourceUrl}','"https://other.example/invalid"');
  own_note jsonb := jsonb_build_object('id',gen_random_uuid(),'basis','own','title','View',
    'note','Private evidence','stopIds','[]'::jsonb);
  licensed jsonb := jsonb_build_object('id',gen_random_uuid(),'basis','licensed','title','Map',
    'note','Licensed map','rightsNote','Private permission','stopIds',jsonb_build_array(first_stop,second_stop));
  reference_item jsonb := jsonb_build_object('id',gen_random_uuid(),'basis','reference','title','Tower',
    'note','Check opening hours','url',proposal#>>'{stops,0,sourceUrl}','stopIds','[]'::jsonb,'importedStopIndex',0);
  items jsonb := jsonb_build_array(own_note,licensed,reference_item);
  expected jsonb := jsonb_build_object('guideId',guide,'revision',1,'items',items,'dismissedImportStops','[2,3]'::jsonb);
  empty_sheet jsonb := jsonb_build_object('guideId',guide,'revision',0,'items','[]'::jsonb,'dismissedImportStops','[]'::jsonb);
  canonical_sheet jsonb := jsonb_build_object('guideId',ordinary,'revision',2,'dismissedImportStops','[]'::jsonb,
    'items',jsonb_build_array(own_note||'{"url":"https://example.org/reference"}'));
  reference_url text;
  original_import jsonb;
  original_draft jsonb;
  original_guide jsonb;
  newer jsonb;
  test_case record;
  api_role text;
  scenario text;
  wanted_error text;
  too_many_stops jsonb;
  too_many_items jsonb;
begin
  if not (select relrowsecurity from pg_class where oid='kinnso_internal.guide_completion_sheets'::regclass)
    then raise exception 'completion RLS disabled'; end if;
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(api_role,'kinnso_internal.guide_completion_sheets','SELECT,INSERT,UPDATE,REFERENCES')
      or has_table_privilege(api_role,'kinnso_internal.guide_completion_sheets','DELETE,TRUNCATE,TRIGGER')
      or has_function_privilege(api_role,'public.get_kinnso_guide_completion(uuid)','EXECUTE')
        is distinct from (api_role='authenticated')
      or has_function_privilege(api_role,'public.save_kinnso_guide_completion(uuid,integer,uuid,jsonb,jsonb)','EXECUTE')
        is distinct from (api_role='authenticated')
      or has_function_privilege(api_role,'kinnso_internal.guide_completion_url(jsonb)','EXECUTE')
      or has_function_privilege(api_role,'kinnso_internal.guide_completion_contents(jsonb,jsonb)','EXECUTE')
      then raise exception 'incorrect completion privileges for %',api_role; end if;
  end loop;
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_fixture,'owner-'||owner_fixture||'@example.test',now()),
    (other_fixture,'other-'||other_fixture||'@example.test',now());
  insert into auth.sessions(id,user_id) values(owner_session,owner_fixture),(other_session,other_fixture);
  insert into public.creators(id,status,handle,display_name,public_profile)
    values(owner_fixture,'active','completion-owner','Sheet Owner','{"languages":["en"]}')
    on conflict(id) do update set status='active',handle=excluded.handle,display_name=excluded.display_name;

  -- An owned legacy guide exists before the creator's first draft save.
  insert into public.guides(id,creator_id,creator_name,creator_handle,slug,title,city,summary,cover_url,status)
    values(legacy,owner_fixture,'Sheet Owner','completion-owner','guide-'||legacy,'Walk','Tokyo','','','draft');
  perform set_config('request.jwt.claims',owner_claims,true);
  set local role authenticated;
  begin
    perform public.get_kinnso_guide_completion(legacy);
    raise exception 'completion read before first draft save';
  exception when raise_exception then if sqlerrm <> 'guide_not_found' then raise; end if; end;
  begin
    perform public.save_kinnso_guide_completion(legacy,0,legacy_key,jsonb_build_array(own_note),'[]');
    raise exception 'completion write before first draft save';
  exception when raise_exception then if sqlerrm <> 'guide_not_found' then raise; end if; end;
  perform public.save_kinnso_guide_draft(legacy,0,gen_random_uuid(),
    payload #- '{content,days,0,stops,0,walkStopId}' #- '{content,days,0,stops,1,walkStopId}');
  if public.get_kinnso_guide_completion(legacy) is distinct from (empty_sheet||jsonb_build_object('guideId',legacy))
    then raise exception 'first draft save did not expose empty revision zero'; end if;
  if public.save_kinnso_guide_completion(legacy,0,legacy_key,jsonb_build_array(own_note),'[]') is distinct from
    (empty_sheet||jsonb_build_object('guideId',legacy,'revision',1,'items',jsonb_build_array(own_note)))
    then raise exception 'whole-guide note rejected for saved stops without identities'; end if;
  reset role;
  -- Keep a real sheet and matching receipt while removing just the draft.
  delete from kinnso_internal.guide_drafts where guide_id=legacy;
  set local role authenticated;
  begin
    perform public.save_kinnso_guide_completion(legacy,0,legacy_key,jsonb_build_array(own_note),'[]');
    raise exception 'completion replay without a persisted draft';
  exception when raise_exception then if sqlerrm <> 'guide_not_found' then raise; end if; end;
  perform public.save_kinnso_guide_draft(guide,0,draft_key,payload);
  perform public.save_kinnso_guide_draft(ordinary,0,gen_random_uuid(),blank);
  perform public.save_kinnso_guide_draft(malformed,0,gen_random_uuid(),blank);
  if public.get_kinnso_guide_completion(guide) is distinct from empty_sheet
    then raise exception 'missing empty default'; end if;
  reset role;
  if exists(select from kinnso_internal.guide_completion_sheets where guide_id=guide)
    then raise exception 'GET created a sheet'; end if;
  insert into kinnso_internal.agent_guide_imports(guide_id,owner_id,request_id,proposal_digest,proposal,associations)
    values(guide,owner_fixture,draft_key,kinnso_internal.request_digest(proposal::text),proposal,'[]'),
          (malformed,owner_fixture,gen_random_uuid(),kinnso_internal.request_digest(bad_proposal::text),bad_proposal,'[]');
  select to_jsonb(stored) into original_import from kinnso_internal.agent_guide_imports stored where guide_id=guide;
  select to_jsonb(stored) into original_draft from kinnso_internal.guide_drafts stored where guide_id=guide;
  select to_jsonb(stored) into original_guide from public.guides stored where id=guide;
  select jsonb_agg(gen_random_uuid()) into too_many_stops from generate_series(1,201);
  select jsonb_agg(own_note||jsonb_build_object('id',gen_random_uuid())) into too_many_items from generate_series(1,21);

  set local role authenticated;
  if public.save_kinnso_guide_completion(ordinary,0,empty_key,'[]','[]') is distinct from
    (empty_sheet||jsonb_build_object('guideId',ordinary,'revision',1))
    then raise exception 'empty write without a proposal failed'; end if;
  foreach reference_url in array array['https://%65xample.org/reference','https://example。org/reference',
    'https://example.org/reference','HTTPS://EXAMPLE%2EORG:443/reference'] loop
    if public.save_kinnso_guide_completion(ordinary,1,reference_key,
      jsonb_build_array(own_note||jsonb_build_object('url',reference_url)),'[]') is distinct from canonical_sheet
      then raise exception 'equivalent host changed the completion receipt'; end if;
    if public.get_kinnso_guide_completion(ordinary) is distinct from canonical_sheet
      then raise exception 'canonical URL or revision changed on replay'; end if;
  end loop;
  if public.save_kinnso_guide_completion(guide,0,save_key,
    jsonb_build_array(own_note||'{"title":"  View　"}',
      licensed||jsonb_build_object('stopIds',jsonb_build_array(second_stop,upper(first_stop::text),first_stop)),
      reference_item),'[3,2,2]') is distinct from expected
    then raise exception 'initial completion write failed'; end if;
  if public.get_kinnso_guide_completion(guide) is distinct from expected
    then raise exception 'initial completion readback failed'; end if;
  if public.save_kinnso_guide_completion(guide,0,save_key,items,'[2,3]') is distinct from expected
    then raise exception 'normalized replay returned a different receipt'; end if;
  if public.get_kinnso_guide_completion(guide) is distinct from expected
    then raise exception 'normalized replay changed the sheet'; end if;

  for test_case in select * from (values
    (draft_key,1,items,'[2,3]'::jsonb,'idempotency_conflict'),
    (empty_key,0,'[]'::jsonb,'[]'::jsonb,'idempotency_conflict'),
    (save_key,0,items - 0,'[2,3]'::jsonb,'idempotency_conflict'),
    (save_key,0,items,'[2]'::jsonb,'idempotency_conflict'),
    (save_key,1,items,'[2,3]'::jsonb,'idempotency_conflict'),
    (gen_random_uuid(),0,'[]'::jsonb,'[]'::jsonb,'revision_conflict')
  ) as requests(request_key,expected_revision,next_items,dismissals,reason) loop
    begin
      perform public.save_kinnso_guide_completion(guide,test_case.expected_revision,test_case.request_key,
        test_case.next_items,test_case.dismissals);
      raise exception 'conflicting request succeeded';
    exception when raise_exception then if sqlerrm <> test_case.reason then raise; end if; end;
  end loop;
  if public.get_kinnso_guide_completion(guide) is distinct from expected
    then raise exception 'conflict changed the saved sheet'; end if;

  for test_case in select * from (values
    ('missing items',guide,1,null::jsonb,'[]'::jsonb),
    ('wrong items type',guide,1,'{}','[]'),
    ('item count',guide,1,too_many_items,'[]'),
    ('duplicate item',guide,1,jsonb_build_array(own_note,own_note),'[]'),
    ('missing note',guide,1,jsonb_build_array(own_note-'note'),'[]'),
    ('extra field',guide,1,jsonb_build_array(own_note||'{"verified":true}'),'[]'),
    ('bad item ID',guide,1,jsonb_build_array(own_note||'{"id":"bad"}'),'[]'),
    ('bad basis',guide,1,jsonb_build_array(own_note||'{"basis":"verified"}'),'[]'),
    ('blank title',guide,1,jsonb_build_array(own_note||'{"title":"　"}'),'[]'),
    ('long title',guide,1,jsonb_build_array(own_note||jsonb_build_object('title',repeat('字',201))),'[]'),
    ('long note',guide,1,jsonb_build_array(own_note||jsonb_build_object('note',repeat('字',4001))),'[]'),
    ('control',guide,1,jsonb_build_array(own_note||'{"note":"a\nb"}'),'[]'),
    ('rights missing',guide,1,jsonb_build_array(licensed-'rightsNote'),'[]'),
    ('rights blank',guide,1,jsonb_build_array(licensed||'{"rightsNote":" "}'),'[]'),
    ('rights extra',guide,1,jsonb_build_array(own_note||'{"rightsNote":"mine"}'),'[]'),
    ('rights length',guide,1,jsonb_build_array(licensed||jsonb_build_object('rightsNote',repeat('字',1001))),'[]'),
    ('bad URL type',guide,1,jsonb_build_array(own_note||'{"url":null}'),'[]'),
    ('scheme',guide,1,jsonb_build_array(own_note||'{"url":"http://example.org"}'),'[]'),
    ('credentials',guide,1,jsonb_build_array(own_note||'{"url":"https://user@example.org"}'),'[]'),
    ('encoded credentials',guide,1,jsonb_build_array(own_note||'{"url":"https://user%40example.org"}'),'[]'),
    ('encoded host delimiter',guide,1,jsonb_build_array(own_note||'{"url":"https://example%2Forg"}'),'[]'),
    ('invalid host escape',guide,1,jsonb_build_array(own_note||'{"url":"https://%ZZexample.org"}'),'[]'),
    ('URL space',guide,1,jsonb_build_array(own_note||'{"url":"https://example.org/a　b"}'),'[]'),
    ('URL backslash',guide,1,jsonb_build_array(own_note||'{"url":"https://example.org\\path"}'),'[]'),
    ('bad port',guide,1,jsonb_build_array(own_note||'{"url":"https://example.org:99999"}'),'[]'),
    ('missing host',guide,1,jsonb_build_array(own_note||'{"url":"https:///path"}'),'[]'),
    ('URL length',guide,1,jsonb_build_array(own_note||jsonb_build_object('url','https://x/'||repeat('a',491))),'[]'),
    ('stop count',guide,1,jsonb_build_array(own_note||jsonb_build_object('stopIds',too_many_stops)),'[]'),
    ('stop type',guide,1,jsonb_build_array(own_note||'{"stopIds":[1]}'),'[]'),
    ('missing stop',guide,1,jsonb_build_array(own_note||jsonb_build_object('stopIds',jsonb_build_array(guide))),'[]'),
    ('bad provenance type',guide,1,jsonb_build_array(reference_item||'{"importedStopIndex":"0"}'),'[]'),
    ('negative provenance',guide,1,jsonb_build_array(reference_item||'{"importedStopIndex":-1}'),'[]'),
    ('replaced origin',guide,1,jsonb_build_array(reference_item||'{"importedStopIndex":2}'),'[]'),
    ('dropped origin',guide,1,jsonb_build_array(reference_item-'importedStopIndex'),'[]'),
    ('unlinked origin',guide,1,jsonb_build_array(reference_item||jsonb_build_object('id',gen_random_uuid(),'importedStopIndex',1)),'[]'),
    ('missing origin',guide,1,jsonb_build_array(reference_item||jsonb_build_object('id',gen_random_uuid(),'importedStopIndex',4)),'[]'),
    ('no import origin',ordinary,2,jsonb_build_array(reference_item),'[]'),
    ('bad import origin',malformed,0,jsonb_build_array(reference_item),'[]'),
    ('dismissal type',guide,1,'[]','{}'),
    ('noninteger dismissal',guide,1,'[]','[0.5]'),
    ('negative dismissal',guide,1,'[]','[-1]'),
    ('unlinked dismissal',guide,1,'[]','[1]'),
    ('missing dismissal',guide,1,'[]','[4]'),
    ('no import dismissal',ordinary,2,'[]','[0]'),
    ('bad import dismissal',malformed,0,'[]','[0]'),
    ('overlap',guide,1,items,'[0]')
  ) as invalid_cases(label,target,expected_revision,next_items,dismissals) loop
    begin
      perform public.save_kinnso_guide_completion(test_case.target,test_case.expected_revision,gen_random_uuid(),
        test_case.next_items,test_case.dismissals);
      raise exception 'invalid completion accepted for %',test_case.label;
    exception when raise_exception then if sqlerrm <> 'invalid_completion' then raise; end if; end;
  end loop;
  reset role;

  set local role anon;
  begin
    perform public.get_kinnso_guide_completion(guide);
    raise exception 'anonymous read succeeded';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_kinnso_guide_completion(guide,1,gen_random_uuid(),'[]','[]');
    raise exception 'anonymous write succeeded';
  exception when insufficient_privilege then null; end;
  reset role;

  foreach scenario in array array['traveller','other creator','expired session','revoked creator'] loop
    perform set_config('request.jwt.claims',other_claims,true);
    wanted_error := 'creator_required';
    if scenario='other creator' then
      insert into public.creators(id,status,handle,display_name,public_profile)
        values(other_fixture,'active','completion-other','Other Creator','{"languages":["en"]}')
        on conflict(id) do update set status='active',handle=excluded.handle,display_name=excluded.display_name;
      wanted_error := 'guide_not_found';
    elsif scenario='expired session' then
      perform set_config('request.jwt.claims',jsonb_set(owner_claims::jsonb,'{session_id}',to_jsonb(gen_random_uuid()))::text,true);
      wanted_error := 'unauthenticated';
    elsif scenario='revoked creator' then
      update public.creators set status='suspended' where id=owner_fixture;
      perform set_config('request.jwt.claims',owner_claims,true);
    end if;
    set local role authenticated;
    begin
      perform public.get_kinnso_guide_completion(guide);
      raise exception 'read allowed for %',scenario;
    exception when raise_exception then if sqlerrm <> wanted_error then raise; end if; end;
    begin
      perform public.save_kinnso_guide_completion(guide,1,gen_random_uuid(),'[]','[]');
      raise exception 'write allowed for %',scenario;
    exception when raise_exception then if sqlerrm <> wanted_error then raise; end if; end;
    begin
      perform public.save_kinnso_guide_completion(guide,0,save_key,items,'[2,3]');
      raise exception 'replay allowed for %',scenario;
    exception when raise_exception then if sqlerrm <> wanted_error then raise; end if; end;
    reset role;
  end loop;
  update public.creators set status='active' where id=owner_fixture;
  if (select to_jsonb(stored) from kinnso_internal.agent_guide_imports stored where guide_id=guide) is distinct from original_import
    or (select to_jsonb(stored) from kinnso_internal.guide_drafts stored where guide_id=guide) is distinct from original_draft
    or (select to_jsonb(stored) from public.guides stored where id=guide) is distinct from original_guide
    then raise exception 'completion changed guide, draft or import'; end if;
  if exists(select from kinnso_internal.creator_requests where actor_id=owner_fixture and request_id=save_key
    and result::text ~ 'Private evidence|Private permission|tokyo-tower')
    then raise exception 'private text copied to shared receipts'; end if;

  perform set_config('request.jwt.claims',owner_claims,true);
  set local role authenticated;
  perform public.save_kinnso_guide_draft(guide,1,gen_random_uuid(),blank);
  if public.get_kinnso_guide_completion(guide) is distinct from expected
    then raise exception 'removing stops changed the sheet'; end if;
  newer := public.save_kinnso_guide_completion(guide,1,gen_random_uuid(),jsonb_build_array(licensed),'[]');
  if newer is distinct from jsonb_build_object('guideId',guide,'revision',2,'items',jsonb_build_array(licensed),
    'dismissedImportStops','[]'::jsonb) then raise exception 'historical attachments lost'; end if;
  if public.save_kinnso_guide_completion(guide,0,save_key,items,'[2,3]') is distinct from expected
    then raise exception 'old receipt returned the newer sheet'; end if;
  if public.get_kinnso_guide_completion(guide) is distinct from newer
    then raise exception 'old replay overwrote the newer sheet'; end if;
  perform public.discard_kinnso_guide_draft(guide,2,gen_random_uuid());
  reset role;
  if exists(select from kinnso_internal.guide_completion_sheets where guide_id=guide)
    then raise exception 'discard left a completion sheet'; end if;
  delete from auth.users where id=owner_fixture;
  if exists(select from kinnso_internal.guide_completion_sheets where owner_id=owner_fixture)
    then raise exception 'owner deletion left a completion sheet'; end if;
end $test$;

rollback;
