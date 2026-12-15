import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {journeySchema} from './journey-flow-fixture.mjs';
import {verifyTestTarget} from '../../scripts/verify-test-target.mjs';

test('private ledger enforces transitions, replays, withdrawal, grants and seven-day retention', async () => {
  const {identity} = verifyTestTarget();
  const guide=randomUUID(), other=randomUUID(), author={id:randomUUID()}, traveller=randomUUID();
  const firstBooking=randomUUID(), secondBooking=randomUUID(), destination=randomUUID(), place=randomUUID();
  const flow = randomUUID(), trip = randomUUID(), second = randomUUID();
  const unlinked = randomUUID(), unlinkedPlace = randomUUID(), unlinkedApproved = randomUUID();
  const unlinkedRequest = randomUUID(), unrelated = randomUUID();
  const withdrawnFlow = randomUUID(), withdrawnRequest = randomUUID();
  const legacyRequest = randomUUID();
  const otherFlow = randomUUID(), timingFlow = randomUUID(), timingRequest = randomUUID();
  const linkedFlow = randomUUID(), linkedRequest = randomUUID(), destination2 = randomUUID();
  const record = (stage, {id=flow, source='google', surface='city', locale='en', content='Q98765432101', subject=null, guideId=null,outcome='ok',city=surface==='city'?content:'Q98765432101',proof=null}={}) =>
    'public.record_kinnso_journey_flow(' + [id,stage,source,surface,locale,content,subject,guideId,city,outcome,...(proof ? [proof] : [])]
      .map(value => value === null ? 'null' : "'"+value+"'").join(',') + ')';
  const reject = call => `begin
    perform ${call};
    raise exception 'invalid event accepted';
  exception when invalid_parameter_value then null; end;`;
  const start = record('plan_started');
  const changed = {source:'bing', content:'Q90'};
  const restart = record('plan_started',changed);
  const saved = record('account_trip_saved',{subject:trip});
  const opened = id => record('matched_guide_opened',{subject:id,guideId:id});
  // Exercise the migration even on a verified but older local test stack. No schema changes persist.
  const input = `begin;
    ${journeySchema}
    do $checks$
    declare
      role_name text;
      imported jsonb;
      contextual jsonb;
      unlinked_id uuid;
      unlinked_proof text;
      withdrawn_proof text;
      legacy_result jsonb;
      legacy_id uuid;
      timing_id uuid;
      timing_proof text;
      linked_id uuid;
      linked_proof text;
      ledger_before bigint;
      payload jsonb := '{"title":"Private itinerary","timezone":"UTC","startDate":null,"pendingPhotos":[],
        "days":[{"offset":0,"title":"First day","stops":[{"title":"Station","travellerNote":"","startMinuteOfDay":null,"durationMinutes":null}]}],
        "destinationSelection":{"cityId":"Q98765432101"}}';
      fn regprocedure;
      digest text := kinnso_internal.request_digest('${flow}');
    begin
      insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values
        ('${author.id}','${author.id}@test.invalid',now(),'{}','{}'),
        ('${traveller}','${traveller}@test.invalid',now(),'{}','{}');
      update public.creators set status='active',public_profile='{}' where id='${author.id}';
      insert into public.destinations(id,slug,name,status,published_at)
        values ('${destination}','city-${destination}','City ${destination}','published',now());
      insert into public.places(id,destination_id,name,timezone,provider,provider_place_id,status)
        values ('${place}','${destination}','Fixture city','UTC','manual','wikidata:Q98765432101','active');
      insert into public.kinnso_trip_destination_approvals values ('Q98765432101','${place}','${destination}');
      insert into auth.sessions(id,user_id,created_at,updated_at) values ('${traveller}','${traveller}',now(),now());
      perform set_config('request.jwt.claims',jsonb_build_object('sub','${traveller}','session_id','${traveller}','role','authenticated')::text,true);
      set local role authenticated;
      imported:=public.import_local_trip('${flow}','local:fixture:${flow}',payload);
      if imported->>'destinationId' is distinct from '${destination}' or imported#>>'{days,0,stops,0,title}' is distinct from 'Station'
        then raise exception 'contextual import did not carry the approved destination'; end if;
      reset role;
      update public.places set status='hidden' where id='${place}';
      set local role authenticated;
      if public.import_local_trip('${flow}','local:fixture:${flow}',payload) is distinct from imported
        then raise exception 'receipt replay changed the confirmed itinerary'; end if;
      imported:=public.import_local_trip('${second}','local:fixture:${second}',payload);
      if imported->>'destinationId' is not null or imported#>>'{days,0,stops,0,title}' is distinct from 'Station'
        then raise exception 'revocation must preserve the itinerary without a match'; end if;
      reset role;
      update public.places set status='active' where id='${place}';
      insert into public.trips(id,owner_user_id,title,destination_id)
        values ('${trip}','${traveller}','Test trip','${destination}');
      insert into public.guides(id,creator_id,creator_handle,creator_name,slug,title,summary,city,status,published_at)
        select id,'${author.id}','traveller','Author','walk-'||id,'Walk','Public route','City ${destination}','published',now()-interval '1 day'
        from unnest(array['${guide}'::uuid,'${other}'::uuid]) id;
      insert into public.booking_requests(id,guide_id,creator_id,traveler_user_id,starts_on,party_size)
        values ('${firstBooking}','${guide}','${author.id}','${traveller}',current_date+10,1),
               ('${secondBooking}','${guide}','${author.id}','${traveller}',current_date+11,1);
      foreach role_name in array array['anon','authenticated','service_role'] loop
        if has_table_privilege(role_name,'kinnso_internal.journey_daily_counts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          or has_function_privilege(role_name,'kinnso_internal.journey_counts(boolean,timestamptz,timestamptz)','execute')
          or has_table_privilege(role_name,'kinnso_internal.journey_flow_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          or has_function_privilege(role_name,'kinnso_internal.journey_import_proof(uuid,text,text,text)','execute')
          or to_regclass('kinnso_internal.journey_import_selections') is not null
          then raise exception 'direct table grant'; end if;
        foreach fn in array array[
          'public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid,text,text,text)'::regprocedure,
          'public.delete_kinnso_journey_flow(uuid)'::regprocedure,
          'public.prune_kinnso_journey_flow()'::regprocedure
        ] loop
          if has_function_privilege(role_name,fn,'execute') <> (role_name='service_role')
            then raise exception 'incorrect function grant'; end if;
        end loop;
      end loop;
      ${reject(saved)}
      ${[{source:'invalid'}, {surface:'other'}, {locale:'none'}, {content:'private text'},
        {content:'Q012'}, {content:'Q123456789012'}, {surface:'answer',content:'private query'},
        {subject:trip}, {guideId:guide}, {id:null}].map(args => reject(record('plan_started',args))).join('\n')}
      ${reject(record('plan_started',{id:'aaaaaaaa-1111-4111-8111-111111111111',
        surface:'answer',content:'aaaaaaaa-1111-4111-8111-111111111111'}))}
      ${reject(record('unknown'))}
      if ${start} <> '{"accepted":true,"replayed":false}'::jsonb then raise exception 'start'; end if;
      ${reject(record('planner_opened',{content:'Q90'}))}
      perform ${record('planner_opened')};
      ${reject(record('account_trip_saved'))}
      ${reject(opened(guide))}
      if ${saved} <> '{"accepted":true,"replayed":false}'::jsonb then raise exception 'save'; end if;
      if ${saved} <> '{"accepted":true,"replayed":true}'::jsonb then raise exception 'replay'; end if;
      perform ${record('device_trip_saved',{subject:trip})};
      ${reject(record('shelf_observed',{subject:second,outcome:'empty'}))}
      perform ${record('shelf_observed',{subject:trip,outcome:'empty'})};
      perform ${record('shelf_observed',{subject:trip,outcome:'ready'})};
      if not exists(select from kinnso_internal.journey_flow_events where flow_digest=digest
        and stage='shelf_observed' and outcome='empty') then raise exception 'shelf replay'; end if;
      ${reject(record('trip_returned',{subject:trip}))}
      -- The observation may arrive on receipt recovery, long after creation.
      update public.trips set created_at=now()-interval '25 hours' where id='${trip}';
      ${reject(record('trip_returned',{subject:second}))}
      perform ${record('trip_returned',{source:null,subject:trip})};
      if not exists(select from kinnso_internal.journey_flow_events where flow_digest=digest
        and stage='trip_returned' and source='google' and subject_digest=kinnso_internal.request_digest('${trip}'))
        then raise exception 'lost attribution or incorrect trip digest'; end if;
      ${reject(record('matched_guide_opened',{subject:trip,guideId:guide}))}
      ${reject(opened(flow))}
      ${reject(opened(trip))}
      ${reject(record('booking_interest',{subject:guide,guideId:guide}))}
      update public.guides set city='Unrelated city' where id='${guide}';
      ${reject(opened(guide))}
      update public.guides set city='City ${destination}',creator_handle='pilot-dadaocheng' where id='${guide}';
      ${reject(opened(guide))}
      update public.guides set creator_handle='traveller' where id='${guide}';
      update public.creators set public_profile=null where id='${author.id}';
      ${reject(opened(guide))}
      update public.creators set public_profile='{}' where id='${author.id}';
      insert into public.guide_versions(guide_id,version,content) values ('${guide}',1,'{}');
      ${reject(opened(guide))}
      update public.guide_versions set withdrawn_at=now() where guide_id='${guide}';
      ${reject(opened(guide))}
      update public.guide_versions set content='{"days":[{"id":"day","title":"Day","offset":0,"stops":[]}]}',
        withdrawn_at=null, published_at=now()+interval '1 day' where guide_id='${guide}';
      ${reject(opened(guide))}
      update public.guide_versions set published_at=now()-interval '1 day' where guide_id='${guide}';
      update public.places set status='hidden' where id='${place}';
      ${reject(opened(guide))}
      update public.places set status='active' where id='${place}';
      perform ${opened(guide)};
      perform ${opened(guide)};
      perform ${opened(other)};
      perform ${record('matched_guide_bookmarked',{subject:guide,guideId:guide})};
      ${reject(record('booking_interest',{subject:firstBooking,guideId:other}))}
      perform ${record('booking_interest',{subject:firstBooking,guideId:guide})};
      perform ${record('booking_interest',{subject:firstBooking,guideId:guide})};
      perform ${record('booking_interest',{subject:secondBooking,guideId:guide})};
      if (select count(*) from kinnso_internal.journey_flow_events where flow_digest=digest and stage='booking_interest')<>2
        then raise exception 'two durable requests and one replay must yield two rows'; end if;
      if (select count(*) from kinnso_internal.journey_flow_events where flow_digest=digest) <> 11
        or (select count(distinct guide_id) from kinnso_internal.journey_flow_events
          where flow_digest=digest and stage='matched_guide_opened') <> 2
        or exists (select from kinnso_internal.journey_flow_events e where flow_digest=digest
          and (to_jsonb(e)::text ~ '${flow}|${trip}|${author.id}' or subject_digest !~ '^[0-9a-f]{64}$'))
        then raise exception 'unexpected rows or raw identifiers'; end if;
      perform ${record('plan_started',{id:second})};
      perform public.delete_kinnso_journey_flow('${flow}');
      if exists(select from kinnso_internal.journey_flow_events where flow_digest=digest)
        then raise exception 'withdrawal'; end if;
      ${reject(saved)}
      perform public.prune_kinnso_journey_flow();
      update kinnso_internal.journey_flow_events set recorded_at=now()-interval '7 days 1 second'
        where flow_digest=kinnso_internal.request_digest('${second}');
      if not found then raise exception 'other flow removed'; end if;
      ${reject(record('planner_opened',{id:second}))}
      perform public.prune_kinnso_journey_flow();
      if exists(select from kinnso_internal.journey_flow_events where flow_digest=kinnso_internal.request_digest('${second}'))
        then raise exception 'retention'; end if;

      -- A pruned start must not let a new attribution inherit surviving stages.
      perform ${start};
      perform ${record('planner_opened')};
      perform ${saved};
      perform ${opened(guide)};
      update kinnso_internal.journey_flow_events set recorded_at=now()-case stage
        when 'plan_started' then interval '8 days'
        when 'planner_opened' then interval '6 days'
        when 'account_trip_saved' then interval '5 days'
        else interval '1 day' end
        where flow_digest=digest;
      perform public.prune_kinnso_journey_flow();
      if exists(select from kinnso_internal.journey_flow_events where flow_digest=digest and stage='plan_started')
        or (select count(*) from kinnso_internal.journey_flow_events where flow_digest=digest) <> 3
        then raise exception 'expected only the start to expire'; end if;
      ${reject(restart)}
      ${reject(start)}
      update kinnso_internal.journey_flow_events set recorded_at=now()-interval '8 days'
        where flow_digest=digest;
      perform public.prune_kinnso_journey_flow();
      if ${restart} <> '{"accepted":true,"replayed":false}'::jsonb
        then raise exception 'digest remained blocked after full expiry'; end if;
      ${reject(record('account_trip_saved',{...changed,subject:trip}))}

      -- Referral permission can end while the v2 grant remains. Later stages
      -- carry unknown, never a replacement provider, and source breakdowns
      -- credit a stage at most once per flow.
      perform ${record('plan_started',{id:second,source:'google'})};
      perform ${record('planner_opened',{id:second,source:'unknown'})};
      perform ${record('device_trip_saved',{id:second,source:'unknown',subject:other})};
      ${reject(record('planner_opened',{id:second,source:'bing'}))}
      if (select source from kinnso_internal.journey_flow_events
          where flow_digest=kinnso_internal.request_digest('${second}') and stage='planner_opened') <> 'unknown'
        then raise exception 'later referral withdrawal was ignored'; end if;

      -- Keep the city approval live while the selected place has no review membership.
      insert into public.places(id,destination_id,name,timezone,provider,provider_place_id,status)
        values ('${unlinkedPlace}','${destination}','Unlinked place','UTC','manual','wikidata:Q98765432103','active'),
               ('${unlinkedApproved}','${destination}','Approved city place','UTC','manual','wikidata:Q98765432102','active');
      insert into public.kinnso_trip_destination_approvals values ('Q98765432102','${unlinkedApproved}','${destination}');
      contextual:=jsonb_set(jsonb_set(payload,'{destinationSelection,cityId}','"Q98765432102"'),
        '{destinationSelection,place}','{"id":"${unlinkedPlace}","qid":"Q98765432103"}');
      ledger_before:=(select count(*) from kinnso_internal.journey_flow_events);
      set local role authenticated;
      imported:=public.import_local_trip('${unlinkedRequest}','local:unlinked:${unlinked}',contextual);
      if imported->'destinationId' is distinct from 'null'::jsonb
        or imported#>>'{days,0,stops,0,title}' is distinct from 'Station'
        then raise exception 'contextual receipt lost the valid unlinked itinerary'; end if;
      unlinked_id:=(imported->>'id')::uuid;
      unlinked_proof:=imported->>'journeyProof';
      if unlinked_proof !~ '^[0-9a-f]{64}$' then raise exception 'contextual receipt lost its transient proof'; end if;
      if public.import_local_trip('${unlinkedRequest}','local:unlinked:${unlinked}',contextual) is distinct from imported
        then raise exception 'unlinked receipt replay changed'; end if;
      legacy_result:=public.import_local_trip('${legacyRequest}','local:legacy:${legacyRequest}',payload-'destinationSelection');
      if legacy_result ? 'journeyProof' then raise exception 'legacy import gained a proof'; end if;
      legacy_id:=(legacy_result->>'id')::uuid;
      legacy_result:=public.import_local_trip('${legacyRequest}','local:legacy:${legacyRequest}',contextual);
      if legacy_result ? 'journeyProof' or legacy_result->>'id' <> legacy_id::text
        then raise exception 'legacy upgrade replay gained contextual authority'; end if;
      reset role;
      if (select count(*) from kinnso_internal.journey_flow_events)<>ledger_before
        then raise exception 'measurement-off imports wrote journey data'; end if;
      if exists(select from kinnso_internal.trip_requests where result ? 'journeyProof')
        then raise exception 'transient import proof was persisted'; end if;
      perform ${record('plan_started',{id:unlinked,surface:'place',content:'Q98765432103',city:'Q98765432102'})};
      perform ${record('planner_opened',{id:unlinked,surface:'place',content:'Q98765432103',source:'unknown',city:'Q98765432102'})};
      update kinnso_internal.journey_flow_events set recorded_at=now()-case stage
        when 'plan_started' then interval '2 hours' else interval '1 hour' end
        where flow_digest=kinnso_internal.request_digest('${unlinked}')
          and stage in ('plan_started','planner_opened');
      perform ${record('device_trip_saved',{id:unlinked,surface:'place',content:'Q98765432103',city:'Q98765432102',source:'unknown',subject:other})};
      update public.trips set destination_id='${destination}' where id=unlinked_id;
      ${reject(`public.record_kinnso_journey_flow('${unlinked}','account_trip_saved','unknown','place','en',
        'Q98765432103',unlinked_id,null,'Q98765432102','ok',unlinked_proof)`)}
      update public.trips set destination_id=null where id=unlinked_id;
      if public.record_kinnso_journey_flow('${unlinked}','account_trip_saved','unknown','place','en','Q98765432103',
        unlinked_id,null,'Q98765432102','ok',unlinked_proof) <> '{"accepted":true,"replayed":false}'::jsonb
        or public.record_kinnso_journey_flow('${unlinked}','account_trip_saved','unknown','place','en','Q98765432103',
        unlinked_id,null,'Q98765432102','ok',unlinked_proof) <> '{"accepted":true,"replayed":true}'::jsonb
        then raise exception 'unlinked save replay must deduplicate'; end if;
      if (select count(*) from kinnso_internal.journey_flow_events
          where flow_digest=kinnso_internal.request_digest('${unlinked}')
            and stage='account_trip_saved' and destination_id is null and outcome='ok')<>1
        then raise exception 'confirmed null-destination import must count once'; end if;
      insert into public.trips(id,owner_user_id,title) values ('${unrelated}','${traveller}','Unrelated trip');
      ${reject(`public.record_kinnso_journey_flow('${unlinked}','account_trip_saved','unknown','place','en',
        'Q98765432103','${unrelated}'::uuid,null,'Q98765432102','ok',unlinked_proof)`)}
      ${reject(`public.record_kinnso_journey_flow('${unlinked}','account_trip_saved','unknown','place','en',
        'Q98765432103',legacy_id,null,'Q98765432102','ok')`)}
      ${reject(`public.record_kinnso_journey_flow('${unlinked}','account_trip_saved','unknown','place','en',
        'Q98765432103',legacy_id,null,'Q98765432102','ok','${'b'.repeat(64)}')`)}
      ${reject(record('shelf_observed',{id:unlinked,surface:'place',content:'Q98765432103',city:'Q98765432102',subject:other,outcome:'empty',source:'unknown'}))}
      ${reject(record('matched_guide_opened',{id:unlinked,surface:'place',content:'Q98765432103',city:'Q98765432102',subject:guide,guideId:guide,source:'unknown'}))}

      -- An eligible earlier flow still cannot credit a trip already saved by another flow.
      perform ${record('plan_started',{id:otherFlow,surface:'place',content:'Q98765432103',city:'Q98765432102'})};
      perform ${record('planner_opened',{id:otherFlow,surface:'place',content:'Q98765432103',city:'Q98765432102',source:'unknown'})};
      update kinnso_internal.journey_flow_events set recorded_at=now()-case stage
        when 'plan_started' then interval '3 hours' else interval '2 hours' end
        where flow_digest=kinnso_internal.request_digest('${otherFlow}')
          and stage in ('plan_started','planner_opened');
      ${reject(`public.record_kinnso_journey_flow('${otherFlow}','account_trip_saved','unknown','place','en',
        'Q98765432103',unlinked_id,null,'Q98765432102','ok',unlinked_proof)`)}

      -- A trip created by an earlier measurement-off import cannot be credited to a later flow.
      set local role authenticated;
      imported:=public.import_local_trip('${timingRequest}','local:timing:${timingFlow}',contextual);
      timing_id:=(imported->>'id')::uuid;
      timing_proof:=imported->>'journeyProof';
      reset role;
      if timing_proof !~ '^[0-9a-f]{64}$' then raise exception 'timing import lost its proof'; end if;
      update kinnso_internal.trip_requests set created_at=now()-interval '30 minutes' where trip_id=timing_id;
      perform ${record('plan_started',{id:timingFlow,surface:'place',content:'Q98765432103',city:'Q98765432102'})};
      perform ${record('planner_opened',{id:timingFlow,surface:'place',content:'Q98765432103',city:'Q98765432102',source:'unknown'})};
      ${reject(`public.record_kinnso_journey_flow('${timingFlow}','account_trip_saved','unknown','place','en',
        'Q98765432103',timing_id,null,'Q98765432102','ok',timing_proof)`)}
      if exists(select from kinnso_internal.journey_flow_events where flow_digest=kinnso_internal.request_digest('${timingFlow}')
        and stage='account_trip_saved') then raise exception 'later flow credited an earlier import'; end if;

      -- A linked receipt must agree with the current approved destination.
      perform ${record('plan_started',{id:linkedFlow})};
      perform ${record('planner_opened',{id:linkedFlow,source:'unknown'})};
      update kinnso_internal.journey_flow_events set recorded_at=now()-case stage
        when 'plan_started' then interval '2 hours' else interval '1 hour' end
        where flow_digest=kinnso_internal.request_digest('${linkedFlow}')
          and stage in ('plan_started','planner_opened');
      set local role authenticated;
      imported:=public.import_local_trip('${linkedRequest}','local:linked:${linkedFlow}',payload);
      if imported->>'destinationId' is distinct from '${destination}' then raise exception 'linked import lost its destination'; end if;
      linked_id:=(imported->>'id')::uuid;
      linked_proof:=imported->>'journeyProof';
      if linked_proof !~ '^[0-9a-f]{64}$' then raise exception 'linked import lost its proof'; end if;
      reset role;
      insert into public.destinations(id,slug,name,status,published_at)
        values ('${destination2}','city-${destination2}','City ${destination2}','published',now());
      update public.places set destination_id='${destination2}' where id='${place}';
      update public.kinnso_trip_destination_approvals set destination_id='${destination2}' where city_qid='Q98765432101';
      ${reject(`public.record_kinnso_journey_flow('${linkedFlow}','account_trip_saved','unknown','city','en',
        'Q98765432101',linked_id,null,'Q98765432101','ok',linked_proof)`)}
      update public.places set destination_id='${destination}' where id='${place}';
      update public.kinnso_trip_destination_approvals set destination_id='${destination}' where city_qid='Q98765432101';
      delete from public.kinnso_trip_destination_approvals where city_qid='Q98765432101';
      ${reject(`public.record_kinnso_journey_flow('${linkedFlow}','account_trip_saved','unknown','city','en',
        'Q98765432101',linked_id,null,'Q98765432101','ok',linked_proof)`)}
      insert into public.kinnso_trip_destination_approvals values ('Q98765432101','${place}','${destination}');
      if public.record_kinnso_journey_flow('${linkedFlow}','account_trip_saved','unknown','city','en',
        'Q98765432101',linked_id,null,'Q98765432101','ok',linked_proof) <> '{"accepted":true,"replayed":false}'::jsonb
        then raise exception 'restored linked approval rejected its receipt'; end if;
      perform ${record('device_trip_saved',{id:linkedFlow,subject:other,source:'unknown'})};
      perform ${record('shelf_observed',{id:linkedFlow,subject:other,outcome:'ready',source:'unknown'})};
      if not exists(select from kinnso_internal.journey_flow_events
        where flow_digest=kinnso_internal.request_digest('${linkedFlow}') and stage='shelf_observed'
          and subject_digest=kinnso_internal.request_digest('${other}'))
        then raise exception 'linked account import blocked a device shelf'; end if;

      -- The same null-destination authority is retained when a selected place's membership is withdrawn.
      update public.places set status='hidden' where id='${place}';
      contextual:=jsonb_set(payload,'{destinationSelection,place}','{"id":"${place}","qid":"Q98765432101"}');
      set local role authenticated;
      imported:=public.import_local_trip('${withdrawnRequest}','local:withdrawn:${withdrawnFlow}',contextual);
      if imported->'destinationId' is distinct from 'null'::jsonb then raise exception 'withdrawn membership linked a destination'; end if;
      unlinked_id:=(imported->>'id')::uuid;
      withdrawn_proof:=imported->>'journeyProof';
      if withdrawn_proof !~ '^[0-9a-f]{64}$' then raise exception 'withdrawn import lost its transient proof'; end if;
      reset role;
      perform ${record('plan_started',{id:withdrawnFlow,surface:'place',content:'Q98765432101'})};
      perform ${record('planner_opened',{id:withdrawnFlow,surface:'place',content:'Q98765432101',source:'unknown'})};
      update kinnso_internal.journey_flow_events set recorded_at=now()-case stage
        when 'plan_started' then interval '2 hours' else interval '1 hour' end
        where flow_digest=kinnso_internal.request_digest('${withdrawnFlow}')
          and stage in ('plan_started','planner_opened');
      perform public.record_kinnso_journey_flow('${withdrawnFlow}','account_trip_saved','unknown','place','en','Q98765432101',
        unlinked_id,null,'Q98765432101','ok',withdrawn_proof);
      if not exists(select from kinnso_internal.journey_flow_events where flow_digest=kinnso_internal.request_digest('${withdrawnFlow}')
        and stage='account_trip_saved' and destination_id is null)
        then raise exception 'withdrawn place import did not retain null destination authority'; end if;
      ${reject(`public.record_kinnso_journey_flow('${withdrawnFlow}','shelf_observed','unknown','place','en',
        'Q98765432101',unlinked_id,null,'Q98765432101','empty')`)}
      ${reject(record('matched_guide_opened',{id:withdrawnFlow,surface:'place',content:'Q98765432101',subject:guide,guideId:guide,source:'unknown'}))}
      if exists(select from kinnso_internal.trip_requests where result ? 'journeyProof')
        then raise exception 'transient import proof was persisted'; end if;
    end $checks$;
    rollback;`;
  execFileSync('docker',['exec','-i',identity.dbId,'psql','-U','postgres','-Xq','-v','ON_ERROR_STOP=1'],
    {input,windowsHide:true});
});
