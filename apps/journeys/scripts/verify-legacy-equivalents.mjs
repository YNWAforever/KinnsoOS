import {createHash, randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir, rename, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {inventory} from './check-url-parity.mjs';

// Use the HTML parser bundled with the app's pinned sanitize-html dependency.
const require = createRequire(import.meta.url);
const {parseDocument, DomUtils} = createRequire(require.resolve('sanitize-html'))('htmlparser2');
export const sourceOrigin = 'https://remix-kinnso-web.vercel.app';
export const productionOrigin = 'https://kinnso-os.vercel.app';
const locales = ['en', 'zh-hk', 'ja', 'ko', 'th', 'zh-cn', 'zh-tw'];
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const sourceGuideId = new RegExp('"entityType"\\s*:\\s*"guide"\\s*,\\s*"entityId"\\s*:\\s*"(' + uuid + ')"', 'i');
const sourceGuideProp = new RegExp('"guideId"\\s*:\\s*"(' + uuid + ')"', 'ig');
const normalize = text => text.replace(/\s+/gu, ' ').trim();
const blockTags = new Set('h1 h2 h3 h4 h5 h6 p li dt dd blockquote label button a legend option summary th td figcaption'.split(' '));

// The public route/record roster is pinned independently of both route dispatchers.
// These identities were published by the original sitemap and its English detail documents.
const guides = {
  'guide-91675a00-7666-482a-9576-18a5f518b3fc': ['91675a00-7666-482a-9576-18a5f518b3fc','Three Ways to Read Hollywood Road: Temple, Design and Civic Heritage','kinnso-editorial'],
  'guide-c4380b8f-c23a-48e0-ac72-d0a7c652949b': ['c4380b8f-c23a-48e0-ac72-d0a7c652949b','From Civic Art to the Bay: Three Stops in Central Singapore','kinnso-editorial'],
  'guide-effab28c-caff-4fda-9456-b5813eecf6a6': ['effab28c-caff-4fda-9456-b5813eecf6a6','A Considerate Higashiyama Walk: Kiyomizu-dera to Yasaka Shrine','kinnso-editorial'],
  'pilot-central-mid-levels-demo': ['7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e','中環街市半山散步路線','pilot-centralmidlevels'],
  'pilot-dadaocheng-demo': ['9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a','大稻埕老街散步路線','pilot-dadaocheng'],
  'pilot-marina-bay-demo': ['b2c3d4e5-6f7a-4b8c-9d0e-1f2a3b4c5d6e','濱海灣散步路線','pilot-marinabay'],
  'pilot-west-kowloon-waterfront': ['3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f','西九海濱散步路線','pilot-zhhk'],
  'pilot-xinyi-taipei-101': ['4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f80','從捷運走到台北 101','pilot-zhtw'],
};
const destinations = {
  'central-mid-levels':'中環至半山（合成示範）（合成示範）', dadaocheng:'大稻埕（合成示範）（合成示範）',
  'hong-kong':'Hong Kong', kyoto:'Kyoto', 'marina-bay':'濱海灣（合成示範）（合成示範）', singapore:'Singapore',
  'west-kowloon':'西九文化區（合成示範路線）', xinyi:'台北信義（合成示範路線）',
};
const destinationsWithGuides = {
  'hong-kong':'guide-91675a00-7666-482a-9576-18a5f518b3fc',
  kyoto:'guide-effab28c-caff-4fda-9456-b5813eecf6a6',
  singapore:'guide-c4380b8f-c23a-48e0-ac72-d0a7c652949b',
};
const creators = [...new Set(Object.values(guides).map(([, , author]) => author))];
const merchantName = '合成示範商戶（西九）';
export const routes = [
  '', 'about','agent','articles','contact','creators','destinations','explore','for-creators','for-merchants','legal/creator-terms','merchants','sessions',
  ...Object.keys(guides).map(slug => 'g/' + slug), ...creators.map(handle => 'c/' + handle),
  ...Object.keys(destinations).map(slug => 'destinations/' + slug), 'm/pilot-demo-shop',
].sort();
function family(route) {
  if (!route) return 'home';
  if (route === 'legal/creator-terms') return 'terms';
  if (route.includes('/')) return {g:'guide', c:'creator', m:'merchant', destinations:'destination'}[route.split('/')[0]];
  return route;
}
function mappedRoute(route) {
  if (route === 'for-merchants') return 'for-business';
  if (route.startsWith('g/')) return 'g/' + guides[route.slice(2)][0];
  return route;
}
function urlFor(origin, locale, route) { return origin + '/' + locale + (route ? '/' + route : ''); }
export function expectedRows(target) {
  return locales.flatMap(locale => routes.map(route => ({
    locale, route, family:family(route), source:urlFor(sourceOrigin,locale,route),
    original:urlFor(target,locale,route), mapped:urlFor(target,locale === 'zh-hk' ? 'zh-HK' : locale,mappedRoute(route)),
  })));
}

// React delivers some public Remix pages as a Suspense fallback followed by a
// completed segment. Apply only explicit boundary completions, without running scripts.
function resolveBoundaries(dom) {
  const withId = new Map(DomUtils.findAll(n => Boolean(n.attribs.id), dom.children).map(n => [n.attribs.id,n]));
  const scripts = DomUtils.findAll(n => n.name === 'script' && !n.attribs.src, dom.children);
  for (const script of scripts) {
    const instruction = DomUtils.textContent(script);
    if (instruction.startsWith('self.__next_f.push')) continue;
    for (const match of instruction.matchAll(/\$(RC|RS)\("([BSP]:[0-9a-f]+)","([BSP]:[0-9a-f]+)"\)/gi)) {
      if (match[1] === 'RS') {
        // React streams an async child into a placeholder before revealing its parent boundary.
        const segment = withId.get(match[2]), placeholder = withId.get(match[3]);
        if (!match[2].startsWith('S:') || !match[3].startsWith('P:') || !segment ||
            !('hidden' in segment.attribs) || placeholder?.name !== 'template' || !placeholder.parent) continue;
        const parent = placeholder.parent, position = parent.children.indexOf(placeholder);
        if (position < 0) continue;
        const children = segment.children.splice(0);
        for (const child of children) child.parent = parent;
        parent.children.splice(position, 1, ...children);
        continue;
      }
      if (!match[2].startsWith('B:') || !match[3].startsWith('S:')) continue;
      const boundary = withId.get(match[2]), segment = withId.get(match[3]);
      if (boundary?.name !== 'template' || !boundary.parent || !segment || !('hidden' in segment.attribs)) continue;
      const parent = boundary.parent, start = parent.children.indexOf(boundary);
      let depth = 1, stop = start + 1;
      for (; stop < parent.children.length; stop++) {
        const child = parent.children[stop];
        if (child.type !== 'comment') continue;
        if (/^\$[?!~]?$/.test(child.data)) depth++;
        if (child.data === '/$' && --depth === 0) break;
      }
      if (stop === parent.children.length) continue;
      const content = segment.children.splice(0);
      for (const child of content) child.parent = parent;
      parent.children.splice(start, stop - start, ...content);
    }
  }
}

const originalLabel = /original|原文|원문|ต้นฉบับ/iu;
export function documentEvidence(html, url) {
  const dom = parseDocument(html);
  resolveBoundaries(dom);
  const first = name => DomUtils.findOne(n => n.name === name, dom.children);
  const lang = first('html')?.attribs.lang ?? null;
  const title = normalize(DomUtils.textContent(first('title') ?? []));
  const props = html.replaceAll('\\"','"');
  const guideIds = [...new Set([props.match(sourceGuideId)?.[1],
    ...Array.from(props.matchAll(sourceGuideProp), m => m[1])].filter(Boolean))];
  const hidden = n => !n.name || ['script','style','template','noscript','svg','nav','footer'].includes(n.name) ||
    'hidden' in n.attribs || n.attribs['aria-hidden'] === 'true' ||
    /(?:display:\s*none|visibility:\s*hidden)/i.test(n.attribs.style ?? '') ||
    /(?:^|\s)(?:sr-only|visually-hidden)(?:\s|$)/.test(n.attribs.class ?? '');
  const body = first('body');
  function visibleMain(node) {
    if (node.type !== 'root' && hidden(node)) return null;
    if (node.name === 'main') return node;
    for (const child of node.children ?? []) {
      const found = visibleMain(child);
      if (found) return found;
    }
    return null;
  }
  const main = visibleMain(body ?? dom);
  const blocks = [], fragments = [], fields = [], buttons = [], originalDetails = [];
  const counters = {};
  function visit(node, inheritedLang) {
    if (node.type === 'text') {
      const text = normalize(node.data);
      if (text) fragments.push(text);
      return text;
    }
    if (hidden(node) || (!main && node.name === 'header')) return '';
    const a = node.attribs, tag = node.name, language = a.lang ?? inheritedLang;
    const key = tag + ':' + (counters[tag] = (counters[tag] ?? 0) + 1);
    if (tag === 'details') {
      const summary = (node.children ?? []).find(n => n.name === 'summary');
      if (summary && originalLabel.test(DomUtils.textContent(summary))) {
        originalDetails.push(normalize(DomUtils.textContent(node)));
        return visit(summary,language);
      }
    }
    const text = normalize((node.children ?? []).map(child => visit(child,language)).join(' '));
    const label = normalize(a['aria-label'] ?? a.title ?? '');
    if (blockTags.has(tag) && (text || label)) {
      const block = {tag,key,text:text || label};
      if (language !== undefined) block.lang = language;
      if (tag === 'a' && a.href) {
        try {
          const link = new URL(a.href,url);
          if (link.origin === new URL(url).origin) block.path = link.pathname;
          if (link.protocol === 'mailto:') block.contact = 'email';
        } catch { /* A malformed link cannot establish identity. */ }
      }
      blocks.push(block);
    }
    if (tag === 'textarea' || tag === 'input' || a.contenteditable === 'true' || a.role === 'textbox') {
      const type = (a.type ?? 'text').toLowerCase();
      if (type !== 'hidden') fields.push({tag,type,label:label || a.placeholder || '',
        editable:tag === 'textarea' || ['text','search'].includes(type),
        disabled:'disabled' in a || 'readonly' in a || a['aria-disabled'] === 'true'});
      if (a.placeholder) blocks.push({tag:'placeholder',key,text:normalize(a.placeholder)});
    }
    if (tag === 'button' || (tag === 'input' && a.type === 'submit') || a.role === 'button') {
      buttons.push({text:label || text || (a.type === 'submit' ? a.value : '') || '',pressed:a['aria-pressed'] ?? null});
    }
    return text;
  }
  if (main || body) visit(main ?? body,undefined);
  const refresh = DomUtils.findOne(n => n.name === 'meta' && n.attribs['http-equiv']?.toLowerCase() === 'refresh',dom.children);
  return {lang,title,hasMain:Boolean(main),deployment:first('html')?.attribs['data-dpl-id'] ?? null,
    refresh:refresh?.attribs.content ?? null,guideIds,blocks,fragments,fields,buttons,originalDetails};
}

export function approvedTarget(value) {
  const u = new URL(value);
  const fixture = ['127.0.0.1','localhost','[::1]'].includes(u.hostname) && u.protocol === 'http:';
  const hosted = u.protocol === 'https:' && !u.port &&
    (u.origin === productionOrigin || /^kinnso(?:-os)?-[a-z0-9]{5,32}-ynwaforevers-projects\.vercel\.app$/.test(u.hostname));
  if ((!fixture && !hosted) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
    throw new Error('Expected the production origin, a Kinnso OS Vercel preview origin or an explicit loopback fixture');
  }
  return u.origin;
}

async function mapLimit(values, operation) {
  let next = 0;
  async function worker() {
    while (next < values.length) await operation(values[next++]);
  }
  await Promise.all(Array.from({length:Math.min(3, values.length)}, worker));
}

const maxBytes = 4 * 1024 * 1024;
async function readBody(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Document exceeds 4 MiB limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Replay only the fetched document and same-origin JS chunks. Anonymous GETs are
// the only live traffic. Analytics, data APIs, images, forms and navigations are blocked.
async function readOriginalSwitches(pending, documents, transport) {
  if (!pending.size) return {documents:0,assets:0};
  const {chromium} = require('@playwright/test');
  const assets = new Map();
  let browser;
  try {
    const options = {headless:true,timeout:12000};
    try { browser = await chromium.launch(options); }
    catch (error) {
      if (process.platform !== 'win32') throw error;
      browser = await chromium.launch({...options,channel:'msedge'});
    }
    await mapLimit([...pending], async ([url,{html,policy}]) => {
      const doc = await documents.get(url);
      const context = await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
      const page = await context.newPage();
      try {
        await page.route('**/*',async route => {
          const req = route.request(), dest = new URL(req.url());
          if (req.method() !== 'GET' || dest.origin !== new URL(url).origin || dest.username || dest.password) return route.abort();
          if (req.isNavigationRequest() && dest.href === url && req.frame() === page.mainFrame()) return route.fulfill({contentType:'text/html; charset=utf-8',headers:policy ? {'content-security-policy':policy} : {},body:html});
          if (!/^\/_next\/static\/[A-Za-z0-9_./%~-]+\.js$/.test(dest.pathname) || req.resourceType() !== 'script') return route.abort();
          try {
            if (!assets.has(dest.href)) {
              if (assets.size >= 125) return route.abort();
              assets.set(dest.href,(async () => {
                const r = await transport(dest.href,{method:'GET',redirect:'manual',credentials:'omit',signal:AbortSignal.timeout(12000)});
                if (r.status !== 200 || r.redirected || (r.url && r.url !== dest.href)) { await r.body?.cancel(); throw new Error('Public JS status '+r.status); }
                return readBody(r);
              })());
            }
            await route.fulfill({contentType:'application/javascript; charset=utf-8',body:await assets.get(dest.href)});
          } catch { await route.abort().catch(() => {}); }
        });
        await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});
        const toggle = page.getByRole('button',{name:originalLabel,pressed:false}).first();
        const pressed = page.getByRole('button',{name:/translat|翻訳|訳文|번역|คำแปล|译文|譯文/iu,pressed:true}).first();
        await toggle.click({timeout:4500});
        try { await pressed.waitFor({timeout:2200}); }
        catch (error) {
          if (!await toggle.isVisible()) throw error;
          await toggle.click({timeout:2000});
          await pressed.waitFor({timeout:2200});
        }
        const original = documentEvidence(await page.content(),url);
        if (!original.buttons.some(b => b.pressed === 'true')) throw new Error('Original reading not selected');
        await pressed.click({timeout:3000});
        await toggle.waitFor({timeout:3000});
        doc.defaultReading = documentEvidence(await page.content(),url);
        doc.originalPage = original;
      } catch (error) { doc.switchError = String(error.message).split('\n')[0]; }
      finally { await context.close(); }
    });
  } catch (error) {
    for (const url of pending.keys()) (await documents.get(url)).switchError ??= String(error.message).split('\n')[0];
  } finally { await browser?.close(); }
  return {documents:pending.size,assets:assets.size};
}
// Production, from apps/journeys: node scripts/verify-legacy-equivalents.mjs PRIVATE_OUTPUT.json
// Staged programmatic use: const snapshot = await capture(stageOrigin, undefined, authorizedStageGet);
// const {summary,results} = assess(snapshot); Only target GETs use the supplied transport.
export async function capture(target = productionOrigin, discover = inventory, transport = fetch, sourceTransport = fetch) {
  const targetOrigin = approvedTarget(target);
  const startedAt = new Date().toISOString();
  const sitemap = await discover();
  const rows = expectedRows(targetOrigin);
  const advertised = new Set(sitemap.urls), expected = new Set(rows.map(row => row.source));
  const coverage = {expected:expected.size,advertised:advertised.size,missing:[...expected].filter(url => !advertised.has(url)),
    unexpected:[...advertised].filter(url => !expected.has(url)),duplicates:sitemap.urls.length - advertised.size};
  const publicPaths = new Set(rows.flatMap(row => [row.source,row.original,row.mapped]).map(url => new URL(url).pathname.toLowerCase()));
  const pendingSwitches = new Map();
  const documents = new Map();
  async function request(url) {
    if (!documents.has(url)) {
      if (documents.size >= 1050) throw new Error('Document request limit');
      documents.set(url, (async () => {
        const doc = {url};
        try {
          const get = new URL(url).origin === targetOrigin ? transport : sourceTransport;
          const response = await get(url, {method:'GET', redirect:'manual', credentials:'omit',
            headers:{accept:'text/html'}, signal:AbortSignal.timeout(20000)});
          if (response.redirected || (response.url && response.url !== url)) throw new Error('Transport followed a redirect outside the observed GET chain');
          doc.status = response.status;
          doc.receivedAt = new Date().toISOString();
          doc.type = response.headers.get('content-type') ?? '';
          if ([301,302,303,307,308].includes(response.status)) {
            doc.location = response.headers.get('location');
            await response.body?.cancel();
          } else if (/^text\/html(?:;|$)/i.test(doc.type)) {
            const html = await readBody(response);
            doc.page = documentEvidence(html,url);
            if (response.status === 200 && new URL(url).origin === targetOrigin &&
                doc.page.buttons.some(b => b.pressed === 'false' && originalLabel.test(b.text))) pendingSwitches.set(url,{html,policy:response.headers.get('content-security-policy')});
          } else {
            await response.body?.cancel();
          }
        } catch (error) { doc.error = error.message; }
        return doc;
      })());
    }
    return documents.get(url);
  }
  const paths = new Map();
  async function follow(start) {
    if (paths.has(start)) return paths.get(start);
    const chain = [];
    let url = start;
    let error;
    for (;;) {
      chain.push(url);
      const doc = await request(url);
      if (!('location' in doc)) break;
      try {
        if (!doc.location || chain.length > 5) throw new Error('Missing redirect location or redirect limit');
        const next = new URL(doc.location, url);
        if (next.origin !== new URL(start).origin || next.username || next.password || next.search || next.hash) throw new Error('Unapproved redirect');
        if (!publicPaths.has(next.pathname.toLowerCase()) && !/^\/(?:[a-zA-Z-]+\/)?(?:sign-in|login)\/?$/.test(next.pathname) && next.pathname !== '/') throw new Error('Redirect leaves public inventory');
        if (chain.includes(next.href)) throw new Error('Redirect cycle');
        url = next.href;
      } catch (reason) { error = reason.message; break; }
    }
    const result = {chain, ...(error ? {error} : {})};
    paths.set(start, result);
    return result;
  }
  await mapLimit([...new Set(rows.flatMap(r => [r.source,r.original,r.mapped]).filter(Boolean))], follow);
  const switches = await readOriginalSwitches(pendingSwitches,documents,transport);
  return {schemaVersion:2,startedAt,finishedAt:new Date().toISOString(),targetOrigin,sitemap,coverage,switches,rows,
    paths:Object.fromEntries(paths), documents:Object.fromEntries(await Promise.all(
      Array.from(documents, async ([key, value]) => [key, await value])))};
}

const regionTags = {
  en:/^en(?:-[a-z]{2})?$/i, ja:/^ja(?:-jp)?$/i, ko:/^ko(?:-kr)?$/i, th:/^th(?:-th)?$/i,
  'zh-hk':/^zh-(?:hant-)?hk$/i, 'zh-tw':/^zh-(?:hant-)?tw$/i, 'zh-cn':/^zh-(?:hans(?:-cn)?|cn)$/i,
};
const script = {en:/[A-Za-z]{2}/u, ja:/[\p{Script=Hiragana}\p{Script=Katakana}]/u,
  ko:/\p{Script=Hangul}/u, th:/\p{Script=Thai}/u, zh:/\p{Script=Han}/u};
const simplified = /[这们发创览请录区览资体验条约导览场关问数户与从门湾岛级证为]/u;
const traditional = /[這們發創覽請錄區資體驗條約導場關問數戶與從門灣島級證為]/u;
function language(text, locale) {
  if (locale === 'en') return script.en.test(text) && !/[\p{Script=Han}\p{Script=Hangul}\p{Script=Thai}\p{Script=Hiragana}]/u.test(text);
  if (locale.startsWith('zh')) return script.zh.test(text) && !script.ja.test(text) && !script.ko.test(text) &&
    !(locale === 'zh-cn' ? traditional : simplified).test(text);
  if (locale === 'ja' && /^(記事|体験|旅行先|目的地|京都|香港|著者|質問|送信|検索|連絡|詳細|規約|申請|予約|適用対象|適用範囲|個人情報)$/.test(text)) return true;
  return script[locale].test(text);
}
const word = {
  guide:/guide|ガイド|가이드|ไกด์|คู่มือ|指南|攻略/i, creator:/creator|author|クリエイター|著者|크리에이터|작가|ครีเอเตอร์|ผู้สร้าง|創作|创作|作者/i,
  trip:/travel|trip|itinerary|journey|旅|行程|여행|여정|ท่องเที่ยว|ทริป|เดินทาง/i,
  agent:/agent|assistant|エージェント|アシスタント|에이전트|도우미|助手|助理|เอเจนต์|ผู้ช่วย/i,
  contact:/contact|touch|support|連絡|お問い合わせ|연락|문의|ติดต่อ|聯絡|联系|支援/i,
  email:/email|e-mail|support request|メール|이메일|อีเมล|電郵|電子郵件|邮箱|邮件|支援要求/i,
  merchant:/merchant|business|compan(y|ies)|加盟店|事業者|가맹점|판매자|ผู้ประกอบการ|ร้านค้า|商家|商戶|商户|公司/i,
  destination:/destination|city|cities|旅行先|目的地|도시|여행지|จุดหมาย|เมือง|城市/i,
  session:/session|briefing|セッション|ブリーフィング|세션|브리핑|เซสชัน|ไลฟ์สด|活動|活动|即時分享|实时分享/i,
  experience:/experience|体験|體驗|体验|체험|ประสบการณ์/i,
  article:/articles?|記事|아티클|기사|บทความ|文章/i,
  terms:/terms|規約|약관|ข้อกำหนด|條款|条款/i,
  about:/about|community|理念|コミュニティ|커뮤니티|ชุมชน|社群|社区|關於|关于/i,
  create:/create|publish|earn|income|収入|公開|報酬|발행|수익|รายได้|เผยแพร่|收入|創作|创作|發[布佈]|发布/i,
  request:/request|booking|dates|予約|リクエスト|予[約约]|요청|예약|คำขอ|จอง|預約|預訂|申请|申請|請求|请求|预订|预约/i,
};
const evidenceText = p => p.fragments.join(' ');
const blocksOf = (p, ...tags) => p.blocks.filter(b => tags.includes(b.tag));
const h1Of = p => blocksOf(p,'h1')[0]?.text ?? '';
const significant = text => [...text.replace(/[\s\p{P}\p{S}\d]/gu,'')].length;
const anchorTo = (p,locale,path) => p.blocks.some(b => b.tag === 'a' &&
  b.path?.replace(/\/$/,'').toLowerCase() === ('/' + locale + '/' + path).toLowerCase());
function linkedGuide(p, locale, slug) {
  return anchorTo(p,locale,'g/'+slug) || anchorTo(p,locale,'g/'+guides[slug][0]);
}
const soft = /^(?:(?:404|500)\b|not found\b|page not found\b|content unavailable\b|service unavailable\b|application error\b|sign in$|login$|找不到|页面不存在|頁面不存在|內容暫時無法|コンテンツを表示できません|ページが見つかりません|페이지를 찾을 수 없|ไม่พบหน้า)/iu;
function checks() {
  const failures = [], passed = [];
  return {failures,passed, check(name, ok, evidence) {
    if (ok) passed.push(name);
    else failures.push({check:name, ...(evidence ? {evidence} : {})});
  }};
}

// Each topic requires a heading and a different, substantive paragraph about that topic.
// A translated notice, the unexpanded English original, and lists of headings cannot qualify.
const topics = [
  ['scope', /cover|scope|apply|application|対象|適用|적용|대상|ครอบคลุม|ใช้กับ|ใช้บังคับ|ขอบเขต|對象|对象|适用/iu,
    /guide|affiliate|mission|ガイド|アフィリエイト|ミッション|가이드|제휴|미션|ไกด์|ภารกิจ|พันธมิตร|指南|攻略|任務|任务|聯盟|联盟/iu],
  ['disclosure', /honest|disclos|誠実|開示|明示|정직|공개|고지|ซื่อสัตย์|เปิดเผย|誠實|诚实|披露|揭露|揭示/iu,
    /advertis|promot|affiliate|宣伝|広告|提携|アフィリエイト|광고|제휴|홍보|โฆษณา|โปรโม|พันธมิตร|廣告|广告|推廣|推广|聯盟|联盟/iu],
  ['earnings', /commission|earning|報酬|収益|手数料|수익|수수료|커미션|ค่าคอม|รายได้|佣金|收益|收入/iu,
    /rate|settle|confirm|額|料率|精算|確定|確認|요율|정산|확인|อัตรา|ชำระ|ยืนยัน|比率|費率|费率|結算|结算|確認|确认/iu],
  ['data', /account.*data|privacy|データ|個人情報|데이터|개인정보|ข้อมูล|資料|数据|资料/iu,
    /profile|personal|privacy|プロフィール|個人|프로필|개인|โปรไฟล์|ส่วนบุคคล|個人|个人|檔案|档案/iu],
  ['termination', /terminat|suspension|終了|停止|解約|해지|종료|정지|ยุติ|ระงับ|เลิก|ปิดบัญชี|終止|终止|停用|終結/iu,
    /suspend|close|stop|notice|停止|終了|閉鎖|通知|정지|중지|폐쇄|통지|ระงับ|ปิด|แจ้ง|暫停|暂停|關閉|关闭|通知|停用/iu],
  ['questions', /question|contact|質問|問[い合]|連絡|문의|질문|연락|คำถาม|ข้อสงสัย|ติดต่อ|問題|问题|查詢|查询|諮詢|咨询|聯絡|联系/iu,
    /email|business@kinnso\.ai|メール|이메일|อีเมล|電郵|郵件|邮箱|邮件/iu],
];
export function legalSections(page,locale) {
  const blocks = page.blocks;
  return topics.map(([topic,heading,body]) => {
    const matches = blocks.flatMap((b,index) => /^h[2-6]$/.test(b.tag) && heading.test(b.text) && language(b.text,locale) ? [index] : []);
    const verified = matches.some(i => {
      for (let j=i+1; j<blocks.length && !/^h[1-6]$/.test(blocks[j].tag); j++) {
        const b = blocks[j];
        if (['p','li','blockquote'].includes(b.tag) && language(b.text,locale) &&
            significant(b.text) >= (topic === 'questions' ? 8 : 14) && body.test(b.text)) return true;
      }
      return false;
    });
    return {topic,verified};
  });
}

const locality = {
  'guide-91675a00-7666-482a-9576-18a5f518b3fc': /Hollywood|荷李活|好萊塢|好莱坞|ハリウッド|ホリウッド|할리우드|ฮอลลีวูด|ฮอลลีวู้ด/iu,
  'guide-c4380b8f-c23a-48e0-ac72-d0a7c652949b': /Singapore|新加坡|星加坡|シンガポール|싱가포르|สิงคโปร์/iu,
  'guide-effab28c-caff-4fda-9456-b5813eecf6a6': /Higashiyama|Kiyomizu|Yasaka|東山|东山|清水|八[坂阪]|히가시야마|기요미즈|야사카|ฮิกาชิยามะ|คิโยมิซุ|ยาซากะ/iu,
  'pilot-central-mid-levels-demo': /central|mid.level|中[環环]|半山|セントラル|센트럴|เซ็นทรัล|เซนทรัล/iu,
  'pilot-dadaocheng-demo': /dadaocheng|大稻埕|大稲埕|다다오청|다다오쳉|ต้าเต้าเฉิง|ต้าต้าวเฉิง|ต้าเต้าเฉิง/iu,
  'pilot-marina-bay-demo': /marina|濱海|滨海|マリーナ|마리나|มารีนา|มารินา|มารีน่า/iu,
  'pilot-west-kowloon-waterfront': /kowloon|西九|구룡|카오룽|เกาลูน|九龍|九龙/iu,
  'pilot-xinyi-taipei-101': /101|信義|信义|台北|臺北|타이베이|ไทเป/iu,
};
// Independent landmarks from the source itineraries bind the reading to a real place.
// Names may legitimately appear in their official script inside a translated paragraph.
const landmark = {
  'hong-kong':/hong kong|香港|홍콩|ฮ่องกง/iu, kyoto:/kyoto|京都|교토|เกียวโต/iu,
  singapore:locality['guide-c4380b8f-c23a-48e0-ac72-d0a7c652949b'],
  'central-mid-levels':locality['pilot-central-mid-levels-demo'], dadaocheng:locality['pilot-dadaocheng-demo'],
  'marina-bay':locality['pilot-marina-bay-demo'], 'west-kowloon':locality['pilot-west-kowloon-waterfront'],
  xinyi:/xinyi|信義|信义|신이|ซิ่นอี้|ซินอี้|台北|臺北|taipei|ไทเป|タイペイ|타이베이/iu,
};
export function verifyFamily(row,page,role,source) {
  const result = checks(), check = result.check;
  const {locale} = row, kind = family(row.route), ref = row.route.split('/')[1];
  const heading = h1Of(page), text = evidenceText(page), native = role !== 'source';
  const prose = blocksOf(page,'p','li','blockquote').filter(b => significant(b.text) >= 8 && language(b.text,locale));
  const controls = blocksOf(page,'h2','dt','button','a','label','placeholder').filter(b => language(b.text,locale));
  const local = regex => page.fragments.some(t => language(t,locale) && regex.test(t));
  const link = route => anchorTo(page,locale,route);
  const realHeading = regex => language(heading,locale) && (regex.test(heading) || (native && heading === h1Of(source)));
  const action = regex => controls.some(b => regex.test(b.text));
  check('document language',regionTags[locale].test(page.lang ?? ''), page.lang ?? '(absent)');
  check('visible page heading', Boolean(heading) && !soft.test(heading),heading);
  check('document is usable', !page.refresh && !soft.test(page.title) &&
    !page.blocks.some(b => /^h[1-2]$/.test(b.tag) && soft.test(b.text)) &&
    !(page.fragments.length < 8 && page.fragments.some(t => /^(?:public content (?:is )?(?:temporarily )?unavailable|unable to load|unable to reach|temporarily unavailable|暫時無法載入|暂时无法加载|しばらくしてからもう一度|일시적으로 사용할 수 없)/i.test(t))), page.refresh ?? page.title);
  switch (kind) {
    case 'home':
      check('travel landing heading',realHeading(word.trip) || (language(heading,locale) && local(word.trip) && local(word.creator)));
      check('travel discovery and localized introduction',prose.length > 0 && (link('explore') || action(word.guide)));
      break;
    case 'about':
      check('about heading',realHeading(word.about));
      check('community purpose',prose.some(b => word.creator.test(b.text) || word.guide.test(b.text)) && local(word.trip));
      break;
    case 'agent': {
      check('public travel planner identity',local(word.agent) && (local(word.trip) || local(word.guide)));
      const editors = (page.fields ?? []).filter(f => f.editable && !f.disabled && (f.tag === 'textarea' || language(f.label,locale) && !/email|メール|이메일|อีเมล|電郵|郵件|邮箱|邮件/iu.test(f.label)));
      check('public question entry',editors.length > 0);
      check('localized planner action', (page.buttons ?? []).some(b => language(b.text,locale) &&
        /send|ask|plan|search|find|submit|generate|送信|質問|計画|検索|探す|보내|전송|질문|계획|찾기|검색|ส่ง|ถาม|วางแผน|ค้นหา|規劃|规划|計劃|计划|傳送|發送|发送|送出|提問|提问|搜尋|搜索|尋找|查找|產生|生成/iu.test(b.text)));
      check('guide-grounded public explanation',prose.some(b => word.guide.test(b.text) || word.trip.test(b.text)));
      break;
    }
    case 'articles':
      check('article hub heading',realHeading(word.article));
      // The original deliberately renders just the heading when all categories are empty.
      if (native) check('three localized category entrances',['destinations','dining','shopping'].every(c =>
        page.blocks.some(b => b.path?.toLowerCase() === '/'+locale+'/articles/'+c && language(b.text,locale))));
      if (native) check('published articles or localized empty results',prose.length > 0 ||
        page.blocks.some(b => b.path && /^\/[^/]+\/articles\/[^/]+\/[^/]+$/.test(b.path)) ||
        blocksOf(page,'p').some(b => language(b.text,locale) && /no |見つかりません|없|ไม่พบ|找不到|沒有|尚無|未找到|暂无/iu.test(b.text)));
      break;
    case 'contact':
      check('contact heading',realHeading(word.contact));
      check('localized contact method',prose.length > 0 && local(word.email) &&
        (link('support') || page.blocks.some(b => b.contact === 'email') || /[\w.+-]+@[\w.-]+\.[a-z]+/i.test(text)));
      break;
    case 'creators':
      check('creator discovery heading',realHeading(word.creator));
      check('public creator directory',creators.every(handle => link('c/'+handle)),creators.filter(handle => !link('c/'+handle)));
      check('creator directory explanation',prose.length > 0);
      break;
    case 'destinations':
      check('destination hub intent',local(word.destination) && language(heading,locale));
      check('published destination directory',Object.keys(destinations).every(slug => link('destinations/'+slug)));
      check('translated destination introduction',prose.some(b => word.guide.test(b.text) || word.destination.test(b.text)));
      break;
    case 'destination':
      check('known destination identity',native ? landmark[ref].test(heading) : heading === destinations[ref],heading);
      check('localized destination context',local(word.destination) || action(word.guide) ||
        (prose.length > 0 && page.blocks.some(b => b.tag !== 'h1' && b.lang !== '' && language(b.text,locale))));
      if (destinationsWithGuides[ref]) check('guide for this destination',linkedGuide(page,locale,destinationsWithGuides[ref]));
      break;
    case 'explore':
      check('guide discovery identity',local(word.guide) && language(heading,locale));
      check('guide discovery inputs or published links',page.fields?.some(f => f.editable) ||
        page.blocks.some(b => b.path?.toLowerCase().startsWith('/'+locale+'/g/')) || action(/search|filter|検索|絞|검색|ค้นหา|搜尋|搜索|篩選|筛选|找攻略/i));
      check('localized discovery explanation',prose.length > 0);
      break;
    case 'for-creators':
      check('creator recruitment heading',realHeading(/income|earn|creat|収入|報酬|수익|รายได้|收入|創作|创作/iu));
      check('creator participation',local(word.creator) && local(word.create) && prose.length > 0);
      check('creator action', ['studio','creators/apply','sign-up','sign-in'].some(link) || action(/apply|sign up|登録|応募|지원|신청|สมัคร|申請|申请|創作|创作/iu));
      break;
    case 'for-merchants':
      check('merchant partnership heading',realHeading(/reach|work with|merchant|business|リーチ|加盟店|도달|판매자|เข้าถึง|ร้านค้า|合作|接觸|触达|接触/iu));
      check('merchant participation',local(word.merchant) && prose.length > 0);
      check('merchant collaboration or enquiry entrance',['merchant','merchants/post','merchants/apply','contact','sign-up'].some(link) ||
        action(/brief|campaign|mission|キャンペーン|ミッション|캠페인|미션|แคมเปญ|ภารกิจ|推廣|推广|任務|任务/iu));
      break;
    case 'terms': {
      check('creator terms heading',realHeading(word.terms));
      const readingLocale = native ? locale : 'en';
      for (const {topic,verified} of legalSections(page,readingLocale)) check('terms section '+topic,verified);
      if (role === 'source' && locale !== 'en') check('localized draft notice',prose.length > 0);
      break;
    }
    case 'creator': {
      const owned = Object.entries(guides).filter(([,g]) => g[2] === ref);
      check('creator profile identity',owned.every(([slug]) => linkedGuide(page,locale,slug)) &&
        (ref !== 'kinnso-editorial' || /kinnso/i.test(heading)),ref);
      check('localized published guides control',action(word.guide));
      break;
    }
    case 'guide': {
      const [id,title,author] = guides[ref];
      check('public guide identity',native ? locality[ref].test(heading) : (heading === title && page.guideIds.includes(id)),heading);
      check('published author',link('c/'+author),author);
      check('localized guide reading controls',controls.some(b => word.guide.test(b.text) || word.destination.test(b.text)));
      if (native) check('visible structured itinerary',blocksOf(page,'h3').length >= 3);
      break;
    }
    case 'merchant':
      check('public shop identity',native ? /西九|kowloon|구룡|카오룽|เกาลูน|九龍|九龙|웨스트/i.test(heading) : heading === merchantName,heading);
      check('localized public experiences',local(word.experience) && (prose.length > 0 || action(word.experience)));
      break;
    case 'merchants':
      check('merchant directory heading',realHeading(word.merchant));
      check('published shop entrance',link('m/pilot-demo-shop'));
      check('localized merchant introduction',prose.length > 0);
      break;
    case 'sessions':
      check('session heading and context',language(heading,locale) && local(word.session));
      check('localized session status or schedule',prose.length > 0 && (controls.length > 0 ||
        prose.some(b => word.session.test(b.text) || /no |予定|없|ยังไม่มี|沒有|暂无|沒有|尚無|目前/iu.test(b.text))));
      break;
    default: check('known public route family',false,kind);
  }
  return result;
}
// Original field fingerprints come from the pre-migration public documents.
// The editorial team's proper name and PMQ are excluded. Titles and city labels
// are repeated across public surfaces, so coverage counts distinct source values.
const recordFields = {
  "c/kinnso-editorial": [
    ["p",{"sample":"KinnsoOS launch catalogue, commissioned by the product o","size":142,"hash":"d72274f6435efb71a806"}],
    ["a",{"sample":"A Considerate Higashiyama Walk: Kiyomizu-dera to Yasaka ","size":62,"hash":"5cf3454b5eef544dc5ae"}],
    ["a",{"sample":"From Civic Art to the Bay: Three Stops in Central Singap","size":59,"hash":"bb62bd4bdea28444867b"}],
    ["a",{"sample":"Three Ways to Read Hollywood Road: Temple, Design and Ci","size":68,"hash":"4b4a6cee0607357e4e82"}]
  ],
  "c/pilot-centralmidlevels": [
    ["h1","Kinnso 合成示範路線"],
    ["a","中環街市半山散步路線"]
  ],
  "c/pilot-dadaocheng": [
    ["h1","Kinnso 合成示範路線"],
    ["a","大稻埕老街散步路線"]
  ],
  "c/pilot-marinabay": [
    ["h1","Kinnso 合成示範路線"],
    ["a","濱海灣散步路線"]
  ],
  "c/pilot-zhhk": [
    ["h1","Kinnso 合成示範路線"],
    ["a","西九海濱散步路線"]
  ],
  "c/pilot-zhtw": [
    ["h1","Kinnso 合成示範路線"],
    ["a","從捷運走到台北 101"]
  ],
  "destinations/central-mid-levels": [
    ["h1","中環至半山（合成示範）（合成示範）"],
    ["p","Synthetic network demo destination."]
  ],
  "destinations/dadaocheng": [
    ["h1","大稻埕（合成示範）（合成示範）"],
    ["p","Synthetic network demo destination."]
  ],
  "destinations/hong-kong": [
    ["place","Hong Kong"],
    ["a",{"sample":"Three Ways to Read Hollywood Road: Temple, Design and Ci","size":68,"hash":"4b4a6cee0607357e4e82"}]
  ],
  "destinations/kyoto": [
    ["place","Kyoto"],
    ["a",{"sample":"A Considerate Higashiyama Walk: Kiyomizu-dera to Yasaka ","size":62,"hash":"5cf3454b5eef544dc5ae"}]
  ],
  "destinations/marina-bay": [
    ["h1","濱海灣（合成示範）（合成示範）"],
    ["p","Synthetic network demo destination."]
  ],
  "destinations/singapore": [
    ["place","Singapore"],
    ["a",{"sample":"From Civic Art to the Bay: Three Stops in Central Singap","size":59,"hash":"bb62bd4bdea28444867b"}]
  ],
  "destinations/west-kowloon": [
    ["h1","西九文化區（合成示範路線）"],
    ["p",{"sample":"Synthetic pilot destination used to verify the walk loop","size":57,"hash":"2b0ed9bea8d92f8f6c4a"}]
  ],
  "destinations/xinyi": [
    ["h1","台北信義（合成示範路線）"],
    ["p",{"sample":"Synthetic pilot destination used to verify the walk loop","size":57,"hash":"2b0ed9bea8d92f8f6c4a"}]
  ],
  "g/guide-91675a00-7666-482a-9576-18a5f518b3fc": [
    ["h1",{"sample":"Three Ways to Read Hollywood Road: Temple, Design and Ci","size":68,"hash":"4b4a6cee0607357e4e82"}],
    ["day","Hollywood Road in three chapters"],
    ["place","Man Mo Temple Compound"],
    ["stop-prose",{"sample":"Start at the compound on Hollywood Road in Sheung Wan. M","size":812,"hash":"a697373b87341a449acf"}],
    ["stop-prose",{"sample":"Next, visit PMQ; its official access page describes appr","size":591,"hash":"bd9c726eb2f0d45dd22a"}],
    ["place","Tai Kwun / Former Central Magistracy"],
    ["stop-prose",{"sample":"Finish at the former magistracy at 10 Hollywood Road, wi","size":618,"hash":"45a19ee818b350f109c5"}],
    ["summary",{"sample":"Connect Man Mo Temple Compound, PMQ and Tai Kwun through","size":372,"hash":"02c2f51ae8fbcd9acfc2"}]
  ],
  "g/guide-c4380b8f-c23a-48e0-ac72-d0a7c652949b": [
    ["h1",{"sample":"From Civic Art to the Bay: Three Stops in Central Singap","size":59,"hash":"bb62bd4bdea28444867b"}],
    ["day","Art, public space and the bay"],
    ["place","National Gallery Singapore"],
    ["stop-prose",{"sample":"Begin with the relationship between art and its setting.","size":813,"hash":"87a3c42efb4d4a4a7273"}],
    ["place","Esplanade — Theatres on the Bay"],
    ["stop-prose",{"sample":"Continue to the arts centre at 1 Esplanade Drive. Its of","size":587,"hash":"118dcd69522d0186c0ea"}],
    ["place","Merlion Park"],
    ["stop-prose",{"sample":"Finish at the park overlooking Marina Bay in front of th","size":556,"hash":"20e251b0973d6f21802e"}],
    ["summary",{"sample":"Begin at National Gallery Singapore, continue to Esplana","size":407,"hash":"0cc6c38cb00f67ce2e3e"}]
  ],
  "g/guide-effab28c-caff-4fda-9456-b5813eecf6a6": [
    ["h1",{"sample":"A Considerate Higashiyama Walk: Kiyomizu-dera to Yasaka ","size":62,"hash":"5cf3454b5eef544dc5ae"}],
    ["day","Temple, neighbourhood lanes and shrine"],
    ["place","Kiyomizu-dera"],
    ["stop-prose",{"sample":"Begin at the temple on Mount Otowa, where the temple's o","size":848,"hash":"ace4712af0c82c9d6e05"}],
    ["place","Sannenzaka and Ninenzaka"],
    ["stop-prose",{"sample":"Continue through these connected historic streets as one","size":691,"hash":"73eaeae19ed5e5a285e3"}],
    ["place","Yasaka Shrine"],
    ["stop-prose",{"sample":"Finish at Yasaka Shrine in Higashiyama. This Shinto site","size":495,"hash":"c59fa9c781e8f8f009f0"}],
    ["summary",{"sample":"Pair Kiyomizu-dera with the Sannenzaka–Ninenzaka streets","size":391,"hash":"052fe0e545daa00022a5"}]
  ],
  "g/pilot-central-mid-levels-demo": [
    ["h1","中環街市半山散步路線"],
    ["creator-name","Kinnso 合成示範路線"],
    ["day","步行路線"],
    ["place","中環街市"],
    ["stop-prose","由中環街市出發，沿行人天橋往半山方向走。"],
    ["place","中環至半山自動扶梯"],
    ["stop-prose","沿自動扶梯旁的步道往上，留意行人指示。"],
    ["place","大館"],
    ["stop-prose","抵達大館一帶，在建築群外圍觀察歷史建築。"],
    ["summary","Synthetic network demo route."]
  ],
  "g/pilot-dadaocheng-demo": [
    ["h1","大稻埕老街散步路線"],
    ["creator-name","Kinnso 合成示範路線"],
    ["day","步行路線"],
    ["place","北門"],
    ["stop-prose","從北門出發，沿指標往大稻埕方向走。"],
    ["place","迪化街"],
    ["stop-prose","沿迪化街騎樓步行，留意行人與店家動線。"],
    ["place","大稻埕碼頭"],
    ["stop-prose","抵達大稻埕碼頭一帶，在河岸旁觀察來往船隻。"],
    ["summary","Synthetic network demo route."]
  ],
  "g/pilot-marina-bay-demo": [
    ["h1","濱海灣散步路線"],
    ["creator-name","Kinnso 合成示範路線"],
    ["day","步行路線"],
    ["place","濱海灣金沙"],
    ["stop-prose","由濱海灣金沙外圍出發，沿水岸步道往花園方向走。"],
    ["place","藝術科學博物館"],
    ["stop-prose","經過藝術科學博物館一帶，在對岸欣賞建築外觀。"],
    ["place","濱海灣花園"],
    ["stop-prose","抵達濱海灣花園外圍，沿指示牌觀察園區入口。"],
    ["summary","Synthetic network demo route."]
  ],
  "g/pilot-west-kowloon-waterfront": [
    ["h1","西九海濱散步路線"],
    ["creator-name","Kinnso 合成示範路線"],
    ["day","步行路線"],
    ["place","M+ 博物館"],
    ["stop-prose","從 M+ 外圍出發，沿公共通道欣賞博物館建築。"],
    ["place","藝術公園"],
    ["stop-prose","走到藝術公園，在草地旁稍作休息。"],
    ["place","香港故宮文化博物館"],
    ["stop-prose","沿海濱長廊步行至香港故宮文化博物館一帶，欣賞維港景色。"],
    ["summary","Synthetic pilot route."]
  ],
  "g/pilot-xinyi-taipei-101": [
    ["h1","從捷運走到台北 101"],
    ["creator-name","Kinnso 合成示範路線"],
    ["day","步行路線"],
    ["place","捷運市政府站"],
    ["stop-prose","從捷運市政府站出發，依站內指標往信義商圈。"],
    ["place","信義商圈"],
    ["stop-prose","沿信義商圈的行人步道，往台北 101 方向走。"],
    ["place","台北 101"],
    ["stop-prose","抵達台北 101，在大樓外欣賞建築，有興趣再安排登上觀景台。"],
    ["summary","Synthetic pilot route."]
  ],
  "m/pilot-demo-shop": [
    ["place","香港"],
    ["h1","合成示範商戶（西九）"],
    ["p","西九海濱示範小店"]
  ],
};
const digest = text => createHash('sha256').update(normalize(text)).digest('hex').slice(0,20);
const fieldInfo = field => typeof field === 'string' ? {sample:field,size:[...field].length,hash:digest(field)} : field;
const uniqueFields = new Map(Object.values(recordFields).flat().map(([,field]) => {const info=fieldInfo(field);return [info.hash,info];}));
const latinProse = s => (s.match(/\b[a-z]{2,}\b/gi) ?? []).length >= 5 &&
  !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(s);
const isPlace = (text,locale) => locale === 'ja' && /^(?=.*\p{Script=Han})[\p{Script=Han}A-Za-z\s・ー0-9+]+$/u.test(text);
export function compareFields(row,doc) {
  const fields = recordFields[row.route] ?? [];
  if (!doc?.page) return fields.map(([role,f]) => ({role,...fieldInfo(f),ok:false,reason:'no document'}));
  const primary = doc.defaultReading ?? doc.page, original = doc.originalPage ?? primary;
  const readings = new Map(primary.blocks.map(b => [b.key,b.text]));
  const originalBlocks = new Map(), originalFragments = new Map();
  for (const b of original.blocks) {
    const hash = digest(b.text);
    if (!originalBlocks.has(hash)) originalBlocks.set(hash,[]);
    originalBlocks.get(hash).push(b);
  }
  original.fragments.forEach((text,i) => {const hash = digest(text);if (!originalFragments.has(hash)) originalFragments.set(hash,i);});
  return fields.map(([role,field]) => {
    const info = fieldInfo(field);
    const matches = originalBlocks.get(info.hash) ?? [];
    const b = matches.find(x => x.tag === role) ?? matches[0];
    const i = originalFragments.get(info.hash);
    const reading = b ? readings.get(b.key) : i !== undefined && original.fragments.length === primary.fragments.length ? primary.fragments[i] : undefined;
    const result = {role,...info,reading:reading?.slice(0,100) ?? null,changed:!!reading && digest(reading) !== info.hash};
    if (reading && doc.defaultReading && !doc.page.fragments.includes(reading) && !doc.page.blocks.some(b => b.text === reading)) {
      return {...result,ok:false,reason:'reading absent from served document'};
    }
    if (!reading) return {...result,ok:false,reason:doc.switchError ?? 'field absent from primary/original reading pair'};
    const proper = role === 'place' && (!result.changed || isPlace(reading,row.locale));
    if (!proper && (!language(reading,row.locale) || mixedEnglish(reading,row.locale))) return {...result,ok:false,reason:'wrong reading language'};
    if (['stop-prose','summary'].includes(role) && info.size > 100 &&
        significant(reading) < Math.min(105,Math.ceil(info.size * (row.locale === 'en' ? .27 : .12)))) {
      return {...result,ok:false,reason:'substantive source paragraph reduced to a short label'};
    }
    return {...result,ok:true};
  });
}
// Verify individual landmarks in actual headings/stop readings, independently of any
// candidate translation. Includes distinct historical, civic and waterfront itineraries.
const itineraryFacts = {
  'guide-91675a00-7666-482a-9576-18a5f518b3fc':[/Man Mo|文武|マンモー|만모|หม่านโหมว|หมั่นโหมว|มันโหมว/iu,/PMQ|元創方|元创方/iu,/Tai Kwun|大[館馆]|タイクン|타이[쿤퀀]|ไทกวุน|ไท่กวุน/iu],
  'guide-c4380b8f-c23a-48e0-ac72-d0a7c652949b':[/national gallery|國家美術|国家美术|ナショナル.?ギャラリー|내셔널.?갤러리|หอศิลป์แห่งชาติ|เนชันแนลแกลเลอรี/iu,/esplanade|濱海藝術|滨海艺术|エスプラネード|에스플러네이드|เอสพลานาด/iu,/merlion|魚尾獅|鱼尾狮|マーライオン|머라이언|เมอร์ไลออน|เมอร์ไลอ้อน/iu],
  'guide-effab28c-caff-4fda-9456-b5813eecf6a6':[/kiyomizu|清水|기요미즈|키요미즈|คิโยมิซุ/iu,/sannenzaka|三年坂|三年[阪斜]|二年坂|産寧坂|산넨자카|ซันเนนซากะ/iu,/yasaka|八[坂阪]|야사카|ยาซากะ/iu],
  'pilot-west-kowloon-waterfront':[/M\s*\+/iu,/art park|藝術公園|艺术公园|アート[・ ]?パーク|아트.?파크|สวนศิลปะ|อาร์ตพาร์ก/iu,/palace|故[宮宫]|고궁|พระราชวัง/iu],
};
function mixedEnglish(text,locale) {
  if (locale === 'en') return false;
  return /(?:\b[a-z][a-z’'-]*[\s,.:;–—-]+){8,}[a-z]/iu.test(text) &&
    /\b(?:this|these|that|they|your|you|their|its|before|from|should|must|does|which|with|are)\b/i.test(text);
}
function offLanguage(page,locale,exempt) {
  const seen = new Set(), findings = [];
  for (const b of [...page.blocks.filter(x => x.tag !== 'li'),...page.fragments.map(text => ({tag:'text',text}))]) {
    const text = b.text;
    if (seen.has(text) || exempt.has(text) || significant(text) < 9) continue;
    seen.add(text);
    if (language(text,locale) && !mixedEnglish(text,locale)) continue;
    const wrong = mixedEnglish(text,locale) || (locale === 'en' ? significant(text) >= 13 : latinProse(text) ||
      significant(text) >= 13 && /[\p{Script=Han}\p{Script=Hangul}\p{Script=Thai}]/u.test(text));
    if (wrong) findings.push({tag:b.tag,text});
  }
  return findings;
}
export function regionalCheck(locale, page, sourcePages) {
  if (!locale.startsWith('zh')) return null;
  const corpus = p => new Set((p?.fragments ?? []).filter(t => significant(t) >= 8));
  const target = corpus(page), own = corpus(sourcePages[locale]);
  for (const other of ['zh-hk','zh-tw','zh-cn'].filter(l => l !== locale)) {
    const peer = corpus(sourcePages[other]);
    const hits = [...target].filter(t => peer.has(t) && !own.has(t));
    if (hits.length && ![...target].some(t => own.has(t) && !peer.has(t))) return {copiedFrom:other,examples:hits.slice(0,3)};
  }
  if (locale === 'zh-tw' && [...target].some(t => /我哋|嘅|睇吓|你哋|畀你/.test(t))) return {copiedFrom:'zh-hk',examples:[...target].filter(t => /我哋|嘅|睇吓|你哋|畀你/.test(t)).slice(0,3)};
  return null;
}
function terminal(report,url) {
  const path = report.paths[url], final = path?.chain.at(-1);
  return {path,doc:report.documents[final],final};
}
const sourcePage = (report,row) => terminal(report,row.source).doc?.page;
const noPage = {lang:null,blocks:[],fragments:[],title:''};
function inspectRole(report,row,role,sources,legalOriginals) {
  const {path,doc,final} = terminal(report,row[role]);
  const publicSource = role === 'source', expected = publicSource ? row.source : row.mapped;
  const page = doc?.page ?? noPage, result = checks();
  result.check('document GET completed', path && !path.error && !doc?.error, path?.error ?? doc?.error);
  result.check('final HTTP status 200',doc?.status === 200,String(doc?.status ?? 'unobserved'));
  result.check('final host, locale and record path',final === expected,final);
  result.check('HTML document',Boolean(doc?.page));
  const fieldReadings = publicSource ? [] : compareFields(row,doc);
  let foreign = [], regional = null;
  if (doc?.status === 200 && doc.page) {
    if (row.route) {
      const home = report.rows.find(r => r.locale === row.locale && !r.route);
      const homePage = home && terminal(report,home[role]).doc?.page;
      result.check('distinct from home fallback',!homePage || h1Of(page) !== h1Of(homePage) ||
        !homePage.fragments.filter(t => significant(t) >= 12).slice(0,3).every(t => page.fragments.includes(t)));
    }
    const typed = verifyFamily(row,page,role,sources[row.locale] ?? noPage);
    result.failures.push(...typed.failures);
    result.passed.push(...typed.passed);
    if (!publicSource && row.family === 'guide') {
      const slug = row.route.slice(2), places = blocksOf(page,'h3').map(b => b.text);
      const expectedStops = itineraryFacts[slug];
      if (expectedStops) result.check('three independently identified itinerary stops',expectedStops.every((rx,i) => rx.test(places[i] ?? '')),places);
      const facts = {
        'guide-91675a00-7666-482a-9576-18a5f518b3fc':/school|學校|学校|校舍|校舎|학교|โรงเรียน/iu,
        'guide-c4380b8f-c23a-48e0-ac72-d0a7c652949b':/supreme court|最高法院|最高裁|대법원|ศาลฎีกา|ศาลสูง/iu,
        'guide-effab28c-caff-4fda-9456-b5813eecf6a6':/kannon|觀音|观音|観音|관음|กวนอิม|คันนง/iu,
      };
      if (facts[slug]) result.check('source fact in translated stop description',blocksOf(page,'p').some(b => language(b.text,row.locale) && facts[slug].test(b.text)));
    }
    // An intact English original is allowed alongside all six localized sections.
    const exempt = new Set(['KinnsoOS Editorial','PMQ']);
    if (row.family === 'terms' && (publicSource || legalSections(page,row.locale).every(s => s.verified))) {
      for (const text of legalOriginals) exempt.add(text);
    }
    foreign = offLanguage(page,row.locale,exempt);
    if (!publicSource) {
      regional = regionalCheck(row.locale,page,sources);
      result.check('regional reading',!regional,regional);
      result.check('all published field readings',fieldReadings.every(f => f.ok),
        fieldReadings.filter(f => !f.ok).map(f => f.sample));
      const bodyReadings = fieldReadings.filter(f => f.ok && ['stop-prose','summary'].includes(f.role));
      result.check('distinct substantive field readings',new Set(bodyReadings.map(f => f.reading)).size === new Set(bodyReadings.map(f => f.hash)).size);
      result.check('complete original-reading interaction',!doc.switchError,doc.switchError);
      const issues = foreign.filter(f => !uniqueFields.has(digest(f.text)) ||
        !fieldReadings.some(r => r.ok && r.hash === digest(f.text)));
      result.check('localized substantive public copy',issues.length === 0,issues.map(x => x.text.slice(0,95)));
    }
  }
  return {ok:!result.failures.length,requested:row[role],status:doc?.status ?? null,final:final ?? null,
    redirects:(path?.chain ?? []).slice(0,-1),locale:page.lang,heading:h1Of(page),passed:result.passed,failures:result.failures,
    fieldReadings,foreign,regional};
}

export function assess(report) {
  const pages = new Map();
  for (const row of report.rows) {
    row.family = family(row.route);
    if (!pages.has(row.route)) pages.set(row.route,{});
    pages.get(row.route)[row.locale] = sourcePage(report,row);
  }
  const englishTerms = pages.get('legal/creator-terms')?.en ?? noPage;
  const legalOriginals = englishTerms.blocks.filter(b => b.lang === 'en' && /^h[2-6]$|^p$/.test(b.tag)).map(b => b.text);
  const sharedLegacy = [];
  for (const [route,byLocale] of pages) {
    if (!locales.every(locale => byLocale[locale])) continue;
    const sets = locales.map(locale => new Set(byLocale[locale].fragments));
    for (const text of sets[0]) {
      const field = uniqueFields.get(digest(text));
      if (field && sets.every(s => s.has(text))) sharedLegacy.push({route,hash:field.hash,sample:field.sample,locales:[...locales]});
    }
  }
  const results = report.rows.map(row => {
    const sources = pages.get(row.route);
    const source = inspectRole(report,row,'source',sources,legalOriginals);
    const mapped = inspectRole(report,row,'mapped',sources,legalOriginals);
    const original = row.mapped === row.original ? mapped : inspectRole(report,row,'original',sources,legalOriginals);
    return {locale:row.locale,route:row.route,family:row.family,ok:source.ok && mapped.ok && original.ok,source,mapped,original};
  });
  const byLocale = {};
  for (const locale of locales) {
    const rows = results.filter(row => row.locale === locale);
    const verified = new Set(rows.flatMap(row => row.mapped.fieldReadings.filter(f => f.ok).map(f => f.hash)));
    byLocale[locale] = {urls:rows.length,equivalents:rows.filter(row => row.ok).length,
      source200:rows.filter(row => row.source.status === 200).length,mapped200:rows.filter(row => row.mapped.status === 200).length,
      original200:rows.filter(row => row.original.status === 200).length,distinctVerifiedFields:verified.size,
      missingFields:[...uniqueFields.values()].filter(f => !verified.has(f.hash)).map(f => f.sample)};
  }
  const reasons = {};
  for (const row of results) for (const failure of row.mapped.failures) (reasons[failure.check] ??= []).push(row.mapped.requested);
  const legacyTerms = results.filter(row => row.family === 'terms' && row.locale !== 'en').map(row => ({
    url:row.source.requested,verifiedLocalSections:legalSections(sourcePage(report,report.rows.find(r => r.source === row.source.requested)) ?? noPage,row.locale).filter(s => s.verified).length,
    totalSections:topics.length}));
  const deployments = role => [...new Set(report.rows.map(r => terminal(report,r[role]).doc?.page?.deployment).filter(Boolean))];
  const sourceDeployments = deployments('source'), targetDeployments = [...new Set([...deployments('mapped'),...deployments('original')])];
  const complete = report.coverage?.expected === 252 && !report.coverage.missing.length && !report.coverage.unexpected.length &&
    !report.coverage.duplicates && sourceDeployments.length <= 1 && targetDeployments.length <= 1;
  const summary = {ok:Boolean(complete && results.every(r => r.ok) && Object.values(byLocale).every(x => x.distinctVerifiedFields === uniqueFields.size)),
    target:report.targetOrigin === productionOrigin ? 'production' : 'fixture-or-preview',equivalents:results.filter(r => r.ok).length,
    requested:results.length,distinctPublishedFields:uniqueFields.size,publicDocumentRequests:Object.keys(report.documents).length,
    sourceDeployments,targetDeployments,byLocale};
  const sourceOnlyHeadings = report.rows.filter(r => sourcePage(report,r)?.fragments.length === 1).map(r => r.source);
  return {summary,legacyTerms,sharedLegacy,sourceOnlyHeadings,canonicalFailureUrls:reasons,results};
}
async function main() {
  const [output,target,...rest] = process.argv.slice(2);
  if (!output || rest.length) throw new Error('Usage: node scripts/verify-legacy-equivalents.mjs PRIVATE_OUTPUT.json [target-origin]');
  const report = await capture(target);
  const assessment = assess(report);
  await mkdir(dirname(output),{recursive:true});
  const tmp = output + '.' + randomUUID() + '.tmp';
  await writeFile(tmp,JSON.stringify({...report,...assessment}));
  await rename(tmp,output);
  const {ok,target:stage,equivalents,requested,publicDocumentRequests} = assessment.summary;
  console.log(JSON.stringify({ok,target:stage,equivalents,requested,publicDocumentRequests,output}));
  if (!ok) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {console.error(error.message);process.exitCode=1;});
}
