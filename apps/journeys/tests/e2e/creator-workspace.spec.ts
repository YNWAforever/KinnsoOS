import {attestOriginalFixtureDraft} from './helpers/guide-attestation';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { loadEnvFile } from 'node:process';
import { randomUUID } from 'node:crypto';
import recipes from '../../lib/editorial/starters.json' with {type: 'json'};
import world from '../../lib/places/world-data.json' with {type: 'json'};
import { authoredLanguage, contentLanguage, publicAccountLanguage, type PublicLanguage } from '../../lib/seo/public-language';
import { createClient } from '@supabase/supabase-js';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';
import {
 installStarterFixture, ownedJapaneseStarterStop, inactivateOwnedStarterStop,
 runStarterFixtureSql, starterPlaceDependencies, starterPlaceStatements,
} from './helpers/starter-fixture';

const makeAdmin = (origin: string) => createClient(origin, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
 auth: {persistSession: false, autoRefreshToken: false},
});
let admin: ReturnType<typeof makeAdmin>;
let connectedTarget: ReturnType<typeof verifyTestTarget>;
test.beforeAll(() => {
 loadEnvFile('.env.test');
 connectedTarget = verifyTestTarget();
 admin = makeAdmin(connectedTarget.apiOrigin);
});
let userId: string, email: string, password: string;
test.beforeEach(async () => {
 userId = '';
 expect(verifyTestTarget()).toEqual(connectedTarget);
 email = `synthetic-new-studio-${randomUUID()}@example.test`;
 password = `Author!${randomUUID()}`;
 const result = await admin.auth.admin.createUser({ email, password, email_confirm: true });
 expect(result.error).toBeNull();
 userId = result.data.user!.id;
});
test.afterEach(async () => {
 if (!userId) return;
 expect(verifyTestTarget()).toEqual(connectedTarget);
 expect((await admin.auth.admin.deleteUser(userId)).error).toBeNull();
});

async function signIn(page: Page) {
 await page.getByLabel('Email', { exact: true }).fill(email);
 await page.getByLabel('Password', { exact: true }).fill(password);
 await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function completeManualOnboarding(page: Page, { publishProfile = false } = {}) {
 await page.goto('/en/sign-in?next=' + encodeURIComponent('/en/studio'));
 await signIn(page);
 await page.waitForURL('**/en/studio');
 await expect(page.getByRole('heading', { name: 'Set up your creator profile.', exact: true })).toBeVisible();
 await page.getByLabel('Display name', { exact: true }).fill('Synthetic Creator');
 await page.getByLabel('Public handle', { exact: true }).fill('synthetic-' + randomUUID().slice(0, 8));
 await page.getByLabel('Bio', { exact: true }).fill('Synthetic local save recovery author');
 await page.getByRole('button', { name: 'Finish setup', exact: true }).click();
 const review = page.getByRole('button', { name: 'Review and publish creator profile', exact: true });
 await expect(review).toBeVisible();
 if (publishProfile) {
  await review.click();
  await page.getByLabel('I have reviewed this profile and confirm publication.', { exact: true }).check();
  await page.getByRole('button', { name: 'Publish profile', exact: true }).click();
  await expect(page.getByText('Your public creator profile is published. Guide drafts stay private until you publish a version.', { exact: true })).toBeVisible();
 }
 await expect(page.getByRole('link', { name: 'Create guide', exact: true })).toBeVisible();
}

async function confirmGuidePublication(page: Page) {
 const review = page.getByRole('region', { name: 'Confirm complete content', exact: true });
 await expect(review.getByRole('heading', { name: 'Confirm public publication', exact: true })).toBeVisible();
 const confirm = review.getByRole('button', { name: 'Confirm publication now', exact: true });
 await expect(confirm).toBeDisabled();
 await attestOriginalFixtureDraft(page);
 await review.getByLabel('I reviewed this content and have permission to use every included item.', { exact: true }).check();
 await confirm.click();
}

async function openNewDraft(page: Page, options?: { publishProfile: boolean }) {
 await completeManualOnboarding(page, options);
 await page.getByRole('link', { name: 'Create guide', exact: true }).click();
 await expect(page).toHaveURL('/en/studio/guides/new');
 await expect(page.getByTestId('creator-editor')).toBeVisible();
}

async function editableRoute(page: Page, { publishProfile = false, destinationSlug }: { publishProfile?: boolean; destinationSlug?: string } = {}) {
 await completeManualOnboarding(page, { publishProfile });
 const id = randomUUID();
 const payload={title:'Synthetic editable route',city:'Kyoto',destinationSlug,summary:'Local isolated creator editor fixture',content:{days:[0,2].map(offset=>({offset,title:`Authored ${offset}`,stops:[{title:'Same stop',description:'First',placeId:null,startMinuteOfDay:0,durationMinutes:30},{title:'Same stop',description:'Second',placeId:null,startMinuteOfDay:1439,durationMinutes:20}]}))}};
 const result=await page.request.put('/api/creator/guides/'+id,{headers:{Origin:'http://127.0.0.1:3495'},data:{expectedRevision:0,requestId:randomUUID(),payload}});expect(result.ok()).toBe(true);
 await page.goto('/en/studio/guides/'+id+'/edit');await expect(page.getByLabel('Guide title',{exact:true})).toHaveValue(payload.title);return{id,payload};
}

test('a rejected private save keeps input and waits for explicit correction or retry',async({page})=>{
 const {id}=await editableRoute(page);let attempts=0;
 await page.route('**/api/creator/guides/'+id,route=>{if(route.request().method()!=='PUT')return route.continue();attempts++;return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({ok:false,code:'INVALID',retryable:false})});});
 await page.getByLabel('Guide title',{exact:true}).fill('Retained after rejected save');await page.getByRole('button',{name:'Save draft',exact:true}).click();
 await expect(page.getByTestId('creator-editor').getByRole('alert')).toBeVisible();await page.waitForTimeout(2100);expect(attempts).toBe(1);
 await expect(page.getByLabel('Guide title',{exact:true})).toHaveValue('Retained after rejected save');await page.unroute('**/api/creator/guides/'+id);
 await page.getByRole('button',{name:'Save draft',exact:true}).click();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
});

test('the first confirmed save keeps deletion Undo in the same editor session',async({page})=>{
 await openNewDraft(page);await page.getByLabel('Guide title',{exact:true}).fill('Synthetic new empty draft');
 await page.getByRole('button',{name:'Delete stop',exact:true}).click();await page.getByRole('button',{name:'Save draft',exact:true}).click();
 await page.waitForURL(/\/en\/studio\/guides\/[0-9a-f-]{36}\/edit/);
 await expect(page.getByRole('button',{name:'Undo last deletion',exact:true})).toBeVisible();await page.getByRole('button',{name:'Undo last deletion',exact:true}).click();
 await expect(page.getByLabel('Stop title',{exact:true})).toHaveValue('');
 await page.getByRole('button',{name:'Save draft',exact:true}).click();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');await page.reload();await expect(page.getByLabel('Stop title',{exact:true})).toHaveValue('');
});

test('keyboard reorder keeps duplicate stop identity, gaps and focus; deletion can Undo and persist empty drafts',async({page})=>{
 const {id}=await editableRoute(page);const days=page.getByTestId('editor-day'),stops=days.first().getByTestId('editor-stop');
 await expect(stops.first().getByLabel('Start time (HH:mm, optional)',{exact:true})).toHaveValue('00:00');
 await stops.first().getByRole('button',{name:'Move stop down',exact:true}).focus();await page.keyboard.press('Enter');
 await expect(stops.nth(1).getByLabel('Stop title',{exact:true})).toBeFocused();await expect(stops.first().getByLabel('Public description',{exact:true})).toHaveValue('Second');
 await stops.first().getByLabel('Start time (HH:mm, optional)',{exact:true}).fill('09:30');
 await days.first().getByRole('button',{name:'Move day down',exact:true}).focus();await page.keyboard.press('Enter');
 await expect(days.nth(1).getByLabel('Day title',{exact:true})).toBeFocused();
 await expect(days.first().getByLabel('Day title',{exact:true})).toHaveValue('Authored 2');
 await days.nth(1).getByTestId('editor-stop').nth(1).getByLabel('Start time (HH:mm, optional)',{exact:true}).fill('');
 await stops.first().getByRole('button',{name:'Delete stop',exact:true}).click();await page.getByRole('button',{name:'Undo last deletion',exact:true}).click();await expect(stops).toHaveCount(2);
 await stops.first().getByRole('button',{name:'Delete stop',exact:true}).click();await stops.first().getByRole('button',{name:'Delete stop',exact:true}).click();await expect(stops).toHaveCount(0);
 await page.getByRole('button',{name:'Save draft',exact:true}).click();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
 let dto=(await(await page.request.get('/api/creator/guides/'+id)).json()).data;expect(dto.payload.content.days.map((d:{offset:number})=>d.offset)).toEqual([0,2]);expect(dto.payload.content.days[0].stops).toEqual([]);expect(dto.payload.content.days[1].stops.map((s:{startMinuteOfDay:number|null})=>s.startMinuteOfDay)).toEqual([570,null]);expect(JSON.stringify(dto.payload)).not.toContain('editor-focus');
 await days.first().getByRole('button',{name:'Delete day',exact:true}).click();await days.first().getByRole('button',{name:'Delete day',exact:true}).click();
 await page.getByRole('button',{name:'Save draft',exact:true}).click();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
 await page.reload();await expect(days).toHaveCount(0);await expect(page.getByText('No days. Add a day before publishing.',{exact:true})).toBeVisible();
 dto=(await(await page.request.get('/api/creator/guides/'+id)).json()).data;expect(dto.payload.content.days).toEqual([]);
});

test('new reorder during a held autosave survives its acknowledgement and persists on the next revision',async({page})=>{
 const {id}=await editableRoute(page);let release!:()=>void,committed!:()=>void,first=true;const held=new Promise<void>(r=>release=r),saved=new Promise<void>(r=>committed=r);
 await page.route('**/api/creator/guides/'+id,async route=>{if(route.request().method()!=='PUT'||!first)return route.continue();first=false;const response=await route.fetch();expect(response.ok()).toBe(true);committed();await held;await route.fulfill({response});});
 try{
  await page.getByLabel('Guide title',{exact:true}).fill('Earlier saved title');await saved;
  const days=page.getByTestId('editor-day');await days.first().getByRole('button',{name:'Move day down',exact:true}).click();await page.getByLabel('Guide title',{exact:true}).fill('Newest retained title');
  release();await expect(page.getByLabel('Guide title',{exact:true})).toHaveValue('Newest retained title');
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
  const dto=(await(await page.request.get('/api/creator/guides/'+id)).json()).data;expect(dto.revision).toBe(3);expect(dto.payload.title).toBe('Newest retained title');expect(dto.payload.content.days[0].title).toBe('Authored 2');
 }finally{release();}
});

for (const item of ['day', 'stop'] as const) {
 test(`delayed ${item} reorder focus respects the next field explicitly chosen by the author`,async({page})=>{
  const {id}=await editableRoute(page);
  const days=page.getByTestId('editor-day');
  const move=item==='day'?days.first().getByRole('button',{name:'Move day down',exact:true}):days.first().getByTestId('editor-stop').first().getByRole('button',{name:'Move stop down',exact:true});
  // Hold only frames scheduled by this actual reorder event. Other browser
  // frames run normally while the author chooses the next field.
  await move.evaluate(button=>{
   const original=window.requestAnimationFrame,frames:FrameRequestCallback[]=[];
   window.requestAnimationFrame=callback=>{frames.push(callback);return 0;};
   try{const control=button as HTMLButtonElement;control.focus();control.click();}finally{window.requestAnimationFrame=original;}
   (window as typeof window & {releaseReorderFrame?:()=>void}).releaseReorderFrame=()=>{for(const callback of frames)callback(performance.now());};
  });
  const title=page.getByLabel('Guide title',{exact:true});
  await title.fill('Author chose this field');
  await page.evaluate(()=>{const control=window as typeof window & {releaseReorderFrame?:()=>void};control.releaseReorderFrame?.();delete control.releaseReorderFrame;});
  await expect(title).toBeFocused();
  await page.keyboard.type(' next');
  await expect(title).toHaveValue('Author chose this field next');
  await page.getByRole('button',{name:'Save draft',exact:true}).click();
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
  const dto=(await(await page.request.get('/api/creator/guides/'+id)).json()).data;
  expect(dto.payload.title).toBe('Author chose this field next');
  expect(dto.payload.content.days.map((day:{title:string})=>day.title)).toEqual(item==='day'?['Authored 2','Authored 0']:['Authored 0','Authored 2']);
  expect(dto.payload.content.days[0].stops.map((stop:{description:string})=>stop.description)).toEqual(item==='stop'?['Second','First']:['First','Second']);
  await page.reload();await expect(title).toHaveValue('Author chose this field next');
 });
}

test('publication acknowledgement retains new draft edits and revision conflicts require explicit replacement',async({page})=>{
 const {id,payload}=await editableRoute(page, { publishProfile: true });let release!:()=>void,committed!:()=>void;const held=new Promise<void>(r=>release=r),published=new Promise<void>(r=>committed=r);
 await page.route('**/api/creator/guides/'+id+'/publish',async route=>{const response=await route.fetch();expect(response.ok()).toBe(true);committed();await held;await route.fulfill({response});});
 try{
  await page.getByRole('button',{name:'Publish structured version',exact:true}).click();await confirmGuidePublication(page);await published;
  await page.getByLabel('Guide title',{exact:true}).fill('New private revision');release();await expect(page.getByLabel('Guide title',{exact:true})).toHaveValue('New private revision');
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
  const guide=(await(await page.request.get('/api/guides/'+id)).json()).data;expect(guide.title).toBe(payload.title);expect(guide.version).toBe(1);
  const dto=(await(await page.request.get('/api/creator/guides/'+id)).json()).data;
  expect((await page.request.put('/api/creator/guides/'+id,{headers:{Origin:'http://127.0.0.1:3495'},data:{expectedRevision:dto.revision,requestId:randomUUID(),payload:{...dto.payload,title:'Other device revision'}}})).ok()).toBe(true);
  await page.getByLabel('Guide title',{exact:true}).fill('Conflicting local input');await page.getByRole('button',{name:'Save draft',exact:true}).click();
  await expect(page.getByText('Another version was saved. Review the saved draft before retrying.',{exact:true})).toBeVisible();await expect(page.getByLabel('Guide title',{exact:true})).toHaveValue('Conflicting local input');
  await page.getByRole('button',{name:'Reload saved draft (replace this form)',exact:true}).click();await expect(page.getByLabel('Guide title',{exact:true})).toHaveValue('Other device revision');
 }finally{release();}
});

test('draft status never reports a new unsaved guide as saved', async ({ page }) => {
 await openNewDraft(page);
 await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft not saved yet.');
 await expect(page.getByRole('button', { name: 'Publish structured version', exact: true })).toBeDisabled();
});

test('draft status distinguishes edited, saving and server-confirmed content', async ({ page }) => {
 await openNewDraft(page);
 await page.getByLabel('Guide title', { exact: true }).fill('Confirmed local draft');
 await page.getByRole('button', { name: 'Save draft', exact: true }).click();
 await page.waitForURL(/\/en\/studio\/guides\/[0-9a-f-]{36}\/edit/);
 const id = page.url().split('/').at(-2)!;
 await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
 let release!: () => void, committed!: () => void;
 const held = new Promise<void>(resolve => { release = resolve; });
 const persisted = new Promise<void>(resolve => { committed = resolve; });
 await page.route('**/api/creator/guides/' + id, async route => {
  if (route.request().method() !== 'PUT') return route.continue();
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  committed();
  await held;
  await route.fulfill({ response });
 });
 try {
  await page.getByLabel('Guide title', { exact: true }).fill('Edited local draft');
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft changes pending.');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await persisted;
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Saving draft…');
  release();
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
  await page.unroute('**/api/creator/guides/' + id);
  const result = await page.request.get('/api/creator/guides/' + id);
  const draft = (await result.json()).data;
  expect(draft.revision).toBe(2);
  expect(draft.payload.title).toBe('Edited local draft');
  await page.getByRole('textbox', { name: 'Destination', exact: true }).fill('Kyoto');
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft changes pending.');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
  await page.reload();
  await expect(page.getByLabel('Guide title', { exact: true })).toHaveValue('Edited local draft');
  await expect(page.getByRole('textbox', { name: 'Destination', exact: true })).toHaveValue('Kyoto');
 } finally { release(); }
});

test('navigation waits for a held save acknowledgement and never reopens the editor', async ({ page }) => {
 await openNewDraft(page);
 let release!: () => void, committed!: () => void, acknowledged!: () => void, id = '';
 const held = new Promise<void>(resolve => { release = resolve; });
 const persisted = new Promise<void>(resolve => { committed = resolve; });
 const delivered = new Promise<void>(resolve => { acknowledged = resolve; });
 await page.route('**/api/creator/guides/*', async route => {
  if (route.request().method() !== 'PUT') return route.continue();
  id = route.request().url().split('/').at(-1)!;
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  committed();
  await held;
  await route.fulfill({ response });
  acknowledged();
 });
 try {
  await page.getByLabel('Guide title', { exact: true }).fill('Saved while leaving editor');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await persisted;
  await page.getByRole('link', { name: 'Back to guides', exact: true }).click();
  const dialog=page.getByRole('dialog',{name:'Unsaved guide draft',exact:true});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Save and leave',exact:true})).toBeDisabled();
  await expect(page.getByLabel('Guide title',{exact:true})).toHaveValue('Saved while leaving editor');
  await dialog.getByRole('button',{name:'Continue editing',exact:true}).click();
  const response = page.waitForResponse(r => r.url().endsWith('/api/creator/guides/' + id) && r.request().method() === 'PUT');
  release();
  await delivered;
  await response;
  await page.waitForURL('**/en/studio/guides/'+id+'/edit');
  await expect(page.getByLabel('Guide title',{exact:true})).toHaveValue('Saved while leaving editor');
  await page.getByRole('link',{name:'Back to guides',exact:true}).click();
  await page.waitForURL('**/en/studio/guides');
  await expect(page.getByTestId('creator-editor')).toHaveCount(0);
  // Cross a completed client render, so a late router.replace cannot hide behind the assertion.
  await page.getByRole('link', { name: 'Create guide', exact: true }).focus();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page).toHaveURL(/\/en\/studio\/guides$/);
  const result = await page.request.get('/api/creator/guides/' + id);
  const draft = (await result.json()).data;
  expect(draft.revision).toBe(1);
  expect(draft.payload.title).toBe('Saved while leaving editor');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Saved while leaving editor', exact: true })).toBeVisible();
 } finally { release(); }
});
test('publication rejection remains visible through edits and autosave until publication succeeds', async ({ page }) => {
 const destinationSlug = 'synthetic-walk-' + randomUUID();
 const destination = await admin.from('destinations').insert({ slug: destinationSlug, name: 'Synthetic editor walk', status: 'published' });
 expect(destination.error).toBeNull();
 try {
  const {id}=await editableRoute(page, { publishProfile: true, destinationSlug });
  const walk = page.getByRole('combobox', { name: 'Destination', exact: true });
  await expect(walk).toHaveValue(destinationSlug);
  let first=true;
  // Client completeness is not backend authority; preserve a server rejection through edits.
  await page.route('**/api/creator/guides/'+id+'/publish',route=>{if(!first)return route.continue();first=false;return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({ok:false,code:'INVALID',retryable:false})});});
  const publish = page.getByRole('button', { name: 'Publish structured version', exact: true });
  await expect(publish).toBeEnabled();
  const rejected = page.waitForResponse(r => r.url().endsWith('/publish') && r.request().method() === 'POST');
  await publish.click();
  await confirmGuidePublication(page);
  const response = await rejected;
  expect((await response.json()).code).toBe('INVALID');
  const error = page.getByText('Complete the authored route before publication. Your input is kept.', { exact: true });
  await expect(error).toBeVisible();
  await page.getByLabel('Summary', { exact: true }).fill('An unrelated summary edit cannot complete missing route stops.');
  await expect(error).toBeVisible();
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
  await expect(error).toBeVisible();
  await page.getByRole('textbox', { name: 'Destination', exact: true }).fill('Kyoto');
  await page.getByLabel('Day title', { exact: true }).first().fill('An explicitly authored day');
  await page.getByLabel('Stop title', { exact: true }).first().fill('An explicitly authored square');
  await page.getByLabel('Public description', { exact: true }).first().fill('A description written by this local author');
  await expect(publish).toBeEnabled();
  await publish.click();
  await confirmGuidePublication(page);
  await expect(page.getByText('Version published. Existing traveller copies stay unchanged.', { exact: true })).toBeVisible();
  await expect(error).toHaveCount(0);
  await expect(walk).toHaveValue(destinationSlug);
  await page.reload();
  await expect(walk).toHaveValue(destinationSlug);
  await walk.selectOption('');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
  const saved = await page.request.get('/api/creator/guides/' + id);
  expect((await saved.json()).data.destinationSlug).toBeNull();
 } finally {
  expect((await admin.from('destinations').delete().eq('slug', destinationSlug)).error).toBeNull();
 }
});

test('creator completes manual onboarding and authors, recovers, publishes and withdraws on Journeys itself', async ({ page }) => {
 test.setTimeout(120000);
 await openNewDraft(page, { publishProfile: true });
 await page.getByLabel('Guide title', { exact: true }).fill('New site creator route'); await page.getByRole('textbox', { name: 'Destination', exact: true }).fill('Kyoto'); await page.getByLabel('Summary', { exact: true }).fill('Structured route authored on the new site'); await page.getByLabel('Day title', { exact: true }).fill('New site authored day'); await page.getByLabel('Stop title', { exact: true }).fill('New site authored square'); await page.getByLabel('Public description', { exact: true }).fill('Public description of the authored stop');
 await page.waitForURL(/\/en\/studio\/guides\/[0-9a-f-]{36}\/edit/); await expect(page.getByRole('button', { name: 'Publish structured version', exact: true })).toBeEnabled();
 const guideId = page.url().split('/').at(-2)!; await page.reload(); await expect(page.getByLabel('Stop title', { exact: true })).toHaveValue('New site authored square');
 const endpoint = '**/api/creator/guides/' + guideId + '/publish';
 let originalCommand: { expectedRevision: number; requestId: string };
 await page.route(endpoint, async route => {
  originalCommand = route.request().postDataJSON();
  expect((await route.fetch()).ok()).toBe(true);
  await route.abort('failed');
 });
 await page.getByRole('button', { name: 'Publish structured version', exact: true }).click(); await confirmGuidePublication(page); await expect(page.getByRole('button', { name: 'Retry same action', exact: true })).toBeVisible(); await expect(page.getByLabel('Stop title', { exact: true })).toHaveValue('New site authored square');
 await page.unroute(endpoint); const retry = page.waitForRequest(r => r.url().endsWith('/publish') && r.method() === 'POST'); await page.getByRole('button', { name: 'Retry same action', exact: true }).click(); expect((await retry).postDataJSON()).toEqual(originalCommand!);
 await expect(page.getByText('Version published. Existing traveller copies stay unchanged.', { exact: true })).toBeVisible();
 const versions = await admin.from('guide_versions').select('version').eq('guide_id', guideId); expect(versions.data?.map(v => v.version)).toEqual([1]);
 await page.getByRole('link', { name: 'View published guide', exact: true }).click(); await expect(page.getByRole('heading', { name: 'New site authored square', exact: true })).toBeVisible();
 await expect(page.getByRole('region', {name: 'Reviewed starter coverage'})).toHaveCount(0);
 await page.goto('/en/studio/guides/' + guideId + '/edit'); await page.getByRole('button', { name: 'Withdraw adoption', exact: true }).click(); await expect(page.getByText('New adoptions withdrawn; traveller notes retained.', { exact: true })).toBeVisible();
 const withdrawn = await admin.from('guide_versions').select('withdrawn_at').eq('guide_id', guideId).single(); expect(withdrawn.data?.withdrawn_at).toBeTruthy();
 await page.getByTestId('account-trigger').click();
 await page.getByRole('dialog', { name: 'Your account', exact: true }).getByRole('button', { name: 'Sign out', exact: true }).click();
 await expect(page).toHaveURL('/en');
 await expect(page.getByRole('heading', { name: 'Travel with someone who knows the place.', exact: true })).toBeVisible();
 await expect(page.getByRole('link', { name: 'Plan with Studio', exact: true })).toHaveAttribute('href', '/en/workroom/plan');
 expect((await page.request.get('/api/creator/guides/' + guideId)).status()).toBe(401);
});

test('onboarding resumes actual job states and late AI suggestions never publish or replace manual edits', async ({ page }) => {
 test.setTimeout(90000);
 const ownEmail = `synthetic-resume-${randomUUID()}@example.test`, ownPassword = `Resume!${randomUUID()}`;
 const actor = await admin.auth.admin.createUser({ email: ownEmail, password: ownPassword, email_confirm: true }); expect(actor.error).toBeNull(); const actorId = actor.data.user!.id;
 try {
  const job = await admin.from('creator_scan_jobs').insert({ creator_id: actorId, status: 'queued' }).select('id').single(); expect(job.error).toBeNull();
  await page.goto('/en/sign-in?next=' + encodeURIComponent('/en/studio')); await page.getByLabel('Email', { exact: true }).fill(ownEmail); await page.getByLabel('Password', { exact: true }).fill(ownPassword); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.waitForURL('**/en/studio');
  for (const status of ['queued', 'fetching', 'analyzing'] as const) {
   expect((await admin.from('creator_scan_jobs').update({ status }).eq('id', job.data!.id)).error).toBeNull(); await page.reload(); await expect(page.getByText(`Analysis status: ${status}.`, { exact: true })).toBeVisible();
   const result = await page.request.get('/api/creator/profile'); expect((await result.json()).data.step).toBe('progress');
  }
  await page.getByLabel('Bio', { exact: true }).fill('My manually edited profile');
  expect((await admin.from('creator_dna').insert({ creator_id: actorId, status: 'draft', ai_draft: { bio: 'Late suggested profile', niches: [], content_pillars: [], tone: [], languages: [], platforms: [], audience: {} }, scan_job_id: job.data!.id })).error).toBeNull();
  expect((await admin.from('creator_scan_jobs').update({ status: 'ready' }).eq('id', job.data!.id)).error).toBeNull(); await expect(page.getByText('Analysis status: ready.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Bio', { exact: true })).toHaveValue('My manually edited profile');
  await page.reload(); await expect(page.getByLabel('Bio', { exact: true })).toHaveValue('Late suggested profile'); await expect(page.getByRole('button', { name: 'Finish setup', exact: true })).toBeDisabled();
  const state = await admin.from('creators').select('status').eq('id', actorId).single(); expect(state.data?.status).toBe('onboarding');
  expect((await admin.from('creator_scan_jobs').update({ status: 'failed' }).eq('id', job.data!.id)).error).toBeNull(); await page.reload(); await expect(page.getByText('Analysis status: failed.', { exact: true })).toBeVisible();
  const failed = await page.request.get('/api/creator/profile'); const dto = (await failed.json()).data; expect(dto.step).toBe('retry'); expect(dto.retryable).toBe(true); expect(dto.scanAvailable).toBe(false);
 } finally { expect((await admin.auth.admin.deleteUser(actorId)).error).toBeNull(); }
});

for(const locale of ['en','zh-HK'] as const)for(const item of ['day','stop'] as const){
 test(`keyboard deletion and Undo keep ${item} editing focus (${locale})`,async({page})=>{
  const {id}=await editableRoute(page);
  if(locale==='zh-HK')await page.goto('/zh-HK/studio/guides/'+id+'/edit');
  const zh=locale==='zh-HK',days=page.getByTestId('editor-day');
  const fieldName=item==='day'?(zh?'日期名稱':'Day title'):(zh?'站點名稱':'Stop title');
  const original=item==='day'?'Authored 0':'Same stop';
  const container=item==='day'?days.first():days.first().getByTestId('editor-stop').first();
  const remove=container.getByRole('button',{name:item==='day'?(zh?'刪除日期':'Delete day'):(zh?'刪除站點':'Delete stop'),exact:true});
  await remove.focus();await page.keyboard.press('Enter');
  const undo=page.getByRole('button',{name:zh?'復原上次刪除':'Undo last deletion',exact:true});
  await expect(undo).toBeFocused();await page.keyboard.press('Enter');
  const restored=(item==='day'?days.first():days.first().getByTestId('editor-stop').first()).getByLabel(fieldName,{exact:true});
  await expect(restored).toHaveValue(original);await expect(restored).toBeFocused();
  await page.keyboard.press('End');await page.keyboard.type(' restored');
  await expect(restored).toHaveValue(original+' restored');
  await page.getByRole('button',{name:zh?'保存草稿':'Save draft',exact:true}).click();
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText(zh?'草稿已保存。':'Draft saved.');
  const dto=(await(await page.request.get('/api/creator/guides/'+id)).json()).data;
  expect(dto.payload.content.days.map((day:{offset:number})=>day.offset)).toEqual([0,2]);
  expect(item==='day'?dto.payload.content.days[0].title:dto.payload.content.days[0].stops[0].title).toBe(original+' restored');
  expect(dto.payload.content.days[0].stops.map((stop:{description:string})=>stop.description)).toEqual(['First','Second']);
  await page.reload();await expect(restored).toHaveValue(original+' restored');
 });
}

for(const item of ['day','stop'] as const)test(`delayed ${item} deletion focus respects the author's next field`,async({page})=>{
 const {id}=await editableRoute(page),days=page.getByTestId('editor-day');
 const remove=(item==='day'?days.first():days.first().getByTestId('editor-stop').first()).getByRole('button',{name:item==='day'?'Delete day':'Delete stop',exact:true});
 await remove.evaluate(button=>{
  const original=window.requestAnimationFrame,frames:FrameRequestCallback[]=[];
  window.requestAnimationFrame=callback=>{frames.push(callback);return 0;};
  try{const control=button as HTMLButtonElement;control.focus();control.click();}finally{window.requestAnimationFrame=original;}
  (window as typeof window & {releaseDeletionFrame?:()=>void}).releaseDeletionFrame=()=>{for(const callback of frames)callback(performance.now());};
 });
 const title=page.getByLabel('Guide title',{exact:true});await title.fill('Chosen after deletion');
 await page.evaluate(()=>{const control=window as typeof window & {releaseDeletionFrame?:()=>void};control.releaseDeletionFrame?.();delete control.releaseDeletionFrame;});
 await expect(title).toBeFocused();await page.keyboard.type(' retained');await expect(title).toHaveValue('Chosen after deletion retained');
 await page.getByRole('button',{name:'Save draft',exact:true}).click();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
 const dto=(await(await page.request.get('/api/creator/guides/'+id)).json()).data;expect(dto.payload.title).toBe('Chosen after deletion retained');
 expect(dto.payload.content.days.map((day:{offset:number})=>day.offset)).toEqual(item==='day'?[2]:[0,2]);
 expect(dto.payload.content.days[0].stops.map((stop:{description:string})=>stop.description)).toEqual(item==='day'?['First','Second']:['Second']);
 await page.reload();await expect(title).toHaveValue('Chosen after deletion retained');
});

test('publication checklist guides an author to the missing field without submitting an incomplete route',async({page})=>{
 await openNewDraft(page);
 const checklist=page.getByRole('region',{name:'Before publishing',exact:true});await expect(checklist).toBeVisible();
 await expect(page.getByRole('button',{name:'Publish structured version',exact:true})).toBeDisabled();
 await checklist.getByRole('link',{name:'Add a guide title',exact:true}).click();await expect(page.getByLabel('Guide title',{exact:true})).toBeFocused();
 await page.getByLabel('Guide title',{exact:true}).fill('Synthetic checklist route');await page.getByRole('textbox', { name: 'Destination', exact: true }).fill('Kyoto');await page.getByLabel('Summary',{exact:true}).fill('Original synthetic isolated authoring test');await page.getByLabel('Stop title',{exact:true}).fill('Original authored stop');
 await expect(checklist.getByRole('link')).toHaveCount(0);
 await page.getByRole('button',{name:'Save draft',exact:true}).click();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');await expect(page.getByRole('button',{name:'Publish structured version',exact:true})).toBeEnabled();
});

const nara = {
 key: 'nara-kofukuji-yakushiji-rail',
 article: '/ja/articles/destinations/nara-things-to-do',
 title: '興福寺と薬師寺をめぐる奈良の寺院散策',
 route: '興福寺 → 近鉄奈良駅 → 大和西大寺駅 → 西ノ京駅 → 薬師寺',
 city: '奈良市',
 cityQuery: 'q169134',
 stops: ['興福寺', '薬師寺'],
 placePaths: ['/ja/places/q1070863', '/ja/places/q945913'],
};
const kualaLumpur = {
 key: 'kuala-lumpur-klcc-merdeka-route',
 article: '/ja/articles/destinations/kj-tips-travel-malaysia-kuala-lumpur-must-go-info',
 title: 'KLCCからムルデカ広場・国立モスクへ',
 route: 'KLCC・ペトロナスタワー → ムルデカ・スクエア → マスジッド・ネガラ',
 city: 'クアラルンプール',
 cityQuery: 'q1865',
 stops: ['ペトロナスツインタワー', 'ムルデカ・スクエア', 'マスジッド・ネガラ'],
 placePaths: ['/ja/places/q83063', '/ja/places/q3043065', '/ja/places/q1356818'],
};
type JapaneseStarter = typeof nara;
const japaneseStarters = [nara, kualaLumpur];
const publicRouteHeading = '記事から旅のルートを組み立てる';
const englishEditorNote = 'Kinnso アカウントが必要です。編集画面は英語で開きます。スポット名とルートは日本語のまま引き継がれます。';
const starterQuery = (starter: JapaneseStarter) => '?starter=' + starter.key + '&lang=ja';
const starterPath = (starter: JapaneseStarter) => '/en/studio/guides/new' + starterQuery(starter);
const shelf = (page: Page) => page.getByRole('region', {name: 'Reviewed starter routes', exact: true});
const startDraft = (page: Page) => page.getByRole('button', {name: 'Start private draft', exact: true});

async function guideCount(): Promise<number> {
 const {count, error} = await admin.from('guides').select('id', {count: 'exact', head: true}).eq('creator_id', userId);
 expect(error).toBeNull();
 if (count === null) throw Error('Missing guide count for the disposable creator');
 return count;
}

async function keepStarterTrafficLocal(context: BrowserContext) {
 const {apiOrigin} = verifyTestTarget();
 await context.route(url => !['http://127.0.0.1:3495', apiOrigin].includes(url.origin), route => route.abort());
}

function recordGuideMutations(page: Page) {
 const requests: Array<{method: string; path: string}> = [];
 page.on('request', request => {
  const {origin, pathname} = new URL(request.url());
  if (origin === 'http://127.0.0.1:3495' && /^\/api\/creator\/guides(?:\/|$)/.test(pathname) &&
      ['PUT', 'POST', 'PATCH', 'DELETE'].includes(request.method())) {
   requests.push({method: request.method(), path: pathname});
  }
 });
 return requests;
}

async function checkPublicStarter(page: Page, starter: JapaneseStarter) {
 const routes = page.getByRole('region', {name: publicRouteHeading, exact: true});
 await expect(routes.getByText(englishEditorNote, {exact: true})).toBeVisible();
 const card = routes.getByRole('article').filter({has: page.getByRole('heading', {name: starter.route, exact: true})});
 await expect(card.getByRole('heading', {name: starter.route, exact: true})).toBeVisible();
 await expect(card.getByRole('link', {name: starter.title, exact: true})).toHaveAttribute('href', 'https://www.kinnso.ai' + starter.article);
 const stops = card.locator('ol').getByRole('link');
 await expect(stops).toHaveText(starter.stops);
 for (const [index, path] of starter.placePaths.entries()) {
  await expect(stops.nth(index)).toHaveAttribute('href', path);
 }
 const plan = card.getByRole('link', {name: '旅のプランを作る · ' + starter.route, exact: true});
 const action = card.getByRole('link', {name: '非公開ガイドを作成 · ' + starter.route, exact: true});
 await expect(plan).toHaveAttribute('href', '/en/workroom/plan' + starterQuery(starter));
 await expect(plan).toHaveAccessibleDescription('このページを開いても保存されません。確認して編集してから、この端末に保存できます。');
 await expect(card.locator('[data-starter-action]')).toHaveText(['旅のプランを作る', '非公開ガイドを作成']);
 await expect(plan).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
 await expect(action).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
 const viewport = page.viewportSize()!;
 for (const width of [360, 390]) {
  await page.setViewportSize({width, height: 800});
  for (const target of [plan, card.getByRole('link', {name: starter.title, exact: true})]) {
   await expect(target).toBeVisible();
   expect(await target.evaluate(el => Array.from(el.getClientRects()).every(rect =>
    rect.left >= 0 && rect.right <= document.documentElement.clientWidth) && el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await stops.last().focus();
  await page.keyboard.press('Tab');
  await expect(plan).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(action).toBeFocused();
 }
 await page.setViewportSize(viewport);
 await expect(action).toHaveAttribute('href', starterPath(starter));
 await expect(action).toHaveAccessibleDescription(englishEditorNote);
 return {action, stops};
}

async function checkJapanesePreview(page: Page, starter: JapaneseStarter) {
 await expect(page).toHaveURL(starterPath(starter));
 await expect(page.getByRole('heading', {name: 'Author your route', exact: true})).toBeVisible();
 await expect(page.getByRole('heading', {name: starter.route, exact: true})).toBeVisible();
 const preview = page.getByRole('region', {name: starter.route, exact: true});
 await expect(preview.getByRole('link', {name: starter.title, exact: true})).toHaveAttribute('href', 'https://www.kinnso.ai' + starter.article);
 await expect(preview.getByRole('listitem')).toHaveText(starter.stops.map(stop => stop + ' · ' + starter.city));
 await expect(startDraft(page)).toBeVisible();
 await expect(page.getByLabel('Guide title', {exact: true})).toHaveValue('');
}

function confirmationRead(page: Page, starter: JapaneseStarter) {
 return page.waitForResponse(response => {
  const url = new URL(response.url());
  return url.origin === 'http://127.0.0.1:3495' && url.pathname === '/api/creator/guide-starter' &&
    url.search === starterQuery(starter) && response.request().method() === 'GET';
 });
}

async function openShelfEntrance(page: Page, path: string) {
 const response = await page.goto(path);
 expect(response?.status()).toBe(200);
 expect(page.url()).toBe('http://127.0.0.1:3495' + path);
}

async function checkShelf(page: Page) {
 const section = shelf(page);
 await expect(section).toBeVisible();
 await expect(section.getByRole('article')).toHaveCount(9);
 await expect(section.getByRole('heading', {level: 3})).toHaveText([
  nara.route, kualaLumpur.route, 'A Siam art walk and a Bangkok beauty stop',
  '東京銀座散步與大創採買', '東京上野半日遊與便利商店點心',
  '大阪中之島雙館漫遊與全家小食', '東京上野散步與便利店小食',
  '東京銀座散步與大創購物', '西九文化區：M+ → 香港故宮文化博物館',
 ]);
 const labels: Partial<Record<PublicLanguage, string>> = {
  ja: '日本語', en: 'English', 'zh-tw': '繁體中文（台灣）', 'zh-HK': '繁體中文（香港）',
 };
 for (const recipe of recipes) {
  const language = recipe.locale as PublicLanguage;
  const card = section.getByRole('article').filter({has: page.getByRole('heading', {name: recipe.route, exact: true})});
  await expect(card).toHaveAttribute('lang', contentLanguage(language));
  await expect(card.getByText(labels[language]!, {exact: true})).toBeVisible();
  const stops = recipe.placeIds.map(id => {
   const place = world.places.find(item => item.id === id)!;
   return place.names[language as keyof typeof place.names];
  });
  await expect(card.getByRole('listitem')).toHaveText(stops);
  const source = 'https://www.kinnso.ai/' + authoredLanguage(language) + '/articles/' + recipe.id;
  await expect(card.locator('a[href="' + source + '"]')).toBeVisible();
  const action = card.getByRole('link', {name: 'Use this route ' + recipe.route + ' ' + labels[language], exact: true});
  await expect(action).toHaveAttribute('href', '/' + publicAccountLanguage(language) + '/studio/guides/new?starter=' + recipe.key + '&lang=' + language);
  await expect(card.getByText('No eligible published guide yet', {exact: true})).toBeVisible();
 }
 for (const starter of japaneseStarters) {
  const card = section.getByRole('article').filter({has: page.getByRole('heading', {name: starter.route, exact: true})});
  await expect(card).toHaveAttribute('lang', 'ja');
  await expect(card.getByRole('listitem')).toHaveText(starter.stops);
  await expect(card.getByRole('link', {name: starter.title, exact: true})).toHaveAttribute('href', 'https://www.kinnso.ai' + starter.article);
  await expect(shelfAction(page, starter)).toHaveAttribute('href', starterPath(starter));
 }
}

function shelfAction(page: Page, starter: JapaneseStarter) {
 return shelf(page).getByRole('link', {name: 'Use this route ' + starter.route + ' 日本語', exact: true});
}

test('private starter coverage follows local edits and permits saving without Places', async ({page}) => {
 test.setTimeout(90_000);
 const teardown = await installStarterFixture();
 try {
  await keepStarterTrafficLocal(page.context());
  await completeManualOnboarding(page);
  await page.goto(starterPath(nara));
  await checkJapanesePreview(page, nara);
  const requests: string[] = [];
  page.on('request', request => {
   if (['fetch', 'xhr'].includes(request.resourceType())) {
    // Next.js may prefetch visible links as the layout changes; that is not draft traffic.
    const headers = request.headers();
    if (headers['next-router-prefetch'] || headers['next-router-segment-prefetch']) return;
    const url = new URL(request.url());
    requests.push(request.method() + ' ' + (url.origin === new URL(page.url()).origin ? '' : url.origin) + url.pathname);
   }
  });
  const initialRead = (suffix: string) => page.waitForResponse(response => {
   const url = new URL(response.url());
   return response.request().method() === 'GET' && url.origin === new URL(page.url()).origin &&
    /^\/api\/creator\/guides\/[0-9a-f-]{36}\//.test(url.pathname) && url.pathname.endsWith(suffix);
  });
  const initialPrice = initialRead('/price'), initialHonesty = initialRead('/honesty');
  await startDraft(page).click();
  const panel = page.getByRole('region', {name: 'Reviewed starter coverage', exact: true});
  const row = panel.getByRole('listitem').filter({hasText: nara.route});
  await expect(row).toContainText('2 of 2 stops');
  await expect(row.getByText('No eligible published guide yet', {exact: true})).toBeVisible();
  await expect(page).toHaveURL(/\/en\/studio\/guides\/[0-9a-f-]{36}\/edit$/);
  await Promise.all([initialPrice, initialHonesty]);
  const path = '/api/creator/guides/' + new URL(page.url()).pathname.split('/').at(-2);
  const detach = page.getByTestId('world-stop-detach');
  await expect(detach).toHaveCount(2);
  await expect(page.getByTestId('world-stop-linked').filter({hasText: 'Loading linked place'})).toHaveCount(0);
  // Keep both edits inside the editor's 900 ms autosave window even on slow machines.
  const now = Date.now();
  await page.clock.install({time: new Date(now)});
  await page.clock.pauseAt(new Date(now + 1000));
  const beforeEdits = requests.length;
  // Setup can include Next.js navigation fetches. Check every path once editing starts.
  const setupApi = requests.slice(0, beforeEdits).filter(request => request.includes('/api/'));
  const allowed = ['GET /api/places', 'GET /api/creator/guide-starter', 'GET /api/creator/profile', 'GET ' + path,
   'PUT ' + path, 'GET ' + path + '/price', 'GET ' + path + '/honesty'];
  expect(setupApi.filter(request => !allowed.includes(request))).toEqual([]);
  await detach.first().click();
  await page.clock.runFor(400);
  await expect(row).toContainText('1 of 2 stops');
  await expect(row.getByText('No eligible published guide yet', {exact: true})).toBeVisible();
  expect(requests.slice(beforeEdits)).toEqual([]);
  await detach.click();
  await page.clock.runFor(400);
  await expect(panel).toContainText('Add Places to your stops to see coverage.');
  expect(requests.slice(beforeEdits)).toEqual([]);
  await page.getByRole('button', {name: 'Save draft', exact: true}).click();
  await page.clock.resume();
  await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText('Draft saved.');
  const saved = await page.request.get(path);
  expect((await saved.json()).data.payload.content.days[0].stops.map((stop: {placeId: string | null}) => stop.placeId))
   .toEqual([null, null]);
  expect(requests.slice(beforeEdits)).toEqual(['PUT ' + path]);
 } finally {
  await teardown();
 }
});

test('Japanese starter discovery survives sign-in and waits for confirmation', async ({page, browser, baseURL}) => {
 test.setTimeout(120_000);
 const teardown = await installStarterFixture();
 try {
  await keepStarterTrafficLocal(page.context());
  await completeManualOnboarding(page);
  for (const starter of japaneseStarters) {
   const before = await guideCount();
   const signedOut = await browser.newContext({baseURL});
   try {
    await keepStarterTrafficLocal(signedOut);
    const visitor = await signedOut.newPage();
    const guideMutations = recordGuideMutations(visitor);
    expect((await visitor.goto(starter.article))?.status()).toBe(200);
    await expect(visitor.getByRole('heading', {level: 1, name: starter.title, exact: true})).toBeVisible();
    const {stops} = await checkPublicStarter(visitor, starter);
    await stops.first().click();
    await expect(visitor).toHaveURL(starter.placePaths[0]);
    await expect(visitor.getByRole('heading', {level: 1, name: starter.stops[0], exact: true})).toBeVisible();
    await checkPublicStarter(visitor, starter);

    const readingsPath = '/ja/readings?city=' + starter.cityQuery;
    await visitor.locator('a[href="' + readingsPath + '"]').click();
    await expect(visitor).toHaveURL(readingsPath);
    const search = visitor.getByRole('search');
    const slug = starter.article.split('/').at(-1)!;
    await search.getByRole('searchbox').fill(slug);
    await search.getByRole('button').click();
    await expect(visitor).toHaveURL('/ja/readings?' + new URLSearchParams({q: slug, city: starter.cityQuery}));
    await checkPublicStarter(visitor, starter);
    await expect(visitor.getByRole('heading', {name: japaneseStarters.find(other => other !== starter)!.route, exact: true})).toHaveCount(0);
    await visitor.getByTestId('readings').locator('a[href="' + starter.article + '"]')
     .filter({hasText: starter.title}).click();
    await expect(visitor).toHaveURL(starter.article);

    const {action} = await checkPublicStarter(visitor, starter);
    await action.click();
    await expect(visitor).toHaveURL('/en/sign-in?next=' + encodeURIComponent(starterPath(starter)));
    expect(new URL(visitor.url()).searchParams.get('next')).toBe(starterPath(starter));
    await signIn(visitor);
    await checkJapanesePreview(visitor, starter);
    // Give any unintended work the same 900 ms debounce as the editor uses for autosave.
    await visitor.waitForTimeout(1100);
    expect(guideMutations).toEqual([]);
    expect(await guideCount()).toBe(before);

    const recheck = confirmationRead(visitor, starter);
    await startDraft(visitor).click();
    expect((await recheck).status()).toBe(200);
    await expect(visitor.getByLabel('Guide title', {exact: true})).toHaveValue(starter.route);
    const stopFields = visitor.getByLabel('Stop title', {exact: true});
    await expect(stopFields).toHaveCount(starter.stops.length);
    for (const [index, stop] of starter.stops.entries()) await expect(stopFields.nth(index)).toHaveValue(stop);
    await expect(visitor).toHaveURL(/\/en\/studio\/guides\/[0-9a-f-]{36}\/edit$/);
    const guideId = new URL(visitor.url()).pathname.split('/').at(-2)!;
    await expect.poll(guideCount).toBe(before + 1);
    expect(guideMutations).toEqual([{method: 'PUT', path: '/api/creator/guides/' + guideId}]);
    const saved = await visitor.request.get('/api/creator/guides/' + guideId);
    expect(saved.ok()).toBe(true);
    const {data} = await saved.json();
    expect(data.payload.title).toBe(starter.route);
    expect(data.payload.content.days).toHaveLength(1);
    const recipe = recipes.find(item => item.key === starter.key && item.locale === 'ja');
    if (!recipe) throw Error('Missing reviewed Japanese starter recipe');
    expect(data.payload.content.days[0].stops.map(({title, placeId}: {title: string; placeId: string | null}) => ({title, placeId})))
     .toEqual(starter.stops.map((title, index) => ({title, placeId: recipe.placeIds[index]})));
    const guide = await admin.from('guides').select('status,published_at').eq('creator_id', userId).eq('id', guideId).single();
    expect(guide.error).toBeNull();
    expect(guide.data).toEqual({status: 'draft', published_at: null});
    const versions = await admin.from('guide_versions').select('version', {count: 'exact', head: true}).eq('guide_id', guideId);
    expect(versions.error).toBeNull();
    expect(versions.count).toBe(0);
   } finally {
    await signedOut.close();
   }
  }
 } finally {
  await teardown();
 }
});

test('creator shelf opens Japanese preview and rejects a newly inactive stop', async ({page, browser, baseURL}) => {
 test.setTimeout(120_000);
 const teardown = await installStarterFixture();
 try {
  await keepStarterTrafficLocal(page.context());
  const owned = ownedJapaneseStarterStop();
  const remaining = japaneseStarters.find(item => item.key !== owned.key);
  if (!remaining) throw Error('Inactivation requires a second unchanged Japanese starter');
  await completeManualOnboarding(page);
  const before = await guideCount();
  const guideMutations = recordGuideMutations(page);
  const serverOnly = await browser.newContext({baseURL, javaScriptEnabled: false, storageState: await page.context().storageState()});
  try {
   await keepStarterTrafficLocal(serverOnly);
   const initial = await serverOnly.newPage();
   for (const path of ['/en/studio', '/en/studio/guides']) {
    await openShelfEntrance(initial, path);
    await checkShelf(initial);
   }
  } finally {
   await serverOnly.close();
  }

  const previews = [
   {path: '/en/studio', starter: remaining},
   {path: '/en/studio/guides', starter: japaneseStarters.find(item => item.key === owned.key)!},
  ];
  await page.setViewportSize({width: 320, height: 800});
  for (const {path, starter} of previews) {
   await openShelfEntrance(page, path);
   await expect(page.getByRole('heading', {name: 'Your authored guides', exact: true})).toBeVisible();
   await expect(page.getByText('CREATOR ACCOUNT READY', {exact: true})).toBeVisible();
   await expect(page.getByText('Start with your first authored route.', {exact: true})).toBeVisible();
   await expect(page).toHaveURL(path);
   await checkShelf(page);
   const cards = shelf(page).getByRole('article');
   const first = await cards.nth(0).boundingBox();
   const second = await cards.nth(1).boundingBox();
   if (!first || !second) throw Error('Japanese starter cards have no layout');
   expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
   expect(first.x).toBeGreaterThanOrEqual(0);
   expect(first.x + first.width).toBeLessThanOrEqual(320);
   expect(second.x + second.width).toBeLessThanOrEqual(320);
   const action = shelfAction(page, starter);
   await shelf(page).getByRole('link', {name: starter.title, exact: true}).focus();
   await page.keyboard.press('Tab');
   await expect(action).toBeFocused();
   expect(await action.evaluate(link => link.matches(':focus-visible'))).toBe(true);
   await page.keyboard.press('Enter');
   await checkJapanesePreview(page, starter);
   expect(guideMutations).toEqual([]);
   expect(await guideCount()).toBe(before);
  }

  const starter = japaneseStarters.find(item => item.key === owned.key)!;
  await inactivateOwnedStarterStop(owned.id);
  const recheck = confirmationRead(page, starter);
  await startDraft(page).click();
  const result = await recheck;
  expect(result.status()).toBe(404);
  expect(await result.json()).toMatchObject({ok: false, code: 'NOT_FOUND'});
  const rejection = page.getByRole('alert', {name: 'Workspace service status'});
  await expect(rejection.getByText('This work is unavailable or your account cannot access it.', {exact: true})).toBeVisible();
  await expect(startDraft(page)).toHaveCount(0);
  await expect(page.getByLabel('Guide title', {exact: true})).toHaveValue('');
  await expect(page).toHaveURL(starterPath(starter));
  await page.waitForTimeout(1100);
  expect(guideMutations).toEqual([]);
  expect(await guideCount()).toBe(before);
 } finally {
  await teardown();
 }
});

test('starter fixture ownership rejects conflicts and preserves changed Places during recovery', () => {
 const target = verifyTestTarget();
 const places = ['First', 'Second', 'Third'].map((name, index) => ({
  id: randomUUID(), name, provider_place_id: 'wikidata:Q' + (index + 1), timezone: 'Asia/Tokyo',
 }));
 const [first, second, third] = places;
 const ids = places.map(place => place.id);
 const sql = starterPlaceStatements(places, '2026-01-02T00:00:00.000001Z', 1520000);
 const temporary = [
  'create temporary table places (like public.places including all);',
  'create trigger starter_updated_at before update on pg_temp.places for each row execute function public.set_updated_at();',
  ...[...new Set(starterPlaceDependencies.map(([table]) => table))].map(table =>
   'create temporary table ' + table + ' (place_id uuid, alias_id uuid, canonical_id uuid);'),
 ];
 const run = (...statements: string[]) => runStarterFixtureSql([
  ...temporary, ...statements.map(statement => statement.replaceAll('public.', 'pg_temp.')),
 ].join('\n'), target).split(/\r?\n/);
 const readPlaces = "select jsonb_agg(jsonb_build_object('name', name, 'status', status, 'address', formatted_address) order by name) from public.places;";
 const insertBorrowed = (place: typeof first, name: string) =>
  "insert into public.places (id, name, timezone, provider_place_id) values ('" +
   place.id + "', '" + name + "', '" + place.timezone + "', '" + place.provider_place_id + "');";

 const [inserted, matched, remaining, borrowed] = run(
  insertBorrowed(first, first.name), insertBorrowed(second, 'Conflicting name'),
  'begin;', sql.insert, sql.matches, 'commit;',
  // A name conflict after a partial install, with the RETURNING response unavailable to teardown.
  'begin;', sql.lock, sql.remove(undefined), sql.remaining(undefined), 'commit;',
  readPlaces,
 );
 expect(JSON.parse(inserted)).toEqual([third.id]);
 expect(matched).toBe('2');
 expect(remaining).toBe('0');
 expect(JSON.parse(borrowed)).toEqual([
  {name: 'Conflicting name', status: 'active', address: null},
  {name: 'First', status: 'active', address: null},
 ]);

 const readChanged = "select to_jsonb(p) from public.places p where id = '" + first.id + "';";
 const [owned, changedBefore, refused, hidden, changedCount, preserved, changedAfter] = run(
  sql.insert,
  "update public.places set formatted_address = 'Repurposed address', lat = 35, lng = 139 where id = '" + first.id + "';",
  readChanged,
  'begin;', sql.lock, sql.hide(first.id, ids), sql.hide(second.id, ids), 'commit;',
  // Recover a successful inactivation if the timestamp returned by UPDATE was lost.
  'begin;', sql.lock, sql.remove(ids, {id: second.id}), sql.remaining(ids), 'commit;',
  readPlaces, readChanged,
 );
 expect(JSON.parse(owned).sort()).toEqual([...ids].sort());
 expect(JSON.parse(refused)).toEqual([]);
 expect(JSON.parse(hidden)).toHaveLength(1);
 expect(changedCount).toBe('1');
 expect(JSON.parse(changedAfter)).toEqual(JSON.parse(changedBefore));
 expect(JSON.parse(preserved)).toEqual([{name: 'First', status: 'active', address: 'Repurposed address'}]);

 const [, , , touched, touchedCount, afterCleanup] = run(
  sql.insert,
  'begin;', sql.lock, sql.hide(first.id, ids), 'commit;',
  'select pg_sleep(0.01);',
  "update public.places set name = name where id = '" + first.id + "';",
  readChanged,
  'begin;', sql.lock, sql.remove(ids, {id: first.id}), sql.remaining(ids), 'commit;',
  readChanged,
 );
 expect(touchedCount).toBe('1');
 expect(JSON.parse(afterCleanup)).toEqual(JSON.parse(touched));
});
