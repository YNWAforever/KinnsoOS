import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium, expect} from '@playwright/test';

const app = fileURLToPath(new URL('../../', import.meta.url));
const actor = {id:'11111111-1111-4111-8111-111111111111', name:'Alex', creator:true};
const draft = {version:1,kind:'trip',city:'Taipei',title:'Fixture walk',summary:'<img src=x>',stops:[{name:'Park',note:'Check hours'}]};
const connection = {id:'link',kind:'trip',label:'Weekend',createdAt:'2026-01-01',expiresAt:'2099-01-02',lastUsedAt:null,revokedAt:null};
const receipt = {id:'receipt',connectionId:'link',createdAt:'2026-01-01',draft};

async function fixture(t, locale, owner = actor, home = false) {
  // Exercise the client with real React, CSS, Studio intake hook and account events.
  // All network requests, including the document, are fulfilled in memory.
  const {outputFiles} = await build({
    stdin:{resolveDir:app,loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {AppContext} from './app/travel/ui';
      import {ConnectedHome} from './app/travel/ConnectedHome';
      import {AccountCenter} from './app/travel/AccountCenter';
      import {ConnectAI} from './app/[locale]/connect-ai/ConnectAI';
      import {useStudioQuestion} from './app/workroom/useStudioQuestion';
      import './app/globals.css';
      import './app/travel/workbench.css';
      import './app/travel/picks.css';
      const root=createRoot(document.getElementById('root'));
      const owner=${JSON.stringify(owner)};
      function Intake({template}) {
        const [value]=useStudioQuestion(owner.id,template);
        return <output data-testid="intake">{value}</output>;
      }
      window.navigate=path=>{
        history.pushState({},'',path);
        root.render(<Intake template={new URL(location.href).searchParams.get('template')}/>);
      };
      const locale="${locale}";
      const context={locale,t:(en,zh)=>locale==='en'?en:zh,href:path=>'/'+locale+'/'+path};
      if (${home}) root.render(<AppContext.Provider value={context}>
        <div className="k-app"><main className="k-main"><ConnectedHome actor={null}/></main>
          <AccountCenter actor={{...owner,roles:[],merchantMemberships:[]}}/></div>
      </AppContext.Provider>);
      else root.render(<ConnectAI locale="${locale}" owner={owner} origin="https://kinnso-os.vercel.app"/>);`},
    bundle:true,write:false,outdir:'out',jsx:'automatic',
    plugins:[{name:'navigation',setup(b) {
      b.onResolve({filter:/AccountSignOut$/},()=>({path:'sign-out',namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export function AccountSignOut(){return null}'}));
      b.onResolve({filter:/^next\/(link|navigation|image)$/}, a=>({path:a.path,namespace:'stub'}));
      b.onLoad({filter:/.*/,namespace:'stub'},()=>({resolveDir:app,loader:'jsx',contents:`
        export const useRouter=()=>({push:window.navigate});
        export const getImageProps=props=>({props});
        export default function Link({prefetch,...props}) {return <a {...props}/>}`}));
    }}],
  });
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:320,height:720},reducedMotion:'reduce'});
  page.setDefaultTimeout(4000);
  const state = {owner,enabled:true,connections:[connection],drafts:[receipt],writes:[],reads:0,errors:[],status:200};
  page.on('pageerror', e=>state.errors.push(e.name));
  await page.route('**/*', async route=>{
    const request=route.request(), url=new URL(request.url());
    if(url.origin!=='https://kinnso.test') return route.abort();
    if(url.pathname.endsWith('/connect-ai')) return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="'+locale+'"><div id="root"></div></html>'});
    if(url.pathname==='/kinnso-logo.svg') return route.fulfill({contentType:'image/svg+xml',body:await readFile(app+'public/kinnso-logo.svg')});
    if(url.pathname==='/api/catalog') return route.fulfill({json:{status:'ready',items:[]}});
    if(url.pathname.startsWith('/photos/')) return route.abort();
    const ok=data=>route.fulfill({json:{ok:true,data}});
    if(url.pathname==='/api/session') {
      const current=state.owner;
      await state.sessionPause;
      return ok(current && {id:current.id,roles:current.creator?['creator']:[]});
    }
    if(url.pathname!=='/api/agent-connections' || url.search || request.headers()['x-kinnso-intent-actor']!==actor.id) {
      state.errors.push('unexpected request or missing owner');
      return route.abort();
    }
    state.reads++;
    if(state.status!==200) return route.fulfill({status:state.status,json:{ok:false}});
    if(request.method()==='GET') return ok({actorId:actor.id,enabled:state.enabled,connections:state.connections,drafts:state.drafts});
    const body=request.postDataJSON();
    state.writes.push(body);
    if(body.action==='discard') state.drafts=[];
    if(body.action==='revoke') state.connections=[{...connection,revokedAt:'2026-01-02'}];
    if(body.action==='connect') {
      await state.pause;
      return ok({id:'new',token:'kp1_'+'x'.repeat(43),expiresAt:connection.expiresAt});
    }
    return ok({id:body.id});
  });
  await page.goto('https://kinnso.test/'+locale+'/connect-ai');
  for(const file of outputFiles) if(file.path.endsWith('.css')) await page.addStyleTag({content:file.text});
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text});
  t.after(()=>assert.deepEqual(state.errors,[]));
  return {page,state,id:name=>page.getByTestId('agent-'+name)};
}

async function fits(page) {
  for(const size of [100,200]) {
    await page.evaluate(size=>document.documentElement.style.fontSize=size+'%',size);
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('main,header,button,a,pre,input,textarea')]
      .filter(n=>n.getBoundingClientRect().right>321).map(n=>n.tagName)),[]);
  }
}

for(const locale of ['en','zh-HK']) test(locale+' keyboard setup, public skills and signed-out preview',async t=>{
  const {page,id,state}=await fixture(t,locale,null);
  await expect(page.getByRole('heading',{level:1})).toHaveCount(1);
  await expect(page.locator('a[download][href^="/skills/kinnso-"]')).toHaveCount(2);
  await expect(page.locator('header a[href*="sign-in?next="]')).toHaveCount(1);
  await page.locator('summary').first().click();
  await expect(page.locator('pre').first()).toContainText('https://kinnso-os.vercel.app/mcp');
  await id('example').focus();
  await page.keyboard.press('Enter');
  await expect(id('preview')).toContainText(locale==='en'?'Raohe':'饒河');
  await expect(id('handoff')).toHaveCount(0);
  await fits(page);
  assert.equal(state.reads,0);
});

test('review is version-specific, local, and crosses into Studio only on consent',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('receipt').waitFor();
  await id('file').setInputFiles({name:'draft.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(draft))});
  await expect(id('preview')).toContainText(draft.summary);
  await expect(id('handoff')).toBeDisabled();
  await id('confirm').check();
  await id('json').fill('{');
  await expect(id('preview')).toHaveCount(0);
  await id('import').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await id('example').click();
  await expect(id('confirm')).not.toBeChecked();
  await id('clear').click();
  await expect(id('json')).toHaveValue('');
  await id('review').click();
  const text=await id('preview').textContent();
  assert.ok(text.includes(draft.title));
  await id('confirm').check();
  await id('handoff').click();
  await expect(page.getByTestId('intake')).toHaveText(text);
  assert.equal(page.url(),'https://kinnso.test/en/workroom?template=T1');
  assert.deepEqual(state.writes,[]);
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
});

test('personal key disclosure, hidden key, disabled delivery still permits disconnect and discard',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await fits(page);
  await id('label').fill('  Planner  ');
  await expect(id('create')).toBeDisabled();
  await expect(page.getByText(/write-only/i).first()).toBeVisible();
  await expect(page.getByText(/24 hours/i).first()).toBeVisible();
  await id('consent').check();
  await id('create').click();
  await id('copy-key').waitFor();
  assert.deepEqual(state.writes,[{action:'connect',label:'Planner',kind:'trip'}]);
  assert.equal(await page.evaluate(()=>document.body.innerText.includes('kp1_')),false);
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await expect(id('copy-key')).toHaveCount(0);
  state.enabled=false;
  await id('refresh').click();
  await expect(id('create')).toHaveCount(0);
  await id('disconnect').click();
  await expect(id('disconnect')).toHaveCount(0);
  await id('discard').click();
  assert.equal(state.writes.length,2);
  await id('discard-confirm').click();
  await expect(id('receipt')).toHaveCount(0);
  assert.deepEqual(state.writes.slice(1),[{action:'revoke',id:'link'},{action:'discard',id:'receipt'}]);
});

test('role loss and expiry prevent handoff, 503 leaves local review available',async t=>{
  const {page,id,state}=await fixture(t,'zh-HK');
  await id('receipt').waitFor();
  state.status=503;
  await id('refresh').click();
  await expect(id('receipt')).toHaveCount(0);
  await id('json').fill(JSON.stringify({...draft,kind:'guide'}));
  await id('import').click();
  await id('confirm').check();
  state.owner={...actor,creator:false};
  await id('handoff').click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.getByTestId('intake')).toHaveCount(0);
  state.status=401;
  await id('refresh').click();
  await expect(page.locator('header a[href*="sign-in"]')).toBeVisible();
  await expect(id('json')).toHaveValue('');
});

test('switching accounts drops old content and delayed creation results',async t=>{
  const {page,id,state}=await fixture(t,'en');
  let release;
  state.pause=new Promise(resolve=>{release=resolve});
  await id('review').click();
  await id('label').fill('Planner');
  await id('consent').check();
  await id('create').click();
  await expect.poll(()=>state.writes.length).toBe(1);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('kinnso:account-invalidated',{detail:{ownerId:'other'}})));
  release();
  await expect(page.locator('header a[href*="sign-in"]')).toBeVisible();
  for(const item of ['copy-key','receipt','preview','label']) await expect(id(item)).toHaveCount(0);
});

for(const locale of ['en','zh-HK']) test(locale+' native home and account entry survive doubled text',async t=>{
  const {page}=await fixture(t,locale,actor,true);
  const hero=page.locator('.picks-hero');
  await expect(hero.getByRole('heading',{level:1})).toHaveCount(1);
  await expect(hero.getByRole('searchbox',{name:locale==='en'?'City, country or interest':'城市、國家或興趣',exact:true})).toBeVisible();
  const link=hero.getByRole('link',{name:locale==='en'?'Connect your AI':'連接你的 AI 助手'});
  await expect(link).toHaveAttribute('href','/'+locale+'/connect-ai');
  await expect(page.getByRole('link',{name:locale==='en'?'Connected agents':'已連接的 AI 助手'})).toHaveAttribute('href','/'+locale+'/connect-ai#connections');
  await hero.locator('.picks-studio').focus();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  for (const size of [100,200]) {
    await page.evaluate(size=>document.documentElement.style.fontSize=size+'%',size);
    assert.equal(await link.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=320 &&
      getComputedStyle(el).outlineStyle==='solid'),true);
  }
});

test('a delayed session response cannot stage a draft after the user clears it',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('receipt').waitFor();
  await id('example').click();
  await id('confirm').check();
  let release;
  state.sessionPause=new Promise(resolve=>{release=resolve});
  const pending=page.waitForRequest('**/api/session');
  await id('handoff').click();
  await pending;
  await id('clear').click();
  const response=page.waitForResponse('**/api/session');
  release();
  await response;
  await expect(id('json')).toHaveValue('');
  await expect(id('handoff')).toHaveCount(0);
  assert.ok(page.url().endsWith('/en/connect-ai'));
});

test('an active creator can review a guide in Chinese and open C1',async t=>{
  const {page,id}=await fixture(t,'zh-HK');
  await id('receipt').waitFor();
  await id('json').fill(JSON.stringify({...draft,kind:'guide'}));
  await id('import').click();
  await id('confirm').check();
  const preview=await id('preview').textContent();
  await id('handoff').click();
  await expect(page.getByTestId('intake')).toHaveText(preview);
  assert.equal(page.url(),'https://kinnso.test/zh-HK/workroom?template=C1');
});
