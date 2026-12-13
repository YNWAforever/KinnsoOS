import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {backendTarget, type Environment} from '../contracts/capabilities.ts';
import {readSourceArchive, type Reading} from './archive.ts';
import {copyId,nativePath} from './copies.ts';
import {authoredLanguage, publicLanguage} from '../seo/public-language.ts';
import {readPublicRows} from '../seo/public-http.ts';
import type {PublicArticle, ArticleBlock} from '../seo/public-article.ts';

type BlockReader = (input: unknown) => ArticleBlock[];
const hex = /^[a-f0-9]{64}$/;
function text(v:unknown,n:number) {
  if (typeof v!=='string'||!v.trim()||v.length>n||/[\0\u202a-\u202e\u2066-\u2069]/u.test(v)) throw Error('copy_text');
  return v;
}
function stamp(value:unknown) {
  const date = text(value,32);
  if (!Number.isFinite(Date.parse(date)) || Date.parse(date)>Date.now()) throw Error('copy_date');
  return date;
}

// Validate the stored bytes before bounded decompression. Reapply HTML sanitization on every read.
export function decodeCopy(row: Reading, sourceId: number, record: unknown, parse: BlockReader): PublicArticle {
  const raw=record as Record<string,unknown>;
  const edition=authoredLanguage(row.locale)!;
  const [category,slug]=row.id.split('/');
  if (raw?.source_id!==sourceId || typeof raw.payload!=='string'||raw.payload.length>1048578||
      !/^\\x(?:[a-f0-9]{2})+$/.test(raw.payload)||typeof raw.digest!=='string'||!hex.test(raw.digest))throw Error('copy_record');
  const bytes=Buffer.from(raw.payload.slice(2),'hex');
  if (createHash('sha256').update(bytes).digest('hex')!==raw.digest) throw Error('copy_integrity');
  const json = gunzipSync(bytes, {maxOutputLength: 2_000_000});
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(json));
  if (data?.version!==1 || data.sourceId!==sourceId || data.url!==row.url ||
      data.url!=='https://www.kinnso.ai/'+edition+'/articles/'+category+'/'+slug ||
      data.title!==row.title || !Array.isArray(data.faqs) || data.faqs.length>50) throw Error('copy_edition');
  const title=text(data.title,450), description=text(data.description,500);
  const publishedAt=stamp(data.publishedAt);
  if(new Date(Date.parse(publishedAt)+28800000).toISOString().slice(0,10)!==row.date)throw Error('copy_publication');
  const blocks=parse(data.content);
  if(!blocks.length)throw Error('copy_empty');
  return {id:String(sourceId),locale:edition,category,slug,originalUrl:row.url,journeysTranslation:data.journeysTranslation===true,title,metadataTitle:title,description,
    summary:'',author:data.author===null ? null : text(data.author,256),publishedAt,
    updatedAt:data.updatedAt ? stamp(data.updatedAt) : null,coverImage:null,shareImage:null,blocks,
    faqs:data.faqs.map((faq:{question:unknown;answer:unknown})=>({
      question:text(faq.question,2000),answer:text(faq.answer,20000),
    }))};
}

export async function readCopy(category:string, slug:string, locale:string, env:Environment,
  transport:typeof fetch, parse:BlockReader):Promise<PublicArticle|null>{
  const language=publicLanguage(locale);
  const id=category+'/'+slug;
  const sourceId=copyId(locale,id);
  if(!language || !sourceId || env.KINNSO_NATIVE_ARTICLES_ENABLED!=='true')return null;
  const snapshot=await readSourceArchive(language,env);
  const article=snapshot.search(slug).find(r=>r.id===id);
  if(!article || !nativePath(article,env))return null;
  const target=backendTarget(env);
  const key=env.KINNSO_SUPABASE_SECRET_KEY||env.KINNSO_SUPABASE_SERVICE_ROLE_KEY;
  if (!target || !key || key===target.key || /\s/.test(key)) throw Error('copy_unavailable');
  const url=new URL('/rest/v1/editorial_copies',target.origin);
  const local=env.KINNSO_ENVIRONMENT==='local' && url.hostname==='127.0.0.1' && url.protocol==='http:';
  if (!local && (url.protocol!=='https:' || !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname)))throw Error('copy_target');
  const headers = new Headers({apikey:key});
  if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) {
    const [header,body,sig,extra]=key.split('.');
    if (!header||!body||!sig||extra!==undefined)throw Error('copy_key');
    const claims=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
    if (claims.role!=='service_role'||(!local&&claims.ref!==url.hostname.split('.')[0])) throw Error('copy_key');
    headers.set('Authorization','Bearer '+key);
  }
  url.search=new URLSearchParams({edition:'eq.'+authoredLanguage(locale),category:'eq.'+category,
    slug:'eq.'+slug,source_id:'eq.'+sourceId,active:'eq.true',select:'source_id,digest,payload',limit:'1'}).toString();
  const rows=await readPublicRows(url,key,(_input,init)=>transport(url,{...init,headers,credentials:'omit'}));
  if(!rows.length)return null;
  if(rows.length!==1)throw Error('copy_record');
  return decodeCopy(article,sourceId,rows[0],parse);
}
