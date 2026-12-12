import {test,expect,type Page} from '@playwright/test';
import {loadEnvFile} from 'node:process';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {verifyTestTarget} from '../../scripts/verify-test-target.mjs';
loadEnvFile('.env.test');verifyTestTarget();
const admin=createClient(process.env.SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
const ids:string[]=[];
test.afterEach(async()=>{for(const id of ids.splice(0))expect((await admin.auth.admin.deleteUser(id)).error).toBeNull()});
async function actor(){
 const email=`synthetic-auth-entry-${randomUUID()}@example.test`,password=`Auth!${randomUUID()}`;
 const result=await admin.auth.admin.createUser({email,password,email_confirm:true});expect(result.error).toBeNull();ids.push(result.data.user!.id);
 return{email,password,id:result.data.user!.id};
}
async function login(page:Page,user:Awaited<ReturnType<typeof actor>>){
 await page.goto('/en/sign-in?next=/en/trips');await page.getByLabel('Email',{exact:true}).fill(user.email);await page.getByLabel('Password',{exact:true}).fill(user.password);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.waitForURL('**/en/trips');
 await expect.poll(async()=>{const response=await page.request.get('/api/session');return(await response.json()).data?.id;}).toBe(user.id);
}
async function recoveryLink(email:string,next='/zh-HK/trips?intent=import'){
 const result=await admin.auth.admin.generateLink({type:'recovery',email});expect(result.error).toBeNull();if(!result.data.properties)throw Error('Synthetic recovery link missing');
 return '/auth/callback?'+new URLSearchParams({locale:'zh-HK',flow:'recovery',type:'recovery',token_hash:result.data.properties.hashed_token,next});
}

test('new visitor can create an account from Journeys and retain the original task',async({page})=>{
 const email=`synthetic-auth-signup-${randomUUID()}@example.test`,password=`Auth!${randomUUID()}`;
 await page.goto('/zh-HK/sign-in?next='+encodeURIComponent('/zh-HK/trips?intent=import'));
 await page.getByRole('link',{name:'建立帳戶',exact:true}).click();await expect(page.getByRole('heading',{name:'建立 Kinnso 帳戶',exact:true})).toBeVisible();
 const deviceId='synthetic-device-'+randomUUID(),guideId=randomUUID();
 await page.evaluate(({deviceId,guideId})=>new Promise<void>((resolve,reject)=>{
  const r=indexedDB.open('kinnso_guest_drafts_v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('trips',{keyPath:'id'});
  r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('trips','readwrite');tx.objectStore('trips').put({id:deviceId,ownerId:'guest-synthetic-auth',title:'Synthetic kept device copy',timezone:'UTC',purpose:'personal',startDate:null,source:{guideId,version:1},pendingPhotos:[],days:[{offset:0,title:'Synthetic day',stops:[{title:'Synthetic stop',travellerNote:'Keep this device note',startMinuteOfDay:null,durationMinutes:null,source:{guideId,version:1}}]}]});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}};
 }),{deviceId,guideId});
 await page.getByLabel('電郵',{exact:true}).fill(email);await page.getByLabel('新密碼',{exact:true}).fill(password);await page.getByLabel('確認密碼',{exact:true}).fill(password);
 let release!:()=>void,started!:()=>void;
 const hold=new Promise<void>(r=>{release=r}),posted=new Promise<void>(r=>{started=r});
 await page.route('**/zh-HK/sign-up?*',async route=>{if(route.request().method()!=='POST')return route.continue();started();await hold;await route.continue()});
 try{
  await page.getByRole('button',{name:'建立帳戶',exact:true}).click();await posted;
  await expect(page.getByRole('button',{name:'請稍候…',exact:true})).toBeDisabled();
 }finally{release()}
 await page.waitForURL('**/zh-HK/trips?intent=import');
 const session=await page.request.get('/api/session'),body=await session.json();expect(body.ok).toBe(true);ids.push(body.data.id);
 const trips=await page.request.get('/api/trips');expect((await trips.json()).data.items).toEqual([]);
 const kept=await page.evaluate(id=>new Promise<any>((resolve,reject)=>{const r=indexedDB.open('kinnso_guest_drafts_v1');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,q=db.transaction('trips').objectStore('trips').get(id);q.onsuccess=()=>{db.close();resolve(q.result)};q.onerror=()=>{db.close();reject(q.error)}}}),deviceId);
 expect(kept.days[0].stops[0].travellerNote).toBe('Keep this device note');
 await expect(page.getByRole('button',{name:'Confirm import to this account',exact:true})).toHaveCount(0);
});

async function publishedBookingGuide(creator: Awaited<ReturnType<typeof actor>>) {
  const active = await admin.from('creators').update({ status: 'active', handle: creator.id, public_profile: { languages: ['en'] } }).eq('id', creator.id);
  expect(active.error).toBeNull();
  const guide = await admin.from('guides').insert({ creator_id: creator.id, creator_name: 'Booking fixture creator',
    creator_handle: creator.id, slug: `booking-${randomUUID()}`, title: 'Booking retry fixture', summary: 'Local fixture',
    city: 'Kyoto', status: 'published', published_at: new Date().toISOString(), synthetic: false }).select('id').single();
  expect(guide.error).toBeNull();
  return guide.data!.id;
}

test('booking retry recovers the request and reconciles a lost creator response', async ({ page, browser }) => {
  const creator = await actor();
  const traveller = await actor();
  const guideId = await publishedBookingGuide(creator);
  await page.goto(`/en/g/${guideId}`);
  await page.getByRole('link', { name: 'Sign in to request a date' }).click();
  expect(new URL(page.url()).searchParams.get('next')).toBe(`/en/g/${guideId}`);
  await page.locator('input[name=email]').fill(traveller.email);
  await page.getByLabel('Password', { exact: true }).fill(traveller.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(`**/en/g/${guideId}`);
  const attempts: unknown[] = [];
  await page.route('**/api/booking-requests', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    attempts.push(route.request().postDataJSON());
    expect(route.request().headers()['x-kinnso-intent-actor']).toBe(traveller.id);
    if (attempts.length !== 1) return route.continue();
    const saved = await route.fetch();
    expect(saved.status()).toBe(201);
    await route.abort('failed');
  });
  const note = page.getByTestId('booking-request-note');
  await note.fill('One request despite a lost response');
  await page.getByTestId('booking-request-submit').click();
  await expect(page.getByRole('button', { name: 'Retry the same request' })).toBeEnabled();
  await page.reload();
  await expect(note).toHaveValue('One request despite a lost response');
  await expect(note).toBeDisabled();
  await page.getByRole('button', { name: 'Retry the same request' }).click();
  await expect(page.getByTestId('booking-request-message')).toContainText('Request saved.');
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  const saved = await page.request.get('/api/booking-requests');
  const items = (await saved.json()).data.items.filter((item: { guideId: string }) => item.guideId === guideId);
  expect(items).toHaveLength(1);
  const simultaneous = { ...(attempts[0] as Record<string, unknown>), requestId: randomUUID(), message: 'Concurrent request' };
  const headers = { Origin: new URL(page.url()).origin, 'X-Kinnso-Intent-Actor': traveller.id };
  const pair = await Promise.all(Array.from({ length: 2 }, () => page.request.post('/api/booking-requests', { headers, data: simultaneous })));
  expect(pair.map(response => response.status())).toEqual([201, 201]);
  const replies = await Promise.all(pair.map(response => response.json()));
  expect(replies[0].data.id).toBe(replies[1].data.id);
  const conflict = await page.request.post('/api/booking-requests', { headers, data: { ...simultaneous, partySize: 3 } });
  expect(conflict.status()).toBe(409);

  const creatorContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const studio = await creatorContext.newPage();
    await login(studio, creator);
    await studio.goto('/en/studio');
    const request = studio.getByTestId('creator-booking-inbox').locator('li').filter({ hasText: 'One request despite a lost response' });
    await expect(request.getByTestId('creator-booking-accept')).toBeEnabled();
    let writes = 0;
    let reads = 0;
    await studio.route('**/api/creator/booking-requests**', async route => {
      if (route.request().method() === 'GET' && new URL(route.request().url()).searchParams.has('id')) reads++;
      if (route.request().method() !== 'PATCH') return route.continue();
      writes++;
      expect(route.request().headers()['x-kinnso-intent-actor']).toBe(creator.id);
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort('failed');
    });
    await request.getByTestId('creator-booking-note').fill('Confirmed by the fixture creator');
    await request.getByTestId('creator-booking-accept').click();
    await expect(studio.getByText('Request accepted.', { exact: true })).toBeVisible();
    expect([writes, reads]).toEqual([1, 1]);
    await page.reload();
    await expect(page.getByTestId('booking-request-row').filter({ hasText: 'Creator accepted' })).toBeVisible();
  } finally {
    await creatorContext.close();
  }
});

test('a late booking acknowledgement cannot restore another account’s draft or history', async ({ page, context }) => {
  test.setTimeout(60_000);
  const creator = await actor();
  const first = await actor();
  const second = await actor();
  const guideId = await publishedBookingGuide(creator);
  await login(page, first);
  const guideTab = await context.newPage();
  const path = `/en/g/${guideId}`;
  await guideTab.goto(path);

  let release!: () => void;
  let delivered!: () => void;
  type Saved = { status: number; id: string; command: Record<string, unknown> };
  let original: Saved | undefined;
  const held = new Promise<void>(resolve => { release = resolve; });
  const returned = new Promise<void>(resolve => { delivered = resolve; });
  await guideTab.route('**/api/booking-requests', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    const payload = await response.json();
    original = { status: response.status(), id: payload.data?.id, command: route.request().postDataJSON() };
    await held;
    try { await route.fulfill({ response }); } finally { delivered(); }
  });

  try {
    const note = guideTab.getByTestId('booking-request-note');
    await note.fill('Owned by the first fixture account');
    await guideTab.getByTestId('booking-request-submit').click();
    await expect.poll(() => original?.status, { message: 'Original booking reaches the database before sign-out' }).toBe(201);
    if (!original) throw new Error('Missing original booking');
    expect(original.command.requestId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(note).toHaveValue('Owned by the first fixture account');
    await expect(note).toBeDisabled();

    await page.goto('/en/me');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    const warning = page.getByRole('dialog', { name: 'Sign out and remove local edits?' });
    await expect(warning).not.toContainText('Owned by the first fixture account');
    await warning.getByRole('button', { name: 'Discard local edits and sign out', exact: true }).click();
    await page.waitForURL('**/en');
    await expect(note).toHaveCount(0);
    await expect(guideTab.getByRole('link', { name: 'Sign in to request a date' })).toBeVisible();
    await login(page, second);

    release();
    await returned;
    await guideTab.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const session = await guideTab.request.get('/api/session');
    expect((await session.json()).data.id).toBe(second.id);
    await expect(guideTab.getByTestId('booking-request-message')).toHaveCount(0);
    await expect(guideTab.getByTestId('booking-request-row')).toHaveCount(0);
    await guideTab.reload();
    await expect(note).toBeEnabled();
    await expect(note).toHaveValue('');
    await expect(guideTab.getByRole('button', { name: 'Retry the same request' })).toHaveCount(0);
    await expect(guideTab.getByTestId('booking-request-row')).toHaveCount(0);

    const stale = await page.request.post('/api/booking-requests', { data: original.command, headers: {
      Origin: new URL(page.url()).origin, 'X-Kinnso-Intent-Actor': first.id,
    } });
    expect(stale.status()).toBe(401);
    const secondRequests = await page.request.get('/api/booking-requests');
    expect((await secondRequests.json()).data.items).toEqual([]);

    await page.goto('/en/me');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.waitForURL('**/en');
    await login(page, first);
    await guideTab.reload();
    await expect(guideTab.getByTestId('booking-request-row')).toHaveCount(1);
    await expect(note).toHaveValue('');
    const firstRequests = await page.request.get('/api/booking-requests');
    expect((await firstRequests.json()).data.items.map((item: { id: string }) => item.id)).toEqual([original.id]);
  } finally {
    release();
    await guideTab.unrouteAll({ behavior: 'wait' });
    await guideTab.close();
  }
});

test('booking email is protected and retries the same explicit self-test',async({page})=>{
  const path='/en/ops?view=email';
  await page.goto(path);
  await expect(page).toHaveURL(/\/en\/sign-in\?/);
  expect(new URL(page.url()).searchParams.get('next')).toBe(path);
  const operator=await actor();
  await login(page,operator);
  await page.goto(path);
  await expect(page.getByRole('alert').filter({hasText:'An active Operations account is required.'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Send test email to my account'})).toHaveCount(0);

  const membership=await admin.from('kinnso_ops_members').insert({user_id:operator.id,display_name:'Synthetic email operator',role:'admin',status:'active'}).select('id').single();
  expect(membership.error).toBeNull();
  try {
    const attempts:{key:string;actor:string}[]=[];
    let release!:()=>void;
    let recipientPresent=true;
    const hold=new Promise<void>(resolve=>{release=resolve});
    await page.route('**/api/ops/email/test',async route=>{
      if(route.request().method()==='GET')return route.fulfill({json:{ok:true,data:{provider:'resend',configured:true,serviceKeyPresent:false,siteUrlPresent:true,from:'b***@fimmick.com',recipientPresent}}});
      const headers=route.request().headers();
      attempts.push({key:headers['idempotency-key'],actor:headers['x-kinnso-intent-actor']});
      if(attempts.length===1){await hold;return route.abort('failed');}
      return route.fulfill({json:{ok:true,data:{delivered:true,provider:'resend',messageId:'mock-provider-id'}}});
    });
    await page.route('**/api/ops/email/outbox',route=>route.fulfill({status:503,json:{ok:false,code:'UNAVAILABLE'}}));
    await page.goto('/en/ops');
    await page.getByRole('link',{name:'Booking email',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Booking email',exact:true})).toBeVisible();
    await expect(page.getByText('b***@fimmick.com',{exact:true})).toBeVisible();
    await expect(page.getByText('Unknown',{exact:true})).toHaveCount(3);
    expect(attempts).toHaveLength(0);
    await page.getByRole('button',{name:'Send test email to my account'}).click();
    try {
      await expect(page.getByRole('button',{name:'Sending…',exact:true})).toBeDisabled();
      await expect.poll(()=>attempts.length).toBe(1);
    } finally {release();}
    await page.getByRole('button',{name:'Retry the same test',exact:true}).click();
    await expect(page.getByText('Accepted by Resend.',{exact:false})).toBeVisible();
    expect(attempts).toHaveLength(2);
    expect(attempts[0].key).toMatch(/^[0-9a-f-]{36}$/);
    expect(attempts).toEqual(Array(2).fill({key:attempts[0].key,actor:operator.id}));
    await page.goto('/zh-HK/ops?view=email');
    await expect(page.getByRole('heading',{name:'預訂電郵',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'發送測試電郵至我的帳戶'})).toBeEnabled();
    recipientPresent=false;
    await page.getByRole('button',{name:'更新狀態',exact:true}).click();
    await expect(page.getByText('目前登入的帳戶沒有電郵地址。', {exact:false})).toBeVisible();
    await expect(page.getByRole('button',{name:'發送測試電郵至我的帳戶'})).toBeDisabled();
    expect(attempts).toHaveLength(2);
  } finally {
    expect((await admin.from('kinnso_ops_members').delete().eq('id',membership.data!.id)).error).toBeNull();
  }
});

test('Operations can recover and close a scoped pilot from its reference', async ({ page }) => {
  const operator = await actor();
  const membership = await admin.from('kinnso_ops_members').insert({ user_id: operator.id, display_name: 'Pilot UI operator', role: 'admin', status: 'active' }).select('id').single();
  expect(membership.error).toBeNull();
  try {
    await login(page, operator);
    const guideId = randomUUID();
    const creatorId = randomUUID();
    const travellerId = randomUUID();
    let pilot: { id: string; expiresAt: string; state: string; pending: number; sending: number; failed: number; events: unknown[] } | undefined;
    const writes: string[] = [];
    await page.route('**/api/ops/email/outbox', route => route.fulfill({ json: { ok: true, data: { enabled: false, pending: 0, failed: 0 } } }));
    await page.route('**/api/ops/email/pilot**', async route => {
      expect(route.request().headers()['x-kinnso-intent-actor']).toBe(operator.id);
      if (route.request().method() === 'GET') {
        const id = new URL(route.request().url()).searchParams.get('id');
        if (!id && !pilot) return route.fulfill({ status: 404, json: { ok: false, code: 'NOT_FOUND' } });
        expect(id === null || id === pilot?.id).toBe(true);
        return route.fulfill({ json: { ok: true, data: pilot } });
      }
      const body = route.request().postDataJSON();
      writes.push(body.action);
      if (body.action === 'check') {
        expect(body).toMatchObject({ guideId, travellerId });
        expect(body.creatorId).toBeUndefined();
        return route.fulfill({ json: { ok: true, data: { eligible: true, workerRecipientsAvailable: true, creatorId } } });
      }
      if (body.action === 'arm') {
        expect(body).toMatchObject({ guideId, travellerId, creatorId });
        pilot = { id: body.id, expiresAt: body.expiresAt, state: 'expired', pending: 1, sending: 0, failed: 0, events: [] };
        return route.abort('failed');
      }
      expect(body).toEqual({ action: 'revoke', id: pilot?.id });
      pilot!.state = 'revoked';
      pilot!.pending = 0;
      pilot!.failed = 1;
      return route.fulfill({ json: { ok: true, data: { sending: 0 } } });
    });
    await page.goto('/en/ops?view=email');
    await page.getByLabel('Public guide link').fill(`/en/g/${guideId}`);
    await page.getByLabel('Traveller account ID').fill(travellerId);
    const dates = await page.evaluate(() => {
      const start = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
      const end = new Date(Date.now() + 20 * 60_000);
      end.setMinutes(end.getMinutes() - end.getTimezoneOffset());
      return { start, end: end.toISOString().slice(0, 16) };
    });
    await page.getByLabel('Travel start date').fill(dates.start);
    await page.getByRole('button', { name: 'Check pilot readiness' }).click();
    const arm = page.getByRole('button', { name: 'Arm one-booking pilot' });
    await expect(arm).toBeDisabled();
    await page.getByLabel(/End the pilot at/).fill(dates.end);
    await expect(arm).toBeDisabled();
    await page.getByRole('checkbox', { name: /Both participants consent/ }).check();
    await arm.click();
    await expect(page.getByRole('button', { name: 'Retry the same activation' })).toBeVisible();
    await page.reload();
    const reference = page.getByLabel('Pilot reference');
    await expect(reference).toHaveValue(pilot!.id);
    await reference.clear();
    await page.getByRole('button', { name: 'Refresh pilot status' }).click();
    await expect(reference).toHaveValue(pilot!.id);
    await expect(page.getByText('Expired', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check pilot readiness' })).toBeDisabled();
    await page.getByRole('button', { name: 'Close pilot', exact: true }).click();
    await expect(page.getByText('Closed', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check pilot readiness' })).toBeEnabled();
    expect(writes).toEqual(['check', 'arm', 'revoke']);
  } finally {
    expect((await admin.from('kinnso_ops_members').delete().eq('id', membership.data!.id)).error).toBeNull();
  }
});

test('email choices survive a lost response and reload in both languages', async ({ page }) => {
  const traveller = await actor();
  await login(page, traveller);
  await page.goto('/en/inbox');
  await expect(page.getByText('No preference saved.', { exact: true })).toBeVisible();
  const commands: unknown[] = [];
  await page.route('**/api/inbox', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    expect(route.request().headers()['x-kinnso-intent-actor']).toBe(traveller.id);
    commands.push(route.request().postDataJSON());
    if (commands.length !== 1) return route.continue();
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort('failed');
  });
  await page.getByRole('radio', { name: 'Opt out of email notifications' }).click();
  await page.getByRole('button', { name: 'Retry saving the same preference' }).click();
  await expect(page.getByText('Email preference saved.', { exact: true })).toBeVisible();
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(commands[1]);
  await page.goto('/zh-HK/inbox');
  await expect(page.getByRole('radio', { name: '取消接收電郵通知' })).toBeChecked();
  await page.getByRole('radio', { name: '允許電郵通知' }).click();
  await expect(page.getByText('已儲存電郵偏好。', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('radio', { name: '允許電郵通知' })).toBeChecked();
});

test('known and unknown email recovery has the same conditional acknowledgement',async({page})=>{
 const known=await actor();let message='';
 for(const email of [known.email,`synthetic-unknown-${randomUUID()}@example.test`]){
  await page.goto('/zh-HK/forgot-password?next=%2Fzh-HK%2Fg%2Fkept%3Fintent%3Dimport');
  await page.getByLabel('電郵',{exact:true}).fill(email);await page.getByRole('button',{name:'索取復原連結',exact:true}).click();
  await page.waitForURL(/\/zh-HK\/forgot-password\?.*sent=1/);
  const current=await page.getByRole('status').textContent();if(message)expect(current).toBe(message);else message=current!;
  await expect(page.getByRole('link',{name:'取消及返回',exact:true})).toHaveAttribute('href','/zh-HK/g/kept?intent=import');
 }
});

test('verified isolated recovery changes the password, preserves intent and rejects reuse',async({page})=>{
 const user=await actor(),link=await recoveryLink(user.email);
 await page.goto(link);await expect(page.getByRole('heading',{name:'設定新密碼',exact:true})).toBeVisible();
 const response=await page.request.get('/zh-HK/reset-password');expect(response.headers()['cache-control']).toContain('private');
 const password=`Changed!${randomUUID()}`;
 await page.getByLabel('新密碼',{exact:true}).fill(password);await page.getByLabel('確認密碼',{exact:true}).fill(password);await page.getByRole('button',{name:'保存新密碼',exact:true}).click();
 await page.waitForURL('**/zh-HK/trips?intent=import');
 const client=createClient(process.env.SUPABASE_URL!,process.env.SUPABASE_ANON_KEY!,{auth:{persistSession:false}});
 expect((await client.auth.signInWithPassword({email:user.email,password:user.password})).error).not.toBeNull();
 expect((await client.auth.signInWithPassword({email:user.email,password})).error).toBeNull();await client.auth.signOut();
 await page.goto(link);await expect(page.getByLabel('新密碼',{exact:true})).toHaveCount(0);await expect(page).toHaveURL(/\/zh-HK\/forgot-password/);
});

test('query-only and forged recovery tickets never authorize a reset',async({page,context})=>{
 const user=await actor();await login(page,user);
 await context.addCookies([{name:'kinnso-recovery',value:'forged.session',url:'http://127.0.0.1:3495',httpOnly:true}]);
 await page.goto('/zh-HK/reset-password?flow=recovery&next=%2Fzh-HK%2Fg%2Fkept');
 await expect(page.getByLabel('新密碼',{exact:true})).toHaveCount(0);await expect(page.locator('#auth-error')).toContainText('無效');
});

test('account A never consumes account B recovery or adopts B intent',async({page})=>{
 const a=await actor(),b=await actor(),link=await recoveryLink(b.email,'/zh-HK/g/old-account-B?intent=import');await login(page,a);
 await page.goto(link);await expect(page).toHaveURL(/\/zh-HK\/forgot-password/);await expect(page.getByLabel('新密碼',{exact:true})).toHaveCount(0);
 expect((await (await page.request.get('/api/session')).json()).data.id).toBe(a.id);
 await expect(page.getByRole('button',{name:'索取復原連結',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'登出並繼續',exact:true}).click();
 await expect(page.getByRole('button',{name:'索取復原連結',exact:true})).toBeVisible();
 expect(new URL(page.url()).searchParams.get('next')).toBe('/zh-HK/g/old-account-B?intent=import');
 expect((await (await page.request.get('/api/session')).json()).data).toBeNull();
 const client=createClient(process.env.SUPABASE_URL!,process.env.SUPABASE_ANON_KEY!,{auth:{persistSession:false}});
 expect((await client.auth.signInWithPassword({email:b.email,password:b.password})).error).toBeNull();await client.auth.signOut();
});

test('expired callbacks stay bilingual and retain a safe retry destination',async({page})=>{
 await page.goto('/auth/callback?locale=zh-HK&flow=recovery&type=recovery&token_hash=expired&next=%2Fzh-HK%2Fg%2Fkept');
 await expect(page).toHaveURL(/\/zh-HK\/forgot-password\?/);await expect(page.locator('#auth-error')).toContainText('未能完成');
 await expect(page.getByRole('link',{name:'取消及返回',exact:true})).toHaveAttribute('href','/zh-HK/g/kept');
});

test('isolated email verification returns to the task without importing device data',async({page})=>{
 const email=`synthetic-auth-confirm-${randomUUID()}@example.test`,password=`Confirm!${randomUUID()}`;
 const result=await admin.auth.admin.generateLink({type:'signup',email,password});expect(result.error).toBeNull();
 if(!result.data.properties||!result.data.user)throw Error('Synthetic confirmation setup missing');ids.push(result.data.user.id);
 await page.goto('/auth/callback?'+new URLSearchParams({locale:'zh-HK',flow:'sign-up',type:'email',token_hash:result.data.properties.hashed_token,next:'/zh-HK/trips?intent=import'}));
 await page.waitForURL('**/zh-HK/trips?intent=import');
 expect((await (await page.request.get('/api/session')).json()).data.id).toBe(result.data.user.id);
 expect((await (await page.request.get('/api/trips')).json()).data.items).toEqual([]);
});

test('legacy callback without locale retains a Chinese task when verification fails',async({page})=>{
 await page.goto('/callback?code=expired&next=%2Fzh-HK%2Fg%2Fkept');
 await expect(page).toHaveURL(/\/zh-HK\/sign-in/);await expect(page.getByRole('heading',{name:'登入 Kinnso',exact:true})).toBeVisible();
 await expect(page.getByRole('link',{name:'取消及返回',exact:true})).toHaveAttribute('href','/zh-HK/g/kept');
});
