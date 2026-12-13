import {locales,type DiscoveryEvent,type Source,type Surface} from './contracts.ts';

type Env = Record<string,string|undefined>;
type Bot = [RegExp, Source, 'ai_retrieval'|'ai_crawl'|'search_crawl'];
// These tokens describe claims, not authenticated identities. No UA is retained.
const bots:Bot[]=[
  [/^ChatGPT-User$/i,'chatgpt','ai_retrieval'],
  [/^Claude-User$/i,'claude','ai_retrieval'],
  [/^Perplexity-User$/i,'perplexity','ai_retrieval'],
  [/^(GPTBot|OAI-SearchBot)$/i,'openai','ai_crawl'],
  [/^(ClaudeBot|Claude-SearchBot|anthropic-ai)$/i,'anthropic','ai_crawl'],
  [/^PerplexityBot$/i,'perplexity','ai_crawl'],
  [/^meta-externalagent$/i,'meta','ai_crawl'],
  [/^meta-externalfetcher$/i,'meta','ai_retrieval'],
  [/^Googlebot(?:-Image|-Video|-News)?$/i,'google','search_crawl'],
  [/^bingbot$/i,'bing','search_crawl'],
  [/^DuckDuckBot$/i,'duckduckgo','search_crawl'],
  [/^YandexBot$/i,'yandex','search_crawl'],
  [/^Baiduspider$/i,'baidu','search_crawl'],
];
function claim(request:Request){
  const ua=request.headers.get('user-agent')??'';
  if(!ua||ua.length>1024)return;
  const tokens=ua.split(/[\s();,]+/).map(s=>s.split('/',1)[0]);
  return bots.find(([pattern])=>tokens.some(t=>pattern.test(t)));
}
export function toolSource(request:Request):Source {
  const bot=claim(request);
  return bot && bot[2]!=='search_crawl' ? bot[1] : 'unknown';
}
export function measurable(request:Request,env:Env){
  if(env.KINNSO_DISCOVERY_METRICS_ENABLED!=='true'||env.NODE_ENV!=='production'||
     env.VERCEL_ENV!=='production'||(env.VERCEL_TARGET_ENV&&env.VERCEL_TARGET_ENV!=='production')||
     env.KINNSO_ENVIRONMENT==='local'||env.KINNSO_SYNTHETIC_RUN==='true')return false;
  const h=request.headers;
  const u=new URL(request.url);
  if(!['GET','POST'].includes(request.method)||u.origin!=='https://kinnso-os.vercel.app'||
    (h.has('host')&&h.get('host')!==u.host)||(h.has('x-forwarded-host')&&h.get('x-forwarded-host')!==u.host))return false;
  if(h.get('dnt')==='1'||h.get('sec-gpc')==='1'||h.has('x-kinnso-synthetic')||
    ['x-kinnso-qa','x-kinnso-synthetic-run','x-vercel-screenshot','next-router-prefetch',
      'next-router-segment-prefetch','x-middleware-prefetch','rsc','next-router-state-tree'].some(key=>h.has(key))||
    ['purpose','sec-purpose','x-purpose'].some(key=>/prefetch|prerender/i.test(h.get(key)??''))||
    /text\/x-component/i.test(h.get('accept')??''))return false;
  return !/\b(?:HeadlessChrome|Lighthouse|Playwright|Google-InspectionTool|kinnso-acceptance|KinnsoOS-Discovery)\b/i.test(h.get('user-agent')??'');
}

const pages=new Map<string,Surface>([['','home'],['places','places'],['readings','readings'],
  ['explore','explore'],['connect-ai','connect']]);
export function crawlerEvent(request:Request):DiscoveryEvent|null {
  const u=new URL(request.url);
  if(request.method!=='GET'||u.search||u.hash||u.pathname.length>128)return null;
  const bot=claim(request);
  if(!bot)return null;
  // Flight requests can lose their identifying headers before the proxy
  // and layout. Require a positive document signal, not a wildcard alone.
  const accepts=(request.headers.get('accept')??'').toLowerCase().split(',').map(t=>t.split(';')[0].trim());
  const navigation=request.headers.get('sec-fetch-dest')==='document' && request.headers.get('sec-fetch-mode')==='navigate';
  const document=accepts.includes('text/html') || accepts.includes('application/xhtml+xml');
  const metadata=(u.pathname==='/robots.txt'&&accepts.includes('text/plain'))||
    (u.pathname==='/sitemap.xml'&&(accepts.includes('text/xml')||accepts.includes('application/xml')));
  if(!navigation&&!document&&!metadata)return null;
  const [,source,event]=bot;
  if(u.pathname==='/robots.txt'||u.pathname==='/sitemap.xml')
    return {event,source,surface:u.pathname==='/robots.txt'?'robots':'sitemap',content:'',outcome:'ok',locale:'none'};
  const [,lang,...parts]=u.pathname.split('/');
  const locale=locales.find(l=>l===lang);
  if(!locale||locale==='none')return null;
  const route=parts.join('/');
  let surface=pages.get(route),content='';
  const geo=/^places\/(cities\/)?(q[1-9]\d{0,10})$/.exec(route);
  if(geo){surface=geo[1]?'city':'place';content=geo[2];}
  if(!surface||(surface==='connect'&&locale!=='en'&&locale!=='zh-HK'))return null;
  return {event,source,surface,content,locale,outcome:'ok'};
}
