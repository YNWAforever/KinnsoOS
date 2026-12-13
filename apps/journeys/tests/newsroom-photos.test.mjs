import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import sharp from 'sharp';

const actor = randomUUID(), session = randomUUID(), id = randomUUID();
const site = 'https://desk.example.test', endpoint = site + '/api/ops/editorial/photos';
const origin = 'https://backend.example.test';
const rights = { credit: 'Fixture', license: 'CC BY 4.0', source: 'https://example.test/author?a=b#image' };
const photo = { id, ...rights, filename: 'image.jpg', width: 32, height: 18, updatedAt: '2026-12-14T00:00:00Z', retired: false };
const pixels = { create: { width: 32, height: 18, channels: 3, background: 'orange' } };
const jpeg = await sharp(pixels).jpeg().toBuffer();
const params = { params: Promise.resolve({ id }) };

// Use the real apiContext/validation helpers and native Sharp with no real service calls.
const ref = { category: 'dining', slug: 'fixture-cafe', locale: 'en' };
const reading = { id: 'dining/fixture-cafe', locale: 'en', title: 'Fixture Cafe' };
const mocks = {
  '../../../../../lib/editorial/archive': 'export const readArchive = locale => globalThis.photos.archive(locale)',
  '../supabase/server': 'export const serverClient = () => globalThis.photos.client',
  '../telemetry/server': 'export function observeRequest() {}',
  '../../../../../lib/newsroom/service.server': 'export const serviceRpc = (...args) => globalThis.photos.service(...args)',
  sharp: 'export default (...args) => globalThis.photos.sharp(...args)',
};
const bundle = await build({
  stdin: {
    contents: "export * as library from './ops/editorial/photos/route'; export * as preview from './ops/editorial/photos/[id]/route'; export * as published from './editorial/photos/[id]/route'",
    resolveDir: fileURLToPath(new URL('../app/api/', import.meta.url)), loader: 'ts',
  },
  platform: 'node', format: 'esm', bundle: true, write: false,
  plugins: [{ name: 'photos', setup(builder) {
    builder.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(mocks, path) ? { path, namespace: 'test' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({ contents: mocks[path] }));
  } }],
});
const { library, preview, published } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

function setup(t) {
  const env = process.env;
  t.after(() => { process.env = env; delete globalThis.photos; });
  process.env = { KINNSO_NEWSROOM_ENABLED: 'true', KINNSO_EDITORIAL_RELEASES_ENABLED: 'true',
    KINNSO_ENABLED_CAPABILITIES: 'ops',
    KINNSO_SUPABASE_URL: origin, KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
    KINNSO_LEGACY_AUTH_ORIGIN: origin, KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture', KINNSO_SITE_URL: site };
  const state = globalThis.photos = {
    sharp, roles: ['ops'], user: { id: actor }, session, active: true, calls: [], live: false,
    bytes: jpeg.toString('base64'), sources: [ref], titles: [reading], searches: [],
    archive(locale) {
      return { search(slug) {
        state.searches.push({ locale, slug });
        return state.titles;
      } };
    },
    client: {
      auth: {
        getUser: () => ({ data: { user: state.user } }),
        getClaims: () => ({ data: { claims: { sub: actor, session_id: state.session } } }),
      },
      rpc(name, args) {
        if (name === 'kinnso_actor') return { data: { id: actor, roles: state.roles } };
        if (name === 'is_active_ops') return { data: state.active };
        state.calls.push({ name, args });
        if (state.error) return { error: { message: state.error } };
        const row = { ...photo, payload: 'private', actor };
        return { data: { preview: jpeg.toString('base64'), list: [row], edit: row, retire: { ...row, retired: true } }[args.p_action] };
      },
    },
    service(name, args) {
      state.calls.push({ name, args });
      if (state.error) throw Error(state.error);
      if (name === 'newsroom_photo_sources') return state.sources;
      if (name === 'newsroom_photo_public') return state.live ? state.bytes : null;
      if (name === 'newsroom_photo_upload') return { ...photo, payload: 'private', actor };
      throw Error('Unexpected RPC');
    },
  };
  return state;
}

function request(method = 'GET', body, intent = actor, from = site, query = '') {
  return new Request(endpoint + query, { method, body, headers: {
    origin: from, host: new URL(site).host, ...(intent ? { 'X-Kinnso-Intent-Actor': intent } : {}),
    ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
  } });
}
function form(bytes = jpeg, type = 'image/jpeg') {
  const data = new FormData();
  data.append('file', new File([bytes], 'image.original', { type }));
  for (const [key, value] of Object.entries(rights)) data.set(key, value);
  data.set('confirmed', 'true');
  return data;
}
function check(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
}

test('only authenticated active ops with exact intent and same-origin writes can manage photos', async t => {
  const state = setup(t);
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    for (const intent of [null, actor.toUpperCase(), randomUUID()])
      check(await library[method](request(method, undefined, intent)), 401);
    if (method !== 'GET') check(await library[method](request(method, undefined, actor, origin)), 403);
    state.active = false;
    check(await library[method](request(method)), 403);
    state.active = true;
    state.roles = ['traveller'];
    check(await library[method](request(method)), 403);
    state.roles = ['ops'];
  }
  state.session = null;
  check(await library.POST(request('POST', form())), 401);
  process.env.KINNSO_NEWSROOM_ENABLED = 'false';
  check(await library.GET(request()), 404);
  state.session = session;
  check(await library.POST(request('POST', form())), 404);
  assert.deepEqual(state.calls, []);
});

test('private preview accepts cookies alone, public read rechecks live status before serving JPEG', async t => {
  const state = setup(t);
  const img = request('GET', undefined, null);
  const res = await preview.GET(img, params);
  check(res, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), jpeg);
  assert.deepEqual(state.calls.pop(), { name: 'newsroom_photo_ops', args: { p_action: 'preview', p_input: { id } } });
  state.active = false;
  check(await preview.GET(img, params), 403);
  state.user = null;
  check(await preview.GET(img, params), 401);
  check(await published.GET(img, { params: Promise.resolve({ id: 'invalid' }) }), 404);
  assert.deepEqual(state.calls, []);
  check(await published.GET(img, params), 404);
  state.live = true;
  const live = await published.GET(img, params);
  check(live, 200);
  assert.deepEqual(Buffer.from(await live.arrayBuffer()), jpeg);
  assert.deepEqual(state.calls.pop(), { name: 'newsroom_photo_public', args: { p_id: id } });
  state.bytes = Buffer.from('<svg/>').toString('base64');
  check(await published.GET(img, params), 404);
});

test('disabling release reads leaves active ops uploads and preview available', async t => {
  const state = setup(t);
  state.live = true;
  process.env.KINNSO_EDITORIAL_RELEASES_ENABLED = 'false';
  check(await published.GET(request(), params), 404);
  assert.deepEqual(state.calls, []);
  check(await library.POST(request('POST', form())), 200);
  check(await preview.GET(request('GET', undefined, null), params), 200);
  assert.deepEqual(state.calls.map(call => call.name), ['newsroom_photo_upload', 'newsroom_photo_ops']);
});

test('public photos fail closed for missing sources, held translations and inexact archive matches', async t => {
  const state = setup(t);
  state.live = true;
  const get = () => published.GET(request('GET', undefined, null), params);

  for (const sources of [null, [], [null, { ...ref, locale: 'unknown' }]]) {
    state.sources = sources;
    check(await get(), 404);
  }
  state.sources = [{ ...ref, slug: '5-tokyo-hotels-offers' }];
  state.titles = [{ ...reading, id: 'dining/5-tokyo-hotels-offers' }];
  check(await get(), 404);
  state.sources = [ref];
  process.env.KINNSO_ARCHIVE_WITHDRAWALS = JSON.stringify(['dining/fixture-cafe:en']);
  state.titles = [reading];
  check(await get(), 404);
  delete process.env.KINNSO_ARCHIVE_WITHDRAWALS;
  assert.deepEqual(state.searches, []);
  for (const titles of [[], [{ ...reading, id: 'dining/fixture-cafe-two' }],
    [{ ...reading, id: 'shopping/fixture-cafe' }], [{ ...reading, locale: 'ja' }]]) {
    state.titles = titles;
    check(await get(), 404);
  }
  assert.ok(state.calls.every(call => call.name === 'newsroom_photo_sources'));
  assert.deepEqual(state.calls[0].args, { p_id: id });
});

test('a shared photo needs one exact eligible source even when the editor is off', async t => {
  const state = setup(t);
  state.live = true;
  process.env.KINNSO_NEWSROOM_ENABLED = 'false';
  state.sources = [ref, { ...ref, locale: 'ja' }];
  state.titles = [{ ...reading, locale: 'ja' }];
  const response = await published.GET(request('GET', undefined, null), params);
  check(response, 200);
  assert.deepEqual(state.searches, [{ locale: 'en', slug: ref.slug }, { locale: 'ja', slug: ref.slug }]);
  assert.deepEqual(state.calls.map(call => call.name), ['newsroom_photo_sources', 'newsroom_photo_public']);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg);
});

test('uploads normalize orientation, strip EXIF/ICC and re-encode all inputs as bounded JPEG', async t => {
  const state = setup(t);
  const rotated = await sharp(pixels).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const noisy = await sharp(randomBytes(2000 * 2000 * 3), { raw: { width: 2000, height: 2000, channels: 3 } }).jpeg({ quality: 91 }).toBuffer();
  assert.ok(noisy.length > 1_000_000 && noisy.length <= 4_000_000);
  for (const [bytes, type] of [[rotated, 'image/jpeg'], [await sharp(pixels).png().toBuffer(), 'image/png'],
    [await sharp(pixels).webp().toBuffer(), 'image/webp'], [noisy, 'image/jpeg']]) {
    const result = await library.POST(request('POST', form(bytes, type)));
    check(result, 200);
    assert.deepEqual(await result.json(), { ok: true, data: photo });
    const { name, args } = state.calls.pop();
    assert.equal(name, 'newsroom_photo_upload');
    assert.equal(args.p_actor, actor);
    assert.equal(args.p_session, session);
    const output = Buffer.from(args.p_jpeg, 'base64');
    assert.ok(output.length <= 1_000_000);
    const meta = await sharp(output).metadata();
    assert.equal(meta.format, 'jpeg');
    for (const key of ['exif', 'icc', 'xmp', 'orientation']) assert.equal(meta[key], undefined);
    if (bytes === rotated) assert.deepEqual([meta.width, meta.height], [18, 32]);
    assert.deepEqual(args.p_input, { ...rights, confirmed: true, filename: 'image.jpg', width: meta.width, height: meta.height });
  }
});

test('invalid rights, external imports, disguised formats, huge dimensions and oversized streams never reach storage', async t => {
  const state = setup(t);
  const huge = await sharp({ create: { ...pixels.create, width: 12001, height: 1 } }).png().toBuffer();
  const inputs = [form(huge, 'image/png'), form(Buffer.from('<svg/>')), form(jpeg, 'image/png'),
    form(jpeg.subarray(0, 100)), form(new Uint8Array(4_000_001))];
  for (const [key, value] of [['source', 'javascript:bad'], ['source', 'http://example.test/'], ['source', ' '],
    ['credit', 'x\nbad'], ['license', ''], ['confirmed', 'yes'], ['url', origin]]) {
    const data = form();
    data.set(key, value);
    inputs.push(data);
  }
  const duplicate = form();
  duplicate.append('confirmed', 'true');
  inputs.push(duplicate);
  for (const data of inputs) check(await library.POST(request('POST', data)), 400);
  const tooLarge = request('POST', form(new Uint8Array(4_100_000)));
  tooLarge.headers.set('content-length', '1');
  check(await library.POST(tooLarge), 400);
  assert.deepEqual(state.calls, []);
});

test('list, edit and retirement expose only Photo and translate live conflicts without leaking backend errors', async t => {
  const state = setup(t);
  assert.deepEqual(await (await library.GET(request())).json(), { ok: true, data: [photo] });
  const edit = data => library.PATCH(request('PATCH', JSON.stringify(data), actor, site, '?id=' + id));
  check(await edit(rights), 400);
  check(await edit({ ...rights, confirmed: true, payload: 'private' }), 400);
  check(await edit({ ...rights, confirmed: true }), 200);
  assert.deepEqual(state.calls.pop(), { name: 'newsroom_photo_ops', args: { p_action: 'edit', p_input: { id, ...rights, confirmed: true } } });
  const retire = () => library.DELETE(request('DELETE', undefined, actor, site, '?id=' + id));
  check(await library.DELETE(request('DELETE')), 400);
  assert.deepEqual(await (await retire()).json(), { ok: true, data: { ...photo, retired: true } });
  state.error = 'photo_in_use';
  check(await retire(), 409);
  check(await edit({ ...rights, confirmed: true }), 409);
  state.error = 'photo_visibility_unavailable';
  const blocked = await retire();
  check(blocked, 503);
  assert.doesNotMatch(await blocked.text(), /photo_visibility_unavailable/);
});
