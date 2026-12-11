import {backendTarget, type Environment} from '../contracts/capabilities.ts';
import {marketToday, publicFieldDirections, type FieldDirections} from './field-directions.ts';
import type {Walk} from './plans.ts';
import {publicLanguage} from '../seo/public-language.ts';
import {walkRouteEnabled} from './preview.ts';

export const districts = {'west-kowloon':'zh-hk', xinyi:'zh-tw'} as const;
export type District = keyof typeof districts;
export type DistrictWalk = Walk & {article:string; publicationId:string; fieldDirections:FieldDirections; credit:NonNullable<Walk['credit']>};
export type DistrictDay = {id:string; market:District; title:string; locale:'zh-hk'|'zh-tw'; first:DistrictWalk; second:DistrictWalk;
  connection:{from:string;to:string;minutes:number;directions:string;arrival:string;access:string;checkedOn:string}};
export const districtHref = (d:DistrictDay) => `/${publicLanguage(d.locale)}/days/${d.market}/${d.id}`;
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const slug=/^[a-z0-9-]{1,120}$/;
const text=(v:unknown,max:number)=>typeof v==='string' && !!v.trim() && v.length<=max;

export function parseDistrictDay(value:unknown, market:string):DistrictDay|null {
  if(value===null)return null;
  const day=value as DistrictDay & {firstId:string;secondId:string};
  if(!day || !Object.hasOwn(districts,market) || day.market!==market || districts[day.market]!==day.locale || !uuid.test(day.id) || !text(day.title,180))throw Error('district_schema');
  for(const [walk,approval] of [[day.first,day.firstId],[day.second,day.secondId]] as const){
    if (!walk || typeof walk.id!=='string' || !slug.test(walk.id) || typeof walk.article!=='string' || !slug.test(walk.article) ||
        walk.publicationId!==approval || !uuid.test(approval) || walk.locale!==day.locale || !text(walk.title,500)) throw Error('district_schema');
    const credit=walk.credit;
    if (!credit || !uuid.test(credit.guideId) || !text(credit.name,200) || !Number.isInteger(credit.version) || credit.version<1) throw Error('district_schema');
    if (!Array.isArray(walk.stops) || walk.stops.length!==3 || walk.stops.some(stop=>!stop || !uuid.test(stop.walkStopId??'') ||
        !text(stop.id,160) || !text(stop.name,500) || typeof stop.detail!=='string' || stop.detail.length>4000)) throw Error('district_schema');
  }
  const c=day.connection;
  if(day.firstId===day.secondId || day.first.article===day.second.article || day.first.credit.guideId===day.second.credit.guideId) throw Error('district_schema');
  if(!c || c.from!==day.first.stops[2].walkStopId || c.to!==day.second.stops[0].walkStopId || !Number.isInteger(c.minutes) || c.minutes<1 || c.minutes>999 ||
      !text(c.directions,1000) || !text(c.arrival,240) || !text(c.access,500) || !/^\d{4}-\d\d-\d\d$/.test(c.checkedOn) || c.checkedOn>marketToday() ||
      new Date(c.checkedOn+'T00:00:00Z').toISOString().slice(0,10)!==c.checkedOn) throw Error('district_schema');
  // Only these fields cross the server component boundary or enter the offline document.
  const publicWalk=(w:DistrictWalk):DistrictWalk=>({id:w.id,locale:w.locale,article:w.article,publicationId:w.publicationId,title:w.title,
    credit:{name:w.credit.name,guideId:w.credit.guideId,version:w.credit.version},fieldDirections:publicFieldDirections(w.fieldDirections,w.stops),
    stops:w.stops.map(({id,walkStopId,name,detail})=>({id,walkStopId,name,detail}))});
  const {from,to,directions,arrival,access,minutes,checkedOn}=c;
  return {id:day.id,market:day.market,title:day.title,locale:day.locale,first:publicWalk(day.first),second:publicWalk(day.second),connection:{from,to,directions,arrival,access,minutes,checkedOn}};
}

export async function readDistrictDay(market:string,env:Environment,transport:typeof fetch=fetch){
  if(!Object.hasOwn(districts,market) || !walkRouteEnabled(env))return null;
  const target=backendTarget(env);
  if(!target)throw Error('district_unavailable');
  const response=await transport(new URL('/rest/v1/rpc/get_kinnso_district_day',target.origin),{method:'POST',headers:{apikey:target.key,'Content-Type':'application/json'},body:JSON.stringify({p_market:market}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('district_unavailable');
  const raw=await response.text();
  if(raw.length>96000)throw Error('district_schema');
  return parseDistrictDay(JSON.parse(raw),market);
}
