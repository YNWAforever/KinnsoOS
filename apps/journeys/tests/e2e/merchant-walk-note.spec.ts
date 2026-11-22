import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

// Real branch editor and expiry clock. The integration suite exercises the same mutations against Postgres.
const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'; import {useState} from 'react'; import {AppContext} from './app/travel/ui';
    import {MerchantWalkNote} from './app/travel/MerchantWalkNote';
    function App(){const [locked,onLockChange]=useState(false);return <AppContext.Provider value={{locale:'zh-HK',t:(_en,zh)=>zh}}><MerchantWalkNote actorId="actor" merchantId="company" branches={[{id:'a',name:'試用分店'},{id:'b',name:'另一分店'}]} locked={locked} onLockChange={onLockChange}/></AppContext.Provider>}
    createRoot(document.getElementById('root')).render(<App/>);`},bundle:true,write:false,format:'iife',jsx:'automatic'})).outputFiles[0].text;
});
for (const [market,stop] of [['西九','藝術公園'],['信義','信義商圈']]) test(`${market} mobile operator previews, retries and removes a branch note`, async({page})=>{
  let saved:{note:string|null;expiresAt:string|null;revision:number} = {revision:0, note:null, expiresAt:null};
  const writes: {requestId:string; revision:number; note:string|null; expiresAt:string|null}[] = [];
  const now = new Date('2030-05-01T03:59:00Z');
  await page.clock.install({time:now});
  await page.setViewportSize({width:390,height:844});
  await page.route('http://127.0.0.1:3491/**',async route=>{
    if (!route.request().url().includes('/api/')) return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
    if (route.request().method()==='GET') {
      const linked = new URL(route.request().url()).searchParams.get('branchId')==='a';
      return route.fulfill({json:{ok:true,data:{...saved,previews:linked?[{walkId:'walk',stopId:'second',position:2,title:market+'散步',name:stop,detail:'沿行人步道前往。'}]:[]}}});
    }
    const body=route.request().postDataJSON(); writes.push(body);
    if (writes.length===1) return route.fulfill({status:503,json:{ok:false,code:'UNAVAILABLE'}});
    saved={revision:saved.revision+1,note:body.note,expiresAt:body.expiresAt};
    return route.fulfill({json:{ok:true,data:saved}});
  });
  await page.goto('http://127.0.0.1:3491/'); await page.addScriptTag({content:bundle});
  for (const file of ['globals.css','travel/workbench.css','travel/destination-walk.css']) await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  const select=page.getByRole('combobox',{name:'分店',exact:true}); await select.selectOption('b');
  await expect(page.getByText(/未有連結/)).toBeVisible(); await select.selectOption('a');
  await page.getByLabel('給旅客的消息').fill('請使用側門。'); await page.getByLabel(/有效至/).fill('2030-05-01T12:00');
  const preview=page.locator('article'); await expect(preview.getByText('請使用側門。')).toBeVisible();
  await page.getByRole('button',{name:'發佈分店消息'}).click(); await expect(select).toBeDisabled();
  await page.getByRole('button',{name:'重試相同修改'}).click(); await expect(page.getByText('已發佈分店消息。')).toBeVisible();
  expect(writes[0]).toEqual(writes[1]); expect(writes[1].expiresAt).toBe('2030-05-01T04:00:00.000Z');
  await page.clock.fastForward(65000); await expect(preview.getByText('請使用側門。')).toHaveCount(0);
  await expect(preview.getByText('沿行人步道前往。')).toBeVisible(); await page.getByRole('button',{name:'移除已發佈消息'}).click();
  await expect(page.getByText('已移除分店消息。')).toBeVisible(); expect(writes[2].note).toBeNull();
});
