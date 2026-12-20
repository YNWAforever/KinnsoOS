import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {createContext as createVmContext, runInContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {referencesFor} from '../lib/agent-connect/references.ts';
import {exampleDraft, previewDraft, parseImport, proposalPreview} from '../app/[locale]/connect-ai/preview.ts';

let proposalReviewSourcePromise;
function proposalReviewSource() {
  proposalReviewSourcePromise ??= build({
    entryPoints:[fileURLToPath(new URL('../app/[locale]/connect-ai/ProposalReview.tsx', import.meta.url))],
    bundle:true, platform:'node', format:'cjs', write:false, logLevel:'silent',
    external:['react','react/jsx-runtime','next/navigation','../../../lib/agent-connect/proposal-handoff'],
    plugins:[
      {name:'styles',setup(builder) {
        builder.onResolve({filter:/\.module\.css$/},args=>({path:args.path,namespace:'style'}));
        builder.onLoad({filter:/.*/,namespace:'style'},()=>({contents:'export default new Proxy({}, {get:(_, key)=>String(key)});'}));
      }},
      {name:'icon',setup(builder) {
        builder.onResolve({filter:/travel[\\/]ui$/},()=>({path:'ui',namespace:'icon'}));
        builder.onLoad({filter:/.*/,namespace:'icon'},()=>({contents:'export function Icon(){return null}'}));
      }},
    ],
  }).then(result=>result.outputFiles[0].text);
  return proposalReviewSourcePromise;
}

function reviewHarness(source, props, fetchImpl) {
  const fragment=Symbol.for('react.fragment');
  const contexts=new Map();
  let currentContext=null;
  let pendingEffects=[];
  let changed=false;
  let tree=null;
  let nextId=0;
  const writes={url:0,history:0,push:0,replace:0,storage:0};
  const staged=[];
  const href='https://kinnso.test/en/connect-ai';
  const storage={getItem(){return null;},setItem(){writes.storage++;},removeItem(){writes.storage++;}};
  const history={state:null,pushState(){writes.history++;},replaceState(){writes.history++;}};
  const location={
    get href(){return href;},
    set href(value){writes.url++;void value;},
    pathname:'/en/connect-ai',
    search:'',
  };
  const document={
    get cookie(){return '';},
    set cookie(value){writes.storage++;void value;},
  };
  const window={location,history,localStorage:storage,sessionStorage:storage,indexedDB:{open(){writes.storage++;}}};
  function invoke(node,path) {
    if(Array.isArray(node)) return node.map((child,index)=>invoke(child,path+'['+index+']'));
    if(!node||typeof node!=='object') return node;
    if(!node.element) return node;
    const {type,props:elementProps,key}=node;
    if(type===fragment) return invoke(elementProps.children,path+'.fragment');
    if(typeof type==='function') {
      const childPath=path+'/'+type.name+':'+String(key??'');
      let context=contexts.get(childPath);
      if(!context||context.type!==type) {
        if(context) cleanup(context);
        context={type,path:childPath,hooks:[],cursor:0,rendered:false};
        contexts.set(childPath,context);
      }
      context.rendered=true;
      context.cursor=0;
      const previous=currentContext;
      currentContext=context;
      let result;
      try { result=type(elementProps); }
      finally { currentContext=previous; }
      return invoke(result,childPath);
    }
    const children=invoke(elementProps.children,path);
    return {...node,props:{...elementProps,children}};
  }
  function depsChanged(old,deps) {
    return !old||!old.deps||!deps||old.deps.length!==deps.length||
      deps.some((value,index)=>!Object.is(value,old.deps[index]));
  }
  function effect(work,deps) {
    const index=currentContext.cursor++;
    const old=currentContext.hooks[index];
    if(old&&old.kind!=='effect') throw Error('hook order changed');
    if(depsChanged(old,deps)) {
      const slot={kind:'effect',deps,work,cleanup:old?.cleanup};
      currentContext.hooks[index]=slot;
      pendingEffects.push(slot);
    } else old.work=work;
  }
  const react={
    useState(initial) {
      const index=currentContext.cursor++;
      let slot=currentContext.hooks[index];
      if(!slot) {
        slot={kind:'state',value:typeof initial==='function'?initial():initial};
        currentContext.hooks[index]=slot;
      }
      if(slot.kind!=='state') throw Error('hook order changed');
      return [slot.value,update=>{
        const next=typeof update==='function'?update(slot.value):update;
        if(!Object.is(next,slot.value)) {slot.value=next;changed=true;}
      }];
    },
    useRef(initial) {
      const index=currentContext.cursor++;
      let slot=currentContext.hooks[index];
      if(!slot) {
        slot={kind:'ref',value:{current:initial}};
        currentContext.hooks[index]=slot;
      }
      if(slot.kind!=='ref') throw Error('hook order changed');
      return slot.value;
    },
    useId() {
      const index=currentContext.cursor++;
      let slot=currentContext.hooks[index];
      if(!slot) {
        slot={kind:'id',value:':review-'+(nextId++)+':'};
        currentContext.hooks[index]=slot;
      }
      if(slot.kind!=='id') throw Error('hook order changed');
      return slot.value;
    },
    useCallback(fn) { return fn; },
    useEffect:effect,
    useLayoutEffect:effect,
  };
  const jsx=(type,elementProps,key)=>({element:true,type,props:elementProps??{},key});
  const runtime={Fragment:fragment,jsx,jsxs:jsx};
  function cleanup(context) {
    for(const slot of context.hooks) if(slot?.kind==='effect') slot.cleanup?.();
  }
  const rootProps=props;
  function render() {
    for(let pass=0;pass<20;pass++) {
      changed=false;
      pendingEffects=[];
      for(const context of contexts.values()) context.rendered=false;
      tree=invoke({element:true,type:module.exports.ProposalReview,props:rootProps},{},'root');
      for(const slot of pendingEffects) {
        const cleanup=slot.cleanup;
        slot.cleanup=undefined;
        cleanup?.();
        const result=slot.work();
        if(typeof result==='function') slot.cleanup=result;
      }
      for(const [path,context] of contexts) {
        if(!context.rendered) {cleanup(context);contexts.delete(path);}
      }
      if(!changed) return;
    }
    throw Error('render did not settle');
  }
  function elements(node,result,seen) {
    if(Array.isArray(node)) {
      if(seen.has(node)) throw Error('cyclic test element array');
      seen.add(node);
      for(const child of node) elements(child,result,seen);
      seen.delete(node);
      return result;
    }
    if(!node||typeof node!=='object') return result;
    if(!node.element) return result;
    if(seen.has(node)) throw Error('cyclic test element '+String(node.type));
    seen.add(node);
    result.push(node);
    elements(node.props.children,result,seen);
    seen.delete(node);
    return result;
  }
  function collectElements(node=tree) {
    return elements(node,[],new WeakSet());
  }
  function text(node,seen,path) {
    if(node===null||node===undefined||typeof node==='boolean') return '';
    if(typeof node==='string'||typeof node==='number') return String(node);
    if(Array.isArray(node)) {
      if(seen.has(node)) throw Error('cyclic text array at '+path);
      seen.add(node);
      const value=node.map((child,index)=>text(child,seen,path+'['+index+']')).join('');
      seen.delete(node);
      return value;
    }
    if(!node.element) return '';
    if(seen.has(node)) throw Error('cyclic text element '+String(node.type)+' at '+path);
    seen.add(node);
    const value=text(node.props.children,seen,path+'>'+String(node.type));
    seen.delete(node);
    return value;
  }
  function renderedText(node=tree) {
    return text(node,new WeakSet(),'root');
  }
  const module={exports:{}};
  const context=createVmContext({
    module,exports:module.exports,
    require(name) {
      if(name==='react') return react;
      if(name==='react/jsx-runtime') return runtime;
      if(name==='next/navigation') return {useRouter:()=>({
        push(href){
          const target=new URL(href,'https://kinnso.test');
          writes.push++;location.pathname=target.pathname;location.search=target.search;
        },
        replace(href){
          const target=new URL(href,'https://kinnso.test');
          writes.replace++;location.pathname=target.pathname;location.search=target.search;
        },
      })};
      if(name==='../../../lib/agent-connect/proposal-handoff') return {
        proposalPlanHref:locale=>'/'+locale+'/workroom/plan',
        stageProposalHandoff(review,scope){staged.push({review,scope});},
      };
      throw Error('Unexpected bundle dependency '+name);
    },
    console,URL,URLSearchParams,AbortController,AbortSignal,TextEncoder,
    crypto,setTimeout,clearTimeout,setImmediate,
    fetch:fetchImpl,window,location,history,document,
    localStorage:storage,sessionStorage:storage,indexedDB:window.indexedDB,
  });
  runInContext(source,context);
  const component=module.exports.ProposalReview;
  assert.equal(typeof component,'function','ProposalReview must export a component');
  const api={
    render,
    setProps(next) { Object.assign(rootProps,next); render(); },
    unmount() { for(const context of contexts.values()) cleanup(context); contexts.clear(); },
    elements:()=>collectElements(),
    byType:type=>collectElements().find(element=>element.type===type),
    allByType:type=>collectElements().filter(element=>element.type===type),
    byTestId:id=>{
      const matches=collectElements().filter(element=>element.props['data-testid']===id);
      assert.equal(matches.length,1,'expected one element with data-testid '+id);
      return matches[0];
    },
    hasTestId:id=>collectElements().some(element=>element.props['data-testid']===id),
    textOf:node=>renderedText(node),
    text:()=>renderedText(),
    writes,
    location,
    staged,
  };
  render();
  return api;
}

async function reviewView(props, fetchImpl) {
  const source=await proposalReviewSource();
  return reviewHarness(source,props,fetchImpl);
}

function fakeFetch(handler) {
  const requests=[];
  const options=[];
  const fetchImpl=async (url,init={})=>{
    const target=String(url);
    requests.push(target);
    options.push(init);
    if(init.signal?.aborted) {
      const error=Error('Aborted');
      error.name='AbortError';
      throw error;
    }
    const response=await handler(target,init,requests.length-1);
    return response;
  };
  return {fetch:fetchImpl,requests,options};
}

const response=json=>({ok:true,status:200,json:async()=>json});
const plain=value=>JSON.parse(JSON.stringify(value));
const activePlace=(id,title,city='Taipei',country='Taiwan',cityId='taipei')=>({
  id,slug:'place-'+id,title,originalName:title,language:'en',cityId,city,countryCode:'TW',
  country,region:'asia',category:'landmark',timezone:'Asia/Taipei',lat:25,lng:121,
  destinationId:'33333333-3333-4333-8333-333333333333',
  url:'/en/places/place-'+id,sourceUrl:'https://www.wikidata.org/wiki/Q1',
});

for (const locale of ['en', 'zh-HK']) {
  test(locale + ' sample corresponds to a real public place and shows the full reviewed version', () => {
    const draft = parseImport(JSON.stringify(exampleDraft(locale)));
    const place = referencesFor(locale.toLowerCase()).places.find(p => p.title === draft.stops[0].name);
    assert.equal(draft.stops[0].sourceUrl, place.sourceUrl);
    const {text, templateId} = previewDraft(draft, locale);
    assert.equal(templateId, 'T1');
    assert.ok(text.includes(locale === 'en' ? 'Unverified' : '未經核實'));
    for (const field of [draft.title, draft.city, draft.summary, ...Object.values(draft.stops[0])])
      assert.ok(text.includes(field));
    assert.equal(previewDraft({...draft,kind:'guide'}, locale).templateId, 'C1');
  });
}

for (const locale of ['en', 'zh-HK']) {
  test(locale + ' structured preview separates the proposal fields and stop cards', () => {
    const draft = parseImport(JSON.stringify(exampleDraft(locale)));
    const preview = proposalPreview(draft, locale);
    assert.equal(preview.templateId, 'T1');
    assert.equal(preview.kind, 'trip');
    assert.equal(preview.kindLabel, locale === 'en' ? 'Trip' : '行程');
    assert.equal(preview.title, draft.title);
    assert.equal(preview.city, draft.city);
    assert.equal(preview.summary, draft.summary);
    assert.deepEqual(preview.stops, draft.stops.map((stop, index) => ({index, number: index + 1, ...stop})));
    assert.deepEqual(preview.review, {draft, associations: [], revision: 1});
    const guide = proposalPreview({...draft, kind: 'guide'}, locale);
    assert.equal(guide.templateId, 'C1');
    assert.equal(guide.kind, 'guide');
    assert.equal(guide.kindLabel, locale === 'en' ? 'Guide' : '攻略');
    assert.equal(guide.review.draft.kind, 'guide');
  });
}

for (const locale of ['en', 'zh-HK']) {
  test(locale + ' structured review renders untrusted fields as isolated text and safe reference links', async () => {
    const sample = exampleDraft(locale);
    const draft = parseImport(JSON.stringify({
      ...sample,
      title:'<b>Plan</b> **not markdown**',
      summary:'<script>window.bad = true</script> [not a link](https://example.org)',
      stops:[{
        name:'A *stop* named Same',
        note:'<img src=x onerror=alert(1)> keeps `literal` text',
        sourceUrl:sample.stops[0].sourceUrl,
      }],
    }));
    const view = await reviewView({
      locale, preview:proposalPreview(draft, locale), onContinueTrip() {},
    }, async () => { throw Error('Opening a proposal must not fetch'); });
    const rendered = view.text();
    assert.ok(rendered.includes(draft.title));
    assert.ok(rendered.includes(draft.city));
    assert.ok(rendered.includes(draft.summary));
    assert.ok(rendered.includes(draft.stops[0].name));
    assert.ok(rendered.includes(draft.stops[0].note));
    assert.equal(view.allByType('pre').length, 0);
    assert.equal(view.allByType('img').length, 0);
    assert.equal(view.allByType('script').length, 0);
    assert.ok(!rendered.includes(previewDraft(draft, locale).text));
    const isolated = view.allByType('bdi').map(element => view.textOf(element));
    for (const value of [draft.title, draft.city, draft.summary, draft.stops[0].name, draft.stops[0].note])
      assert.ok(isolated.includes(value));
    const stopCard = view.byTestId('proposal-stop');
    assert.ok(view.textOf(stopCard).includes(draft.stops[0].name));
    assert.ok(view.textOf(stopCard).includes(draft.stops[0].note));
    const links = view.allByType('a').filter(link => link.props.href === draft.stops[0].sourceUrl);
    assert.equal(links.length, 1);
    assert.equal(links[0].props.target, '_blank');
    assert.equal(links[0].props.rel, 'noopener noreferrer');
    assert.ok(view.textOf(links[0]).includes(locale === 'en' ? 'Unverified assistant reference' : '未經核實的助手參考'));
    view.unmount();
  });
}

for (const locale of ['en', 'zh-HK']) {
  test(locale + ' Place lookup waits for explicit search, fails closed, and continues without writing', async () => {
    const sample = exampleDraft(locale);
    const draft = parseImport(JSON.stringify({
      ...sample,
      summary:'SUMMARY_SENTINEL',
      stops:[{name:'Raohe Night Market', note:'PRIVATE_NOTE_SENTINEL'}],
    }));
    const fake = fakeFetch(async () => ({ok:false, status:503, json:async () => ({status:'unavailable'})}));
    let produced = null;
    const view = await reviewView({
      locale, preview:proposalPreview(draft, locale),
      onContinueTrip(value) { produced = value; },
    }, fake.fetch);
    assert.equal(fake.requests.length, 0);
    await view.byTestId('place-use-stop-0').props.onClick();
    view.render();
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0].includes('/api/places?'), true);
    assert.equal(fake.requests[0].includes('note'), false);
    assert.equal(fake.requests[0].includes('PRIVATE_NOTE_SENTINEL'), false);
    assert.equal(fake.requests[0].includes('SUMMARY_SENTINEL'), false);
    const first = new URL(fake.requests[0], 'https://kinnso.test');
    assert.equal(first.pathname, '/api/places');
    assert.equal(first.searchParams.get('locale'), locale);
    assert.equal(first.searchParams.get('q'), 'Raohe Night Market');
    assert.equal(fake.options[0].method ?? 'GET', 'GET');
    assert.equal(view.hasTestId('place-linked-0'), false);
    assert.ok(view.text().includes(locale === 'en' ? 'Places unavailable' : '暫無法載入地點'));
    assert.equal(view.byTestId('place-retry-0').props.type, 'button');
    await view.byTestId('place-retry-0').props.onClick();
    view.render();
    assert.equal(fake.requests.length, 2);
    assert.equal(new URL(fake.requests[1], 'https://kinnso.test').searchParams.get('q'), 'Raohe Night Market');

    view.byTestId('place-search-0').props.onChange({target:{value:'typed place'}});
    view.render();
    assert.equal(fake.requests.length, 2);
    await view.byTestId('place-search-form-0').props.onSubmit({preventDefault() {}});
    view.render();
    assert.equal(fake.requests.length, 3);
    assert.equal(new URL(fake.requests[2], 'https://kinnso.test').searchParams.get('q'), 'typed place');
    assert.equal(view.hasTestId('place-linked-0'), false);

    view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
    view.render();
    assert.equal(view.byTestId('agent-handoff').props['aria-disabled'], false);
    await view.byTestId('agent-handoff').props.onClick();
    view.render();
    assert.equal(fake.requests.length, 3);
    assert.equal(produced.associations.length, 0);
    assert.deepEqual(plain(produced.draft), draft);
    assert.equal(view.writes.url, 0);
    assert.equal(view.writes.storage, 0);
    assert.equal(view.location.pathname, '/' + locale + '/workroom/plan');
    assert.equal(view.location.search, '');
    assert.equal(view.writes.replace, 1);
    assert.equal(view.writes.push, 0);
    view.unmount();
  });
}

test('exact active confirmation links duplicate stop names independently and digest changes clear confirmation', async () => {
  const draft = parseImport(JSON.stringify({
    version:1, kind:'trip', title:'Duplicate stops', city:'Taipei', summary:'Two separate notes',
    stops:[{name:'Same', note:'First note'}, {name:'Same', note:'Second note'}],
  }));
  const firstId = '11111111-1111-4111-8111-111111111111';
  const secondId = '22222222-2222-4222-8222-222222222222';
  const firstPlace = activePlace(firstId, 'First Place');
  const secondPlace = activePlace(secondId, 'Second Place', 'Kaohsiung', 'Taiwan', 'kaohsiung');
  const confirmations = new Map();
  const fake = fakeFetch(async target => {
    const url = new URL(target, 'https://kinnso.test');
    assert.equal(url.pathname, '/api/places');
    if (url.searchParams.has('q')) {
      return response({status:'ready', items:[firstPlace, secondPlace], page:1, total:2, hasMore:false});
    }
    const id = url.searchParams.get('id');
    const count = (confirmations.get(id) ?? 0) + 1;
    confirmations.set(id, count);
    if (id === firstId && count === 1)
      return {ok:false, status:503, json:async () => ({status:'unavailable'})};
    if (id === firstId && count === 2)
      return response({status:'ready', items:[secondPlace], page:1, total:1, hasMore:false});
    const place = id === firstId ? firstPlace : id === secondId ? secondPlace : null;
    return place
      ? response({status:'ready', items:[place], page:1, total:1, hasMore:false})
      : response({status: 'invalid'});
  });
  const produced = [];
  const view = await reviewView({
    locale:'en', preview:proposalPreview(draft, 'en'),
    onContinueTrip(value) { produced.push(value); },
  }, fake.fetch);
  assert.equal(fake.requests.length, 0);

  await view.byTestId('place-use-stop-0').props.onClick();
  view.render();
  assert.equal(view.hasTestId('place-linked-0'), false);
  await view.byTestId('place-candidate-' + firstId).props.onClick();
  view.render();
  assert.equal(view.hasTestId('place-linked-0'), false);
  assert.ok(view.text().includes('No change was made'));
  await view.byTestId('place-candidate-' + firstId).props.onClick();
  view.render();
  assert.equal(view.hasTestId('place-linked-0'), false);
  await view.byTestId('place-candidate-' + firstId).props.onClick();
  view.render();
  assert.equal(view.hasTestId('place-linked-0'), true);

  await view.byTestId('place-use-stop-1').props.onClick();
  view.render();
  await view.byTestId('place-candidate-' + secondId).props.onClick();
  view.render();
  assert.equal(view.hasTestId('place-linked-1'), true);
  assert.ok(fake.requests.every(request => !request.includes('First note') && !request.includes('Second note')));

  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  assert.equal(view.byTestId('agent-handoff').props['aria-disabled'], false);
  await view.byTestId('agent-handoff').props.onClick();
  view.render();
  let review = produced.at(-1);
  assert.deepEqual(plain(review.associations), [
    {stopIndex:0, placeId:firstId, title:'First Place', city:'Taipei', country:'Taiwan', cityId:'taipei', timezone:'Asia/Taipei',
      destinationId:'33333333-3333-4333-8333-333333333333'},
    {stopIndex:1, placeId:secondId, title:'Second Place', city:'Kaohsiung', country:'Taiwan', cityId:'kaohsiung', timezone:'Asia/Taipei',
      destinationId:'33333333-3333-4333-8333-333333333333'},
  ]);
  assert.deepEqual(plain(review.draft.stops.map(stop => stop.note)), ['First note', 'Second note']);
  assert.equal(view.writes.url, 0);
  assert.equal(view.writes.storage, 0);
  assert.equal(view.location.pathname, '/en/workroom/plan');

  view.byTestId('place-remove-0').props.onClick();
  view.render();
  assert.equal(view.byTestId('agent-confirm').props.checked, false);
  assert.equal(view.byTestId('agent-handoff').props['aria-disabled'], true);
  assert.equal(view.hasTestId('place-linked-0'), false);
  assert.equal(view.hasTestId('place-linked-1'), true);
  assert.ok(view.text().includes('First note'));
  assert.ok(view.text().includes('Second note'));

  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  await view.byTestId('agent-handoff').props.onClick();
  view.render();
  review = produced.at(-1);
  assert.deepEqual(plain(review.associations), [
    {stopIndex:1, placeId:secondId, title:'Second Place', city:'Kaohsiung', country:'Taiwan', cityId:'kaohsiung', timezone:'Asia/Taipei',
      destinationId:'33333333-3333-4333-8333-333333333333'},
  ]);
  assert.deepEqual(plain(review.draft.stops.map(stop => stop.note)), ['First note', 'Second note']);

  await view.byTestId('place-use-stop-0').props.onClick();
  view.render();
  await view.byTestId('place-candidate-' + firstId).props.onClick();
  view.render();
  assert.equal(view.hasTestId('place-linked-0'), true);
  assert.equal(view.byTestId('agent-confirm').props.checked, false);
  assert.equal(view.byTestId('agent-handoff').props['aria-disabled'], true);

  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  view.setProps({preview:proposalPreview({...draft, title:'Changed proposal'}, 'en')});
  assert.equal(view.byTestId('agent-confirm').props.checked, false);
  assert.equal(view.byTestId('agent-handoff').props['aria-disabled'], true);
  assert.equal(view.hasTestId('place-linked-0'), false);
  assert.equal(view.hasTestId('place-linked-1'), false);
  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  await view.byTestId('agent-handoff').props.onClick();
  view.render();
  review = produced.at(-1);
  assert.equal(review.draft.title, 'Changed proposal');
  assert.deepEqual(plain(review.associations), []);
  assert.deepEqual(plain(review.draft.stops.map(stop => stop.note)), ['First note', 'Second note']);
  assert.equal(view.writes.url, 0);
  assert.equal(view.writes.storage, 0);
  assert.equal(view.location.pathname, '/en/workroom/plan');
  view.unmount();
});

test('a pending confirmation cannot attach after the proposal changes', async () => {
  const draft = parseImport(JSON.stringify({
    version:1, kind:'trip', title:'Original', city:'Taipei', summary:'Private summary',
    stops:[{name:'Same', note:'Keep this note'}],
  }));
  const id = '33333333-3333-4333-8333-333333333333';
  const place = activePlace(id, 'Confirmed Place');
  const pending = Promise.withResolvers();
  const fake = fakeFetch(async target => {
    const url = new URL(target, 'https://kinnso.test');
    if (url.searchParams.has('q'))
      return response({status:'ready', items:[place], page:1, total:1, hasMore:false});
    return pending.promise;
  });
  let review = null;
  const view = await reviewView({
    locale:'en', preview:proposalPreview(draft, 'en'),
    onContinueTrip(value) { review = value; },
  }, fake.fetch);
  await view.byTestId('place-use-stop-0').props.onClick();
  view.render();
  const confirming = view.byTestId('place-candidate-' + id).props.onClick();
  view.setProps({preview:proposalPreview({...draft, title:'Replacement'}, 'en')});
  pending.resolve(response({status:'ready', items:[place], page:1, total:1, hasMore:false}));
  await confirming;
  view.render();
  assert.equal(view.hasTestId('place-linked-0'), false);
  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  await view.byTestId('agent-handoff').props.onClick();
  view.render();
  assert.equal(review.draft.title, 'Replacement');
  assert.deepEqual(plain(review.associations), []);
  assert.equal(review.draft.stops[0].note, 'Keep this note');
  assert.equal(view.writes.url, 0);
  assert.equal(view.writes.storage, 0);
  assert.equal(view.location.pathname, '/en/workroom/plan');
  view.unmount();
});

test('a pending exact Place confirmation blocks trip continuation until it settles', async () => {
  const draft = parseImport(JSON.stringify({
    version:1, kind:'trip', title:'Pending trip', city:'Taipei', summary:'Trip summary',
    stops:[{name:'Same', note:'Trip note'}],
  }));
  const firstId = '11111111-1111-4111-8111-111111111111';
  const secondId = '22222222-2222-4222-8222-222222222222';
  const firstPlace = activePlace(firstId, 'First Place');
  const secondPlace = activePlace(secondId, 'Second Place');
  const pending = Promise.withResolvers();
  const fake = fakeFetch(async target => {
    const url = new URL(target, 'https://kinnso.test');
    if (url.searchParams.has('q'))
      return response({status:'ready', items:[firstPlace, secondPlace], page:1, total:2, hasMore:false});
    const id = url.searchParams.get('id');
    if (id === firstId)
      return response({status:'ready', items:[firstPlace], page:1, total:1, hasMore:false});
    if (id === secondId) return pending.promise;
    throw Error('unexpected Place request');
  });
  const produced = [];
  const view = await reviewView({
    locale:'en', preview:proposalPreview(draft, 'en'),
    onContinueTrip(value) { produced.push(value); },
  }, fake.fetch);
  await view.byTestId('place-use-stop-0').props.onClick();
  view.render();
  await view.byTestId('place-candidate-' + firstId).props.onClick();
  view.render();
  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  assert.equal(view.byTestId('agent-handoff').props['aria-disabled'], false);

  await view.byTestId('place-use-stop-0').props.onClick();
  view.render();
  const confirming = view.byTestId('place-candidate-' + secondId).props.onClick();
  view.render();
  assert.equal(view.byTestId('agent-handoff').props['aria-disabled'], true);
  assert.ok(view.text().includes('Wait for the Place confirmation'));
  let prevented = false;
  view.byTestId('agent-handoff').props.onClick({button:0, preventDefault(){prevented = true;}});
  view.render();
  assert.equal(prevented, true);
  assert.equal(view.staged.length, 0);
  assert.equal(produced.length, 0);

  pending.resolve(response({status:'ready', items:[secondPlace], page:1, total:1, hasMore:false}));
  await confirming;
  view.render();
  assert.equal(view.byTestId('agent-confirm').props.checked, false);
  assert.equal(view.byTestId('agent-handoff').props['aria-disabled'], true);
  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  await view.byTestId('agent-handoff').props.onClick();
  view.render();
  assert.equal(produced.at(-1).associations[0].placeId, secondId);
  assert.equal(view.location.search, '');
  assert.equal(view.writes.replace, 1);
  assert.equal(view.writes.push, 0);
  view.unmount();
});

test('a pending exact Place confirmation blocks guide creation until it settles', async () => {
  const draft = parseImport(JSON.stringify({
    version:1, kind:'guide', title:'Pending guide', city:'Taipei', summary:'Guide summary',
    stops:[{name:'Same', note:'Guide note'}],
  }));
  const actorId = '44444444-4444-4444-8444-444444444444';
  const firstId = '11111111-1111-4111-8111-111111111111';
  const secondId = '22222222-2222-4222-8222-222222222222';
  const firstPlace = activePlace(firstId, 'First Place');
  const secondPlace = activePlace(secondId, 'Second Place');
  const pending = Promise.withResolvers();
  const posts = [];
  const fake = fakeFetch(async (target, init = {}) => {
    const url = new URL(target, 'https://kinnso.test');
    if (url.pathname === '/api/creator/guide-proposals') {
      posts.push(JSON.parse(init.body));
      return response({ok:true, data:{id:JSON.parse(init.body).guideId}});
    }
    if (url.searchParams.has('q'))
      return response({status:'ready', items:[firstPlace, secondPlace], page:1, total:2, hasMore:false});
    const id = url.searchParams.get('id');
    if (id === firstId)
      return response({status:'ready', items:[firstPlace], page:1, total:1, hasMore:false});
    if (id === secondId) return pending.promise;
    throw Error('unexpected request');
  });
  const view = await reviewView({
    locale:'en', preview:proposalPreview(draft, 'en'), actorId,
  }, fake.fetch);
  await view.byTestId('place-use-stop-0').props.onClick();
  view.render();
  await view.byTestId('place-candidate-' + firstId).props.onClick();
  view.render();
  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  assert.equal(view.byTestId('agent-create-guide').props.disabled, false);

  await view.byTestId('place-use-stop-0').props.onClick();
  view.render();
  const confirming = view.byTestId('place-candidate-' + secondId).props.onClick();
  view.render();
  assert.equal(view.byTestId('agent-create-guide').props.disabled, true);
  await view.byTestId('agent-create-guide').props.onClick();
  assert.equal(posts.length, 0);

  pending.resolve(response({status:'ready', items:[secondPlace], page:1, total:1, hasMore:false}));
  await confirming;
  view.render();
  assert.equal(view.byTestId('agent-confirm').props.checked, false);
  assert.equal(view.byTestId('agent-create-guide').props.disabled, true);
  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  await view.byTestId('agent-create-guide').props.onClick();
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].associations, [{stopIndex:0, placeId:secondId}]);
  view.unmount();
});

test('the trip continuation is a real link whose plain click stages the handoff while modified clicks open it in a new tab', async () => {
  const draft = parseImport(JSON.stringify({
    version:1, kind:'trip', title:'PRIVATE_TITLE', city:'Taipei', summary:'PRIVATE_SUMMARY',
    stops:[{name:'PRIVATE_STOP', note:'PRIVATE_NOTE'}],
  }));
  const view = await reviewView({locale:'en', preview:proposalPreview(draft, 'en')});
  const handoffLink = view.byTestId('agent-handoff');
  assert.equal(handoffLink.type, 'a');
  assert.equal(handoffLink.props.href, '/en/workroom/plan');
  assert.equal(handoffLink.props.href.includes('PRIVATE_'), false);
  assert.equal(handoffLink.props['aria-disabled'], true);
  let prevented = false;
  handoffLink.props.onClick({button:0, preventDefault(){prevented=true;}});
  assert.equal(prevented, true);
  assert.equal(view.staged.length, 0);

  view.byTestId('agent-confirm').props.onChange({target:{checked:true}});
  view.render();
  prevented = false;
  view.byTestId('agent-handoff').props.onClick({
    button:0, metaKey:false, ctrlKey:true, shiftKey:false, altKey:false, defaultPrevented:false,
    preventDefault(){prevented=true;},
  });
  assert.equal(prevented, false, 'a modified click keeps the browser default for a new tab');
  assert.equal(view.staged.length, 0, 'a new tab must not consume the current tab handoff');
  assert.equal(view.writes.replace, 0);

  prevented = false;
  view.byTestId('agent-handoff').props.onClick({
    button:0, metaKey:false, ctrlKey:false, shiftKey:false, altKey:false, defaultPrevented:false,
    preventDefault(){prevented=true;},
  });
  assert.equal(prevented, true);
  assert.equal(view.staged.length, 1);
  assert.deepEqual(plain(view.staged[0].scope), {actorId:null, kind:'trip'});
  assert.equal(view.staged[0].review.draft.title, 'PRIVATE_TITLE');
  assert.equal(view.writes.replace, 1);
  assert.equal(view.writes.push, 0);
  assert.equal(view.location.pathname, '/en/workroom/plan');
  assert.equal(view.location.search, '');
  assert.equal(view.location.href.includes('PRIVATE_'), false);
  view.unmount();
});

test('both file and inbox reject untrusted changes and oversized Studio text without clipping', () => {
  const draft = exampleDraft('en');
  for (const invalid of [{...draft,command:'publish'}, {...draft, stops:[{...draft.stops[0],sourceUrl:'https://example.org/'}]}]) {
    assert.throws(() => parseImport(JSON.stringify(invalid)));
    assert.throws(() => previewDraft(invalid, 'en'));
  }
  assert.throws(() => parseImport(' '.repeat(65536) + JSON.stringify(draft)));
  const stops = Array(10).fill({name:'🌸'.repeat(120),note:'🌸'.repeat(360)});
  assert.throws(() => previewDraft({...draft, stops}, 'en'), /preview_too_long/);
});

test('an oversized receipt remains readable in full and cannot enter Studio', () => {
  const stops = Array.from({length:10}, (_, i) => ({name:'🌸'.repeat(120),note:'🌸'.repeat(350)+'End '+i}));
  const draft = {...exampleDraft('en'), stops};
  const receipt = previewDraft(draft, 'en', 'inbox');
  assert.ok(receipt.text.length > 8000 && receipt.text.endsWith('End 9'));
  assert.equal(receipt.tooLong, true);
  assert.throws(() => previewDraft({...draft, extra:true}, 'en', 'inbox'));
});

test('Connect AI owner checks distinguish lost identity from auth and actor outages', async t => {
  const bundle = await build({
    entryPoints:[fileURLToPath(new URL('../app/[locale]/connect-ai/session/route.ts', import.meta.url))],
    bundle:true, platform:'node', format:'esm', write:false, logLevel:'silent',
    plugins:[{name:'session-fixture',setup(b) {
      b.onResolve({filter:/\/(supabase|telemetry)\/server$/},()=>({path:'fixture',namespace:'fake'}));
      b.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:
        'export const serverClient=()=>globalThis.connectSessionClient; export function observeRequest(){}'}));
    }}],
  });
  const {GET} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  t.after(()=>{delete globalThis.connectSessionClient;});
  const id='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
  const request = new Request('https://kinnso.test/en/connect-ai/session',{headers:{'X-Kinnso-Intent-Actor':id}});
  const user={data:{user:{id,email:'ignored@example.test'}}};
  const facts={data:{id,roles:['creator','ops'],merchantMemberships:['ignored']}};
  const client=(auth=user, actor=facts)=>({auth:{getUser:()=>auth},rpc:name=>name==='kinnso_actor'?actor:null});
  for (const backend of [null,client({error:{status:503}}),client({error:{name:'AuthRetryableFetchError'}}),
    client(user,{error:{message:'internal diagnostic'}}),client(user,{data:null}),
    client(user,{data:{id:other,roles:[]}}),{auth:{getUser(){throw Error('network');}}}]) {
    globalThis.connectSessionClient=backend;
    const response=await GET(request);
    assert.equal(response.status,503);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    const body=await response.json();
    assert.equal(body.retryable,true);
    assert.equal(body.code,'UNAVAILABLE');
    assert.equal(body.data,undefined);
  }
  for (const backend of [client({data:{user:null}}),client({error:{name:'AuthSessionMissingError',status:400}}),
    client({error:{status:401}}),client({error:{code:'session_expired'}}),
    client(user,{error:{message:'unauthenticated'}}),client({data:{user:{id:other}}})]) {
    globalThis.connectSessionClient=backend;
    assert.equal((await GET(request)).status,401);
  }
  globalThis.connectSessionClient=client();
  assert.equal((await GET(new Request(request.url))).status,401);
  const response=await GET(request);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true,data:{id,roles:['creator']}});
});
