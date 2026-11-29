import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {admin, anonymous, fixture} from './local-fixtures.mjs';
import {enabledPilotPlan} from '../../lib/walks/plans.ts';
import {readPilotWalk, readWalkForDestination} from '../../lib/walks/published-walk.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
const ok = async promise => { const r = await promise; assert.equal(r.error, null, JSON.stringify(r.error)); return r.data; };
const internal = text => execFileSync('docker',['exec',process.env.KINNSO_TEST_DB_CONTAINER,'psql','-U','postgres','-d','postgres','-X','-q','-v','ON_ERROR_STOP=1','-c',text],{stdio:'ignore'});
const readEnv = {...process.env, KINNSO_ENVIRONMENT:'local', KINNSO_SUPABASE_URL:process.env.SUPABASE_URL,
  KINNSO_APPROVED_SUPABASE_ORIGIN:process.env.SUPABASE_URL, KINNSO_LEGACY_AUTH_ORIGIN:process.env.SUPABASE_URL,
  KINNSO_SUPABASE_PUBLISHABLE_KEY:process.env.SUPABASE_ANON_KEY};

for (const locale of ['zh-hk','zh-tw']) test(`${locale} operations approval publishes one destination walk and a newer creator version revokes it`, async () => {
  const plan = enabledPilotPlan(locale);
  const walkId = plan.id;
  const destinationSlug = `synthetic-dest-${randomUUID().slice(0,8)}`;
  const f = await fixture();
  let opsMember, opsUserId, guideId;
  try {
    const {client, id: creatorId} = await f.actor(true);
    const ops = await f.actor();
    opsUserId = ops.id;
    opsMember = (await ok(admin.from('kinnso_ops_members').insert({user_id:ops.id, display_name:'Synthetic walk reviewer', role:'admin'}).select('id').single())).id;
    await ok(admin.from('creators').update({handle:creatorId, public_profile:{languages:[locale]}}).eq('id',creatorId));
    await ok(admin.from('destinations').insert({slug:destinationSlug, name:'Synthetic West Kowloon', match_terms:['Synthetic West Kowloon'],
      status:'published', published_at:new Date().toISOString(), sort_order:-100}));

    guideId = randomUUID();
    const command = async (name, args) => { const r = await client.rpc(name, args); assert.equal(r.error?.message, undefined, r.error?.message); return r.data; };
    const stops = plan.stops.map(({name, detail}) => ({title:name, description:detail, placeId:null, startMinuteOfDay:null, durationMinutes:null}));
    const payload = { title:`Synthetic ${locale} walk`, city:'Synthetic', summary:'Synthetic local verification', content:{days:[{offset:0,title:'Walk',stops}]}};
    const draft = await command('save_kinnso_guide_draft', {p_draft_id:guideId, p_expected_revision:0, p_request_id:randomUUID(), p_payload:payload});
    const first = await command('publish_kinnso_guide_draft', {p_draft_id:guideId, p_expected_revision:draft.revision, p_request_id:randomUUID()});

    assert.equal((await ok(anonymous.rpc('get_kinnso_walk_publication',{p_walk_id:walkId}))), null);
    assert.deepEqual(await readPilotWalk(plan, readEnv).then(result => ({state:result.state, source:result.source})), {state:'ready', source:'reviewed'});

    const approve = (patch={}) => ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:first.snapshot.version, reason:'Synthetic local review', ...patch}});
    assert.equal((await client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:1}})).error?.message, 'forbidden');
    const moderator = await f.actor();
    await ok(admin.from('kinnso_ops_members').insert({user_id:moderator.id, display_name:'Synthetic walk moderator', role:'moderator'}));
    assert.equal((await moderator.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:1}})).error?.message, 'forbidden');
    await ok(admin.from('kinnso_ops_members').delete().eq('user_id',moderator.id));

    const requestId = randomUUID(), receipt = await ok(ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:requestId, p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:first.snapshot.version, reason:'Synthetic local review'}}));
    assert.deepEqual(receipt, {id:receipt.id, walkId, guideId, guideVersion:first.snapshot.version, status:'approved', articleSlug:null});
    assert.deepEqual(await ok(ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:requestId, p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:first.snapshot.version, reason:'Synthetic local review'}})), receipt);
    assert.equal((await ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:requestId, p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:first.snapshot.version, reason:'Changed retry'}})).error?.message, 'idempotency_conflict');

    const publication = await ok(anonymous.rpc('get_kinnso_walk_publication',{p_walk_id:walkId}));
    assert.deepEqual({walkId:publication.walkId, destinationSlug:publication.destinationSlug, locale:publication.locale,
      guideId:publication.guideId, guideVersion:publication.guideVersion}, {walkId, destinationSlug, locale, guideId, guideVersion:first.snapshot.version});
    const approvedWalk = await readPilotWalk(plan, readEnv);
    assert.equal(approvedWalk.state, 'ready'); assert.equal(approvedWalk.source, 'approved');
    assert.equal(approvedWalk.walk.credit.name, first.snapshot.creator.name);
    assert.deepEqual(approvedWalk.walk.stops.map(stop => stop.name), stops.map(stop => stop.title));
    const destinationWalk = await readWalkForDestination(destinationSlug, plan, readEnv);
    assert.equal(destinationWalk.status, 'ready');
    assert.equal(destinationWalk.walk.credit.guideId, guideId);
    assert.deepEqual(await readWalkForDestination('another-destination', plan, readEnv), {status:'empty'});

    for (const [patch, code] of [
      [{guideVersion:first.snapshot.version + 1}, 'guide_version_stale'],
      [{destinationSlug:'synthetic-missing-destination'}, 'destination_not_found'],
      [{walkId:'not a walk'}, 'invalid_command'],
      [{locale:'en'}, 'invalid_command'],
    ]) {
      assert.equal((await ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'approve',
        walkId, destinationSlug, locale, guideId, guideVersion:first.snapshot.version, ...patch}})).error?.message, code);
    }

    stops.reverse();
    stops[0].description = 'Use the marked side entrance.';
    const edit = await command('save_kinnso_guide_draft', {p_draft_id:guideId, p_expected_revision:first.draft.revision, p_request_id:randomUUID(), p_payload:payload});
    const second = await command('publish_kinnso_guide_draft', {p_draft_id:guideId, p_expected_revision:edit.revision, p_request_id:randomUUID()});
    assert.equal(second.snapshot.version, first.snapshot.version + 1);
    assert.equal((await ok(anonymous.rpc('get_kinnso_walk_publication',{p_walk_id:walkId}))), null);
    const stale = await readPilotWalk(plan, readEnv);
    assert.equal(stale.source, 'reviewed');
    assert.deepEqual(stale.walk, plan);

    await ok(ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'approve',
      walkId, destinationSlug, locale, guideId, guideVersion:second.snapshot.version}}));
    const renewed = await readPilotWalk(plan, readEnv);
    assert.equal(renewed.source, 'approved');
    assert.equal(renewed.walk.credit.version, second.snapshot.version);
    assert.equal(renewed.walk.stops[0].detail, 'Use the marked side entrance.');

    const overview = await ok(ops.client.rpc('get_kinnso_ops_walks'));
    assert.equal(overview.publications.filter(row => row.walkId === walkId && row.status === 'approved').length, 1);
    assert.ok(overview.candidates.some(row => row.guideId === guideId));
    assert.equal((await client.rpc('get_kinnso_ops_walks')).error?.message, 'forbidden');

    await ok(ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'revoke', walkId, reason:'Synthetic revoke'}}));
    assert.equal((await ok(anonymous.rpc('get_kinnso_walk_publication',{p_walk_id:walkId}))), null);
    assert.equal((await readPilotWalk(plan, readEnv)).source, 'reviewed');
    assert.equal((await ops.client.rpc('admin_apply_kinnso_walk_command', {p_request_id:randomUUID(), p_command:{type:'revoke', walkId}})).error?.message, 'walk_not_approved');
    await command('withdraw_guide_versions', {p_guide_id:guideId});
  } finally {
    if (opsMember) await ok(admin.from('ops_audit_log').delete().eq('actor_ops_member_id', opsMember));
    if (opsUserId) internal(`delete from kinnso_internal.walk_publication_requests where actor_id='${opsUserId}';`);
    internal(`delete from kinnso_internal.walk_publications where walk_id='${walkId}' and decided_by_ops_member_id='${opsMember}';`);
    if (opsMember) await ok(admin.from('kinnso_ops_members').delete().eq('id', opsMember));
    if (guideId) await admin.from('guides').delete().eq('id', guideId);
    await admin.from('destinations').delete().eq('slug', destinationSlug);
    await f.cleanup();
  }
});
