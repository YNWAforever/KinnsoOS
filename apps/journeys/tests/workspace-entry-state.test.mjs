import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workspaceHarness,tick} from './helpers/workspace-harness.mjs';

// Regression: putting the auth branch before the capability branch must fail.
// Execute the actual workspace; only its repository and framework boundaries vary.
for(const locale of ['en','zh-HK'])for(const name of ['CreatorWorkspace','MerchantWorkspace']){
 const path=name==='CreatorWorkspace'?'studio/guides':'merchant';
 const label=(en,zh)=>locale==='en'?en:zh;
 test(`W03 ${locale} ${name}: disabled service precedes sign-in and retains public exploration`,async()=>{
  let reads=0;
  const h=await workspaceHarness(name,{request:async()=>{reads++;throw Error('Disabled service read');}},{locale,path,actorId:null,enabled:false});
  assert.match(h.text(),locale==='en'?/not connected yet/:/尚未接通/);
  assert.equal(h.find('a',label('Sign in to continue','登入後繼續')),undefined);
  assert.equal(h.find('a',label('Explore guides','探索攻略'))?.props.href,`/${locale}/explore`);
  assert.ok(h.elements().some(n=>n.props?.role==='status'));
  assert.equal(reads,0);
 });
 test(`W03 ${locale} ${name}: connected signed-out entry retains the localized return task`,async()=>{
  let reads=0;
  const h=await workspaceHarness(name,{request:async()=>{reads++;throw Error('Signed out read');}},{locale,path,actorId:null,enabled:true});
  const link=h.find('a',label('Sign in to continue','登入後繼續'));
  assert.ok(link);assert.equal(new URL(link.props.href,'https://owned.test').searchParams.get('next'),`/${locale}/${path}`);
  assert.equal(reads,0);
 });
 for(const code of ['AUTH_REQUIRED','FORBIDDEN','UNAVAILABLE'])test(`W03 ${locale} ${name}: first ${code} offers only the appropriate read recovery`,async()=>{
  const calls=[];
  const h=await workspaceHarness(name,{request:async(...args)=>{calls.push(args);return{ok:false,code,retryable:code==='UNAVAILABLE'};}},{locale,path});
  assert.equal(calls.length,1);
  const retry=h.find('button',label('Retry loading','重試載入'));
  const signIn=h.find('a',label('Sign in to continue','登入後繼續'));
  assert.ok(h.elements().some(n=>n.props?.role==='alert'));
  if(code==='AUTH_REQUIRED'){
   assert.ok(signIn);assert.equal(new URL(signIn.props.href,'https://owned.test').searchParams.get('next'),`/${locale}/${path}`);
   assert.equal(retry,undefined);
  }else if(code==='FORBIDDEN'){
   assert.equal(retry,undefined);assert.equal(signIn,undefined);
   assert.match(h.text(),locale==='en'?/access|restricted/i:/權限|存取|限制/);
  }else{
   assert.ok(retry,'first read failure must be actionable even before company selection');
   assert.equal(signIn,undefined);
   retry.props.onClick();h.render();await tick();h.render();
   assert.equal(calls.length,2);assert.ok(calls.every(args=>args[1]===undefined),'recovery performs reads only');
   assert.doesNotMatch(h.text(),/No active company|Start with your first|未獲分配|第一份創作/);
  }
 });
}
const emptySetupProfile = { bio: '', niches: [], content_pillars: [], tone: [], languages: [] };
const unpublishedProfile = { step: 'done', profileReady: true, profilePublished: false, displayName: 'Draft Author', handle: 'draft-author', profile: { bio: 'Draft bio', niches: ['Walking'], content_pillars: [], tone: [], languages: ['en'] }, handles: [], jobStatus: null };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function setupFixture() {
 return { step: 'handles', profileReady: false, profilePublished: false, displayName: '', handle: '', profile: emptySetupProfile, handles: [], jobStatus: null };
}
function studioPorts(calls, profile = unpublishedProfile) {
 return {
  request: async (url, method, body) => {
   calls.push({ url, method: method ?? 'GET', body });
   if (url === '/api/creator/profile' && method === 'POST') {
    if (body?.action === 'save') return { ok: true, data: { displayName: body.displayName, handle: body.handle, profile: body.profile, savedAt: '2026-11-17T02:00:00.000Z' } };
    if (body?.action === 'complete') return { ok: true, data: { status: 'active', profilePublished: false, handle: 'draft-author' } };
    if (body?.action === 'publish') return { ok: true, data: { status: 'active', profilePublished: true, handle: body.handle } };
    return { ok: true, data: { status: 'active' } };
   }
   if (url === '/api/creator/profile') return { ok: true, data: profile };
   return { ok: true, data: { items: [], nextCursor: null } };
  },
  creatorMissions: { list: async () => ({ ok: true, data: { items: [], nextCursor: null } }) },
 };
}
test('active creator without a published profile can author and is not told the profile is live', async () => {
 const h = await workspaceHarness('CreatorWorkspace', studioPorts([]), { path: 'studio', locale: 'en' });
 assert.match(h.text(), /No published creator profile is on file/);
 assert.doesNotMatch(h.text(), /profile is live|Your profile is live/i);
 assert.match(h.text(), /Start with your first authored route/);
 assert.equal(h.find('a', 'Create guide')?.props.href, '/en/studio/guides/new');
 assert.ok(h.find('button', 'Review and publish creator profile'));
 assert.equal(h.find('button', 'Publish profile'), undefined);
 const zh = await workspaceHarness('CreatorWorkspace', studioPorts([]), { path: 'studio', locale: 'zh-HK' });
 assert.match(zh.text(), /尚未有已發布的創作者檔案/);
 assert.equal(zh.find('a', '建立攻略')?.props.href, '/zh-HK/studio/guides/new');
 assert.ok(zh.find('button', '核對並發布創作者檔案'));
});
test('creator finishes setup with a private identity and profile, then the account is active but unpublished', async () => {
 const calls = [];
 const h = await workspaceHarness('CreatorWorkspace', studioPorts(calls, setupFixture()), { path: 'studio/guides', locale: 'en' });
 assert.equal(h.find('button', 'Finish setup').props.disabled, true);
 h.field('Display name').props.onChange({ target: { value: 'New Author' } });
 h.field('Public handle').props.onChange({ target: { value: 'New-Author' } });
 h.field('Bio').props.onChange({ target: { value: 'A new profile' } });
 h.render();
 assert.equal(h.find('button', 'Finish setup').props.disabled, false);
 await h.find('button', 'Finish setup').props.onClick();
 h.render();
 const posts = calls.filter(call => call.method === 'POST');
 assert.deepEqual(posts.map(post => post.body.action), ['save', 'complete']);
 assert.equal(posts[0].body.displayName, 'New Author');
 assert.equal(posts[0].body.handle, 'new-author');
 assert.equal(posts[0].body.profile.bio, 'A new profile');
 assert.match(posts[0].body.requestId, uuidPattern);
 assert.match(posts[1].body.requestId, uuidPattern);
 assert.match(h.text(), /No published creator profile is on file/);
 assert.ok(h.find('button', 'Review and publish creator profile'));
 assert.ok(h.find('a', 'Create guide'));
});
test('setup completion hands the saved profile to the publish step', async () => {
 const calls = [];
 const h = await workspaceHarness('CreatorWorkspace', studioPorts(calls, setupFixture()), { path: 'studio/guides', locale: 'en' });
 h.field('Display name').props.onChange({ target: { value: 'New Author' } });
 h.field('Public handle').props.onChange({ target: { value: 'new-author' } });
 h.field('Bio').props.onChange({ target: { value: 'A new profile' } });
 h.render();
 await h.find('button', 'Finish setup').props.onClick(); h.render();
 h.find('button', 'Review and publish creator profile').props.onClick(); h.render();
 h.field('I have reviewed this profile and confirm publication.').props.onChange({ target: { checked: true } });
 h.render();
 await h.find('button', 'Publish profile').props.onClick(); h.render();
 const publish = calls.find(call => call.method === 'POST' && call.body.action === 'publish');
 assert.equal(publish.body.profile.bio, 'A new profile');
 assert.equal(publish.body.displayName, 'New Author');
 assert.equal(publish.body.handle, 'new-author');
});
test('reserved handles keep setup disabled with a clear message', async () => {
 const h = await workspaceHarness('CreatorWorkspace', studioPorts([], setupFixture()), { path: 'studio', locale: 'en' });
 h.field('Display name').props.onChange({ target: { value: 'Reserved Check' } });
 h.field('Public handle').props.onChange({ target: { value: 'admin' } });
 h.render();
 assert.equal(h.find('button', 'Finish setup').props.disabled, true);
 assert.match(h.text(), /reserved/i);
});
test('publishing needs the checkbox and sends the reviewed profile as an explicit command', async () => {
 const calls = [];
 const h = await workspaceHarness('CreatorWorkspace', studioPorts(calls), { path: 'studio/guides', locale: 'en' });
 assert.match(h.text(), /No published creator profile is on file/);
 h.find('button', 'Review and publish creator profile').props.onClick();
 h.render();
 assert.equal(h.find('button', 'Publish profile').props.disabled, true);
 assert.equal(calls.filter(call => call.method === 'POST').length, 0);
 h.field('I have reviewed this profile and confirm publication.').props.onChange({ target: { checked: true } });
 h.render();
 await h.find('button', 'Publish profile').props.onClick();
 h.render();
 const posts = calls.filter(call => call.method === 'POST');
 assert.equal(posts.length, 1);
 assert.equal(posts[0].url, '/api/creator/profile');
 assert.equal(posts[0].body.action, 'publish');
 assert.equal(posts[0].body.displayName, 'Draft Author');
 assert.equal(posts[0].body.handle, 'draft-author');
 assert.equal(posts[0].body.profile.bio, 'Draft bio');
 assert.match(posts[0].body.requestId, uuidPattern);
 assert.doesNotMatch(h.text(), /No published creator profile is on file/);
 assert.ok(h.find('a', 'Create guide'));
});
test('leaving the publish form does not treat an active account as a published profile', async () => {
 const calls = [];
 const h = await workspaceHarness('CreatorWorkspace', studioPorts(calls), { path: 'studio/guides', locale: 'en' });
 h.find('button', 'Review and publish creator profile').props.onClick();
 h.render();
 h.find('button', 'Back to guides').props.onClick();
 h.render();
 assert.equal(calls.filter(call => call.method === 'POST').length, 0);
 assert.match(h.text(), /No published creator profile is on file/);
 assert.equal(h.find('button', 'Publish profile'), undefined);
 assert.ok(h.find('button', 'Review and publish creator profile'));
});
test('zh-HK unpublished banner opens the same publish form', async () => {
 const calls = [];
 const h = await workspaceHarness('CreatorWorkspace', studioPorts(calls), { path: 'studio/guides', locale: 'zh-HK' });
 h.find('button', '核對並發布創作者檔案').props.onClick();
 h.render();
 assert.equal(h.find('button', '發布檔案').props.disabled, true);
 h.field('我已核對此檔案並確認發布。').props.onChange({ target: { checked: true } });
 h.render();
 await h.find('button', '發布檔案').props.onClick();
 h.render();
 const post = calls.find(call => call.method === 'POST');
 assert.equal(post.body.action, 'publish');
 assert.match(post.body.requestId, uuidPattern);
 assert.doesNotMatch(h.text(), /尚未有已發布的創作者檔案/);
});
test('a handle conflict leaves setup on screen with an actionable message', async () => {
 const calls = [];
 const ports = studioPorts(calls, setupFixture());
 ports.request = async (url, method, body) => {
  calls.push({ url, method: method ?? 'GET', body });
  if (url === '/api/creator/profile' && method === 'POST') return { ok: false, code: 'CONFLICT', retryable: false };
  if (url === '/api/creator/profile') return { ok: true, data: setupFixture() };
  return { ok: true, data: { items: [], nextCursor: null } };
 };
 const h = await workspaceHarness('CreatorWorkspace', ports, { path: 'studio', locale: 'en' });
 h.field('Display name').props.onChange({ target: { value: 'Conflict Check' } });
 h.field('Public handle').props.onChange({ target: { value: 'conflict-check' } });
 h.render();
 h.find('button', 'Save for later').props.onClick();
 await tick(); h.render();
 assert.match(h.text(), /handle is unavailable|already published/i);
 assert.equal(h.find('button', 'Finish setup').props.disabled, false);
});
test('a local fallback draft restores only when the server has no saved profile', async () => {
 const values = new Map(), actorId = '11111111-1111-4111-8111-111111111111';
 values.set('kinnso.creator.profileDraft.' + actorId, JSON.stringify({ version: 1, savedAt: '2026-11-17T01:00:00.000Z', profile: { bio: 'Recovered locally', niches: [], content_pillars: [], tone: [], languages: [] } }));
 const localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
 const h = await workspaceHarness('CreatorWorkspace', studioPorts([], setupFixture()), { path: 'studio', locale: 'en', actorId, localStorage });
 assert.equal(h.field('Bio').props.value, 'Recovered locally');
 assert.match(h.text(), /Saved:/);
});
test('a published profile does not show a publication action', async () => {
 const calls = [];
 const published = { ...unpublishedProfile, profilePublished: true };
 const h = await workspaceHarness('CreatorWorkspace', studioPorts(calls, published), { path: 'studio/guides', locale: 'en' });
 assert.equal(h.find('button', 'Review and publish creator profile'), undefined);
 assert.doesNotMatch(h.text(), /No published creator profile is on file/);
 assert.equal(calls.filter(call => call.method === 'POST').length, 0);
 assert.ok(h.find('a', 'Create guide'));
});
