import {expect,type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';

type Route={market:string;locale:string;title:string;article:string;guide:string;approvals:string[]};
export async function reissueDay(ops:Page,first:Route,second:Route,original:string,journeys:string){
  const endpoint=new URL('/api/ops/district-days',journeys).href;
  const send=async (data:object)=>{const r=await ops.request.post(endpoint,{headers:{Origin:journeys},data});expect(r.ok(),await r.text()).toBe(true);return (await r.json()).data;};
  await send({action:'suspend',editionId:original});
  const opts=await ops.request.get(endpoint);
  const {data:{walks}}=await opts.json();const firstId=first.approvals.at(-1)!,secondId=second.approvals.at(-1)!;
  const boundary=(id:string,pos:number)=>walks.find((w:{publicationId:string})=>w.publicationId===id).stops[pos].walkStopId;
  const editionId=crypto.randomUUID();
  await send({action:'preview',editionId,input:{market:first.market,firstId,secondId,title:'Rechecked '+first.title,evidence:'private-synthetic-reinspection',connection:{from:boundary(firstId,2),to:boundary(secondId,0),minutes:14,directions:'Use the corrected synthetic sign',arrival:'New meeting sign',access:'Step-free at inspection',checkedOn:'2026-02-01'}}});
  await send({action:'publish',editionId});return editionId;
}

export async function rehearseDay(ops:Page,traveller:Page,first:Route,second:Route,editorial:string,journeys:string){
  const title='District day '+first.title, directions='Synthetic connector to '+second.title;
  await ops.goto('/en/ops?view=walks');
  const editor=ops.getByRole('region',{name:'District days'});
  const options=await ops.request.get('/api/ops/district-days');
  expect(options.ok(),await options.text()).toBe(true);
  await expect(editor).toBeVisible();
  await editor.getByRole('combobox',{name:'District',exact:true}).selectOption(first.market);
  await editor.getByLabel('First walk').selectOption(first.approvals[0]);
  await editor.getByLabel('Second walk').selectOption(second.approvals[0]);
  await editor.getByLabel('Day title').fill(title);
  await editor.getByLabel('Connection walking minutes').fill('12');
  await editor.getByLabel('Connection directions').fill(directions);
  await editor.getByLabel('Arrival landmark').fill('Synthetic second meeting sign');
  await editor.getByLabel('Access conditions').fill('Synthetic level pavement');
  await editor.getByLabel('Connection checked on').fill('2026-01-15');
  await editor.getByLabel('Private scouting reference').fill('private-synthetic-connector-ref');
  const previewed=ops.waitForResponse(r=>r.url().endsWith('/api/ops/district-days')&&r.request().method()==='POST');
  await editor.getByRole('button',{name:'Preview district day'}).click();
  const preview=await previewed;expect(preview.ok(),await preview.text()).toBe(true);
  const candidate=preview.request().postDataJSON();
  const wrongPair=await ops.request.post('/api/ops/district-days',{headers:{Origin:journeys},data:{...candidate,editionId:crypto.randomUUID(),input:{...candidate.input,secondId:candidate.input.firstId}}});
  expect(wrongPair.status()).toBe(400);
  const unauthorised=await traveller.request.post('/api/ops/district-days',{headers:{Origin:journeys},data:{action:'publish',editionId:candidate.editionId}});
  expect(unauthorised.status()).toBe(403);
  await expect(editor.getByRole('heading',{name:title})).toBeVisible();
  await editor.getByRole('button',{name:'Publish reviewed day'}).click();
  await expect(editor.getByText('District day published.',{exact:true})).toBeVisible();
  const page=await traveller.context().newPage();
  let dayUrl='';
  for(const route of [first,second]){
    await page.goto(`${editorial}/${route.locale}/articles/destinations/${route.article}`);
    await page.getByRole('link',{name:'查看整日行程：'+title}).click();
    if(dayUrl)expect(page.url()).toBe(dayUrl);else dayUrl=page.url();
    await expect(page.locator('.district-sheet li')).toHaveCount(6);
  }
  await page.goto(`${journeys}/${first.locale}/destinations/${first.market}`);
  await expect(page.getByRole('link',{name:'查看整日行程：'+title})).toHaveAttribute('href',new URL(dayUrl).pathname);
  await page.goto(dayUrl);
  expect(await page.content()).not.toContain('private-synthetic-connector-ref');
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/trips/district-day')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'儲存六站至我的行程'}).click();
  const response=await saved;
  expect(response.status(),await response.text()).toBe(201);
  const {data:{tripId}}=await response.json();
  await expect(page.getByRole('link',{name:'開啟我的六站行程'})).toHaveAttribute('href','/zh-HK/trips/'+tripId);
  const replay=await page.request.post(journeys+'/api/trips/district-day',{headers:{Origin:journeys},data:response.request().postDataJSON()});
  expect((await replay.json()).data.tripId).toBe(tripId);
  const trip=await page.request.get(journeys+'/api/trips/'+tripId);
  const {data:snapshot}=await trip.json();expect(snapshot.days).toHaveLength(1);expect(snapshot.days[0].stops).toHaveLength(6);
  expect(snapshot.days[0].stops.map((s:{source:{guideId:string}})=>s.source.guideId)).toEqual([first,first,first,second,second,second].map(r=>r.guide));
  const account=await traveller.context().newPage();await account.goto(journeys+'/en/trips/'+tripId);
  await expect(account.getByTestId('district-connection')).toContainText(directions);
  const downloading=account.waitForEvent('download');
  await account.getByRole('button',{name:'Download private trip for offline reading'}).click();
  const downloaded=await downloading;
  const exported=JSON.parse(await readFile((await downloaded.path())!,'utf8'));
  expect(exported).toMatchObject({format:'kinnso-private-trip',version:1,district:{editionId:candidate.editionId,connection:{directions},afterStopId:snapshot.days[0].stops[2].id,beforeStopId:snapshot.days[0].stops[3].id}});
  expect(exported.snapshot.days[0].stops).toHaveLength(6);
  await account.getByLabel('Day to read').selectOption(snapshot.days[0].id);
  const meeting=account.locator('[data-stop-id="'+snapshot.days[0].stops[3].id+'"]');
  await meeting.getByRole('button',{name:'Visited'}).click();await expect(meeting.getByRole('button',{name:'Undo'})).toBeVisible();
  const original=account.locator('.os-stop').nth(3);await original.getByLabel('Private note').fill('Private synthetic trip note');
  await original.getByRole('button',{name:'Save stop',exact:true}).click();
  await expect(original.getByRole('button',{name:'Move to first'})).toBeEnabled();
  await original.getByRole('button',{name:'Move to first'}).click();
  await expect(account.getByTestId('district-connection')).toHaveCount(0);await account.reload();
  await expect(account.locator('.os-stop').first().getByLabel('Private note')).toHaveValue('Private synthetic trip note');await account.close();
  await expect(page.getByText('已儲存離線副本，可在沒有網絡時閱讀。')).toBeVisible({timeout:40000});
  await page.emulateMedia({media:'print'});await expect(page.getByText(directions,{exact:false})).toBeVisible();await expect(page.locator('.district-actions')).toBeHidden();
  await page.emulateMedia({media:'screen'});
  const problem=page.locator('.walk-problem');let issueId:string|null=null;
  if(first.market==='west-kowloon'){
    await problem.locator('summary').click();await problem.getByLabel('問題描述').fill('Synthetic connector sign missing');
    const sent=page.waitForResponse(r=>r.url().endsWith('/api/support')&&r.request().method()==='POST');
    await problem.getByRole('button',{name:'提交連接問題'}).click();const result=await sent;expect(result.status(),await result.text()).toBe(200);
    issueId=(await result.json()).data.id;await expect(problem).toContainText(String(issueId));
    const duplicate=await page.request.post(journeys+'/api/support',{headers:{Origin:journeys},data:result.request().postDataJSON()});
    expect((await duplicate.json()).data.id).toBe(issueId);
  }
  await page.close();const cold=await traveller.context().newPage();
  const cdp=await traveller.context().newCDPSession(cold);await cdp.send('Network.enable');await cdp.send('Network.clearBrowserCache');await cdp.detach();
  await traveller.context().setOffline(true);
  try {expect((await cold.goto(dayUrl))?.fromServiceWorker()).toBe(true);await expect(cold.locator('.district-sheet li')).toHaveCount(6);
    await expect(cold.getByText(directions,{exact:false})).toBeVisible();await expect(cold.getByText('Visitor update '+first.market,{exact:true})).toBeVisible();
    await expect(cold.getByRole('button',{name:'儲存六站至我的行程'})).toHaveCount(0);
  }finally{await traveller.context().setOffline(false);await cold.close();}
  return {market:first.market,editionId:candidate.editionId as string,dayUrl,tripId:tripId as string,requestId:response.request().postDataJSON().requestId as string,issueId};
}
