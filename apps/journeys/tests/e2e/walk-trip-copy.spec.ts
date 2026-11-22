import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

// Real device storage, component and route link. Account import is covered by the trips import tests.
const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'; import {AppContext} from './app/travel/ui';
    import {WalkTripCopy} from './app/travel/WalkTripCopy';
    const root = createRoot(document.getElementById('root'));
    window.mountWalk = (walk, tripsHref) => root.render(<AppContext.Provider value={{locale:walk.locale==='zh-tw'?'zh-tw':'zh-HK',t:(_en,zh)=>zh}}><WalkTripCopy walk={walk} tripsHref={tripsHref}/></AppContext.Provider>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
async function copies(page:import('@playwright/test').Page){
  return page.evaluate(()=>new Promise<unknown[]>(resolve=>{const open=indexedDB.open('kinnso_guest_drafts_v1',1);open.onsuccess=()=>{const db=open.result;const read=db.transaction('trips').objectStore('trips').getAll();read.onsuccess=()=>{db.close();resolve(read.result)};};}));
}
const markets=[{market:'西九',locale:'zh-hk',walk:{id:'west-kowloon-waterfront',locale:'zh-hk',title:'西九海濱散步路線',
  stops:[{id:'m-plus',name:'M+ 博物館',detail:'從 M+ 外圍出發，沿公共通道前行。'},{id:'art-park',name:'藝術公園',detail:'走到藝術公園，在草地旁稍作休息。'},{id:'palace-museum',name:'香港故宮文化博物館',detail:'沿海濱長廊步行至博物館一帶。'}]},tripsHref:'/zh-HK/trips'},
 {market:'信義',locale:'zh-tw',walk:{id:'xinyi-taipei-101',locale:'zh-tw',title:'從捷運走到台北 101',
  stops:[{id:'city-hall-station',name:'捷運市政府站',detail:'依站內指標往信義商圈。'},{id:'xinyi',name:'信義商圈',detail:'沿行人步道往台北 101 方向走。'},{id:'taipei-101',name:'台北 101',detail:'在大樓外欣賞建築。'}]},tripsHref:'/zh-HK/trips'}];
for (const {market,walk,tripsHref} of markets) test(`${market} traveller saves one editable trip copy from a walk on mobile`, async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/');
  await page.addScriptTag({content:bundle});
  for (const file of ['globals.css','travel/workbench.css','travel/destination-walk.css']) await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  await page.evaluate(([w, href])=>(window as any).mountWalk(w, href),[walk,tripsHref]);
  await page.getByRole('button',{name:'建立可編輯的行程副本'}).click();
  await expect(page.getByText('行程副本已保存在此裝置')).toBeVisible();
  await expect(page.getByRole('link',{name:'在行程頁核對及匯入帳戶'})).toHaveAttribute('href',tripsHref);
  const list=await copies(page) as any[];
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({id:`walk-${walk.id}`,ownerId:`guest-walk-${walk.id}`,origin:'manual',purpose:'personal',title:walk.title,startDate:null,timezone:walk.locale==='zh-tw'?'Asia/Taipei':'Asia/Hong_Kong'});
  expect(list[0].source).toBeUndefined();
  expect(list[0].days[0].stops.map((stop:any)=>stop.title)).toEqual(walk.stops.map(stop=>stop.name));
  expect(list[0].days[0].stops.some((stop:any)=>stop.source!==undefined||stop.travellerNote!=='')).toBe(false);
  await page.reload();await page.addScriptTag({content:bundle});await page.evaluate(([w, href])=>(window as any).mountWalk(w, href),[walk,tripsHref]);
  await expect(page.getByText('行程副本已保存在此裝置')).toBeVisible();
  expect(await copies(page)).toHaveLength(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
