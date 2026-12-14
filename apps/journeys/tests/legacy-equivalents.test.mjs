import assert from 'node:assert/strict';
import test from 'node:test';
import {makeTripIntentHref} from '../lib/journey-flow/contracts.ts';
import {contentMetadata, publicMappingUrl, publicUrl} from '../lib/seo/migration-policy.ts';
import {
  approvedTarget, assess, capture, compareFields, documentEvidence, expectedRows,
  legalSections, productionOrigin, regionalCheck, sourceOrigin, verifyFamily,
} from '../scripts/verify-legacy-equivalents.mjs';

const fixture = 'http://127.0.0.1:4173';
const rows = expectedRows(fixture);
const rowFor = (locale,route) => rows.find(row => row.locale === locale && row.route === route);
function page(locale,markup) {
  return documentEvidence('<html lang="'+locale+'"><head><title>Public document</title></head><body><main>'+markup+'</main></body></html>',fixture);
}
const failed = result => result.failures.map(f => f.check);

test('pins all 36 public paths in each locale, including original and mapped aliases', () => {
  assert.equal(rows.length,252);
  assert.equal(new Set(rows.map(row => row.source)).size,252);
  for (const locale of new Set(rows.map(row => row.locale))) assert.equal(rows.filter(r=>r.locale===locale).length,36);
  assert.equal(rowFor('zh-hk','for-merchants').mapped,fixture+'/zh-HK/for-business');
  assert.equal(rowFor('ja','g/pilot-west-kowloon-waterfront').mapped,fixture+'/ja/g/3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f');
  assert.equal(approvedTarget(productionOrigin),productionOrigin);
  assert.equal(approvedTarget(fixture),fixture);
  assert.equal(approvedTarget('https://kinnso-vnz8u97g4-ynwaforevers-projects.vercel.app'),
    'https://kinnso-vnz8u97g4-ynwaforevers-projects.vercel.app');
  for (const bad of ['https://kinnso-vnz8u97g4-other.vercel.app',productionOrigin+'/?test=1','https://me@kinnso-os.vercel.app',fixture+'/internal']) {
    assert.throws(() => approvedTarget(bad));
  }
});

test('reads completed React boundaries without treating hidden, navigation or serialized strings as page proof', () => {
  const doc=documentEvidence('<html lang="ja"><body><main hidden><h1>Decoy</h1></main><main><!--$?--><template id="B:0"></template><h1>Loading</h1><!--/$--></main>'+
    '<div hidden id="S:0"><h1>旅のガイド</h1><p>本物の編集記事です。</p><nav>Navigation</nav></div><div hidden id="S:1"><h1>Unused</h1></div>'+
    '<script>$RC("B:0","S:0")</script><script>self.__next_f.push([1,"unpublished text"])</script></body></html>',fixture);
  assert.deepEqual(doc.fragments,['旅のガイド','本物の編集記事です。']);
  const separate=page('ja','<h1>規約</h1><details><summary>原文を表示</summary><p>Original English legal body</p></details>');
  assert.ok(separate.originalDetails[0].includes('Original English'));
  assert.ok(!separate.fragments.join(' ').includes('Original English'));
});

test('renders a nested streamed directory only after its placeholder and outer boundary resolve', () => {
  const html = '<html lang="en"><body><main><!--$?--><template id="B:0"></template>Loading<!--/$--></main>'+
    '<div hidden id="S:0"><h1>Creators</h1><template id="P:1"></template></div>'+
    '<div hidden id="S:1"><a href="/en/c/editorial">Editorial</a></div>'+
    '<div hidden id="S:2">Unpublished private fixture marker</div>'+
    '<script>$RS("S:1","P:1");$RC("B:0","S:0")</script></body></html>';
  const evidence = documentEvidence(html, fixture);
  assert.ok(evidence.blocks.some(block => block.tag === 'a' && block.path === '/en/c/editorial'));
  assert.ok(!evidence.fragments.includes('Unpublished private fixture marker'));
});

test('public planner requires question entry, an action and a local guide explanation, with feature gates intact', () => {
  const r=rowFor('ja','agent');
  const intro='<h1>旅行エージェント</h1><p>公開されたガイドを使って旅行の行程を計画します。</p>';
  const good=page('ja',intro+'<form><textarea placeholder="行き先や質問を入力"></textarea><button>送信</button></form>');
  assert.deepEqual(failed(verifyFamily(r,good,'mapped',good)),[]);
  const gate=page('ja',intro+'<input type="email"><a href="/en/sign-in">Sign in</a><button>送信</button>');
  assert.ok(failed(verifyFamily(r,gate,'mapped',good)).includes('public question entry'));
  const readOnly=page('ja',intro+'<textarea readonly>入力</textarea><button>Sign in</button>');
  assert.ok(failed(verifyFamily(r,readOnly,'mapped',good)).includes('localized planner action'));
});

test('a translated terms introduction or headings alone cannot satisfy the six section bodies', () => {
  const sections=[
    ['適用対象','クリエイターがガイドの公開やブランドのミッションに参加するときに適用されます。'],
    ['誠実な内容と開示','広告やアフィリエイトの関係がある場合は、読者に明確に伝えます。'],
    ['報酬と収益','報酬の料率を確認し、実績が確定してから精算します。'],
    ['アカウントとデータ','公開プロフィールの情報と個人データを管理してください。'],
    ['アカウントの終了','条件に反する行為があれば利用を停止し、可能な限り通知します。'],
    ['質問','ご質問はメールでお問い合わせください。'],
  ];
  const head='<h1>クリエイター規約</h1><p>本規約の内容を確認してください。</p>';
  const render=list=>page('ja',head+list.map(([h,p])=>'<h2>'+h+'</h2><p>'+p+'</p>').join(''));
  assert.equal(legalSections(render(sections),'ja').filter(s=>s.verified).length,6);
  const partial=sections.map(([h,p],i)=>[h,i===1?'You must disclose paid advertising.':p]);
  assert.deepEqual(legalSections(render(partial),'ja').filter(s=>!s.verified).map(s=>s.topic),['disclosure']);
  assert.equal(legalSections(render(sections.map(([h])=>[h,''])),'ja').filter(s=>s.verified).length,0);
});

test('the same pilot creator display name cannot establish the wrong public profile', () => {
  const r=rowFor('en','c/pilot-zhtw');
  const wrong=page('en','<h1>Kinnso demo routes</h1><h2>Published guides</h2><a href="/en/g/3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f">West Kowloon</a>');
  assert.ok(failed(verifyFamily(r,wrong,'mapped',wrong)).includes('creator profile identity'));
  const right=page('en','<h1>Kinnso demo routes</h1><h2>Published guides</h2><a href="/en/g/4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f80">Taipei 101</a>');
  assert.deepEqual(failed(verifyFamily(r,right,'mapped',wrong)),[]);
});

test('checks translated primary record fields against the separately opened original', () => {
  const r=rowFor('ko','destinations/dadaocheng');
  const original=page('ko','<h1>大稻埕（合成示範）（合成示範）</h1><p>Synthetic network demo destination.</p>');
  const localized=page('ko','<h1>다다오청 시범 지역</h1><p>시범 네트워크에 등록한 여행지입니다.</p>');
  const paired=compareFields(r,{page:localized,originalPage:original});
  assert.equal(paired.length,2);
  assert.ok(paired.every(f=>f.ok && f.changed));
  assert.ok(compareFields(r,{page:original}).every(f=>!f.ok));
  assert.ok(compareFields(r,{page:localized}).every(f=>!f.ok));
  const truncated=page('ko','<h1>다다오청 시범 지역</h1>');
  assert.ok(compareFields(r,{page:truncated,originalPage:original}).some(f=>!f.ok));
});

test('Taiwanese and Cantonese body evidence cannot be interchanged under a valid regional tag', () => {
  const hk=page('zh-Hant-HK','<h1>創作者</h1><p>我哋幫你睇吓邊個地方值得去。</p>');
  const tw=page('zh-Hant-TW','<h1>創作者</h1><p>我們協助你探索值得造訪的地方。</p>');
  assert.equal(regionalCheck('zh-tw',tw,{'zh-tw':tw,'zh-hk':hk}),null);
  assert.equal(regionalCheck('zh-tw',hk,{'zh-tw':tw,'zh-hk':hk}).copiedFrom,'zh-hk');
});

test('bounded transport uses anonymous source reads, refuses offsite hops and follows the mixed-case guide chain', async () => {
  const sourceCalls=[],targetCalls=[];
  const r=rowFor('zh-hk','g/pilot-west-kowloon-waterfront');
  const bad=rowFor('ja','about');
  const html='<html lang="en"><body><main><h1>Public test document</h1></main></body></html>';
  const response=()=>new Response(html,{headers:{'content-type':'text/html'}});
  const redirect=location=>new Response(null,{status:307,headers:{location}});
  const get=async (url,options)=>{
    assert.equal(options.method,'GET');assert.equal(options.redirect,'manual');
    assert.equal(new URL(url).origin,fixture);
    targetCalls.push(url);
    if (url===bad.original) return redirect('https://example.invalid/offsite');
    if (url===r.original) return redirect('/zh-HK/'+r.route);
    if (url===fixture+'/zh-HK/'+r.route) return redirect(new URL(r.mapped).pathname);
    return response();
  };
  const anonymous=async(url,options)=>{
    assert.equal(new URL(url).origin,sourceOrigin);assert.equal(options.credentials,'omit');
    sourceCalls.push(url);return response();
  };
  const inventory={urls:[...rows.map(row=>row.source).slice(1),sourceOrigin+'/en/unexpected'],shards:[]};
  const report=await capture(fixture,async()=>inventory,get,anonymous);
  assert.equal(sourceCalls.length,252);
  assert.equal(sourceCalls.includes(sourceOrigin+'/en/unexpected'),false);
  assert.ok(targetCalls.length<380);
  assert.deepEqual(report.paths[r.original].chain,[r.original,fixture+'/zh-HK/'+r.route,r.mapped]);
  assert.match(report.paths[bad.original].error,/Unapproved redirect/);
  const result=assess(report);
  assert.equal(result.summary.ok,false);
  assert.equal(result.summary.distinctPublishedFields,79);
  assert.equal(report.coverage.missing.length,1);
  assert.equal(result.results.length,252);
});


test('replays a real two-way reading switch with no network or submissions', {
  skip:process.env.CHECK_PUBLIC_READING_BROWSER !== '1' && 'Set CHECK_PUBLIC_READING_BROWSER=1 to run the headless browser fixture',
}, async () => {
  const record=rowFor('ko','destinations/dadaocheng');
  const primary=['다다오청 시범 지역','시범 네트워크에 등록한 여행지입니다.'];
  const original=['大稻埕（合成示範）（合成示範）','Synthetic network demo destination.'];
  const markup='<html lang="ko"><body><main><h1>'+primary[0]+'</h1><p>'+primary[1]+'</p><button aria-pressed="false">원문 보기</button></main>'+
    '<script>const versions='+JSON.stringify([primary,original])+';document.querySelector("button").onclick=function(){'+
    'const mode=this.getAttribute("aria-pressed")==="false";this.setAttribute("aria-pressed",String(mode));this.textContent=mode?"번역문 보기":"원문 보기";'+
    'const [h,p]=versions[Number(mode)];document.querySelector("h1").textContent=h;document.querySelector("p").textContent=p;};</script></body></html>';
  const absent=()=>new Response(null,{status:404});
  const get=async url=>url===record.mapped?new Response(markup,{headers:{'content-type':'text/html; charset=utf-8'}}):absent();
  const report=await capture(fixture,async()=>({urls:rows.map(row=>row.source),shards:[]}),get,async()=>absent());
  const doc=report.documents[record.mapped];
  assert.equal(doc.switchError,undefined);
  assert.deepEqual(report.switches,{documents:1,assets:0});
  assert.equal(doc.defaultReading.blocks[0].text,primary[0]);
  assert.equal(doc.originalPage.blocks[0].text,original[0]);
  assert.ok(compareFields(record,doc).every(f=>f.ok && f.changed));
});


test('a successful document response still fails for a home fallback or untranslated editorial paragraph', () => {
  const home=rowFor('ja',''), about=rowFor('ja','about');
  const good=page('ja','<h1>旅のコミュニティについて</h1><p>クリエイターが旅行ガイドを公開し、旅の知識を共有します。</p>');
  const wrong=page('ja','<h1>旅のコミュニティについて</h1><p>クリエイターが旅行ガイドを公開し、旅の知識を共有します。</p>'+
    '<p>The creator reviews your request before confirming a booking.</p>');
  const documents={},paths={};
  for(const row of [home,about]) for(const url of [row.source,row.mapped]) {
    documents[url]={url,status:200,page:url===about.source?good:wrong};
    paths[url]={chain:[url]};
  }
  const report=assess({targetOrigin:fixture,rows:[home,about],documents,paths});
  const checked=report.results.find(r=>r.route==='about').mapped;
  assert.equal(checked.status,200);
  assert.ok(failed(checked).includes('distinct from home fallback'));
  assert.ok(failed(checked).includes('localized substantive public copy'));
  const missing=page('en','<h1>Content unavailable</h1>');
  assert.ok(failed(verifyFamily(rowFor('en','about'),missing,'mapped',good)).includes('visible page heading'));
});

test('contextual Studio links preserve legacy canonical URLs and never become legacy index targets', () => {
  const aliases = {'zh-hk':'zh-HK', 'zh-tw':'zh-tw', 'zh-cn':'zh-cn', en:'en', ja:'ja', ko:'ko', th:'th'};
  const article = 'articles/destinations/fixture-reading';
  const canonical = 'https://www.kinnso.ai/en/' + article;
  const languages = Object.fromEntries(Object.keys(aliases).map(locale => [
    locale, 'https://www.kinnso.ai/' + locale + '/' + article,
  ]));
  const metadata = contentMetadata({
    id:'fixture-reading', kind:'article', title:'Fixture reading', description:'A local acceptance fixture.',
    canonicalUrl:canonical, locales:languages,
  });
  assert.deepEqual(metadata.alternates, {canonical, languages:{...languages, 'x-default':canonical}});
  assert.deepEqual(metadata.robots, {index:false, follow:false});

  for (const [locale, mapped] of Object.entries(aliases)) {
    const context = {planSource:'place', cityId:'Q1490', placeId:'Q615183', destinationId:null, locale:mapped};
    const path = makeTripIntentHref(mapped, context);
    const planner = new URL(path, fixture);
    assert.equal(planner.pathname, '/' + (mapped === 'zh-HK' ? 'zh-HK' : 'en') + '/workroom/plan');
    assert.deepEqual(Object.fromEntries(planner.searchParams), {planSource:'place', cityId:'Q1490', placeId:'Q615183'});
    assert.equal(new URL(rowFor(locale,'').original).pathname, '/' + locale);
    assert.throws(() => publicMappingUrl('https://kinnso-os.vercel.app' + planner.pathname), /Invalid public content URL/);
    assert.throws(() => publicMappingUrl('https://kinnso-os.vercel.app' + path), /Invalid public content URL/);
    assert.equal(publicUrl(sourceOrigin + '/' + locale + '/' + article), sourceOrigin + '/' + locale + '/' + article);
    assert.ok(rows.filter(row => row.locale === locale).every(row => !new URL(row.mapped).pathname.includes('/workroom')));
  }
});
