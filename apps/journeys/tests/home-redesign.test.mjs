import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {build}=require('esbuild');
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

function linkStub(builder){
  builder.onResolve({filter:/^next\/link$/},()=>({path:'link',namespace:'link'}));
  builder.onLoad({filter:/.*/,namespace:'link'},()=>({resolveDir:app,loader:'js',
    contents:"import {createElement} from 'react'; export default function Link({href,children,prefetch,...props}){return createElement('a',{...props,href},children)}"}));
}
async function loadHome(){
  const entry=`import {createElement} from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import {ConnectedHome} from ${JSON.stringify(path.join(app,'app/travel/ConnectedHome.tsx'))};
    import {AccountCenter} from ${JSON.stringify(path.join(app,'app/travel/AccountCenter.tsx'))};
    import {AppContext} from 'home-ui-stub';
    const value={locale:'en',t:(en,zh)=>en,href:p=>'/en'+(p?'/'+p:''),ready:true,store:{}};
    export const renderHome=actor=>renderToStaticMarkup(createElement(AppContext.Provider,{value},createElement(ConnectedHome,{actor})));
    export const renderAccount=actor=>renderToStaticMarkup(createElement(AppContext.Provider,{value},createElement(AccountCenter,{actor})));`;
  const result=await build({stdin:{contents:entry,resolveDir:app,loader:'jsx'},bundle:true,
    platform:'node',format:'cjs',write:false,jsx:'automatic',
    alias:{react:path.dirname(require.resolve('react/package.json')),
      'react-dom':path.dirname(require.resolve('react-dom/package.json'))},
    nodePaths:[path.join(app,'node_modules'),path.join(app,'../../node_modules')],
    define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'home-stubs',setup(builder){
      linkStub(builder);
      builder.onResolve({filter:/^home-ui-stub$/},()=>({path:'ui',namespace:'ui'}));
      builder.onResolve({filter:/^\.\/ui$/},()=>({path:'ui',namespace:'ui'}));
      builder.onLoad({filter:/.*/,namespace:'ui'},()=>({resolveDir:app,loader:'js',
        contents:"import {createElement,createContext,useContext} from 'react'; export const AppContext=createContext(null); export const useApp=()=>useContext(AppContext); export function Icon(){return null}"}));
      builder.onResolve({filter:/AccountSignOut$/},()=>({path:'signout',namespace:'signout'}));
      builder.onLoad({filter:/.*/,namespace:'signout'},()=>({resolveDir:app,loader:'js',
        contents:"import {createElement} from 'react'; export function AccountSignOut({label}){return createElement('button',null,label)}"}));
      builder.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'navigation'}));
      builder.onLoad({filter:/.*/,namespace:'navigation'},()=>({resolveDir:app,loader:'js',
        contents:"export const useRouter=()=>({refresh(){}}); export const useSearchParams=()=>new URLSearchParams();"}));
      builder.onResolve({filter:/trips\/repository$/},()=>({path:'trips',namespace:'trips'}));
      builder.onLoad({filter:/.*/,namespace:'trips'},()=>({resolveDir:app,loader:'js',
        contents:"export const trips={list:async()=>({ok:false,code:'UNAVAILABLE'})}"}));
      builder.onResolve({filter:/trips\/local-drafts$/},()=>({path:'drafts',namespace:'drafts'}));
      builder.onLoad({filter:/.*/,namespace:'drafts'},()=>({resolveDir:app,loader:'js',
        contents:"export function subscribeAccountInvalidation(){return ()=>{}}" }));
    }}]});
  const module={exports:{}};
  new Function('require','module','exports',result.outputFiles[0].text)(require,module,module.exports);
  return module.exports;
}

const home=await loadHome();

test('guest home has one clear entry point and no demo or workroom scaffolding',()=>{
  const html=home.renderHome(null);
  assert.match(html,/Travel with someone who knows the place/);
  assert.match(html,/action="\/en\/explore"/);
  assert.match(html,/Become a creator/);
  assert.match(html,/Sign in to plan/);
  assert.match(html,/href="\/en\/workroom\/plan">Plan with Studio/);
  assert.match(html,/k-home-guide-skeleton/);
  assert.doesNotMatch(html,/[Oo]pen explicit demo/);
  assert.doesNotMatch(html,/Demoo?|Task templates|All traveller tasks|All creator tasks|All merchant tasks/);
  assert.doesNotMatch(html,/k-quick-destinations/);
  assert.doesNotMatch(html,/Booking and payments are currently unavailable/);
});

test('signed-in home greets the account and exposes only role-appropriate workspaces',()=>{
  const actor={id:'11111111-1111-4111-8111-111111111111',email:'mei@example.test',displayName:'Mei Lin',roles:['traveller','creator'],merchantMemberships:[]};
  const creator=home.renderHome(actor);
  assert.match(creator,/Welcome back, Mei Lin\./);
  assert.match(creator,/Creator studio/);
  assert.match(creator,/href="\/en\/workroom\/plan">Plan with Studio/);
  assert.doesNotMatch(creator,/Merchant dashboard|Operations/);
  assert.doesNotMatch(creator,/[Oo]pen explicit demo|Task templates/);
  const traveller=home.renderHome({...actor,roles:['traveller']});
  assert.doesNotMatch(traveller,/Creator studio|Merchant dashboard|Workspaces/);
  assert.match(traveller,/Next up/);
});

test('account center shows identity, role links and no local-demo export',()=>{
  const actor={id:'11111111-1111-4111-8111-111111111111',email:'mei@example.test',displayName:'Mei Lin',roles:['traveller','ops'],merchantMemberships:[]};
  const html=home.renderAccount(actor);
  assert.match(html,/Mei Lin/);
  assert.match(html,/mei@example\.test/);
  assert.match(html,/Traveller/);
  assert.match(html,/Operations/);
  assert.match(html,/Sign out/);
  assert.doesNotMatch(html,/Local demo export|local demo/i);
  const guest=home.renderAccount(null);
  assert.match(guest,/Sign in/);
  assert.doesNotMatch(guest,/Local demo export|local demo/i);
});
