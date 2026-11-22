import {expect,test,type Page} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {WalkInstall} from './app/travel/WalkInstall';
    createRoot(document.getElementById('root')).render(<WalkInstall walkId="west-kowloon-waterfront"/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
async function mount(page:Page){
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/zh-HK/walks/west-kowloon-waterfront');
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
}
async function offerInstall(page:Page){
  await page.evaluate(()=>{
    (window as any).__prompted = false;
    const event = new Event('beforeinstallprompt', {cancelable: true});
    Object.defineProperties(event, {
      prompt: {value: async () => { (window as any).__prompted = true; }},
      userChoice: {value: Promise.resolve({outcome: 'accepted'})},
    });
    window.dispatchEvent(event);
  });
}

test('an unsaved walk offers no install action', async({page})=>{
  await mount(page);
  await offerInstall(page);
  await expect(page.getByRole('button',{name:'將路線加到主畫面'})).toHaveCount(0);
});

test('a saved walk can install and reports the accepted choice', async({page})=>{
  await mount(page);
  await page.evaluate(()=>localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','generation'));
  await page.evaluate(()=>window.dispatchEvent(new Event('kinnso-pilot-walk-changed')));
  await offerInstall(page);
  const button = page.getByRole('button',{name:'將路線加到主畫面'});
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole('status')).toHaveText('已開始安裝。');
  expect(await page.evaluate(()=>(window as any).__prompted)).toBe(true);
  await expect(page.getByRole('button',{name:'將路線加到主畫面'})).toHaveCount(0);
});

test('an installed app hides the offer', async({page})=>{
  await mount(page);
  await page.evaluate(()=>localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','generation'));
  await offerInstall(page);
  await expect(page.getByRole('button',{name:'將路線加到主畫面'})).toBeVisible();
  await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));
  await expect(page.getByRole('button',{name:'將路線加到主畫面'})).toHaveCount(0);
});
