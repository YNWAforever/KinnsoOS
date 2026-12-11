import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import ts from 'typescript';
import {parseSupportCommand} from '../lib/notifications/support-command.ts';

const edition='11111111-1111-4111-8111-111111111111';
const requestId='22222222-2222-4222-8222-222222222222';
const textOf=node=>[node.props?.children??[]].flat(Infinity).join('');

test('a district connector context carries only the edition and a reviewed category',()=>{
  const command={type:'create',id:requestId,subject:'地區一日遊連接',message:'連接位置被封閉',context:{type:'district',id:edition,category:'closure'}};
  const parsed=parseSupportCommand(command);
  assert.deepEqual(parsed.context,{type:'district',id:edition,category:'closure'});
  assert.equal(parsed.context.category,'closure');
  for(const broken of [
    {...command,context:{type:'district',id:edition,category:'other'}},
    {...command,context:{type:'district',id:edition}},
    {...command,context:{type:'district',id:'not-a-uuid',category:'access'}},
    {...command,context:{type:'district',id:edition,category:'access',from:edition}},
    {...command,context:{type:'district',id:edition,stopId:edition,category:'access'}},
  ]) assert.throws(()=>parseSupportCommand(broken),/INVALID/);
  assert.throws(()=>parseSupportCommand({...command,replacementId:edition}),/INVALID/);
});

test('replacing a connector edition is still a resolved-review-only field',()=>{
  const replacement='33333333-3333-4333-8333-333333333333';
  assert.doesNotThrow(()=>parseSupportCommand({type:'review',id:requestId,expectedRevision:2,status:'resolved',reason:'publisher fixed the connector',replacementId:replacement}));
  for(const status of ['in_progress','waiting_customer'])
    assert.throws(()=>parseSupportCommand({type:'review',id:requestId,expectedRevision:2,status,replacementId:replacement}),/INVALID/);
});

async function walkProblemHarness() {
  const source=await readFile(new URL('../lib/walks/WalkProblem.tsx',import.meta.url),'utf8');
  const {outputText:code}=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.React,jsxFactory:'jsx',module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const calls=[];
  let states=[],refs=[],stateIndex=0,refIndex=0;
  const React={
    createElement:(type,props,...children)=>({type,props:{...(props??{}),...(children.length?{children}:{})}}),
    useState:value=>{const index=stateIndex++;if(!(index in states))states[index]=value;return [states[index],next=>{states[index]=typeof next==='function'?next(states[index]):next;}]},
    useRef:value=>{const index=refIndex++;if(!(index in refs))refs[index]={current:value};return refs[index]},
    useEffect:()=>{},
  };
  const module={exports:{}};
  const context=createContext({module,exports:module.exports,require:name=>{
    if(name==='react')return React;
    throw Error('Unexpected dependency '+name);
  },jsx:React.createElement,navigator:{onLine:true},fetch:async(url,init)=>{
    calls.push({url,init,body:JSON.parse(init.body)});
    return {ok:true,json:async()=>({ok:true,data:{id:requestId}})};
  },crypto:globalThis.crypto,AbortSignal});
  runInContext(code,context);
  return {component:module.exports.WalkProblem,calls,render(props){stateIndex=0;refIndex=0;return module.exports.WalkProblem(props);}};
}

function find(node,predicate) {
  if(!node||typeof node!=='object')return null;
  if(predicate(node))return node;
  for(const child of [node.props?.children??[]].flat(Infinity)) {
    const hit=find(child,predicate); if(hit)return hit;
  }
  return null;
}

test('the public day form submits a district context, not a walk stop context',async()=>{
  const h=await walkProblemHarness();
  let tree=h.render({district:{editionId:edition,label:'M+ 博物館 → 台北 101'}});
  assert.match(textOf(find(tree,node=>node.type==='summary')),/連接問題/);
  const textarea=find(tree,node=>node.type==='textarea');
  textarea.props.onChange({target:{value:'連接通道封閉'}});
  tree=h.render({district:{editionId:edition,label:'M+ 博物館 → 台北 101'}});
  find(tree,node=>node.type==='form').props.onSubmit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].url,'/api/support');
  const command=h.calls[0].body.command;
  assert.deepEqual(command.context,{type:'district',id:edition,category:'directions'});
  assert.match(command.subject,/地區一日遊連接/);
});

test('the existing walk stop form still submits its publication-scoped context',async()=>{
  const h=await walkProblemHarness();
  let tree=h.render({publicationId:edition,stopId:'44444444-4444-4444-8444-444444444444',stopName:'藝術公園'});
  find(tree,node=>node.type==='textarea').props.onChange({target:{value:'指示牌缺失'}});
  tree=h.render({publicationId:edition,stopId:'44444444-4444-4444-8444-444444444444',stopName:'藝術公園'});
  find(tree,node=>node.type==='form').props.onSubmit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  const command=h.calls[0].body.command;
  assert.equal(command.context.type,'walk');
  assert.equal(command.context.id,edition);
  assert.equal(command.context.stopId,'44444444-4444-4444-8444-444444444444');
  assert.match(command.subject,/步行路線/);
});
