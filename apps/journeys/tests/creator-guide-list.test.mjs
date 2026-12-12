import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workspaceHarness, tick } from './helpers/workspace-harness.mjs';

const emptyProfile = { bio: '', niches: [], content_pillars: [], tone: [], languages: [] };
const base = { step: 'done', profileReady: true, profilePublished: true, displayName: 'Author', handle: 'author', profile: emptyProfile, handles: [], jobStatus: null };
const draft = (id, title, overrides = {}) => ({ id, revision: 1, publishedVersion: 0, sourceChanged: false, hasNewerDraftEdits: false, updatedAt: '2026-11-17T02:00:00.000Z', status: 'draft', payload: { title, city: 'Kyoto', summary: '', content: { days: [] } }, title: '', city: '', summary: '', ...overrides });
function ports(items, calls = [], failFirst = false) {
 let listCalls = 0;
 return {
  request: async (url, method) => {
   calls.push({ url, method: method ?? 'GET' });
   if (url === '/api/creator/profile') return { ok: true, data: base };
   if (url === '/api/creator/guides') {
    listCalls++;
    if (failFirst && listCalls === 1) return { ok: false, code: 'UNAVAILABLE', retryable: true };
    return { ok: true, data: { items, nextCursor: null } };
   }
   return { ok: true, data: { items: [], nextCursor: null } };
  },
  creatorMissions: { list: async () => ({ ok: true, data: { items: [], nextCursor: null } }) },
 };
}
test('guide list distinguishes private drafts, published guides and published guides with newer edits', async () => {
 const items = [
  draft('11111111-1111-4111-8111-111111111111', 'Private route'),
  draft('22222222-2222-4222-8222-222222222222', 'Published route', { status: 'published', publishedVersion: 2 }),
  draft('33333333-3333-4333-8333-333333333333', 'Edited after publication', { status: 'published', publishedVersion: 1, hasNewerDraftEdits: true }),
  draft('88888888-8888-4888-8888-888888888888', 'Unpublished route', { publishedVersion: 2 }),
 ];
 const h = await workspaceHarness('CreatorWorkspace', ports(items), { path: 'studio/guides', locale: 'en' });
 assert.match(h.text(), /Private draft/);
 assert.match(h.text(), /Published version 2/);
 assert.match(h.text(), /Published version 1 · newer draft edits/);
 assert.match(h.text(), /Unpublished · version 2 history/);
 assert.match(h.text(), /Last updated\s+·\s+.*2026/);
 assert.equal(h.find('a', 'Edit guide')?.props.href, '/en/studio/guides/11111111-1111-4111-8111-111111111111/edit');
 assert.equal(h.find('a', 'Create guide')?.props.href, '/en/studio/guides/new');
});
test('guide list states are localized in Traditional Chinese', async () => {
 const items = [
  draft('44444444-4444-4444-8444-444444444444', '私人路線'),
  draft('55555555-5555-4555-8555-555555555555', '已發布路線', { status: 'published', publishedVersion: 3 }),
  draft('66666666-6666-4666-8666-666666666666', '發布後修改', { status: 'published', publishedVersion: 3, hasNewerDraftEdits: true }),
  draft('99999999-9999-4999-8999-999999999999', '已下架路線', { publishedVersion: 3 }),
 ];
 const h = await workspaceHarness('CreatorWorkspace', ports(items), { path: 'studio/guides', locale: 'zh-HK' });
 assert.match(h.text(), /私人草稿/);
 assert.match(h.text(), /已發布第 3 版/);
 assert.match(h.text(), /已發布第 3 版 · 有較新草稿修改/);
 assert.match(h.text(), /已下架 · 第 3 版紀錄/);
 assert.match(h.text(), /最後更新/);
});
test('guide list shows an honest empty state and a load failure can be retried', async () => {
 const empty = await workspaceHarness('CreatorWorkspace', ports([]), { path: 'studio/guides', locale: 'en' });
 assert.match(empty.text(), /Start with your first authored route/);
 const calls = [];
 const h = await workspaceHarness('CreatorWorkspace', ports([draft('77777777-7777-4777-8777-777777777777', 'Recovered route')], calls, true), { path: 'studio/guides', locale: 'en' });
 assert.match(h.text(), /Your guides could not be loaded. Retry./);
 h.find('button', 'Retry').props.onClick();
 await tick(); h.render();
 assert.match(h.text(), /Recovered route/);
 assert.equal(calls.filter(call => call.url === '/api/creator/guides').length, 2);
});
