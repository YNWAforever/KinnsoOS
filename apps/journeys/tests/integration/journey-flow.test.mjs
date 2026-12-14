import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {fixture} from './local-fixtures.mjs';
import {migrationUrl} from '../packaged-source.mjs';
import {verifyTestTarget} from '../../scripts/verify-test-target.mjs';

test('private ledger enforces transitions, replays, withdrawal, grants and seven-day retention', async () => {
  const {identity} = verifyTestTarget();
  const migration = '20261214150000_kinnso_journey_flow.sql';
  const path = migrationUrl(migration, new URL('../', import.meta.url));
  const sql = readFileSync(path, 'utf8');
  const f = await fixture();
  try {
    const author = await f.actor(true);
    const guide = await f.guide(author, {time:'2020-01-01T00:00:00Z'});
    const other = await f.guide(author, {time:'2020-01-01T00:00:00Z'});
    const flow = randomUUID(), trip = randomUUID(), second = randomUUID();
    const record = (stage, {id=flow, source='google', surface='city', locale='en', content='Q1490', subject=null, guideId=null}={}) =>
      'public.record_kinnso_journey_flow(' + [id,stage,source,surface,locale,content,subject,guideId]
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
      select to_regclass('kinnso_internal.journey_flow_events') is null as install \\gset
      \\if :install
      ${sql}
      \\endif
      do $checks$
      declare
        role_name text;
        fn regprocedure;
        digest text := kinnso_internal.request_digest('${flow}');
      begin
        foreach role_name in array array['anon','authenticated','service_role'] loop
          if has_table_privilege(role_name,'kinnso_internal.journey_flow_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            then raise exception 'direct table grant'; end if;
          foreach fn in array array[
            'public.record_kinnso_journey_flow(uuid,text,text,text,text,text,uuid,uuid)'::regprocedure,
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
        ${reject(record('trip_returned',{subject:trip}))}
        update kinnso_internal.journey_flow_events set recorded_at=now()-interval '25 hours'
          where flow_digest=digest and stage='account_trip_saved';
        ${reject(record('trip_returned',{subject:second}))}
        perform ${record('trip_returned',{source:null,subject:trip})};
        if not exists(select from kinnso_internal.journey_flow_events where flow_digest=digest
          and stage='trip_returned' and source='google' and subject_digest=kinnso_internal.request_digest('${trip}'))
          then raise exception 'lost attribution or incorrect trip digest'; end if;
        ${reject(record('matched_guide_opened',{subject:trip,guideId:guide}))}
        ${reject(opened(flow))}
        ${reject(opened(trip))}
        ${reject(record('booking_interest',{subject:guide,guideId:guide}))}
        perform ${opened(guide)};
        perform ${opened(guide)};
        perform ${opened(other)};
        perform ${record('matched_guide_bookmarked',{subject:guide,guideId:guide})};
        perform ${record('booking_interest',{subject:guide,guideId:guide})};
        if (select count(*) from kinnso_internal.journey_flow_events where flow_digest=digest) <> 9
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
      end $checks$;
      rollback;`;
    execFileSync('docker',['exec','-i',identity.dbId,'psql','-U','postgres','-Xq','-v','ON_ERROR_STOP=1'],
      {input,windowsHide:true});
  } finally { await f.cleanup(); }
});
