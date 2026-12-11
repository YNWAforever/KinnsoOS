import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'; import {AppContext} from './app/travel/ui';
    import {MerchantWalkStops} from './app/travel/MerchantWalkStops';
    const branches=[{id:'live',name:'海旁分店'},{id:'expired',name:'舊城分店'},{id:'unlinked',name:'新店'}];
    createRoot(document.getElementById('root')).render(<AppContext.Provider value={{locale:'zh-HK',t:(_en,zh)=>zh}}><MerchantWalkStops actorId="actor" merchantId="company" branches={branches}/></AppContext.Provider>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});

const days = (number:number) => new Date(Date.now() + number * 24 * 3600 * 1000).toISOString();
async function open(page:import('@playwright/test').Page, summary:(ids:string[],url:string)=>unknown[], seen:string[]) {
  await page.route('http://127.0.0.1:3491/**',async route=>{
    if (!route.request().url().includes('/api/')) return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
    const url=route.request().url(), ids=new URL(url).searchParams.get('branchIds')?.split(',')??[];
    seen.push(ids.join(','));
    if (ids.length!==3) return route.fulfill({status:400,json:{ok:false,code:'INVALID'}});
    return route.fulfill({json:{ok:true,data:{branches:summary(ids,url)}}});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('http://127.0.0.1:3491/');
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-workbench.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))}).catch(()=>{});
  await page.addStyleTag({path:fileURLToPath(new URL('../../app/travel/destination-walk.css',import.meta.url))});
}

test('the merchant reads every linked stop and note state in one bounded summary', async({page})=>{
  const seen:string[]=[];
  await open(page,(ids)=>ids.map(branchId=>branchId==='unlinked'
    ? {branchId,revision:0,note:null,expiresAt:null,link:null,preview:null,unavailable:false}
    : {branchId,revision:1,note:'請使用側門。',expiresAt:branchId==='live'?days(3):days(-2),
      link:{walkId:'walk',stopId:'second'},
      preview:{walkId:'walk',stopId:'second',title:'西九海濱散步路線',name:branchId==='live'?'藝術公園':'故宮'},
      unavailable:false}),seen);
  await expect(page.getByRole('heading',{name:'我的路線站點'})).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(3);
  await expect(page.getByText('海旁分店')).toBeVisible();
  await expect(page.getByText('藝術公園')).toBeVisible();
  await expect(page.locator('table').getByText('即將到期',{exact:true})).toBeVisible();
  await expect(page.locator('table').getByText('已過期',{exact:true})).toBeVisible();
  await expect(page.getByText('新店')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('1 個即將到期');
  await expect(page.getByRole('status')).toContainText('1 個已過期');
  // One summary request for the whole branch list, not one request per branch.
  expect(seen).toEqual(['live,expired,unlinked']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('a Taiwan route outage still shows both branches and their branch notes', async({page})=>{
  const seen:string[]=[];
  await open(page,(ids)=>ids.flatMap(branchId=>branchId==='unlinked'?[]:[
    {branchId,revision:1,note:'請使用側門。',expiresAt:days(2),link:{walkId:'walk',stopId:'second'},
      preview:branchId==='live'?{walkId:'walk',stopId:'second',title:'西九海濱散步路線',name:'藝術公園'}:null,
      unavailable:branchId==='expired'}]),
  seen);
  await expect(page.getByRole('row')).toHaveCount(3);
  await expect(page.getByText('西九海濱散步路線')).toBeVisible();
  // The unavailable route is labelled, but the branch's note and expiry are still readable.
  await expect(page.getByText('路線暫時無法讀取')).toBeVisible();
  await expect(page.locator('table').getByText('即將到期',{exact:true})).toHaveCount(2);
  await expect(page.getByRole('status')).toContainText('2 個即將到期');
  await expect(page.locator('[role="alert"]')).toHaveCount(0);
  expect(seen).toEqual(['live,expired,unlinked']);
});
