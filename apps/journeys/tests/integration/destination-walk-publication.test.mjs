import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { attestFixtureDraft, admin, fixture } from './local-fixtures.mjs';
import { enabledPilotPlan } from '../../lib/walks/plans.ts';
import { readPilotWalk } from '../../lib/walks/published-walk.ts';

for (const [locale, city] of [['zh-hk', '香港'], ['zh-tw', 'Taipei']]) {
  test(`${city} walk reads only published revisions, follows a reorder and disappears on withdrawal`, async () => {
    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
    const plan = enabledPilotPlan(locale);
    const f = await fixture();
    try {
      const { client, id: actorId } = await f.actor(true);
      const profile = await admin.from('creators').update({handle:actorId, public_profile:{languages:[locale]}}).eq('id',actorId).select('id').single();
      assert.equal(profile.data?.id, actorId);
      const id = randomUUID();
      const env = { ...process.env, KINNSO_ENVIRONMENT: 'local', KINNSO_SUPABASE_URL: process.env.SUPABASE_URL,
        KINNSO_APPROVED_SUPABASE_ORIGIN: process.env.SUPABASE_URL, KINNSO_LEGACY_AUTH_ORIGIN: process.env.SUPABASE_URL,
        KINNSO_SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_ANON_KEY, [plan.guideEnv]: id };
      const read = () => readPilotWalk(plan, env);
      const commands = async (name, args) => {
        const result = await client.rpc(name, args);
        assert.equal(result.error?.message, undefined);
        return result.data;
      };
      const stops = plan.stops.map(({name, detail}) => ({title:name, description:detail, placeId:null, startMinuteOfDay:null, durationMinutes:null}));
      const payload = { title: `Synthetic ${city} walk`, city, summary:'Local publication verification', content:{days:[{offset:0,title:'Walk',stops}]}};
      const save = revision => commands('save_kinnso_guide_draft', {p_draft_id:id, p_expected_revision:revision, p_request_id:randomUUID(), p_payload:payload});
      const publish = async revision => {
        await attestFixtureDraft(client,id,revision);
        return commands('publish_kinnso_guide_draft', {p_draft_id:id, p_expected_revision:revision, p_request_id:randomUUID()});
      };
      const draft = await save(0);
      assert.deepEqual(await read(), {state:'missing'});
      const first = await publish(draft.revision);
      const publicRead = await read();
      assert.equal(publicRead.state, 'ready');
      const {walk} = publicRead;
      assert.equal(walk.credit.version, 1);
      assert.equal(walk.credit.name, first.snapshot.creator.name);
      assert.deepEqual(walk.stops.map(s=>s.name), stops.map(s=>s.title));
      const marked = walk.stops[0].id;
      const revisedDirection = 'Use the marked pedestrian entrance.';
      stops[0].description = revisedDirection;
      stops.reverse();
      const edit = await save(first.draft.revision);
      assert.deepEqual((await read()).walk, walk);
      await publish(edit.revision);
      const revised = (await read()).walk;
      assert.equal(revised.credit.version, 2);
      assert.equal(revised.stops[2].detail, revisedDirection);
      assert.equal(revised.stops[2].id, marked);
      assert.notEqual(revised.stops[0].id, marked);
      await commands('withdraw_guide_versions', {p_guide_id:id});
      assert.deepEqual(await read(), {state:'missing'});
    } finally { await f.cleanup(); }
  });
}
