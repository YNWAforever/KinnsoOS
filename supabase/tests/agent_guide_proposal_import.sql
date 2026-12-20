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
  ordinary uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  failed uuid := gen_random_uuid();
  retained uuid := gen_random_uuid();
  request_key uuid := gen_random_uuid();
  failed_key uuid := gen_random_uuid();
  place uuid := gen_random_uuid();
  proposal jsonb := '{"version":1,"kind":"guide","title":"Walk","city":"Tokyo","summary":"Private overview",
    "stops":[{"name":"Tower","note":"Private note","sourceUrl":"https://www.kinnso.ai/en/places/tokyo-tower"}]}';
  choices jsonb := jsonb_build_array(jsonb_build_object('stopIndex',0,'placeId',place,
    'title','Tokyo Tower','city','Tokyo','cityId','Q1490','country','Japan'));
  payload jsonb := jsonb_set('{"title":"Walk","city":"Tokyo","summary":"Private overview","content":{"days":[
    {"offset":0,"title":"","stops":[{"title":"Tower","description":"Private note","placeId":null,
    "startMinuteOfDay":null,"durationMinutes":null}]}]}}','{content,days,0,stops,0,placeId}',to_jsonb(place));
  receipt jsonb;
  original jsonb;
  visible jsonb;
  api_role text;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    if has_any_column_privilege(api_role,'kinnso_internal.agent_guide_imports','SELECT,INSERT,UPDATE,REFERENCES')
      or has_table_privilege(api_role,'kinnso_internal.agent_guide_imports','DELETE,TRUNCATE,TRIGGER')
      or has_function_privilege(api_role,'public.create_kinnso_agent_guide_draft(uuid,uuid,jsonb,jsonb,jsonb)','EXECUTE')
        is distinct from (api_role='authenticated')
      or has_function_privilege(api_role,'public.get_kinnso_agent_guide_import(uuid)','EXECUTE')
        is distinct from (api_role='authenticated')
      then raise exception 'incorrect proposal grants for %',api_role; end if;
  end loop;

  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id_fixture,'owner-'||owner_id_fixture||'@example.test',now()),
    (other_id,'other-'||other_id||'@example.test',now());
  insert into auth.sessions(id,user_id) values(owner_session,owner_id_fixture),(other_session,other_id);
  insert into public.creators(id,status,handle,display_name,public_profile) values
    (owner_id_fixture,'active','proposal-owner','Proposal Owner','{"languages":["en"]}')
    on conflict(id) do update set status='active',handle=excluded.handle,display_name=excluded.display_name;
  insert into public.places(id,name,timezone,provider,provider_place_id,status)
    values(place,'Tokyo Tower','Asia/Tokyo','manual','wikidata:Q99000123456','active');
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
  reset role;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id_fixture,'role','authenticated','session_id',owner_session)::text,true);
  set local role authenticated;
  begin
    perform public.create_kinnso_agent_guide_draft(legacy,gen_random_uuid(),payload,proposal,choices);
    raise exception 'existing guide with revision zero was overwritten';
  exception when raise_exception then if sqlerrm <> 'revision_conflict' then raise; end if; end;
  begin
    perform public.create_kinnso_agent_guide_draft(failed,failed_key,payload,proposal,'[]');
    raise exception 'unreviewed Place in the editable payload was accepted';
  exception when raise_exception then if sqlerrm <> 'invalid_proposal' then raise; end if; end;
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

  update public.places set status='hidden' where id=place;
  set local role authenticated;
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,choices);
    raise exception 'inactive Place accepted';
  exception when raise_exception then if sqlerrm <> 'invalid_proposal_association' then raise; end if; end;
  reset role;
  update public.places set status='active' where id=place;
  set local role authenticated;
  receipt := public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,choices);
  original := public.get_kinnso_agent_guide_import(guide);
  if receipt->>'id' is distinct from guide::text or receipt->>'status' is distinct from 'draft'
    or receipt->'revision' is distinct from '1'::jsonb or receipt->'payload' is distinct from payload
    or original->>'guideId' is distinct from guide::text or original->>'ownerId' is distinct from owner_id_fixture::text
    or original->>'origin' is distinct from 'assistant-proposal'
    or original->'proposal' is distinct from proposal or original->'associations' is distinct from choices
    then raise exception 'draft or private snapshot mismatch'; end if;
  if public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal,choices) is distinct from receipt
    then raise exception 'retry changed the result'; end if;
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload || '{"title":"Changed"}',proposal,choices);
    raise exception 'changed payload replayed';
  exception when raise_exception then if sqlerrm <> 'idempotency_conflict' then raise; end if; end;
  begin
    perform public.create_kinnso_agent_guide_draft(guide,request_key,payload,proposal #- '{stops,0,sourceUrl}',choices);
    raise exception 'changed reference replayed';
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
  payload := jsonb_set(payload,'{content,days,0,stops,0,placeId}','null');
  choices := '[]';
  perform public.create_kinnso_agent_guide_draft(retained,gen_random_uuid(),payload,proposal,choices);
  perform public.save_kinnso_guide_draft(retained,1,gen_random_uuid(),payload || '{"summary":"Public summary"}');
  if public.get_kinnso_agent_guide_import(retained)->'proposal' is distinct from proposal
    then raise exception 'editing changed the import'; end if;
  reset role;
  if exists(select from kinnso_internal.agent_guide_imports where guide_id=guide)
    then raise exception 'discard left an import'; end if;
  update public.guides set status='published',published_at=now() where id=retained;
  set local role anon;
  visible := public.kinnso_guide(retained);
  if visible->>'summary' is distinct from 'Public summary'
    or visible::text ~ 'assistant-proposal|Private overview|Private note|sourceUrl|associations|tokyo-tower|proposal'
    then raise exception 'public guide returned private material'; end if;
  reset role;
  if not exists(select from kinnso_internal.agent_guide_imports where guide_id=retained)
    then raise exception 'publication lost the private import'; end if;
  delete from auth.users where id=owner_id_fixture;
  if exists(select from kinnso_internal.agent_guide_imports where guide_id=retained)
    then raise exception 'owner deletion left an import'; end if;
end $test$;
rollback;
