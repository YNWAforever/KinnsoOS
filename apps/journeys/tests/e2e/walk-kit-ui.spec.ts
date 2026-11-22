import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {StopNote} from './lib/walks/StopNote';
    import {WalkPrintActions} from './app/travel/WalkPrintActions';
    const stop={id:'m-plus',name:'M+'};
    const walk={id:'west-kowloon-waterfront',locale:'zh-hk',title:'西九海濱散步路線',
      stops:[{id:'m-plus',name:'M+',detail:'從 M+ 外圍出發。'},{id:'art-park',name:'藝術公園',detail:'走到藝術公園。'},{id:'palace-museum',name:'故宮',detail:'沿長廊前行。'}],
      tip:'出發前先查閱開放時間。'};
    createRoot(document.getElementById('root')).render(<div><h3 id="stop-heading">M+</h3><StopNote walkId={walk.id} stop={stop} headingId="stop-heading"/><WalkPrintActions walk={walk}/></div>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});
async function mount(page:import('@playwright/test').Page){
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/zh-HK/walks/west-kowloon-waterfront');
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
}

test('a stop note saves on this device only and can be cleared', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await mount(page);
  const field=page.getByLabel('我的筆記（只存於此裝置）');
  await expect(field).toHaveAttribute('aria-describedby','stop-heading');
  await field.fill('記得看天台展覽。');
  await page.getByRole('button',{name:'儲存筆記'}).click();
  await expect(page.getByText('已保存於此裝置。')).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk-note:v1:west-kowloon-waterfront:m-plus'))).toBe('記得看天台展覽。');
  await page.getByRole('button',{name:'清除筆記'}).click();
  await expect(page.getByText('已清除筆記。')).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('kinnso:walk-note:v1:west-kowloon-waterfront:m-plus'))).toBeNull();
  await expect(page.getByLabel('我的筆記（只存於此裝置）')).toHaveValue('');
});

test('the sheet copies every direction and print calls the browser print action', async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:'http://127.0.0.1:3491'});
  await mount(page);
  await page.getByRole('button',{name:'複製全部指示'}).click();
  await expect(page.getByText('已複製全部步行指示。')).toBeVisible();
  const text=await page.evaluate(()=>navigator.clipboard.readText());
  expect(text).toContain('西九海濱散步路線');
  expect(text).toContain('1. M+');
  expect(text).toContain('從 M+ 外圍出發。');
  expect(text).toContain('3. 故宮');
  expect(text).toContain('出發前先查閱開放時間。');
  await page.evaluate(()=>{(window as any).__printed=false;window.print=()=>{(window as any).__printed=true}});
  await page.getByRole('button',{name:'列印路線'}).click();
  expect(await page.evaluate(()=>(window as any).__printed)).toBe(true);
});

test('a blocked clipboard shows the sheet text to select instead', async({page})=>{
  await page.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true})});
  await mount(page);
  await page.getByRole('button',{name:'複製全部指示'}).click();
  await expect(page.getByRole('alert')).toHaveText('未能自動複製，請長按選取文字。');
  await expect(page.getByLabel('步行指示文字')).toHaveValue(/1\. M\+/);
});
