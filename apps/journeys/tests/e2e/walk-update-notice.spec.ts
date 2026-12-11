import {expect,test,type Page} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {WalkUpdateNotice} from './app/travel/WalkUpdateNotice';
    createRoot(document.getElementById('root')).render(<WalkUpdateNotice walkId="west-kowloon-waterfront" version={2}/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
async function mount(page:Page, seed:(() => void) | null){
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/zh-HK/walks/west-kowloon-waterfront');
  if(seed) await page.evaluate(seed);
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
}

test('a saved route notices a newer approved version and can be acknowledged', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await mount(page,()=>localStorage.setItem('kinnso:walk-version:v1:west-kowloon-waterfront','1'));
  await expect(page.getByRole('status')).toContainText('路線已更新至第 2 版');
  await expect(page.getByText(/站點可能已改變/)).toBeVisible();
  await page.getByRole('button',{name:'我已核對'}).click();
  await expect(page.getByText('路線已更新至第 2 版')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk-version:v1:west-kowloon-waterfront'))).toBe('2');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('a current version shows nothing', async({page})=>{
  await mount(page,()=>localStorage.setItem('kinnso:walk-version:v1:west-kowloon-waterfront','2'));
  await expect(page.getByText('路線已更新至第 2 版')).toHaveCount(0);
});

test('a first visit stores the version without a notice', async({page})=>{
  await mount(page, null);
  await expect(page.getByText('路線已更新至第 2 版')).toHaveCount(0);
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk-version:v1:west-kowloon-waterfront'))).toBe('2');
});
