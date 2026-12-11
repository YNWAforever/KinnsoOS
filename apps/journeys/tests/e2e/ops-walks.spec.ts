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

test('operations approves two walks on one destination and revokes only one of them', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const writes: {requestId:string;command:Record<string,unknown>}[] = [];
  const publications: Record<string,unknown>[] = [];
  const candidates = [
    {guideId:'11111111-1111-4111-8111-111111111111',title:'西九海濱散步',version:2,creatorName:'陳小明',city:'香港',publishedAt:'2026-11-22T00:00:00Z',destinationSlug:'west-kowloon',suggestedWalkId:'creator-111111111111'},
    {guideId:'22222222-2222-4222-8222-222222222222',title:'西九雕塑散步',version:1,creatorName:'林小美',city:'香港',publishedAt:'2026-11-21T00:00:00Z',destinationSlug:'west-kowloon',suggestedWalkId:'creator-222222222222'},
  ];
  // Two routes share West Kowloon, which is exactly the case the approval screen must support.
  const reviewedWalks = [
    {walkId:'west-kowloon-waterfront',title:'西九海濱散步路線',articleSlug:'kj-tips-must-go-hong-kong-west-kowloon-cultural-district',locale:'zh-hk',destinationSlug:'west-kowloon'},
    {walkId:'west-kowloon-sculpture-walk',title:'西九海濱雕塑散步路線',articleSlug:'demo-west-kowloon-sculpture',locale:'zh-hk',destinationSlug:'west-kowloon',demo:true},
    {walkId:'xinyi-taipei-101',title:'從捷運走到台北 101',articleSlug:'tips-travel-taiwan-taipei-101-info',locale:'zh-tw',destinationSlug:'xinyi'},
  ];
  await page.route('http://127.0.0.1:3491/**',async route=>{
    if(!route.request().url().includes('/api/'))return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});
    if(route.request().url().includes('/pilot-report'))return route.fulfill({json:{ok:true,data:{from:'2026-11-13',to:'2026-11-26',windowDays:14,generatedAt:'2026-11-26T00:00:00Z',markets:[
      {destinationSlug:'west-kowloon',destinationName:'西九龍',firstApprovedAt:'2026-11-20T00:00:00Z',publishedWalks:2,approvedInWindow:2,creatorsInWindow:2,approvalLatency:{sample:2,medianHours:10},branchesWithCurrentNote:1,savedSessions:3,firstStopAfterSaveSessions:1,unattributedSavedSessions:0},
      {destinationSlug:'xinyi',destinationName:'信義',firstApprovedAt:'2026-11-21T00:00:00Z',publishedWalks:1,approvedInWindow:1,creatorsInWindow:1,approvalLatency:{sample:1,medianHours:4},branchesWithCurrentNote:1,savedSessions:2,firstStopAfterSaveSessions:1,unattributedSavedSessions:0}]}}});
    if(route.request().method()==='GET')return route.fulfill({json:{ok:true,data:{publications,candidates,reviewedWalks,metrics:{day:'2026-11-22',walks:[{walkId:'west-kowloon-waterfront',views:4,sessions:3,saves:2,firstStops:2,completed:1,tripCopies:1}]}}}});
    const body=route.request().postDataJSON(); writes.push(body);
    if(body.command.type==='approve'){
      const reviewed=reviewedWalks.find(row=>row.walkId===body.command.walkId);
      publications.push({id:'pub-'+publications.length,walkId:body.command.walkId??'creator-derived',destinationSlug:body.command.destinationSlug,locale:body.command.locale,
        guideId:body.command.guideId,guideVersion:body.command.guideVersion,status:'approved',reason:'Operations review',approvedAt:'2026-11-22T00:00:00Z',
        stale:false,staleReason:null,destinationPublished:true,linkedBranches:1,liveNotes:1,reviewed:{title:reviewed?.title,articleSlug:reviewed?.articleSlug,demo:reviewed?.demo}});
    } else publications.forEach(row=>{if(row.walkId===body.command.walkId)row.status='revoked'});
    return route.fulfill({json:{ok:true,data:{status:'accepted'}}});
  });
  await page.goto('http://127.0.0.1:3491/'); await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  await expect(page.getByText('量度漏斗')).toBeVisible();
  await expect(page.locator('table').first().getByRole('row')).toHaveCount(2);
  await expect(page.locator('table').first().getByRole('cell',{name:'4',exact:true})).toBeVisible();
  await expect(page.getByText('先導組別報告')).toBeVisible();
  await expect(page.getByText('1 / 3 (33%)')).toBeVisible();
  await expect(page.getByLabel('由（UTC）')).toBeVisible();
  await expect(page.getByLabel('至（UTC）')).toBeVisible();
  await expect(page.getByText('期內創作者')).toBeVisible();
  await page.getByLabel('市場').selectOption('west-kowloon');
  await expect(page.locator('table').last().getByText('信義')).toHaveCount(0);

  // The destination slug follows the chosen route instead of being typed by hand.
  await page.getByRole('combobox',{name:'已發布攻略'}).selectOption('11111111-1111-4111-8111-111111111111');
  await page.getByRole('combobox',{name:'已審核路線'}).selectOption('west-kowloon-waterfront');
  await expect(page.getByLabel('目的地網址代號')).toHaveValue('west-kowloon');
  await page.getByRole('button',{name:'核對這條路線'}).click();
  await expect(page.getByText('已更新目的地步行路線。')).toBeVisible();
  expect(writes[0].command).toMatchObject({type:'approve',walkId:'west-kowloon-waterfront',destinationSlug:'west-kowloon',locale:'zh-hk',
    guideId:'11111111-1111-4111-8111-111111111111',guideVersion:2});
  await expect(page.getByText(/第 2 版/)).toBeVisible();
  await expect(page.getByText(/站點覆蓋 1\/3/)).toBeVisible();
  await expect(page.getByText(/2 站未有分店連結/)).toBeVisible();
  await expect(page.getByText(/已審核示範路線/)).toBeVisible();

  // A second route on the same destination gets its own approval and its own guide.
  await page.getByRole('combobox',{name:'已發布攻略'}).selectOption('22222222-2222-4222-8222-222222222222');
  await page.getByRole('combobox',{name:'已審核路線'}).selectOption('west-kowloon-sculpture-walk');
  await expect(page.getByLabel('目的地網址代號')).toHaveValue('west-kowloon');
  await page.getByRole('button',{name:'核對這條路線'}).click();
  await expect(page.getByText('west-kowloon-sculpture-walk',{exact:true})).toBeVisible();
  expect(writes.at(-1)?.command).toMatchObject({type:'approve',walkId:'west-kowloon-sculpture-walk',destinationSlug:'west-kowloon',
    guideId:'22222222-2222-4222-8222-222222222222',guideVersion:1});
  await expect(page.getByText(/合成示範內容/)).toBeVisible();

  // With no reviewed route selected, approval creates a creator-authored destination walk.
  await page.getByRole('combobox',{name:'已審核路線'}).selectOption('');
  await page.getByRole('combobox',{name:'已發布攻略'}).selectOption('22222222-2222-4222-8222-222222222222');
  await expect(page.getByLabel('目的地網址代號')).toHaveValue('west-kowloon');
  await expect(page.getByText(/creator-222222222222/)).toBeVisible();
  await page.getByLabel('文章網址代號（選填）').fill('creator-article-demo');
  await page.getByRole('button',{name:'建立目的地路線'}).click();
  expect(writes.at(-1)?.command).toMatchObject({type:'approve',destinationSlug:'west-kowloon',
    guideId:'22222222-2222-4222-8222-222222222222',guideVersion:1,articleSlug:'creator-article-demo'});
  expect(writes.at(-1)?.command.walkId).toBeUndefined();
  await expect(page.getByText('已更新目的地步行路線。')).toBeVisible();

  // Revoking the second route leaves the first one approved.
  await page.getByRole('listitem').filter({hasText:'west-kowloon-sculpture-walk'}).getByRole('button',{name:'撤回'}).click();
  await expect(page.getByRole('listitem').filter({hasText:'west-kowloon-waterfront'})).toHaveCount(1);
  await expect(page.getByRole('heading',{name:/已撤回路線 \(1\)/})).toBeVisible();
  expect(writes.at(-1)?.command).toMatchObject({type:'revoke',walkId:'west-kowloon-sculpture-walk'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
