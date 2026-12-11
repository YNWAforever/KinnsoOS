import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {WalkCompletion} from './app/travel/WalkCompletion';
    const walk={id:'west-kowloon-waterfront',locale:'zh-hk',title:'西九海濱散步路線',
      stops:[{id:'m-plus',name:'M+'},{id:'art-park',name:'藝術公園'},{id:'palace-museum',name:'故宮'}],
      credit:{guideId:'11111111-1111-4111-8111-111111111111',name:'陳小明',version:3}};
    createRoot(document.getElementById('root')).render(<WalkCompletion walk={walk} hubHref="/zh-HK/walks"/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
async function mount(page:import('@playwright/test').Page,seed:()=>void){
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/zh-HK/walks/west-kowloon-waterfront');
  await page.evaluate(seed);
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
}

test('a finished route shows its journal with the completion date and a copyable recap', async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:'http://127.0.0.1:3491'});
  await page.setViewportSize({width:390,height:844});
  await mount(page,()=>{
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','g1');
    for(const stop of ['m-plus','art-park','palace-museum']) localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:'+stop,'g1');
    localStorage.setItem('kinnso:walk-done:v1:west-kowloon-waterfront','2026-11-22T10:00:00.000Z');
    localStorage.setItem('kinnso:walk-note:v1:west-kowloon-waterfront:m-plus','記得看天台展覽。');
  });
  await expect(page.getByText('已完成這條路線 · 完成於 2026-11-22 · 筆記 1 則')).toBeVisible();
  await expect(page.getByRole('link',{name:'查看我的其他路線'})).toHaveAttribute('href','/zh-HK/walks');
  await page.getByRole('button',{name:'複製回顧'}).click();
  await expect(page.getByText('已複製回顧。')).toBeVisible();
  const recap=await page.evaluate(()=>navigator.clipboard.readText());
  expect(recap).toContain('西九海濱散步路線');
  expect(recap).toContain('陳小明 · 第 3 版');
  expect(recap).toContain('完成於 2026-11-22');
  expect(recap).toContain('1. M+');
  expect(recap).toContain('此裝置另有 1 則私人筆記，未包含在分享內容。');
  expect(recap).not.toContain('記得看天台展覽');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('a partial route shows no journal and no completion date', async({page})=>{
  await mount(page,()=>{
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','g1');
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:m-plus','g1');
  });
  await expect(page.getByText('已完成這條路線')).toHaveCount(0);
});
