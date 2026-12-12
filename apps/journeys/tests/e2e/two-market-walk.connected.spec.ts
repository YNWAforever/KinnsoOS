import {attestOriginalFixtureDraft} from './helpers/guide-attestation';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import {rehearseDay,reissueDay} from './helpers/district-day';
import {fieldPilot} from './helpers/walk-field-pilot';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

const run = process.env.WALK_REHEARSAL_RUN;
test.skip(!run, 'Run through the guarded walk rehearsal command');
const hosted = process.env.WALK_HOSTED === '1';
const journeys = hosted ? process.env.WALK_JOURNEYS_ORIGIN! : 'http://127.0.0.1:3495';
const merchantExpiry = hosted || process.env.WALK_REHEARSAL_MERCHANT_EXPIRY === 'true';
const editorial = hosted ? process.env.WALK_EDITORIAL_ORIGIN! : 'http://localhost:3001';
const storageState = hosted ? JSON.parse(process.env.WALK_PREVIEW_STORAGE!) : undefined;
const articles = (process.env.WALK_ARTICLES ?? '').split(',');
const branches = (process.env.WALK_BRANCHES ?? '').split(',');
const ready = '已儲存離線副本，可在沒有網絡時閱讀。';
const saveButton = /儲存路線到此裝置|將路線儲存到這台裝置/;
const markets = ['west-kowloon', 'west-kowloon', 'xinyi', 'xinyi'] as const;
const routes = markets.map((market, index) => ({ market, title: `Walk ${run?.slice(0,8)} ${index+1}`, locale: index < 2 ? 'zh-hk' : 'zh-tw', article: articles[index], guide: '', walk: '', approvals: [] as string[] }));
type Route = typeof routes[number];
const articleURL = (route: Route, slug = route.article) => `${editorial}/${route.locale}/articles/destinations/${slug}`;
const walkURL = (route: Route) => `${journeys}/${route.locale === 'zh-hk' ? 'zh-HK' : route.locale}/walks/${route.walk}`;
async function signIn(browser: Browser, role: string, next: string) {
  const page = role === 'traveller' ? await (await browser.newContext({baseURL:journeys, storageState})).newPage() : await browser.newPage({baseURL:journeys, storageState});
  await page.goto('/en/sign-in?next=' + encodeURIComponent(next));
  await page.getByLabel('Email', { exact: true }).fill(`walk-${run}-${role}@example.test`);
  await page.getByLabel('Password', { exact: true }).fill(process.env.WALK_REHEARSAL_PASSWORD!);
  await page.getByRole('button',{ name:'Sign in', exact:true }).click();
  await page.waitForURL(url => url.pathname === next.split('?')[0]);
  return page;
}
async function scout(page:Page, meeting:string) {
  const include=page.getByLabel('Include scouted directions');
  if (!await include.isChecked()) await include.check();
  await page.getByLabel('Meeting landmark').fill(meeting);
  await page.getByLabel('Date checked on foot').fill('2026-01-15');
  for(let i=0;i<2;i++) {
    await page.getByLabel('Walking minutes').nth(i).fill(String(5+i));
    await page.getByLabel('Turns and crossings').nth(i).fill(`Synthetic crossing ${i+1} from ${meeting}`);
    await page.getByLabel('Arrival cue').nth(i).fill(`Synthetic entrance ${i+1}`);
    await page.getByLabel('Access check').nth(i).selectOption(i?'barrier':'observed');
    await page.getByLabel('Observed conditions or alternative path').nth(i).fill(i?'Synthetic path with steps':'Synthetic level crossing');
  }
}
async function publish(page: Page) {
  await page.getByRole('button',{ name:'Publish structured version' }).click();
  await attestOriginalFixtureDraft(page);
  await page.getByLabel('I reviewed this content and have permission to use every included item.',{exact:true}).check();
  await page.getByRole('button',{name:'Confirm publication now',exact:true}).click();
  await expect(page.getByText('Version published. Existing traveller copies stay unchanged.', { exact:true })).toBeVisible();
}
async function approve(page: Page, route: Route) {
  await page.goto('/en/ops?view=walks');
  const listing = await page.request.get('/api/ops/walks');
  expect(listing.status(), 'Authenticated Operations listing').toBe(200);
  await page.getByRole('combobox', { name:/^Published guide/ }).selectOption(route.guide);
  await page.getByLabel('Destination slug').fill(route.market);
  await page.getByRole('combobox', { name:/^Language/ }).selectOption(route.locale);
  await page.getByLabel('Article slug (optional)').fill(route.article);
  const suggested = await page.getByText('Creates a creator-authored walk:',{ exact:false }).textContent();
  route.walk = suggested!.match(/creator-[0-9a-f]{12}/)![0];
  await page.getByRole('button',{ name:'Create destination walk' }).click();
  await expect(page.getByText('Destination walk updated.',{ exact:true })).toBeVisible();
  const response = await page.request.get('/api/ops/walks');
  const { data } = await response.json();
  const approved = data.publications.find((p: {walkId:string;status:string}) => p.walkId===route.walk && p.status==='approved');
  expect(approved.guideId).toBe(route.guide);
  expect(approved.guideVersion).toBe(route.approvals.length+1);
  route.approvals.push(approved.id);
}
async function linkAndPublish(page: Page, route: Route, branch: string) {
  const form = page.locator('#merchant-walk-note');
  await form.getByRole('combobox', { name:/^Branch/ }).selectOption(branch);
  const walk = form.getByRole('combobox', { name:/^Walk/ });
  await expect(walk).toBeVisible();
  while (!(await walk.locator(`option[value="${route.walk}"]`).count())) {
    const more = form.getByRole('button',{ name:'Load more routes' });
    await expect(more).toBeVisible();
    const previous = await walk.locator('option').count();
    await more.click();
    await expect.poll(() => walk.locator('option').count()).toBeGreaterThan(previous);
  }
  await walk.selectOption(route.walk);
  const stop = form.getByRole('combobox', { name:/^Stop/ });
  await expect(stop.locator('option')).toHaveText(['Choose a stop','Station 1','Station 2','Station 3']);
  await stop.selectOption({ label:'Station 1' });
  await form.getByRole('button',{ name:'Link this stop' }).click();
  await form.getByLabel('Visitor note').fill('Visitor update '+route.market);
  await form.getByLabel('Valid until').fill(new Date(Date.now()+32*3600000).toISOString().slice(0,16));
  await form.getByRole('button',{ name:'Publish branch update' }).click();
  await expect(form.getByText('Branch update published.',{ exact:true })).toBeVisible();
}

test('four creators publish, Operations approves, merchants link stops and travellers retain progress', async ({ browser, page }) => {
  const target = hosted ? null : verifyTestTarget();
  const ops = await signIn(browser, 'ops','/en/ops?view=walks');
  const field = fieldPilot(ops);
  await field.setup();
  const traveller = await signIn(browser,'traveller','/en/pilot');
  await field.enroll(traveller,'traveller');
  const merchant = await signIn(browser, 'merchant', '/en/merchant');
  const memberships = await (await merchant.request.get('/api/merchant')).json();
  expect(memberships.data).toEqual([expect.objectContaining({role:'owner'})]);
  const workspace = await (await merchant.request.get('/api/merchant?id=' + memberships.data[0].merchantId)).json();
  expect(workspace.data?.branches.map((branch: { id: string }) => branch.id).sort()).toEqual([...branches].sort());
  await expect(merchant.locator('#merchant-walk-note')).toBeVisible({ timeout:90_000 });
  await field.enroll(merchant,'merchant');
  await field.assign('merchant','west-kowloon',branches[0]);
  await field.assign('merchant','xinyi',branches[1]);
  let firstAuthor!: Page;
  for (const [index, route] of routes.entries()) {
    await test.step(`Publish ${route.title}`, async () => {
      const author = await signIn(browser, `creator${index+1}`, '/en/studio/guides/new');
      await field.enroll(author,`creator${index+1}`);
      if (index === 0) firstAuthor = author;
      const destination = author.getByRole('combobox',{ name:'Destination', exact:true });
      await expect(destination.locator(`option[value="${route.market}"]`)).toHaveCount(1);
      await author.getByRole('button',{ name:'Set up a three-stop walk' }).click();
      await expect(author.getByTestId('editor-stop')).toHaveCount(3);
      await author.getByLabel('Guide title').fill(route.title);
      await author.getByRole('textbox',{ name:'Destination', exact:true }).fill(index < 2 ? 'Hong Kong' : 'Taipei');
      await author.getByLabel('Summary',{ exact:true }).fill('Locally authored walking directions');
      await author.getByRole('combobox',{ name:'Destination', exact:true }).selectOption(route.market);
      for (let i=0; i<3; i++) {
        const stop = author.getByTestId('editor-stop').nth(i);
        await stop.getByLabel('Stop title').fill(`Station ${i+1}`);
        await stop.getByLabel('Public description').fill(`Follow the public path to station ${i+1}.`);
      }
      await scout(author,route.title+' meeting point');
      await expect(author.getByRole('button',{name:'Publish structured version'})).toBeEnabled();
      route.guide = new URL(author.url()).pathname.split('/').at(-2)!;
      expect(route.guide).toMatch(/^[0-9a-f-]{36}$/);
      await field.review(author,route.title,route.guide,route.market,route.locale,true);
      await publish(author);
      if (index > 0) await author.close();
    });
  }
  for (const [index,route] of routes.entries()) {
    await approve(ops,route);
    await field.bind(`creator${index+1}`,route.market,route.approvals[0]);
  }
  await traveller.goto('/en/pilot');
  for (const route of routes) await expect(traveller.getByRole('link',{name:route.title})).toBeVisible();
  for (const route of routes) {
    await page.goto(articleURL(route));
    await expect(page.locator('#article-pilot-plan')).toHaveText(route.title);
    await expect(page.getByText('集合地標：'+route.title+' meeting point')).toBeVisible();
    await expect(page.locator('aside[aria-labelledby="article-pilot-plan"] h3')).toHaveText(['Station 1','Station 2','Station 3']);
    await page.getByRole('link', { name:'開啟步行路線', exact:true }).click();
    await expect(page).toHaveURL(walkURL(route));
    await expect(page.getByRole('heading',{ name:route.title, exact:true })).toBeVisible();
    await page.emulateMedia({media:'print'});
    await expect(page.getByText('集合地標：'+route.title+' meeting point')).toBeVisible();
    await expect(page.getByText('抵達標誌：Synthetic entrance 2')).toBeVisible();
    await expect(page.locator('.walk-problem').first()).toBeHidden();
    await page.emulateMedia({media:'screen'});
    await page.goto(`/${route.locale}/destinations/${route.market}`);
    const card = page.locator('.os-destination-walk').filter({has:page.getByRole('heading',{ name:route.title, exact:true })});
    await card.getByRole('link', { name:'開啟步行路線', exact:true }).click();
    await expect(page).toHaveURL(walkURL(route));
    await expect(page.getByRole('heading',{ name:route.title, exact:true })).toBeVisible();
  }
  for (const [i, route] of [routes[0],routes[2]].entries()) {
    await linkAndPublish(merchant, route, branches[i]);
    await page.goto(walkURL(route));
    await expect(page.getByText('Visitor update '+route.market,{ exact:true })).toBeVisible();
  }
  const districtDays=[];
  for(const i of [0,2])districtDays.push(await rehearseDay(ops,traveller,routes[i],routes[i+1],editorial,journeys));
  if (!merchantExpiry) await merchant.close();
  const first = routes[0];
  const context=traveller.context();
  await traveller.getByRole('link',{name:first.title}).click();
  await traveller.getByRole('button',{ name:saveButton }).click();
  await traveller.getByRole('checkbox',{ name:'已到訪Station 1',exact:true }).check();
  await expect(traveller.getByText(ready)).toBeVisible({ timeout:40_000 });
  await page.close();
  const offline = await context.newPage();
  const offlineErrors: string[] = [];
  offline.on('pageerror', error => offlineErrors.push(error.message));
  offline.on('response', response => { if (response.status() >= 400) offlineErrors.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  const session = await context.newCDPSession(offline);
  await session.send('Network.enable');
  await session.send('Network.setCacheDisabled',{cacheDisabled:true});
  await context.setOffline(true);
  try {
    expect((await offline.goto(walkURL(first)))?.fromServiceWorker()).toBe(true);
    await expect(offline.getByRole('checkbox',{ name:'已到訪Station 1' })).toBeChecked();
    await expect(offline.getByText(ready)).toBeVisible();
    await expect(offline.getByText('集合地標：'+first.title+' meeting point')).toBeVisible();
    await expect(offline.getByText('抵達標誌：Synthetic entrance 2')).toBeVisible();
    const draft=offline.locator('.walk-problem').nth(1);
    await draft.locator('summary').click();
    await draft.getByLabel('問題描述').fill('Synthetic crossing is closed');
    await expect(draft.getByRole('button',{name:'提交路線問題'})).toBeDisabled();
  } finally {
    if (offlineErrors.length) await test.info().attach('offline-errors', { body: offlineErrors.join('\n'), contentType: 'text/plain' });
    await context.setOffline(false);
  }
  const reportPage=offline;
  const hub=await context.newPage();
  await hub.goto(`/${first.locale}/walks`);
  const saved = hub.locator('.os-saved-walks li').filter({hasText:first.title});
  await expect(saved).toContainText('已到訪 1 / 3 站');
  const stop = firstAuthor.getByTestId('editor-stop').first();
  await stop.getByLabel('Stop title').fill('Renamed station');
  await stop.getByRole('button',{name:'Move stop down'}).click();
  await expect(firstAuthor.getByLabel('Meeting landmark')).toHaveValue('');
  await scout(firstAuthor,first.title+' revised meeting point');
  await field.review(firstAuthor,first.title,first.guide,first.market,first.locale,false);
  await publish(firstAuthor);
  const previousArticle = first.article;
  first.article = articles[4];
  await approve(ops, first);
  await field.bind('creator1',first.market,first.approvals[1]);
  const originalDay=districtDays[0];
  const recoveredDay=await traveller.request.post('/api/trips/district-day',{headers:{Origin:journeys},data:{editionId:originalDay.editionId,requestId:originalDay.requestId}});
  expect((await recoveredDay.json()).data?.tripId).toBe(originalDay.tripId);
  const freshSave=await traveller.request.post('/api/trips/district-day',{headers:{Origin:journeys},data:{editionId:originalDay.editionId,requestId:crypto.randomUUID()}});
  expect(freshSave.ok()).toBe(false);
  const staleDay=await context.newPage();
  await staleDay.goto(districtDays[0].dayUrl);
  await expect(staleDay.locator('[data-walk-unavailable]')).toBeVisible();
  await context.setOffline(true);
  try {expect((await staleDay.reload())?.status()).toBe(410);}finally{await context.setOffline(false);}
  await staleDay.goto(districtDays[1].dayUrl);await expect(staleDay.locator('.district-sheet li')).toHaveCount(6);await staleDay.close();
  expect(new Set(first.approvals).size).toBe(2);
  const send=reportPage.waitForResponse(r=>r.url().endsWith('/api/support') && r.request().method()==='POST');
  await reportPage.getByRole('button',{name:'提交路線問題'}).click();
  const response=await send;
  expect(response.status(),await response.text()).toBe(200);
  const envelope=response.request().postDataJSON();
  const {data:issue}=await response.json();
  await expect(reportPage.getByText('已收到回報 · '+issue.id)).toBeVisible();
  const duplicate=await traveller.request.post('/api/support',{headers:{Origin:journeys},data:envelope});
  expect((await duplicate.json()).data.id).toBe(issue.id);
  const other=await firstAuthor.request.post('/api/support',{headers:{Origin:journeys},data:{...envelope,requestId:crypto.randomUUID(),command:{...envelope.command,id:crypto.randomUUID()}}});
  expect(other.status()).toBe(403);
  const receipt=await traveller.request.post('/api/support/receipt',{headers:{Origin:journeys},data:envelope});
  expect((await receipt.json()).data.result.id).toBe(issue.id);
  const until=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const openReport=await ops.request.get(`/api/ops/pilot-report?runId=${run}&from=${until}&to=${until}`);
  expect((await openReport.json()).data.markets.find((row:{market:string})=>row.market===first.market)).toMatchObject({openRouteProblems:1,fieldCheckedWalks:2});
  expect((await openReport.json()).data.markets.find((row:{market:string})=>row.market===first.market).openConnectorProblems).toBe(1);
  const replacementEdition=await reissueDay(ops,first,routes[1],originalDay.editionId,journeys);
  await ops.goto('/en/ops/support');
  const connector=ops.locator('article').filter({hasText:'Synthetic connector sign missing'}).filter({hasText:originalDay.editionId});
  await connector.getByLabel('Case decision').selectOption('resolved');
  await connector.getByLabel('Replacement edition ID (optional)').fill(replacementEdition);
  await connector.getByLabel('Internal decision reason').fill('Rechecked the replacement connecting sign');
  await connector.getByLabel('Response visible to the customer').fill('The new connection uses the rechecked sign.');
  await connector.getByRole('button',{name:'Assign to me and apply decision'}).click();
  await expect(connector).toContainText('Replacement edition '+replacementEdition);
  const ticket=ops.locator('article').filter({has:ops.getByRole('heading',{name:'步行路線 · Station 2'})}).filter({hasText:first.approvals[0]});
  await expect(ticket).toContainText('Synthetic crossing is closed');
  await ticket.getByLabel('Case decision').selectOption('resolved');
  await ticket.getByLabel('Replacement approval ID (optional)').fill(first.approvals[1]);
  await ticket.getByLabel('Internal decision reason').fill('Verified the synthetic replacement directions');
  await ticket.getByLabel('Response visible to the customer').fill('The revised walk uses the alternate crossing.');
  await ticket.getByRole('button',{name:'Assign to me and apply decision'}).click();
  await expect(ticket).toContainText('Replacement approval '+first.approvals[1]);
  await hub.close();
  await offline.goto(articleURL(first, previousArticle));
  await expect(offline.getByRole('heading',{name:'Editorial '+previousArticle})).toBeVisible();
  await expect(offline.locator('#article-pilot-plan')).toHaveCount(0);
  await offline.goto(articleURL(first));
  await expect(offline.locator('#article-pilot-plan')).toHaveText(first.title);
  await offline.goto(walkURL(first));
  await expect(offline.locator('aside ol h3')).toHaveText(['Station 2','Renamed station','Station 3']);
  await expect(offline.getByRole('checkbox',{name:'已到訪Renamed station'})).toBeChecked();
  await expect(offline.locator('aside ol li').nth(1)).toContainText('Visitor update west-kowloon');
  expect(branches[0]).toMatch(/^[a-f0-9-]{36}$/);
  if (target && !merchantExpiry) {
    execFileSync('docker',['exec',target.identity.dbId,'psql','-X','-U','postgres','-v','ON_ERROR_STOP=1','-c',`update kinnso_internal.branch_visitor_notes set expires_at=now()-interval '1 minute' where branch_id='${branches[0]}'`]);
  } else {
    const form = merchant.locator('#merchant-walk-note');
    await form.getByRole('combobox', {name:/^Branch/}).selectOption(branches[0]);
    await expect(form.getByLabel('Visitor note')).toHaveValue('Visitor update west-kowloon');
    // This form uses wall time in Hong Kong and Taipei, to the minute.
    const localExpiry = new Date(Date.now() + 8 * 3600000 + 120000).toISOString().slice(0,16);
    await form.getByLabel('Valid until').fill(localExpiry);
    await form.getByRole('button',{name:'Publish branch update'}).click();
    await expect(form.getByText('Branch update published.',{exact:true})).toBeVisible();
    await expect.poll(async () => {
      await offline.reload();
      await expect(offline.locator('aside ol li').nth(1)).toContainText('Renamed station');
      return offline.getByText('Visitor update west-kowloon',{exact:true}).count();
    }, {timeout:180000, intervals:[5000]}).toBe(0);
    await merchant.close();
  }
  await offline.reload();
  await expect(offline.locator('aside ol li').nth(1)).toContainText('Renamed station');
  await expect(offline.getByText('Visitor update west-kowloon',{exact:true})).toHaveCount(0);
  const revoked = routes[1];
  await ops.goto('/en/ops?view=walks');
  await offline.goto(walkURL(revoked));
  await offline.getByRole('button',{name:saveButton}).click();
  await expect(offline.getByText(ready)).toBeVisible();
  await ops.getByRole('listitem').filter({has:ops.getByText(revoked.walk,{exact:true})}).getByRole('button',{name:'Revoke'}).click();
  await expect(ops.getByRole('listitem').filter({has:ops.getByText(revoked.walk,{exact:true})})).toContainText('revoked');
  await offline.goto(articleURL(revoked));
  await expect(offline.getByRole('heading',{name:'Editorial '+revoked.article})).toBeVisible();
  await expect(offline.locator('#article-pilot-plan')).toHaveCount(0);
  expect((await offline.goto(walkURL(revoked)))?.status()).toBe(404);
  await expect(offline.locator('[data-walk-unavailable]')).toBeVisible();
  const retiredCopy=await offline.evaluate(async()=>{
    const index=await caches.open('kinnso-walk-index-v2');
    const copy=await index.match(location.href);
    return copy?.json();
  });
  expect(retiredCopy).toMatchObject({unavailable:true});
  await context.setOffline(true);
  try { expect((await offline.reload())?.status()).toBe(410); } finally { await context.setOffline(false); }
  await firstAuthor.context().close();
  const neighbour = await browser.newPage(hosted ? {storageState} : {});
  const failures: string[] = [];
  neighbour.on('pageerror', error => failures.push(error.message));
  neighbour.on('requestfailed', request => failures.push(`${new URL(request.url()).pathname} ${request.failure()?.errorText}`));
  await neighbour.goto(walkURL(first));
  try {
    await expect(neighbour.getByRole('button',{name:saveButton})).toBeEnabled({timeout:60_000});
  } finally {
    if (failures.length) await test.info().attach('neighbour-load-errors',{body:failures.join('\n'),contentType:'text/plain'});
  }
  await neighbour.getByRole('button',{name:saveButton}).click();
  await expect(neighbour.getByText(ready)).toBeVisible({timeout:40_000});
  const decisions=await field.close(traveller,originalDay.editionId,replacementEdition,districtDays[1].editionId);
  writeFileSync(path.join(process.env.WALK_REHEARSAL_DIR!, 'browser.json'), JSON.stringify({ routes, decisions, districtDays, replacementEdition, merchantNotes:2, fieldDirections:4, correctedCase:issue.id, offlineReopened:true, savedProgressAfterRevision:'1/3', expiredBranch:branches[0], revoked:revoked.walk, neighbourDownloaded:first.walk },null,2));
});
