import {expect,test} from '@playwright/test';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('../../',import.meta.url));
let bundle:string;
test.beforeAll(async()=>{
  bundle = (await build({stdin:{resolveDir:app,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {PilotWalkCard} from './lib/walks/PilotWalkCard';
    const walk={id:'west-kowloon-waterfront',locale:'zh-hk',title:'西九海濱散步路線',
      stops:[{id:'m-plus',name:'M+',detail:'從 M+ 外圍出發。'},{id:'art-park',name:'藝術公園',detail:'走到藝術公園。'},{id:'palace-museum',name:'故宮',detail:'沿長廊前行。'}],
      tip:'出發前先查閱開放時間。'};
    createRoot(document.getElementById('root')).render(<PilotWalkCard plan={walk} stopNotes/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',banner:{js:'var process={env:{}};'}})).outputFiles[0].text;
});

test('removing a saved walk on the walk page clears its note as well', async({page})=>{
  await page.route('http://127.0.0.1:3491/**',route=>route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1:3491/zh-HK/walks/west-kowloon-waterfront');
  await page.evaluate(()=>{
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront','g1');
    localStorage.setItem('kinnso:walk:v1:west-kowloon-waterfront:m-plus','g1');
    localStorage.setItem('kinnso:walk-note:v1:west-kowloon-waterfront:m-plus','記得看天台展覽。');
  });
  await page.addScriptTag({content:bundle});
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css'])await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  await page.getByRole('button',{name:'移除已儲存路線'}).click();
  await page.getByRole('button',{name:'確認移除'}).click();
  await expect(page.getByText('步行路線')).toBeVisible();
  const keys=await page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('kinnso:walk')));
  expect(keys).toEqual([]);
});
