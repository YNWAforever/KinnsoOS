import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'; import {WalkShare} from './app/travel/WalkShare';
    createRoot(document.getElementById('root')).render(<WalkShare href="/zh-HK/walks/west-kowloon-waterfront" title="西九海濱散步路線"/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
const url='http://127.0.0.1:3491/zh-HK/walks/west-kowloon-waterfront';

async function mount(page:import('@playwright/test').Page){
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto(url);
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
}

test('a phone without native share copies the canonical route link', async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:'http://127.0.0.1:3491'});
  await page.addInitScript(()=>{Object.defineProperty(navigator,'share',{value:undefined,configurable:true})});
  await page.setViewportSize({width:390,height:844});
  await mount(page);
  await page.getByRole('button',{name:'分享路線'}).click();
  await expect(page.getByRole('status')).toHaveText('已複製路線連結。');
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(url);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('a device with native share hands off the title and route', async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'share',{configurable:true,value:async(data:unknown)=>{(window as any).__shared=data}});
  });
  await mount(page);
  await page.getByRole('button',{name:'分享路線'}).click();
  await expect(page.getByRole('status')).toHaveText('已開啟分享選單。');
  expect(await page.evaluate(()=>(window as any).__shared)).toEqual({title:'西九海濱散步路線',url});
});

test('a native share that never settles falls back to copying the link', async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:'http://127.0.0.1:3491'});
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'share',{configurable:true,value:()=>new Promise(()=>{})});
  });
  await mount(page);
  await page.getByRole('button',{name:'分享路線'}).click();
  await expect(page.getByRole('status')).toHaveText('已複製路線連結。',{timeout:6000});
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(url);
});

test('a blocked clipboard shows the link to select instead of failing silently', async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'share',{value:undefined,configurable:true});
    Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});
  });
  await mount(page);
  await page.getByRole('button',{name:'分享路線'}).click();
  await expect(page.getByRole('status')).toHaveText('未能自動複製，請長按選取網址。');
  await expect(page.getByLabel('路線連結')).toHaveValue(url);
});
