import {safeReturnPath} from './return-path.ts';
export type AuthIntent={locale:'en'|'zh-HK';flow:'sign-in'|'sign-up'|'recovery';next:string};
export type AuthEntry='sign-in'|'sign-up'|'forgot-password'|'reset-password';
export function parseAuthIntent(params:URLSearchParams,locale:string):AuthIntent{
 const language=locale==='zh-HK'||locale==='zh-hk'?'zh-HK':'en';
 const flow=params.get('flow');
 return{locale:language,flow:flow==='sign-up'||flow==='recovery'?flow:'sign-in',next:safeReturnPath(params.getAll('next').length===1?params.get('next'):null,locale)};
}
export function authPath(intent:AuthIntent,entry:AuthEntry,state:Record<string,string>={}):string{
 const params=new URLSearchParams({...state,next:safeReturnPath(intent.next,intent.locale)});
 return`/${intent.locale}/${entry}?${params}`;
}
export function authCallbackUrl(intent:AuthIntent,origin:string):string{
 const url=new URL('/callback',origin);
 url.search=new URLSearchParams({locale:intent.locale,flow:intent.flow,next:safeReturnPath(intent.next,intent.locale)}).toString();
 return url.href;
}

/** Next page queries can include arrays. Duplicate return paths are ambiguous. */
export type EntryQuery = {next?:string|string[];fromLocale?:string|string[];error?:string;sent?:string;notice?:string};
export function pageAuthIntent(query: EntryQuery, locale: string, flow: AuthIntent['flow']): AuthIntent {
 const fromLocale=typeof query.fromLocale==='string' && /^(ja|ko|th|zh-cn|zh-tw)$/.test(query.fromLocale) ? query.fromLocale : null;
 const next=typeof query.next==='string'?query.next:fromLocale?'/'+fromLocale+'/trips':'';
 return parseAuthIntent(new URLSearchParams({flow,next}),locale);
}
