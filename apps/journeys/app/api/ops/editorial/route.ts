import {apiContext,backendFailure,boundedBody,failure,reply} from '../../../../lib/api/server';
import {uuid} from '../../../../lib/api/validation';
import {publicLanguages} from '../../../../lib/seo/public-language';
import {articleBlocks} from '../../../../lib/seo/public-article';
import {readSourceArchive} from '../../../../lib/editorial/archive';
import {copyId,nativePath} from '../../../../lib/editorial/copies';
import {readCopy} from '../../../../lib/editorial/copy.server';
import {importedDraft} from '../../../../lib/newsroom/body';
import {command,language,onHold,parseKey} from '../../../../lib/newsroom/validation';
import type {Brief,Detail,Edition,Key} from '../../../../lib/newsroom/contracts';

export const dynamic='force-dynamic';
const limit=24;

async function handle(request:Request,write:boolean) {
  if(process.env.KINNSO_NEWSROOM_ENABLED!=='true')return failure('NOT_FOUND',404);
  const ctx=await apiContext(request,'ops',write);
  if(ctx.response)return ctx.response;
  if(!Array.isArray(ctx.actor.roles)||!ctx.actor.roles.includes('ops'))return failure('FORBIDDEN',403);
  if(!uuid(request.headers.get('X-Kinnso-Intent-Actor')) || request.headers.get('X-Kinnso-Intent-Actor')!==ctx.actor.id)return failure('AUTH_REQUIRED',401);

  async function rpc<T>(action:string,input:object):Promise<T> {
    const {data,error}=await ctx.client!.rpc('newsroom_edit',{p_action:action,p_input:input});
    if(error){
      if(error.message==='article_not_found')throw failure('NOT_FOUND',404);
      throw backendFailure(error);
    }
    return data as T;
  }
  async function detail(key:Key,saved?:Edition) {
    let edition=saved??await rpc<Edition|null>('get',key);
    const id=key.category+'/'+key.slug;
    if(!edition&&copyId(key.locale,id)){
      const source=await readCopy(key.category,key.slug,key.locale,process.env,fetch,articleBlocks);
      if(source)edition={...key,revision:0,state:'published',live:true,updatedAt:source.updatedAt,
        imported:true,draft:importedDraft(source)};
    }
    if(!edition)return failure('NOT_FOUND',404);
    const [history,others,photo]=await Promise.all([
      rpc<Detail['history']>('history',key),
      rpc<string[]>('languages',key),
      edition.draft.photoId ? rpc<Detail['photo']>('photo',{id:edition.draft.photoId}):null,
    ]);
    const languages=publicLanguages.filter(l=>l!==key.locale&&!onHold({...key,locale:l},process.env)&&
      (others.includes(l)||copyId(l,id)));
    return reply({ok:true,data:{edition,history,languages,photo}});
  }
  const query=new URL(request.url).searchParams;
  if(write){
    if(query.size||request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return failure('INVALID',400);
    let op;
    try{
      const value=await boundedBody(request,720000);
      if(value && typeof value==='object' && 'action' in value && value.action==='list'){
        const fields=Object.entries(value);
        const args:Record<string,string>=Object.create(null);
        for(const [name,value] of fields){
          if(typeof value!=='string')return failure('INVALID',400);
          args[name]=value;
        }
        return list(args);
      }
      op=command(value);
    }catch{return failure('INVALID',400);}
    if ((op.action==='publish'||op.action==='withdraw') && process.env.KINNSO_EDITORIAL_RELEASES_ENABLED!=='true')
      return failure('UNAVAILABLE',503);
    const key=parseKey(op.input);
    if(onHold(key,process.env)&&op.action!=='withdraw')return failure('INVALID',400);
    const imported=!!copyId(key.locale,key.category+'/'+key.slug);
    if(imported&&['save','review','publish'].includes(op.action)){
      const source=await readCopy(key.category,key.slug,key.locale,process.env,fetch,articleBlocks);
      if(!source)return failure('NOT_FOUND',404);
    }
    const input=op.action==='save'?{...op.input,imported}:op.input;
    const saved=await rpc<Edition>(op.action,input);
    return detail(key,saved);
  }
  const params=Object.fromEntries(query);
  if(query.size!==Object.keys(params).length)return failure('INVALID',400);
  if(params.action==='get'&&query.size===4){
    const key=parseKey(params);
    if(onHold(key,process.env))return failure('NOT_FOUND',404);
    return detail(key);
  }
  return list(params);
  async function list(params:Record<string,string>) {
    if(params.action!=='list'||Object.keys(params).some(k=>!['action','locale','scope','q','offset'].includes(k)))return failure('INVALID',400);
    const {q='',scope='workspace',offset='0'}=params;
    const locale=language(params.locale);
    if(q.length>240||!(/^(0|[1-9]\d{0,7})$/).test(offset))return failure('INVALID',400);
    const start=Number(offset);
    if(scope==='workspace')return reply({ok:true,data:await rpc('list',{locale,q,offset:start,limit})});
    if(scope!=='library')return failure('INVALID',400);
    const snapshot=await readSourceArchive(locale);
    if(snapshot.source==='unavailable')return failure('UNAVAILABLE',503);
    const hits=snapshot.search(q).filter(r=>nativePath(r)&&!onHold(parseKey({locale,category:r.category,slug:r.id.split('/')[1]}),process.env));
    const items:Brief[]=hits.slice(start,start+limit).map(r=>({
      ...parseKey({locale,category:r.category,slug:r.id.split('/')[1]}),title:r.title,revision:0,
      state:'imported',live:true,updatedAt:null,
    }));
    return reply({ok:true,data:{items,total:hits.length}});
  }
}

async function response(request:Request,write:boolean) {
  const res=await handle(request,write).catch((error:unknown)=>{
    if(error instanceof Response)return error;
    if(error instanceof Error&&error.message==='INVALID')return failure('INVALID',400);
    return failure('UNAVAILABLE',503);
  });
  res.headers.set('X-Robots-Tag','noindex, nofollow');
  return res;
}
export function GET(request:Request){return response(request,false);}
export function POST(request:Request){return response(request,true);}
