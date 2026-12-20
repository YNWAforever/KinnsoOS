import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium, webkit, expect} from '@playwright/test';

const app = fileURLToPath(new URL('../../', import.meta.url));
const actor = {id:'11111111-1111-4111-8111-111111111111', name:'Alex', creator:true};
const draft = {version:1,kind:'trip',city:'Taipei',title:'Fixture walk',summary:'<img src=x>',stops:[{name:'Park',note:'Check hours'}]};
const connection = {id:'link',kind:'trip',label:'Weekend',createdAt:'2026-01-01',expiresAt:'2099-01-02',lastUsedAt:null,revokedAt:null};
const receipt = {id:'receipt',connectionId:'link',createdAt:'2026-01-01',draft};

async function fixture(t, locale, owner = actor, home = false) {
  // Exercise the client with real React, CSS, memory handoff and account events.
  // All network requests, including the document, are fulfilled in memory.
  const {outputFiles} = await build({
    stdin:{resolveDir:app,loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {AppContext} from './app/travel/ui';
      import {ConnectedHome} from './app/travel/ConnectedHome';
      import {AccountCenter} from './app/travel/AccountCenter';
      import {ConnectAI} from './app/[locale]/connect-ai/ConnectAI';
      import {enterProposalPlanRoute} from './lib/agent-connect/proposal-handoff';
      import './app/globals.css';
      import './app/travel/workbench.css';
      import './app/travel/picks.css';
      const root=createRoot(document.getElementById('root'));
      const owner=${JSON.stringify(owner)};
      function Destination() {
        if(location.pathname.endsWith('/workroom/plan')){
          const entry=enterProposalPlanRoute({path:'workroom/plan',actorId:owner?.id??null,search:location.search});
          if(entry.kind==='review') return <output data-testid="proposal-handoff">{JSON.stringify(entry.review)}</output>;
          if(entry.kind==='missing') return <output data-testid="proposal-handoff">missing</output>;
        }
        if(location.pathname.endsWith('/edit')) return <output data-testid="editor-route">{location.pathname}</output>;
        return <output data-testid="route">{location.pathname}</output>;
      }
      window.navigate=path=>{
        history.pushState({},'',path);
        root.render(<Destination/>);
      };
      window.replaceRoute=path=>{
        history.replaceState({},'',path);
        root.render(<Destination/>);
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
        export const useRouter=()=>({push:window.navigate,replace:window.replaceRoute,refresh(){}});
        export const getImageProps=props=>({props});
        export default function Link({prefetch,...props}) {return <a {...props}/>}`}));
    }}],
  });
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = process.env.KINNSO_TEST_WEBKIT
    ? await webkit.launch({headless:true, executablePath:process.env.KINNSO_TEST_WEBKIT})
    : await chromium.launch({headless:true,...(existsSync(chrome)?{executablePath:chrome}:{})});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:320,height:720},reducedMotion:'reduce'});
  page.setDefaultTimeout(4000);
  const state = {owner,enabled:true,connections:[connection],drafts:[receipt],writes:[],guideCreates:[],reads:0,errors:[],status:200};
  page.on('pageerror', e=>state.errors.push(e.name));
  await page.route('**/*', async route=>{
    const request=route.request(), url=new URL(request.url());
    if(url.origin!=='https://kinnso.test') return route.abort();
    if(url.pathname.endsWith('/connect-ai')) return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="'+locale+'"><div id="root"></div></html>'});
    if(url.pathname==='/kinnso-logo.svg') return route.fulfill({contentType:'image/svg+xml',body:await readFile(app+'public/kinnso-logo.svg')});
    if(url.pathname==='/api/catalog') return route.fulfill({json:{status:'ready',items:[]}});
    if(url.pathname==='/api/pilot-interest') return route.fulfill({status:404,json:{ok:false,code:'NOT_FOUND'}});
    if(url.pathname.startsWith('/photos/')) return route.abort();
    const ok=data=>route.fulfill({json:{ok:true,data}});
    if(url.pathname==='/api/session' || url.pathname==='/'+locale+'/connect-ai/session') {
      const scoped=url.pathname!=='/api/session';
      if(scoped && request.headers()['x-kinnso-intent-actor']!==actor.id) state.errors.push('missing session intent');
      const current=state.owner;
      await state.sessionPause;
      if (state.offline) return route.abort();
      if (state.backendDown) return scoped ? route.fulfill({status:503,json:{ok:false,retryable:true}}) : ok(null);
      if (scoped && current?.id!==actor.id) return route.fulfill({status:401,json:{ok:false}});
      return ok(current && {id:current.id,roles:current.creator?['creator']:[]});
    }
    if(url.pathname==='/api/creator/guide-proposals' && request.method()==='POST') {
      const current=state.owner;
      if(!current?.creator || request.headers()['x-kinnso-intent-actor']!==current.id) {
        return route.fulfill({status:403,json:{ok:false,code:'FORBIDDEN'}});
      }
      const body=request.postDataJSON();
      state.guideCreates.push({body,headers:request.headers()});
      return ok({id:body.guideId});
    }
    if(url.pathname!=='/api/agent-connections' || url.search || request.headers()['x-kinnso-intent-actor']!==actor.id) {
      state.errors.push('unexpected request or missing owner: '+request.method()+' '+url.pathname);
      return route.abort();
    }
    state.reads++;
    if(state.status!==200) return route.fulfill({status:state.status,json:{ok:false}});
    if(request.method()==='GET') return ok({actorId:actor.id,enabled:state.enabled,connections:state.connections,drafts:state.drafts});
    const body=request.postDataJSON();
    state.writes.push(body);
    if(body.action==='discard') { await state.deletePause; state.drafts=[]; }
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
  await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(1);
  await expect(id('preview').locator('pre')).toHaveCount(0);
  await expect(id('handoff')).toHaveAttribute('aria-disabled','true');
  await fits(page);
  assert.equal(state.reads,0);
});

test('review is version-specific, local, and crosses into the trip planner only on consent',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('receipt').waitFor();
  await id('file').setInputFiles({name:'draft.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(draft))});
  await expect(id('preview')).toContainText(draft.summary);
  await expect(id('handoff')).toHaveAttribute('aria-disabled','true');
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
  await expect(id('preview')).toContainText(draft.title);
  await expect(id('preview').getByTestId('proposal-stop')).toContainText(draft.stops[0].note);
  await id('confirm').check();
  await id('handoff').click();
  const review=JSON.parse(await page.getByTestId('proposal-handoff').textContent());
  assert.equal(review.draft.title,draft.title);
  assert.deepEqual(review.draft.stops,draft.stops);
  assert.deepEqual(review.associations,[]);
  assert.equal(page.url(),'https://kinnso.test/en/workroom/plan');
  assert.deepEqual(state.writes,[]);
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
});

test('a fast device clock cannot hide Disconnect for an unrevoked key',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('connection').waitFor();
  const serverNow=Date.parse('2026-01-01T12:00:00Z');
  state.connections=[{...connection,label:'Skew',expiresAt:new Date(serverNow+5*60_000).toISOString()}];
  await page.clock.setFixedTime(new Date(serverNow+10*60_000));
  await id('refresh').click();
  await expect(id('connection')).toContainText('Skew');
  await expect(id('disconnect')).toBeEnabled();
  await expect(id('connection')).toContainText('Expires ');
  await id('disconnect').click();
  await expect(id('connection')).toContainText('Disconnected');
  await expect(id('disconnect')).toHaveCount(0);
  assert.deepEqual(state.writes,[{action:'revoke',id:'link'}]);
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

test('role loss blocks guide creation and 503 leaves local review available',async t=>{
  const {page,id,state}=await fixture(t,'zh-HK');
  await id('receipt').waitFor();
  state.status=503;
  await id('refresh').click();
  await expect(id('receipt')).toHaveCount(0);
  await id('json').fill(JSON.stringify({...draft,kind:'guide'}));
  await id('import').click();
  await expect(id('preview')).toBeVisible();
  await id('confirm').check();
  state.owner={...actor,creator:false};
  await page.getByTestId('agent-create-guide').click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.getByTestId('proposal-handoff')).toHaveCount(0);
  assert.equal(state.guideCreates.length,0);
  state.status=401;
  state.owner=null;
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

test('a delayed creator verification cannot open a cleared guide review',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('receipt').waitFor();
  let release;
  state.sessionPause=new Promise(resolve=>{release=resolve});
  const pending=page.waitForRequest('**/session');
  await id('json').fill(JSON.stringify({...draft,kind:'guide'}));
  await id('import').click();
  await pending;
  await id('clear').click();
  const response=page.waitForResponse('**/session');
  release();
  await response;
  await expect(id('json')).toHaveValue('');
  await expect(id('preview')).toHaveCount(0);
  assert.ok(page.url().endsWith('/en/connect-ai'));
});

test('an active creator explicitly creates one private guide draft in Chinese',async t=>{
  const {page,id,state}=await fixture(t,'zh-HK');
  await id('receipt').waitFor();
  await id('json').fill(JSON.stringify({...draft,kind:'guide'}));
  await id('import').click();
  await expect(id('preview')).toBeVisible();
  await expect(id('handoff')).toHaveCount(0);
  await expect(page.getByTestId('agent-create-guide')).toBeDisabled();
  await id('confirm').check();
  await page.getByTestId('agent-create-guide').click();
  await expect.poll(()=>state.guideCreates.length).toBe(1);
  const created=state.guideCreates[0];
  assert.equal(created.headers['accept-language'],'zh-HK');
  assert.equal(created.headers['x-kinnso-intent-actor'],actor.id);
  assert.equal(created.body.draft.kind,'guide');
  await expect(page.getByTestId('editor-route')).toContainText('/zh-HK/studio/guides/'+created.body.guideId+'/edit');
  assert.equal(page.url(),'https://kinnso.test/zh-HK/studio/guides/'+created.body.guideId+'/edit');
  assert.equal(await page.getByTestId('proposal-handoff').count(),0);
});

test('tab return keeps local import available offline, retries privately and clears on confirmed loss',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('receipt').waitFor();
  await id('json').fill(JSON.stringify(draft));
  await id('import').click();
  await id('confirm').check();
  const session=Promise.withResolvers();
  state.sessionPause=session.promise;
  state.offline=true;
  const pending=page.waitForRequest('**/session');
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await pending;
  try {
    await expect(id('receipt')).toBeHidden();
    assert.ok(await id('json').isVisible());
    await expect(page.getByRole('button',{name:'Copy URL'})).toBeVisible();
    await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(1);
    await expect(id('confirm')).toBeChecked();
  } finally { session.resolve(); }
  await id('retry-session').waitFor();
  await expect(id('json')).toHaveValue(JSON.stringify(draft));
  await expect(id('receipt')).toBeHidden();
  await id('example').click();
  await expect(id('preview')).toContainText('Raohe');
  await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(1);
  state.offline=false;
  await id('retry-session').click();
  await expect(id('receipt')).toBeVisible();
  await expect(id('preview')).toContainText('Raohe');
  state.owner=null;
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await expect(id('json')).toHaveValue('');
  await expect(id('preview')).toHaveCount(0);
  await expect(page.locator('header a[href*="sign-in"]')).toBeVisible();
  assert.deepEqual(state.writes,[]);
});

async function issueKey(id) {
  await id('label').fill('Planner');
  await id('consent').check();
  await id('create').click();
  await expect(id('copy-key')).toBeEnabled();
}

// No system clipboard access. Only a write started inside the click is accepted.
// Resolve the real ClipboardItem representation and retain only a boolean match.
async function activationClipboard(page) {
  await page.evaluate(()=>{
    let activated=false;
    document.addEventListener('click',()=>{activated=true;},true);
    document.addEventListener('click',()=>{activated=false;});
    window.copyResult='idle';
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      async write([item]) {
        if (!activated) throw Error('lost activation');
        window.copyResult='pending';
        try {
          const blob=await item.getType('text/plain');
          window.copyResult=(await blob.text())==='kp1_'+'x'.repeat(43)?'matched':'wrong';
        } catch {
          window.copyResult='blocked';
          throw Error('blocked');
        }
      },
      async writeText(){throw Error('expected verified deferred data');},
    }});
  });
}

test('key copy starts on activation and waits for verification before supplying the key',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await activationClipboard(page);
  await issueKey(id);
  const session=Promise.withResolvers();
  state.sessionPause=session.promise;
  try {
    await id('copy-key').click();
    assert.equal(await page.evaluate(()=>window.copyResult),'pending');
  } finally { session.resolve(); }
  await expect.poll(()=>page.evaluate(()=>window.copyResult)).toBe('matched');
  await expect(id('copy-key')).toHaveCount(0);
});

test('key copy cannot resolve an outstanding write after invalidation',async t=>{
  const {page,id,state}=await fixture(t,'zh-HK');
  await activationClipboard(page);
  await issueKey(id);
  const session=Promise.withResolvers();
  state.sessionPause=session.promise;
  try {
    const pending=page.waitForRequest('**/session');
    await id('copy-key').click();
    await pending;
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('kinnso:account-invalidated',{detail:{ownerId:'other'}})));
  } finally { session.resolve(); }
  await expect.poll(()=>page.evaluate(()=>window.copyResult),{timeout:1500}).toBe('blocked');
  await expect(id('manual-key')).toHaveCount(0);
});

test('manual key copy verifies identity, supports selection and hides on background',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}));
  await issueKey(id);
  await id('copy-key').click();
  await expect(id('show-key')).toBeVisible({timeout:1500});
  await id('show-key').click();
  assert.ok(await id('manual-key').evaluate(el=>el.readOnly && el.value==='kp1_'+'x'.repeat(43) &&
    el.selectionStart===0 && el.selectionEnd===el.value.length));
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await expect(id('manual-key')).toHaveCount(0);
  await issueKey(id);
  await id('copy-key').click();
  state.owner={...actor,id:'other'};
  await id('show-key').click();
  await expect(page.locator('header a[href*="sign-in"]')).toBeVisible();
  await expect(id('manual-key')).toHaveCount(0);
});

test('confirmed discard clears a selected review before a delayed delete returns',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('review').click();
  await id('confirm').check();
  const deletion=Promise.withResolvers();
  state.deletePause=deletion.promise;
  try {
    await id('discard').click();
    const deleting=page.waitForRequest('**/api/agent-connections');
    await id('discard-confirm').click();
    await deleting;
    await expect(id('preview')).toHaveCount(0,{timeout:1200});
    await expect(page.getByTestId('proposal-handoff')).toHaveCount(0);
    assert.ok(page.url().endsWith('/en/connect-ai'));
  } finally { deletion.resolve(); }
  await expect(id('receipt')).toHaveCount(0);
  await expect(page.getByTestId('proposal-handoff')).toHaveCount(0);
});

test('a bounded structured receipt larger than the former Studio text limit stays reviewable',async t=>{
  const {id,state,page}=await fixture(t,'en');
  await id('receipt').waitFor();
  const stops=Array.from({length:10},(_,i)=>({name:'🌸'.repeat(120),note:'🌸'.repeat(350)+'End '+i}));
  state.drafts=[{...receipt,draft:{...draft,stops}}];
  await id('refresh').click();
  await id('review').click();
  await expect(id('preview')).toBeVisible({timeout:1200});
  await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(10);
  await expect(id('preview').getByTestId('proposal-stop').last()).toContainText('End 9');
  await expect(id('confirm')).toBeVisible();
  await expect(id('handoff')).toHaveAttribute('aria-disabled','true');
  await expect(id('discard')).toBeEnabled();
  await expect(page.getByTestId('proposal-handoff')).toHaveCount(0);
});

test('auth backend failure keeps the local review available and account change clears it',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('receipt').waitFor();
  await id('json').fill(JSON.stringify(draft));
  await id('import').click();
  await id('confirm').check();
  state.backendDown=true;
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await expect(id('retry-session')).toBeVisible({timeout:2000});
  await expect(id('json')).toHaveValue(JSON.stringify(draft));
  await expect(id('receipt')).toBeHidden();
  await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(1);
  await expect(id('handoff')).not.toHaveAttribute('aria-disabled','true');
  state.backendDown=false;
  await id('retry-session').click();
  await id('receipt').waitFor();
  state.backendDown=true;
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await expect(id('retry-session')).toBeVisible();
  await expect(id('receipt')).toBeHidden();
  await expect(id('json')).toHaveValue(JSON.stringify(draft));
  await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(1);
  state.backendDown=false;
  state.owner={...actor,id:'other'};
  await id('retry-session').click();
  await expect(id('json')).toHaveValue('');
  await expect(id('preview')).toHaveCount(0);
  await expect(page.getByTestId('proposal-handoff')).toHaveCount(0);
  assert.deepEqual(state.writes,[]);
});

test('stalled key copy leaves disconnect, discard and refresh usable after hiding the key',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await activationClipboard(page);
  await issueKey(id);
  const session=Promise.withResolvers();
  state.sessionPause=session.promise;
  try {
    const pending=page.waitForRequest('**/session');
    await id('copy-key').click();
    await pending;
    await expect(id('copy-key')).toBeDisabled();
    await page.getByRole('button',{name:'Hide key'}).click();
    await expect(id('copy-key')).toHaveCount(0);
    for (const action of ['disconnect','discard','refresh']) assert.ok(await id(action).isEnabled(),action);
    await id('disconnect').click();
    await expect(id('disconnect')).toHaveCount(0);
    await id('discard').click();
    await id('discard-confirm').click();
    await expect(id('receipt')).toHaveCount(0);
    await id('refresh').click();
    await expect(id('refresh')).toBeEnabled();
  } finally { session.resolve(); }
  await expect.poll(()=>page.evaluate(()=>window.copyResult)).toBe('blocked');
  await expect(id('manual-key')).toHaveCount(0);
});

test('inbox 401 verifies the owner before clearing a local preview on refresh or write',async t=>{
  const {page,id,state}=await fixture(t,'en');
  await id('receipt').waitFor();
  await id('example').click();
  await id('confirm').check();
  const pending=Promise.withResolvers();
  state.status=401;
  state.backendDown=true;
  state.sessionPause=pending.promise;
  try {
    await id('refresh').click();
    await expect(id('receipt')).toBeHidden();
    await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(1,{timeout:1500});
    await expect(id('handoff')).not.toHaveAttribute('aria-disabled','true');
    await expect(id('refresh')).toBeHidden();
  } finally { pending.resolve(); }
  await expect(id('retry-session')).toBeVisible();
  await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(1);
  state.backendDown=false;
  state.status=200;
  await id('retry-session').click();
  await id('receipt').waitFor();
  await expect(id('handoff')).not.toHaveAttribute('aria-disabled','true');

  // A healthy session with a rejected write must not replay it or loop on reads.
  state.status=401;
  const reads=state.reads;
  const checked=page.waitForResponse('**/connect-ai/session');
  await id('disconnect').click();
  await checked;
  await expect(id('refresh')).toBeEnabled();
  await expect(id('receipt')).toHaveCount(0);
  await expect(id('preview').getByTestId('proposal-stop')).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveText('Could not confirm the change. Refresh to check your connections.');
  assert.equal(state.reads,reads+1);
  state.status=200;
  await id('refresh').click();
  await id('receipt').waitFor();
  await expect(id('connection')).toContainText('Weekend');
  await expect(id('disconnect')).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  assert.deepEqual(state.writes,[]);

  state.status=401;
  state.owner=null;
  await id('disconnect').click();
  await expect(id('json')).toHaveValue('');
  await expect(id('preview')).toHaveCount(0);
  await expect(page.locator('header a[href*="sign-in"]')).toBeVisible();
});
