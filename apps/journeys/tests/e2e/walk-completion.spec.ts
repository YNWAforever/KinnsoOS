import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {WalkCompletion} from './app/travel/WalkCompletion';
    const walk={id:'west-kowloon-waterfront',title:'西九海濱散步路線',
      stops:[{id:'m-plus',name:'M+'},{id:'art-park',name:'藝術公園'},{id:'palace-museum',name:'故宮'}]};
    createRoot(document.getElementById('root')).render(<WalkCompletion walk={walk} hubHref="/zh-HK/walks"/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
async function mount(page:import('@playwright/test').Page,seed?:()=>void){
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/zh-HK/walks/west-kowloon-waterfront');
  if(seed) await page.evaluate(seed);
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
}

test('a fully marked route shows its completion note with the hub link', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await mount(page,()=>{
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','g1');
    for(const stop of ['m-plus','art-park','palace-museum']) localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:'+stop,'g1');
  });
  await expect(page.getByText('已完成這條路線')).toBeVisible();
  await expect(page.getByRole('link',{name:'查看我的其他路線'})).toHaveAttribute('href','/zh-HK/walks');
});

test('a partial route and an unsaved route show no completion note', async({page})=>{
  await mount(page,()=>{
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','g1');
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:m-plus','g1');
  });
  await expect(page.getByText('已完成這條路線')).toHaveCount(0);
  await page.evaluate(()=>{
    for(const key of Object.keys(localStorage)) if(key.startsWith('kinnso:walk:v1:west-kowloon-waterfront')) localStorage.removeItem(key);
  });
  await page.evaluate(()=>window.dispatchEvent(new Event('kinnso-pilot-walk-changed')));
  await expect(page.getByText('已完成這條路線')).toHaveCount(0);
});
