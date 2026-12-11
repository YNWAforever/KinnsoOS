import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const require = createRequire(import.meta.url), owner = '00000000-0000-4000-8000-000000000001', id = '00000000-0000-4000-8000-000000000002';
async function handler(path) {
 const r = await build({ entryPoints: [fileURLToPath(new URL(path, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'cjs', external:['next/server','next/headers'],plugins: [{ name: 'author-session', setup(b) {
  b.onResolve({ filter: /supabase\/server$/ }, () => ({ path: 'fixture', namespace: 'test' }));
  b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ loader: 'js', contents: `export async function serverClient(){return globalThis.__creatorRouteClient}` }));
 } }] });
 const module = { exports: {} }; new Function('require', 'module', 'exports', r.outputFiles[0].text)(require, module, module.exports); return module.exports;
}
const guide = await handler('../app/api/creator/guides/[id]/route.ts'), publish = await handler('../app/api/creator/guides/[id]/publish/route.ts'), profile = await handler('../app/api/creator/profile/route.ts'), price = await handler('../app/api/creator/guides/[id]/price/route.ts'), list = await handler('../app/api/creator/guides/route.ts'), unpublish = await handler('../app/api/creator/guides/[id]/unpublish/route.ts'), discard = await handler('../app/api/creator/guides/[id]/discard/route.ts'), draftAttest = await handler('../app/api/creator/guides/[id]/draft-attest/route.ts');
function setup(t, { enabled = true, revoked = false, error = null, roles = ['creator'] } = {}) {
 const env = { KINNSO_SUPABASE_URL: 'https://test.supabase.co', KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://test.supabase.co', KINNSO_LEGACY_AUTH_ORIGIN: 'https://test.supabase.co', KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', KINNSO_SITE_URL: 'https://journeys.example', KINNSO_ENABLED_CAPABILITIES: enabled ? 'creator' : '' };
 const previous = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]])); Object.assign(process.env, env);
 const calls = [];
 globalThis.__creatorRouteClient = { auth: { getUser: async () => ({ data: { user: { id: owner } } }) }, rpc: async (name, args) => { calls.push({ name, args }); return name === 'kinnso_actor' ? { data: revoked ? null : { id: owner, roles }, error: revoked ? { message: 'unauthenticated' } : null } : { data: { id, revision: 2 }, error }; } };
 t.after(() => { delete globalThis.__creatorRouteClient; for (const [k, v] of Object.entries(previous)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }); return calls;
}
const context = { params: Promise.resolve({ id }) };
const request = (body, origin = 'https://journeys.example', method = 'PUT') => new Request('https://journeys.example/api/creator/guides/' + id, { method, headers: { Host: 'journeys.example', Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const body = () => ({ requestId: id, expectedRevision: 1, payload: { title: 'Own authored route' } });
test('creator write rechecks authoritative session and delegates its bounded payload to the atomic draft command', async t => {
 const calls = setup(t), r = await guide.PUT(request(body()), context); assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /private, no-store/);
 assert.deepEqual(calls.map(c => c.name), ['kinnso_actor', 'save_kinnso_guide_draft', 'save_kinnso_walk_intent']); assert.equal(calls[1].args.p_draft_id, id); assert.equal(calls[1].args.p_expected_revision, 1); assert.equal(calls[1].args.p_request_id, id); assert.deepEqual(calls[2].args, {p_guide_id: id, p_destination_slug: null});
});
test('creator origin and capability gates deny writes before contacting the backend', async t => {
 let calls = setup(t); assert.equal((await guide.PUT(request(body(), 'https://foreign.example'), context)).status, 403); assert.equal(calls.length, 0);
 process.env.KINNSO_ENABLED_CAPABILITIES = ''; assert.equal((await guide.PUT(request(body()), context)).status, 503); assert.equal(calls.length, 0);
});
test('revoked server session cannot replay a previously successful creator request', async t => {
 const calls = setup(t, { revoked: true }); assert.equal((await publish.POST(request({ requestId: id, expectedRevision: 1 }, undefined, 'POST'), context)).status, 401); assert.deepEqual(calls.map(c => c.name), ['kinnso_actor']);
});
test('draft revision conflict stays a conflict and does not expose backend metadata', async t => {
 setup(t, { error: { message: 'revision_conflict private audit detail', code: 'P0001' } }); const r = await guide.PUT(request(body()), context); assert.equal(r.status, 409); const text = await r.text(); assert.match(text, /CONFLICT/); assert.doesNotMatch(text, /private audit/);
});
test('guide list rejects a malformed cursor and uses the recency command for a valid one', async t => {
 const calls = setup(t);
 assert.equal((await list.GET(new Request('https://journeys.example/api/creator/guides?after=not-a-cursor'))).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
 const cursor = Buffer.from(JSON.stringify({ updatedAt: '2026-11-17T02:00:00.000Z', id })).toString('base64url');
 assert.equal((await list.GET(new Request('https://journeys.example/api/creator/guides?after=' + cursor))).status, 200);
 assert.deepEqual(calls.filter(c => c.name === 'list_kinnso_creator_guides')[0].args, { p_after_at: '2026-11-17T02:00:00.000Z', p_after_id: id });
});
test('unpublish validates its revision and delegates to the explicit lifecycle command', async t => {
 const calls = setup(t);
 assert.equal((await unpublish.POST(request({ requestId: id, expectedRevision: 0 }, undefined, 'POST'), context)).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
 const r = await unpublish.POST(request({ requestId: id, expectedRevision: 2 }, undefined, 'POST'), context);
 assert.equal(r.status, 200);
 assert.deepEqual(calls.filter(c => c.name === 'unpublish_kinnso_guide')[0].args, { p_guide_id: id, p_expected_revision: 2, p_request_id: id });
});
test('draft attestation validates its revision and delegates to the saved-revision command', async t => {
 const calls = setup(t);
 const bodyValue = { expectedRevision: 2, rightsBasis: 'original', statement: 'x'.repeat(40) };
 assert.equal((await draftAttest.POST(request({ ...bodyValue, expectedRevision: 0 }, undefined, 'POST'), context)).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
 const r = await draftAttest.POST(request(bodyValue, undefined, 'POST'), context);
 assert.equal(r.status, 201);
 assert.deepEqual(calls.filter(c => c.name === 'attest_kinnso_guide_draft')[0].args, { p_guide_id: id, p_expected_revision: 2, p_rights_basis: 'original', p_statement: 'x'.repeat(40) });
});
test('draft attestation reports licensed content without a source', async t => {
 setup(t, { error: { message: 'source_required' } });
 const r = await draftAttest.POST(request({ expectedRevision: 2, rightsBasis: 'licensed', statement: 'x'.repeat(40) }, undefined, 'POST'), context);
 assert.equal(r.status, 422);
 assert.match(await r.text(), /SOURCE_REQUIRED/);
});
test('discard validates its revision and delegates to the never-published-only command', async t => {
 const calls = setup(t);
 assert.equal((await discard.POST(request({ requestId: id, expectedRevision: 0 }, undefined, 'POST'), context)).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
 const r = await discard.POST(request({ requestId: id, expectedRevision: 2 }, undefined, 'POST'), context);
 assert.equal(r.status, 200);
 assert.deepEqual(calls.filter(c => c.name === 'discard_kinnso_guide_draft')[0].args, { p_guide_id: id, p_expected_revision: 2, p_request_id: id });
});
test('discard refuses a guide with published history', async t => {
 setup(t, { error: { message: 'guide_published' } });
 const r = await discard.POST(request({ requestId: id, expectedRevision: 2 }, undefined, 'POST'), context);
 assert.equal(r.status, 409);
 assert.match(await r.text(), /CONFLICT/);
});
test('creator identity injection and oversized chunked payloads never reach a write command', async t => {
 const calls = setup(t); assert.equal((await guide.PUT(request({ ...body(), actorId: owner }), context)).status, 400);
 assert.equal((await guide.PUT(request({ ...body(), payload: { title: 'x'.repeat(262145) } }), context)).status, 400); assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
});
test('manual profile submission requires an explicit confirmation and never auto-publishes an AI draft', async t => {
 const calls = setup(t); assert.equal((await profile.POST(request({ requestId: id, profile: {}, confirmed: false }, undefined, 'POST'))).status, 400); assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
});
test('manual profile submission requires a request id before the confirm command', async t => {
 const calls = setup(t);
 assert.equal((await profile.POST(request({ profile: {}, confirmed: true }, undefined, 'POST'))).status, 400);
 assert.equal((await profile.POST(request({ requestId: 'active', profile: {}, confirmed: true }, undefined, 'POST'))).status, 400);
 assert.equal((await profile.POST(request({ requestId: null, profile: {}, confirmed: true }, undefined, 'POST'))).status, 400);
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
});
test('creator price read returns the guide price plus the payments flag without caching it', async t => {
 const calls = setup(t); const r = await price.GET(request(undefined, undefined, 'GET'), context);
 assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /private, no-store/);
 assert.deepEqual(calls.map(c => c.name), ['kinnso_actor', 'kinnso_creator_guide_price']);
 assert.equal(calls[1].args.p_guide_id, id);
});
test('an actor without the creator role can neither read nor write a price', async t => {
 const calls = setup(t, { roles: [] });
 assert.equal((await price.GET(request(undefined, undefined, 'GET'), context)).status, 403);
 assert.equal((await price.PUT(request({ priceMinor: 50000 }), context)).status, 403);
 assert.deepEqual(calls.map(c => c.name), ['kinnso_actor', 'kinnso_actor']);
});
test('creator price writes validate the bounded payload before the RPC', async t => {
 const calls = setup(t);
 for (const body of [{}, { priceMinor: 1.5 }, { priceMinor: '50000' }, { priceMinor: 50 }, { priceMinor: 50000, currency: 'HKD' }, { other: 1 }])
  assert.equal((await price.PUT(request(body), context)).status, 400, JSON.stringify(body));
 assert.equal(calls.filter(c => c.name !== 'kinnso_actor').length, 0);
});
test('creator price writes pass an absolute minor-unit amount and can clear it', async t => {
 const calls = setup(t);
 assert.equal((await price.PUT(request({ priceMinor: 50000 }), context)).status, 200);
 assert.equal((await price.PUT(request({ priceMinor: null }), context)).status, 200);
 assert.deepEqual(calls.filter(c => c.name === 'kinnso_creator_set_guide_price').map(c => c.args.p_price_minor), [50000, null]);
});
test('a disabled payments flag refuses a direct price write and never claims success', async t => {
 setup(t, { error: { message: 'payments_disabled', code: 'P0001' } });
 const r = await price.PUT(request({ priceMinor: 50000 }), context); assert.equal(r.status, 403);
 const text = await r.text(); assert.match(text, /FORBIDDEN/); assert.doesNotMatch(text, /payments_disabled/);
});
