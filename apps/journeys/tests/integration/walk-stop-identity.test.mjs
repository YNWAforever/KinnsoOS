import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

// Exercise the upgrade against both a migrated database and an older local fixture.
// The migration and fixture share a rollback-only transaction.
test('an editor can distinguish two identical legacy visits and replace just one of them', () => {
  const { dbContainer } = verifyTestTarget();
  const migration = readFileSync(new URL('../../../../supabase/migrations/20261125013411_kinnso_walk_stop_identity.sql', import.meta.url), 'utf8');
  const sql = String.raw`begin;
select to_regprocedure('kinnso_internal.walk_guide_content(uuid,integer,jsonb)') is null as apply_migration \gset
\if :apply_migration
${migration}
\endif
do $$
declare
  actor uuid := gen_random_uuid(); guide uuid := gen_random_uuid(); request uuid := gen_random_uuid(); replacement uuid := gen_random_uuid();
  payload jsonb; stops jsonb; original jsonb; draft jsonb; saved jsonb; receipt jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values(actor,actor||'@walk.test',now(),'{}','{}');
  insert into auth.sessions(id,user_id,created_at,updated_at) values(actor,actor,now(),now());
  update public.creators set status='active',display_name='Walk creator',handle='walk-'||actor,public_profile='{}' where id=actor;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated','session_id',actor)::text,true);
  payload := '{"title":"Walk","city":"Taipei","summary":"Local fixture","content":{"days":[{"title":"Day","offset":0,"stops":[]}]}}';
  select jsonb_agg(jsonb_build_object('title',title,'description','Meet at the entrance','placeId',null,'durationMinutes',null,'startMinuteOfDay',null) order by i)
    into stops from unnest(array['Gallery','Gallery','Museum']) with ordinality as s(title,i);
  payload := jsonb_set(payload,'{content,days,0,stops}',stops);
  set local role authenticated;
  perform public.save_kinnso_guide_draft(guide,0,gen_random_uuid(),payload);
  reset role;
  -- Reproduce the rows stored by the original publisher, including fresh per-version IDs.
  original := kinnso_internal.guide_content(payload->'content');
  insert into public.guide_versions(guide_id,version,content) values (guide,1,original);
  update public.guides set status='published',published_at=now() where id=guide;
  update kinnso_internal.guide_drafts set base_version=1,revision=2,updated_at=now() where guide_id=guide;
  set local role authenticated;
  draft := public.get_kinnso_guide_draft(guide);
  if (draft#>>'{walkStopIds,0:0}') is distinct from (original#>>'{days,0,stops,0,id}')
    or (draft#>>'{walkStopIds,0:1}') is distinct from (original#>>'{days,0,stops,1,id}') then raise exception 'identical legacy visits lost their identities'; end if;
  payload := jsonb_set(payload,'{content,days,0,stops}',jsonb_build_array(
    (stops->1)||jsonb_build_object('title','Renamed gallery','walkStopId',draft#>>'{walkStopIds,0:1}'),
    (stops->0)||jsonb_build_object('walkStopId',replacement),
    (stops->2)||jsonb_build_object('walkStopId',draft#>>'{walkStopIds,0:2}')));
  saved := public.save_kinnso_guide_draft(guide,2,request,payload);
  if saved is distinct from public.save_kinnso_guide_draft(guide,2,request,payload) then raise exception 'save replay mismatch'; end if;
  begin
    perform public.save_kinnso_guide_draft(guide,3,gen_random_uuid(),jsonb_set(payload,'{content,days,0,stops,1,walkStopId}',payload#>'{content,days,0,stops,0,walkStopId}'));
    raise exception 'duplicate stop ID accepted';
  exception when others then if sqlerrm <> 'invalid_draft' then raise; end if; end;
  request := gen_random_uuid();
  perform public.attest_kinnso_guide_draft(guide,3,'original','I wrote the original content for this walk identity fixture.');
  receipt := public.publish_kinnso_pilot_guide_draft(guide,3,request);
  if (receipt-'_pilotReplay') is distinct from (public.publish_kinnso_pilot_guide_draft(guide,3,request)-'_pilotReplay') then raise exception 'publish replay mismatch'; end if;
  stops := public.kinnso_guide(guide)#>'{days,0,stops}';
  if (stops->0->>'walkStopId') is distinct from (original#>>'{days,0,stops,1,id}') or (stops->0->>'walkOriginVersion') is distinct from '1'
    or (stops->1->>'walkStopId') is distinct from replacement::text or (stops->1->>'walkOriginVersion') is distinct from '2'
    or (stops->0->>'id') = (original#>>'{days,0,stops,1,id}') then raise exception 'wrong identity after replacement'; end if;
  reset role;
end $$;
rollback;`;
  execFileSync('docker', ['exec','-i',dbContainer,'psql','-X','-q','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'], {input:sql, stdio:['pipe','inherit','inherit']});
});
