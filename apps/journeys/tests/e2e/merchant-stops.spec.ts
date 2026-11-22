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

test('the merchant sees each linked stop and its note state with expiry reminders', async({page})=>{
  const days = (number:number) => new Date(Date.now() + number * 24 * 3600 * 1000).toISOString();
  await page.route('http://127.0.0.1:3491/**',async route=>{
    if (!route.request().url().includes('/api/')) return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
    const branch = new URL(route.request().url()).searchParams.get('branchId');
    if (branch === 'unlinked') return route.fulfill({json:{ok:true,data:{revision:0,note:null,expiresAt:null,link:null,previews:[],available:[]}}});
    return route.fulfill({json:{ok:true,data:{revision:1,note:'請使用側門。',
      expiresAt: branch === 'live' ? days(3) : days(-2),
      link:{walkId:'walk',stopId:'second'},
      previews:[{walkId:'walk',stopId:'second',position:2,title:'西九海濱散步路線',name:branch === 'live' ? '藝術公園' : '故宮'}],
      available:[]}}});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('http://127.0.0.1:3491/');
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-workbench.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))}).catch(()=>{});
  await page.addStyleTag({path:fileURLToPath(new URL('../../app/travel/destination-walk.css',import.meta.url))});
  await expect(page.getByRole('heading',{name:'我的路線站點'})).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(3);
  await expect(page.getByText('海旁分店')).toBeVisible();
  await expect(page.getByText('藝術公園')).toBeVisible();
  await expect(page.locator('table').getByText('即將到期',{exact:true})).toBeVisible();
  await expect(page.locator('table').getByText('已過期',{exact:true})).toBeVisible();
  await expect(page.getByText('新店')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('1 個即將到期');
  await expect(page.getByRole('status')).toContainText('1 個已過期');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
