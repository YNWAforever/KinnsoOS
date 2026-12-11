import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import { attestFixtureDraft,admin, fixture} from './local-fixtures.mjs';
import {enabledPilotPlan} from '../../lib/walks/plans.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
const ok = async promise => { const r = await promise; assert.equal(r.error, null, JSON.stringify(r.error)); return r.data; };
const internal = text => execFileSync('docker',['exec',process.env.KINNSO_TEST_DB_CONTAINER,'psql','-U','postgres','-d','postgres','-X','-q','-v','ON_ERROR_STOP=1','-c',text],{stdio:'ignore'});

for (const locale of ['zh-hk','zh-tw']) test(`${locale} consented walk events are gated on a live approval and aggregate per walk`, async () => {
  const plan = enabledPilotPlan(locale);
  const destinationSlug = `synthetic-events-${randomUUID().slice(0,8)}`;
  const f = await fixture();
  let opsMember, opsUserId, guideId;
  const walkId = `synthetic-events-${randomUUID().slice(0,8)}`;
  try {
    const {client, id: creatorId} = await f.actor(true);
    const ops = await f.actor();
    opsUserId = ops.id;
    opsMember = (await ok(admin.from('kinnso_ops_members').insert({user_id:ops.id, display_name:'Synthetic event reviewer', role:'admin'}).select('id').single())).id;
    await ok(admin.from('creators').update({handle:creatorId, public_profile:{languages:[locale]}}).eq('id',creatorId));
    await ok(admin.from('destinations').insert({slug:destinationSlug, name:'Synthetic event destination', match_terms:['Synthetic event destination'],
      status:'published', published_at:new Date().toISOString(), sort_order:-100}));
    guideId = randomUUID();
    const command = async (name, args) => { const r = await client.rpc(name, args); assert.equal(r.error?.message, undefined, r.error?.message); return r.data; };
    const stops = plan.stops.map(({name, detail}) => ({title:name, description:detail, placeId:null, startMinuteOfDay:null, durationMinutes:null}));
    const payload = { title:`Synthetic ${locale} events`, city:'Synthetic', summary:'Synthetic local verification', content:{days:[{offset:0,title:'Walk',stops}]}};
    const draft = await command('save_kinnso_guide_draft', {p_draft_id:guideId, p_expected_revision:0, p_request_id:randomUUID(), p_payload:payload});
    await attestFixtureDraft(client,guideId,draft.revision);
    const first = await command('publish_kinnso_guide_draft', {p_draft_id:guideId, p_expected_revision:draft.revision, p_request_id:randomUUID()});

    const sessionId = randomUUID(), flowId = randomUUID();
    const event = (phase, patch = {}) => ({phase, requestId:flowId, sessionId, flowId, walkId, ...patch});
    const record = value => admin.rpc('record_kinnso_pilot_event', {p_actor_id:null, p_event:value});
    const denied = async value => { const r = await record(value); return r.error ? {error:r.error.message} : r.data; };
    assert.deepEqual(await denied(event('walk_viewed')), {accepted:false});

    await ok(ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:first.snapshot.version}}));
    assert.deepEqual((await record(event('walk_viewed'))).data, {accepted:true, replayed:false});
    assert.deepEqual((await record(event('walk_viewed'))).data, {accepted:true, replayed:true});
    assert.equal((await denied(event('walk_viewed', {requestId:flowId, sessionId:randomUUID()}))).error, undefined);
    assert.equal((await denied(event('walk_viewed', {walkId:'other-walk'}))).accepted, false);
    assert.equal((await denied(event('walk_viewed', {guideId:guideId}))).error, 'invalid_pilot_event');
    assert.equal((await denied(event('walk_viewed', {walkId:'not a walk'}))).error, 'invalid_pilot_event');
    for (const phase of ['walk_saved','walk_stop_visited','walk_completed','walk_trip_copy']) {
      assert.deepEqual((await record({...event(phase), requestId:randomUUID()})).data, {accepted:true, replayed:false});
    }

    const metrics = await ok(ops.client.rpc('get_kinnso_walk_metrics', {p_day:new Date().toISOString().slice(0,10)}));
    const row = metrics.walks.find(value => value.walkId === walkId);
    assert.deepEqual({views:row.views, sessions:row.sessions, saves:row.saves, firstStops:row.firstStops, completed:row.completed, tripCopies:row.tripCopies},
      {views:2, sessions:2, saves:1, firstStops:1, completed:1, tripCopies:1});
    assert.equal((await client.rpc('get_kinnso_walk_metrics', {p_day:new Date().toISOString().slice(0,10)})).error?.message, 'forbidden');

    stops.reverse();
    const edit = await command('save_kinnso_guide_draft', {p_draft_id:guideId, p_expected_revision:first.draft.revision, p_request_id:randomUUID(), p_payload:payload});
    await attestFixtureDraft(client,guideId,edit.revision);
    const second = await command('publish_kinnso_guide_draft', {p_draft_id:guideId, p_expected_revision:edit.revision, p_request_id:randomUUID()});
    assert.equal(second.snapshot.version, first.snapshot.version + 1);
    assert.equal((await denied({...event('walk_viewed'), requestId:randomUUID()})).accepted, false);
    await ok(ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:second.snapshot.version}}));
    assert.deepEqual((await record({...event('walk_viewed'), requestId:randomUUID()})).data, {accepted:true, replayed:false});
  } finally {
    internal(`delete from kinnso_internal.pilot_events where walk_id='${walkId}';`);
    if (opsMember) await ok(admin.from('ops_audit_log').delete().eq('actor_ops_member_id', opsMember));
    if (opsUserId) internal(`delete from kinnso_internal.walk_publication_requests where actor_id='${opsUserId}';`);
    if (opsMember) internal(`delete from kinnso_internal.walk_publications where walk_id='${walkId}' and decided_by_ops_member_id='${opsMember}';`);
    if (opsMember) await ok(admin.from('kinnso_ops_members').delete().eq('id', opsMember));
    if (guideId) await admin.from('guides').delete().eq('id', guideId);
    await admin.from('destinations').delete().eq('slug', destinationSlug);
    await f.cleanup();
  }
});
