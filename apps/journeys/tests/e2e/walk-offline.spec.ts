import {expect, test} from '@playwright/test';
import {enabledPilotPlan} from '../../lib/walks/plans';

test('two saved walks reopen and still accept visit marks offline', async ({context, page, baseURL}) => {
  const hk = enabledPilotPlan('zh-hk'), tw = enabledPilotPlan('zh-tw');
  test.skip(!hk || !tw, 'Requires both walk pilots on the local Journeys server');
  const other = await context.newPage();
  const walks = [{tab:page, plan:hk!, locale:'zh-HK'}, {tab:other, plan:tw!, locale:'zh-tw'}];
  const url = (w:typeof walks[number]) => new URL(`/${w.locale}/walks/${w.plan.id}`, baseURL).href;
  const ready = '已儲存離線副本，可在沒有網絡時閱讀。';
  await Promise.all(walks.map(w => w.tab.goto(url(w))));
  await Promise.all(walks.map(w => w.tab.getByRole('button',{name:/儲存路線到此裝置|將路線儲存到這台裝置/}).click()));
  for (const w of walks) await expect(w.tab.getByText(ready)).toBeVisible({timeout:30000});
  await Promise.all(walks.map(w => w.tab.close()));

  await context.setOffline(true);
  for (const w of walks) {
    const tab = await context.newPage();
    const session = await context.newCDPSession(tab);
    await session.send('Network.enable');
    await session.send('Network.setCacheDisabled',{cacheDisabled:true});
    const document = await tab.goto(url(w));
    expect(document?.fromServiceWorker()).toBe(true);
    await expect(tab.getByRole('heading',{name:w.plan.title,exact:true})).toBeVisible();
    await expect(tab.getByText(w.plan.stops[0].detail,{exact:true})).toBeVisible();
    await expect(tab.getByText(ready)).toBeVisible();
    await tab.getByRole('checkbox',{name:`已到訪${w.plan.stops[0].name}`,exact:true}).check();
    await expect(tab.getByText('已到訪 1 / 3 站',{exact:true})).toBeVisible();
  }
});

test('a failed document in one tab stays retryable while another walk is ready', async ({context, page, baseURL}) => {
  const hk = enabledPilotPlan('zh-hk'), tw = enabledPilotPlan('zh-tw');
  test.skip(!hk || !tw, 'Requires both walk pilots on the local Journeys server');
  const other = await context.newPage();
  const href = (locale:string, id:string) => new URL(`/${locale}/walks/${id}`,baseURL).href;
  const failedURL = href('zh-tw',tw!.id);
  await Promise.all([page.goto(href('zh-HK',hk!.id)),other.goto(failedURL)]);
  let rejectDownload = true;
  await context.route(failedURL, route => rejectDownload && route.request().serviceWorker()
    ? route.fulfill({status:503,contentType:'text/html',body:'Unavailable'}) : route.continue());
  await Promise.all([page,other].map(tab => tab.getByRole('button',{name:/儲存路線到此裝置|將路線儲存到這台裝置/}).click()));
  const ready = '已儲存離線副本，可在沒有網絡時閱讀。';
  await expect(page.getByText(ready)).toBeVisible();
  await expect(other.getByText('未能準備離線副本。',{exact:true})).toBeVisible();
  await expect(other.getByText(ready)).toHaveCount(0);
  rejectDownload = false;
  await other.getByRole('button',{name:'重新準備離線副本'}).click();
  await expect(other.getByText(ready)).toBeVisible();
});
