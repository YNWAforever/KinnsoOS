import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

// Real device storage and catalogue component on a phone-sized screen.
const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {AppContext} from './app/travel/ui';
    import {WalkCatalogue} from './app/travel/WalkCatalogue';
    import {PilotWalkCard} from './lib/walks/PilotWalkCard';
    const walks=[
      {id:'west-kowloon-waterfront',title:'西九海濱散步路線',market:'香港',href:'/zh-HK/walks/west-kowloon-waterfront',
       stops:[{id:'m-plus',name:'M+'},{id:'stop:guide:park',legacyId:JSON.stringify(['guide','name','舊公園']),name:'藝術公園'},{id:'palace-museum',name:'故宮'}]},
      {id:'xinyi-taipei-101',title:'從捷運走到台北 101',market:'台北',href:'/zh-tw/walks/xinyi-taipei-101',stops:[{id:'city-hall',name:'市政府'}]},
      {id:'creator-abcdef123456',title:'創作者路線',href:'/zh-HK/walks/creator-abcdef123456',
       stops:[{id:'stop:guide:a',name:'第一站'},{id:'stop:guide:b',name:'第二站'},{id:'stop:guide:c',name:'第三站'}]},
    ];
    const context={locale:'zh-HK',t:(_en,zh)=>zh};
    const current = walks.find(walk=>location.pathname.endsWith('/'+walk.id));
    const plan = current && {...current, locale:'zh-hk', stops:current.stops.map(s=>({...s,detail:'Walk to the entrance'}))};
    createRoot(document.getElementById('root')).render(<AppContext.Provider value={context}>{plan
      ? <PilotWalkCard plan={plan} stopNotes/> : <WalkCatalogue walks={walks} kit/>}</AppContext.Provider>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
async function mount(page:import('@playwright/test').Page){
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/zh-HK/walks');
  await page.evaluate(()=>{
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','generation-1');
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:m-plus','generation-1');
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:'+JSON.stringify(['guide','name','舊公園']),'generation-1');
    localStorage.setItem('kinnso:walk-note:v1:west-kowloon-waterfront:m-plus','記得看天台展覽。');
  });
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
}

test('the catalogue lists saved progress, notes and every pilot route', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await mount(page);
  await expect(page.getByRole('heading',{name:'已儲存路線'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'西九海濱散步路線'})).toBeVisible();
  await expect(page.locator('.os-saved-walks').getByText('香港',{exact:true})).toBeVisible();
  await expect(page.getByText('已到訪 2 / 3 站')).toBeVisible();
  await expect(page.getByText('下一站：故宮')).toBeVisible();
  await expect(page.getByText('筆記 1 則（只存於此裝置）')).toBeVisible();
  await expect(page.getByRole('link',{name:'繼續這條路線'})).toHaveAttribute('href','/zh-HK/walks/west-kowloon-waterfront');
  await expect(page.getByRole('heading',{name:'所有路線'})).toBeVisible();
  await expect(page.locator('a.k-btn[href="/zh-tw/walks/xinyi-taipei-101"]')).toBeVisible();
  await expect(page.locator('a.k-btn[href="/zh-HK/walks/creator-abcdef123456"]')).toBeVisible();
});

test('unchecking a legacy visit and clearing its note on the detail page updates the catalogue', async({page})=>{
  await mount(page);
  await expect(page.getByText('已到訪 2 / 3 站')).toBeVisible();
  const hub = page.url();
  await page.evaluate(() => {
    localStorage.setItem('kinnso:walk-note:v1:west-kowloon-waterfront:'+JSON.stringify(['guide','name','舊公園']),'沿舊入口前往');
  });
  await page.goto(new URL('/zh-HK/walks/west-kowloon-waterfront',hub).href);
  await page.addScriptTag({content:bundle});
  const park = page.getByRole('listitem').filter({has:page.getByRole('heading',{name:'藝術公園'})});
  await expect(park.getByRole('checkbox')).toBeChecked();
  await expect(park.getByRole('textbox')).toHaveValue('沿舊入口前往');
  await park.getByRole('checkbox').uncheck();
  await park.getByRole('button',{name:'清除筆記'}).click();
  await page.goto(hub);
  await page.addScriptTag({content:bundle});
  await expect(page.getByText('已到訪 1 / 3 站')).toBeVisible();
  await expect(page.getByText('下一站：藝術公園')).toBeVisible();
  await expect(page.getByText('筆記 1 則（只存於此裝置）')).toBeVisible();
});

test('restarting keeps notes, removing clears them, and the route stays in the catalogue', async({page})=>{
  await mount(page);
  await page.getByRole('button',{name:'重新開始這條路線'}).click();
  await expect(page.getByText('已重設進度，筆記已保留，可重新出發。')).toBeVisible();
  await expect(page.getByText('已到訪 0 / 3 站')).toBeVisible();
  await expect(page.getByText('筆記 1 則（只存於此裝置）')).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk-note:v1:west-kowloon-waterfront:m-plus'))).toBe('記得看天台展覽。');
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk:v1:west-kowloon-waterfront'))).toBe('generation-1');
  await page.getByRole('button',{name:'移除已儲存路線'}).click();
  await expect(page.getByText('移除會同時清除此路線的筆記及完成記錄。')).toBeVisible();
  await page.getByRole('button',{name:'確認移除'}).click();
  await expect(page.getByText('已移除路線、筆記及完成記錄。')).toBeVisible();
  await expect(page.getByRole('heading',{name:'西九海濱散步路線'})).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk-note:v1:west-kowloon-waterfront:m-plus'))).toBeNull();
  await expect(page.getByRole('link',{name:'開始這條路線'}).first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('an authored destination walk keeps its own save, note and catalogue progress', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const head = {contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'};
  const styles = async () => {
    for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])
      await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  };
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill(head));
  await page.goto('http://127.0.0.1:3491/zh-HK/walks/creator-abcdef123456');
  await page.addScriptTag({content:bundle}); await styles();
  await page.getByRole('button',{name:'儲存路線到此裝置'}).click();
  const first = page.getByRole('listitem').filter({has:page.getByRole('heading',{name:'第一站'})});
  await first.getByRole('checkbox').check();
  await first.getByRole('textbox').fill('搭扶手電梯上一層');
  await first.getByRole('button',{name:'儲存筆記'}).click();
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('kinnso:walk-note:v1:creator-abcdef123456:stop:guide:a'))).toBe('搭扶手電梯上一層');
  await page.goto('http://127.0.0.1:3491/zh-HK/walks');
  await page.addScriptTag({content:bundle}); await styles();
  await expect(page.getByRole('heading',{name:'創作者路線'})).toBeVisible();
  await expect(page.getByText('已到訪 1 / 3 站')).toBeVisible();
  await expect(page.getByText('筆記 1 則（只存於此裝置）')).toBeVisible();
  await expect(page.getByRole('link',{name:'繼續這條路線'})).toHaveAttribute('href','/zh-HK/walks/creator-abcdef123456');
  // No reviewed market is invented for an authored route.
  await expect(page.locator('.os-saved-walks').getByText('香港',{exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
