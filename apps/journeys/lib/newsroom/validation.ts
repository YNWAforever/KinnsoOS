import {object,uuid} from '../api/validation.ts';
import {authoredLanguage,publicLanguage,type PublicLanguage} from '../seo/public-language.ts';
import {archiveHolds,heldArticle,isReferenceHeld} from '../agent-connect/references.ts';
import blocked from './blocked.json' with {type:'json'};
import type {Draft, Key} from './contracts.ts';

export const sections=['destinations','shopping','dining'] as const;
export function language(raw:unknown): PublicLanguage {
  if(typeof raw!=='string'||publicLanguage(raw)!==raw)throw Error('INVALID');
  return raw as PublicLanguage;
}

export function parseKey({category,slug,locale}:Record<string,unknown>):Key {
  if(typeof slug!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,115}$/.test(slug)||
      typeof category!=='string'||!sections.some(item=>category===item))throw Error('INVALID');
  return {category:category as Key['category'],slug,locale:language(locale)};
}

const suppressed=new Set<string>(blocked);
export function onHold(key:Key,env:Record<string,string|undefined>):boolean {
  const locale=authoredLanguage(key.locale);
  if(!locale||key.slug.toLowerCase().includes(heldArticle.slug)||suppressed.has(locale+'/'+key.slug.toLowerCase()))return true;
  try {
    return isReferenceHeld(archiveHolds(env.KINNSO_ARCHIVE_WITHDRAWALS),key.category+'/'+key.slug,locale);
  } catch {return true;}
}

function text(value:unknown,max:number,multiline=false) {
  if(typeof value!=='string'||value.length>max*2||Array.from(value).length>max||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value)||
    (!multiline&&/[\n\r<>]/.test(value)))throw Error('INVALID');
  return multiline?value.replace(/\r\n?/g,'\n'):value.trim();
}
export function parseDraft(value:unknown,complete=false):Draft {
  const v=object(value,['title','description','body','author','photoId','alt']);
  if(v.photoId!==null&&!uuid(v.photoId))throw Error('INVALID');
  const draft={title:text(v.title,310),description:text(v.description,500),author:text(v.author,256),
    body:text(v.body,150000,true),photoId:v.photoId,alt:text(v.alt,300)};
  if(complete&&(!draft.title||!draft.body.trim()||!draft.author||!draft.description||(draft.photoId&&!draft.alt)))throw Error('INVALID');
  return draft;
}

export function command(value:unknown) {
  const {action,revision,confirm,fromRevision,draft,...fields}=object(value,['action','category','slug','locale','revision','confirm','fromRevision','draft']);
  const key=parseKey(fields);
  if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<0)throw Error('INVALID');
  if(action==='save')return {action,input:{...key,revision,draft:parseDraft(draft)}};
  if(revision===0||draft!==undefined)throw Error('INVALID');
  if(action==='review')return {action,input:{...key,revision}};
  if(action==='restore'&&typeof fromRevision==='number'&&Number.isSafeInteger(fromRevision)&&fromRevision>0&&fromRevision<=revision)
    return {action,input:{...key,revision,fromRevision}};
  if((action==='publish'||action==='withdraw')&&confirm===true)return {action,input:{...key,revision,confirm}};
  throw Error('INVALID');
}
