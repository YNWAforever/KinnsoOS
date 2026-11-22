import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

// Real device storage and hub component on a phone-sized screen.
const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'; import {AppContext} from './app/travel/ui';
    import {SavedWalks} from './app/travel/SavedWalks';
    const walks=[
      {id:'west-kowloon-waterfront',title:'西九海濱散步路線',market:'香港',href:'/zh-HK/walks/west-kowloon-waterfront',
       stops:[{id:'m-plus',name:'M+'},{id:'art-park',name:'藝術公園'},{id:'palace-museum',name:'故宮'}]},
      {id:'xinyi-taipei-101',title:'從捷運走到台北 101',market:'台北',href:'/zh-TW/walks/xinyi-taipei-101',stops:[{id:'city-hall',name:'市政府'}]},
    ];
    createRoot(document.getElementById('root')).render(<AppContext.Provider value={{locale:'zh-HK',t:(_en,zh)=>zh}}><SavedWalks walks={walks}/></AppContext.Provider>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});

test('a saved walk appears on the hub with its progress and can be removed', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/');
  await page.evaluate(()=>{
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','generation-1');
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:m-plus','generation-1');
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:art-park','generation-1');
    localStorage.setItem('kinnso:walk:v1:xinyi-taipei-101','generation-2');
  });
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  await expect(page.getByRole('heading',{name:'西九海濱散步路線'})).toBeVisible();
  await expect(page.getByText('香港',{exact:true})).toBeVisible(); await expect(page.getByText('已到訪 2 / 3 站')).toBeVisible(); await expect(page.getByText('下一站：故宮')).toBeVisible();
  await expect(page.getByText('已到訪 0 / 1 站')).toBeVisible();
  await expect(page.getByRole('link',{name:'繼續這條路線'}).first()).toHaveAttribute('href','/zh-HK/walks/west-kowloon-waterfront');
  await expect(page.getByRole('heading',{name:'從捷運走到台北 101'})).toBeVisible(); await expect(page.getByText('台北',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'重新開始這條路線'}).first().click();
  await expect(page.getByText('已重設進度，可重新出發。')).toBeVisible();
  await expect(page.getByText('已到訪 0 / 3 站')).toBeVisible();
  await expect(page.getByText('下一站：M+')).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk:v1:west-kowloon-waterfront'))).toBe('generation-1');
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk:v1:west-kowloon-waterfront:m-plus'))).toBeNull();
  await page.getByRole('button',{name:'移除已儲存路線'}).first().click();
  await page.getByRole('button',{name:'確認移除'}).click();
  await expect(page.getByRole('heading',{name:'西九海濱散步路線'})).toHaveCount(0);
  expect(await page.evaluate(()=>[localStorage.getItem('kinnso:walk:v1:west-kowloon-waterfront'),
    localStorage.getItem('kinnso:walk:v1:xinyi-taipei-101')])).toEqual([null,'generation-2']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.evaluate(()=>localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','generation-3'));
  await page.evaluate(()=>window.dispatchEvent(new Event('kinnso-pilot-walk-changed')));
  await expect(page.getByText('已到訪 0 / 3 站')).toBeVisible(); await expect(page.getByText('下一站：M+')).toBeVisible();
});
