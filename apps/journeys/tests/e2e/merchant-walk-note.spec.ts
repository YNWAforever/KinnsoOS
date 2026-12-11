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
    createRoot(document.getElementById('root')).render(<App/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
for (const [market,stop] of [['西九','藝術公園'],['信義','信義商圈']]) test(`${market} mobile operator links a stop, publishes, retries and removes a branch note`, async({page})=>{
  let saved:{note:string|null;expiresAt:string|null;revision:number} = {revision:0, note:null, expiresAt:null};
  let link:{walkId:string;stopId:string}|null = {walkId:'walk',stopId:'second'};
  const writes: {requestId:string;walkId?:string;stopId?:string;unlink?:boolean;revision?:number;note?:string|null;expiresAt?:string|null}[] = [];
  const optionQueries: string[] = [];
  const now = new Date('2030-05-01T03:59:00Z');
  await page.clock.install({time:now});
  await page.setViewportSize({width:390,height:844});
  await page.route('http://127.0.0.1:3491/**',async route=>{
    if (!route.request().url().includes('/api/')) return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
    const query = new URL(route.request().url()).searchParams, branch = query.get('branchId');
    if (route.request().method()==='GET' && query.get('options')==='1') {
      optionQueries.push(query.toString());
      return route.fulfill({json:{ok:true,data:{options:[{walkId:'walk',destinationSlug:'west-kowloon',title:market+'散步',unavailable:false,
        stops:[{id:'first',name:'第一站'},{id:'second',name:stop}]}],nextCursor:null}}});
    }
    if (route.request().method()==='GET') {
      const current = branch==='a' ? link : null;
      return route.fulfill({json:{ok:true,data:{...saved,link:current,
        previews:current?[{walkId:'walk',stopId:'second',position:2,title:market+'散步',name:stop,detail:'沿行人步道前往。',destinationSlug:'west-kowloon'}]:[],
        unavailable:[]}}});
    }
    const body=route.request().postDataJSON(); writes.push(body);
    if (body.unlink) { link=null; return route.fulfill({json:{ok:true,data:{linked:false}}}); }
    if (body.walkId) { link={walkId:body.walkId,stopId:body.stopId}; return route.fulfill({json:{ok:true,data:link}}); }
    const notes = writes.filter(write=>!write.walkId&&!write.unlink);
    if (notes.length===1) return route.fulfill({status:503,json:{ok:false,code:'UNAVAILABLE'}});
    saved={revision:saved.revision+1,note:body.note,expiresAt:body.expiresAt};
    return route.fulfill({json:{ok:true,data:saved}});
  });
  await page.goto('http://127.0.0.1:3491/'); await page.addScriptTag({content:bundle});
  for (const file of ['globals.css','travel/workbench.css','travel/destination-walk.css']) await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  const select=page.getByRole('combobox',{name:'分店',exact:true});
  await select.selectOption('b');
  // The picker is fetched only for an unlinked branch, without a destination filter yet.
  await expect(page.getByRole('combobox',{name:'站點',exact:true})).toBeVisible();
  expect(optionQueries).toEqual(['merchantId=company&branchId=b&options=1&limit=5']);
  await expect(page.getByText('已連結站點')).toHaveCount(0);
  await select.selectOption('a');
  await expect(page.getByText('已連結站點')).toBeVisible();
  await page.getByLabel('給旅客的消息').fill('請使用側門。'); await page.getByLabel(/有效至/).fill('2030-05-01T12:00');
  const preview=page.locator('article'); await expect(preview.getByText('請使用側門。')).toBeVisible();
  await page.getByRole('button',{name:'發佈分店消息'}).click(); await expect(select).toBeDisabled();
  await page.getByRole('button',{name:'重試相同修改'}).click(); await expect(page.getByText('已發佈分店消息。')).toBeVisible();
  const notes=writes.filter(write=>!write.walkId&&!write.unlink);
  expect(notes[0]).toEqual(notes[1]); expect(notes[1].expiresAt).toBe('2030-05-01T04:00:00.000Z');
  await page.clock.fastForward(65000); await expect(preview.getByText('請使用側門。')).toHaveCount(0);
  await expect(preview.getByText('沿行人步道前往。')).toBeVisible(); await page.getByRole('button',{name:'移除已發佈消息'}).click();
  await expect(page.getByText('已移除分店消息。')).toBeVisible();
  expect(writes.filter(write=>!write.walkId&&!write.unlink).at(-1)?.note).toBeNull();
  await page.getByRole('button',{name:'解除站點連結'}).click();
  await expect(page.getByText('已解除站點連結，分店消息不再公開。')).toBeVisible();
  await expect(page.getByText('已連結站點')).toHaveCount(0);
  // Re-linking keeps the previous destination, so the picker asks only for that destination.
  await expect(page.getByRole('combobox',{name:'站點',exact:true})).toBeVisible();
  expect(optionQueries.at(-1)).toBe('merchantId=company&branchId=a&options=1&limit=5&destination=west-kowloon');
  await page.getByRole('combobox',{name:'站點',exact:true}).selectOption('first');
  await page.getByRole('button',{name:'連結此站點'}).click();
  await expect(page.getByText('已將分店連結至此站點。')).toBeVisible();
  await expect(page.getByText('已連結站點')).toBeVisible();
  expect(writes.at(-1)).toMatchObject({walkId:'walk',stopId:'first'});
});

test('the linking picker loads one page at a time', async({page})=>{
  const optionQueries: string[] = [];
  const writes: {walkId?:string;stopId?:string}[] = [];
  let linked:{walkId:string;stopId:string}|null = null;
  await page.route('http://127.0.0.1:3491/**',async route=>{
    if (!route.request().url().includes('/api/')) return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
    const query = new URL(route.request().url()).searchParams;
    if (route.request().method()==='GET' && query.get('options')==='1') {
      optionQueries.push(query.get('cursor') ?? 'first');
      const second = query.get('cursor') === 'first-walk';
      return route.fulfill({json:{ok:true,data:{
        options:[{walkId: second ? 'second-walk' : 'first-walk',destinationSlug:'west-kowloon',
          title: second ? '第二條路線' : '第一條路線',unavailable:false,
          stops:[{id:'stop-a',name:'甲站'}]}],
        nextCursor: second ? null : 'first-walk'}}});
    }
    if (route.request().method()==='GET') {
      return route.fulfill({json:{ok:true,data:{revision:0,note:null,expiresAt:null,link:linked,previews:linked?[{walkId:linked.walkId,stopId:linked.stopId,position:1,title:'第二條路線',name:'甲站',detail:'沿路前行。',destinationSlug:'west-kowloon'}]:[],unavailable:[]}}});
    }
    const body = route.request().postDataJSON(); writes.push(body);
    linked = {walkId:body.walkId,stopId:body.stopId};
    return route.fulfill({json:{ok:true,data:{linked:true}}});
  });
  await page.goto('http://127.0.0.1:3491/'); await page.addScriptTag({content:bundle});
  for (const file of ['globals.css','travel/workbench.css','travel/destination-walk.css']) await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  await page.getByRole('combobox',{name:'分店',exact:true}).selectOption('b');
  const walkSelect=page.getByRole('combobox',{name:'路線',exact:true});
  await expect(walkSelect.locator('option')).toHaveCount(1);
  await expect(walkSelect.locator('option')).toHaveText(['第一條路線']);
  await page.getByRole('button',{name:'載入更多路線'}).click();
  await expect(walkSelect.locator('option')).toHaveCount(2);
  await expect(page.getByRole('button',{name:'載入更多路線'})).toHaveCount(0);
  await walkSelect.selectOption('second-walk');
  await page.getByRole('combobox',{name:'站點',exact:true}).selectOption('stop-a');
  await page.getByRole('button',{name:'連結此站點'}).click();
  await expect(page.getByText('已將分店連結至此站點。')).toBeVisible();
  expect(optionQueries).toEqual(['first','first-walk']);
  expect(writes.at(-1)).toMatchObject({walkId:'second-walk',stopId:'stop-a'});
});
