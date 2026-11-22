import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

// Real approval screen against a stubbed operations API. The database contract is covered by integration tests.
const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'; import {AppContext} from './app/travel/ui';
    import {OpsWalks} from './app/travel/OpsWalks';
    createRoot(document.getElementById('root')).render(<AppContext.Provider value={{locale:'zh-HK',t:(_en,zh)=>zh}}><OpsWalks actorId="ops-actor" enabled/></AppContext.Provider>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});

test('operations approve a walk version and later revoke it from the walks view', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const writes: {requestId:string;command:Record<string,unknown>}[] = [];
  const publications: Record<string,unknown>[] = [];
  const candidates = [
    {guideId:'11111111-1111-4111-8111-111111111111',title:'西九海濱散步',version:2,creatorName:'陳小明',city:'香港',publishedAt:'2026-11-22T00:00:00Z'},
    {guideId:'22222222-2222-4222-8222-222222222222',title:'台北信義散步',version:1,creatorName:'林小美',city:'台北',publishedAt:'2026-11-21T00:00:00Z'},
  ];
  const reviewedWalks = [
    {walkId:'west-kowloon-waterfront',title:'西九海濱散步路線',articleSlug:'kj-tips-must-go-hong-kong-west-kowloon-cultural-district',locale:'zh-hk'},
    {walkId:'xinyi-taipei-101',title:'從捷運走到台北 101',articleSlug:'tips-travel-taiwan-taipei-101-info',locale:'zh-tw'},
  ];
  await page.route('http://127.0.0.1:3491/**',async route=>{
    if(!route.request().url().includes('/api/'))return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
    if(route.request().method()==='GET')return route.fulfill({json:{ok:true,data:{publications,candidates,reviewedWalks,metrics:{day:'2026-11-22',walks:[{walkId:'west-kowloon-waterfront',views:4,sessions:3,saves:2,firstStops:2,completed:1,tripCopies:1}]}}}});
    const body=route.request().postDataJSON(); writes.push(body);
    if(body.command.type==='approve')publications.push({id:'pub-1',walkId:body.command.walkId,destinationSlug:body.command.destinationSlug,locale:body.command.locale,
      guideId:body.command.guideId,guideVersion:body.command.guideVersion,status:'approved',reason:'Operations review',approvedAt:'2026-11-22T00:00:00Z',
      stale:false,staleReason:null,destinationPublished:true,linkedBranches:1,liveNotes:1,reviewed:{title:'西九海濱散步路線',articleSlug:'kj-tips-must-go-hong-kong-west-kowloon-cultural-district'}});
    else publications.forEach(row=>{row.status='revoked'});
    return route.fulfill({json:{ok:true,data:{status:'accepted'}}});
  });
  await page.goto('http://127.0.0.1:3491/'); await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  await expect(page.getByText('量度漏斗')).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(2);
  await expect(page.getByText('4')).toBeVisible();
  await page.getByRole('combobox',{name:'已發布攻略'}).selectOption('11111111-1111-4111-8111-111111111111');
  await page.getByRole('combobox',{name:'已審核路線'}).selectOption('west-kowloon-waterfront');
  await page.getByLabel('目的地網址代號').fill('west-kowloon');
  await page.getByRole('button',{name:'核對這條路線'}).click();
  await expect(page.getByText('已更新目的地步行路線。')).toBeVisible();
  expect(writes[0].command).toMatchObject({type:'approve',walkId:'west-kowloon-waterfront',destinationSlug:'west-kowloon',locale:'zh-hk',
    guideId:'11111111-1111-4111-8111-111111111111',guideVersion:2});
  await expect(page.getByText(/第 2 版/)).toBeVisible();
  await expect(page.getByText(/站點覆蓋 1\/3/)).toBeVisible();
  await expect(page.getByText(/2 站未有分店連結/)).toBeVisible();
  await expect(page.getByText(/已審核示範路線/)).toBeVisible();
  await page.getByRole('button',{name:'撤回'}).click();
  await expect(page.getByText('已更新目的地步行路線。')).toBeVisible();
  expect(writes.at(-1)?.command).toMatchObject({type:'revoke',walkId:'west-kowloon-waterfront'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
