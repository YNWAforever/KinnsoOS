import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const guideId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const origin = 'http://public-controls.test';
const readings = {
  'Guide city': 'ガイドの都市', 'Itinerary overview': '旅程の概要',
  'Guide title': 'ガイドの題名', 'Guide summary': 'ガイドの要約', 'Day title': '日程の題名',
  'Stop title': '立ち寄り先の名前', 'Stop directions': '立ち寄り先の案内',
  'Creator name': '作者の表示名', 'Creator bio': '作者の紹介',
  'Destination name': '目的地の名前', 'Destination description': '目的地の紹介',
  'Merchant name': '店舗の表示名', 'Merchant tagline': '店舗の紹介', 'Merchant city': '店舗の都市',
};
let script: string;

test.beforeAll(async () => {
  const result = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../../', import.meta.url)), loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {PublishedReadingProvider} from './lib/seo/catalogue-readings/PublishedText';
      import {PublicGuideContent} from './lib/seo/PublicGuideContent';
      import {PublicCreatorContent} from './lib/seo/PublicCreatorContent';
      import {PublicDestinationDetail,PublicDestinationIndex} from './lib/seo/PublicDestinationContent';
      import {PublicMerchantContent} from './lib/seo/PublicMerchantContent';
      import {AppContext} from './app/travel/ui';
      import {BookingRequestPanel} from './app/travel/BookingRequestPanel';
      import {ContentHonestyBadge} from './app/travel/ContentHonestyBadge';
      const [,locale,view]=location.pathname.split('/');
      const id=${JSON.stringify(guideId)};
      const query=new URLSearchParams(location.search);
      const native=query.has('native');
      const table=query.has('readings') ? ${JSON.stringify(readings)} : {};
      const creator={id,handle:'public-creator',name:'Creator name',bio:'Creator bio',
        guides:[{id,title:'Guide title'}],page:1,hasMore:false};
      const publication={city:'Guide city',summary:'Itinerary overview'};
      const guide={publication,kind:'itinerary',id,title:'Guide title',creator,version:1,publishedAt:'2026-03-14T00:00:00Z',
        days:[{id:'day',title:'Day title',stops:[{id:'stop',title:'Stop title',description:'Stop directions'}]}]};
      const destination={slug:'published-city',name:'Destination name',description:'Destination description',guideCount:1,experienceCount:0};
      const empty={status:'empty',items:[]};
      const related={walk:{status:'omitted'},guides:{status:'ready',items:creator.guides},experiences:empty,sessions:empty,
        articles:{status:'ready',items:[{canOpen:true,href:'/'+locale+'/articles/destinations/article',title:'記事の見出し'}]}};
      const merchant={companyName:'Merchant name',city:'Merchant city',tagline:'Merchant tagline'};
      const views={
        guide:<><ContentHonestyBadge guideId={id} locale={native ? undefined : locale}/><PublicGuideContent locale={locale} guide={guide}/>
          <BookingRequestPanel guideId={id} locale={native ? undefined : locale}/></>,
        summary:<PublicGuideContent locale={locale} guide={{kind:'summary',id,title:'Guide title',summary:'Guide summary',publication:{...publication,summary:'Guide summary'}}}/>,
        creator:<PublicCreatorContent locale={locale} creator={creator}/>,
        destinations:<PublicDestinationIndex locale={locale} page={1} hasNext={false} destinations={[destination]}/>,
        destination:<PublicDestinationDetail locale={locale} destination={destination} related={related}/>,
        merchant:<PublicMerchantContent locale={locale} merchant={merchant} experiences={[]}/>,
      };
      createRoot(document.getElementById('root')).render(
        <PublishedReadingProvider locale={locale} readings={table}>
          {native ? <AppContext.Provider value={{locale, href:path=>'/'+locale+'/'+path}}>{views[view]}</AppContext.Provider> : views[view]}
        </PublishedReadingProvider>);
    ` },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [{
      name: 'omitted-server-walk',
      setup(build) {
        // This fixture omits the optional walk. Its server reader uses Node's hashing API.
        build.onResolve({filter: /\/walks\/DestinationWalk$/}, () => ({path:'walk',namespace:'omitted'}));
        build.onLoad({filter: /.*/, namespace:'omitted'}, () => ({
          contents: "export function DestinationWalk(){throw Error('unexpected walk')} export {DestinationWalk as DestinationWalkEntry}",
        }));
      },
    }],
  });
  script = result.outputFiles[0].text;
});

type Options = { readings?: boolean; native?: boolean; badge?: Record<string, unknown>; requests?: string[]; sessionError?: boolean };
async function mount(page: Page, locale: string, view: string, options: Options = {}) {
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    expect(url.origin).toBe(origin);
    expect(request.method()).toBe('GET');
    if (request.isNavigationRequest()) return route.fulfill({
      contentType: 'text/html', body: '<!doctype html><html lang="' + locale + '"><main id="root"></main></html>',
    });
    if (url.pathname === '/api/session') return route.fulfill({
      status: options.sessionError ? 503 : 200, json: { ok: !options.sessionError, data: null },
    });
    if (url.pathname === '/api/booking-requests') return route.fulfill(options.requests
      ? { json: { ok: true, data: { actorId, items: options.requests.map((status, i) => ({
          guideId, id: String(i), startsOn: '2027-01-11', endsOn: null, partySize: 2, status,
        })) } } }
      : { status: 401, json: { ok: false } });
    if (url.pathname.endsWith('/honesty')) return route.fulfill({
      json: { ok: true, data: { status: 'unverified', rightsBasis: 'unknown', ...options.badge } },
    });
    if (url.pathname.endsWith('/unavailable')) return route.fulfill({json:{ok:true,data:{ranges:[]}}});
    throw new Error('Unexpected fixture request ' + url.pathname);
  });
  const url = new URL('/' + locale + '/' + view, origin);
  if (options.readings) url.searchParams.set('readings', '1');
  if (options.native) url.searchParams.set('native', '1');
  await page.goto(url.href);
  await page.addScriptTag({ content: script });
}

const variants = [
  ['en', 'Request a date with the author', 'Unverified author-published', 'en', 'Sign in to request a date'],
  ['zh-HK', '向作者預約日期', '作者發布・未核實', 'zh-HK', '登入後提出預約'],
  ['zh-tw', '向作者預約日期', '作者發布・尚未查證', 'en', '登入以預約日期（英文）'],
  ['zh-cn', '向作者预约日期', '作者发布 · 未核实', 'en', '登录以预约日期（英语）'],
  ['ja', '作者に日程をリクエスト', '作者が公開・未確認', 'en', 'ログインして日程をリクエスト（英語）'],
  ['ko', '작성자에게 일정 요청', '작성자가 게시함 · 미확인', 'en', '로그인하여 일정 요청(영어)'],
  ['th', 'ขอนัดหมายกับผู้เขียน', 'เผยแพร่โดยผู้เขียน · ยังไม่ผ่านการตรวจสอบ', 'en', 'เข้าสู่ระบบเพื่อขอนัดหมาย (ภาษาอังกฤษ)'],
];
for (const [locale, heading, status, account, signIn] of variants) {
  test('public guide controls and signed-out handoffs in ' + locale, async ({page}) => {
    await mount(page, locale, 'guide');
    const panel = page.getByTestId('booking-request-panel');
    await expect(panel.getByRole('heading')).toHaveText(heading);
    await expect(page.getByTestId('content-honesty-label')).toHaveText(status);
    const next = '/' + locale + '/g/' + guideId;
    await expect(panel.getByRole('link', {name:signIn,exact:true})).toHaveAttribute('href',
      '/' + account + '/sign-in?next=' + encodeURIComponent(next));
    await expect(panel.locator('a').first()).toHaveAttribute('href', '/' + account + '/requests');
    const bookmark = page.locator('a[href*="bookmark%3D1"]');
    await expect(bookmark).toHaveAttribute('href', '/' + account + '/sign-in?next=' + encodeURIComponent(next + '?bookmark=1'));
    if (locale !== account) await expect(bookmark).toContainText(/英[文語语]|영어|ภาษาอังกฤษ/);
    await expect(page.locator('.published-reading-switch')).toHaveCount(0);
    await expect(page.getByRole('heading', {name:'Guide title',exact:true})).toBeVisible();
  });
}

test('verified date, booking states and failed bookmark reads are distinct in Japanese', async ({page}) => {
  await mount(page, 'ja', 'guide', { badge:{status:'verified',sourceCount:2,placeVerifiedAt:'2026-03-14'},
    requests:['requested','paid','unexpected'], sessionError:true });
  const date = new Intl.DateTimeFormat('ja',{timeZone:'UTC',year:'numeric',month:'short',day:'numeric'}).format(new Date('2026-03-14'));
  await expect(page.getByTestId('content-honesty-note')).toHaveText('出典2件 · 場所の情報の確認日：' + date);
  await expect(page.getByTestId('booking-request-row')).toHaveText([
    /2人 · クリエイターの返信待ち/, /2人 · 支払い済み・予約確定/, /2人 · 状態を確認できません/,
  ]);
  await expect(page.getByLabel('希望開始日')).toBeVisible();
  await expect(page.getByRole('alert').filter({hasText:'保存状態を確認できませんでした'})).toBeVisible();
});

test('an attestation preserves its limited status and translated rights basis', async ({page}) => {
  await mount(page, 'zh-cn', 'guide', {badge:{status:'attested',rightsBasis:'licensed'}});
  await expect(page.getByTestId('content-honesty-label')).toHaveText('作者已声明');
  await expect(page.getByTestId('content-honesty-rights')).toHaveText('已获授权的内容');
  await expect(page.getByTestId('content-honesty-note')).toContainText('来源和地点信息仍未核实');
});

test('the native workspace supplies its language when the control has no explicit locale', async ({page}) => {
  await mount(page, 'zh-HK', 'guide', {native:true,badge:{status:'verified'}});
  await expect(page.getByTestId('content-honesty-note')).toHaveText('來源數未提供 · 地點核實日期未提供');
  await expect(page.getByRole('link',{name:'登入後提出預約'})).toHaveAttribute('href',
    '/zh-HK/sign-in?next=' + encodeURIComponent('/zh-HK/g/' + guideId));
});

test('sample content retains its explicit Thai disclosure', async ({page}) => {
  await mount(page,'th','guide',{badge:{status:'synthetic'}});
  await expect(page.getByTestId('content-honesty-label')).toHaveText('เนื้อหาตัวอย่าง');
  await expect(page.getByTestId('content-honesty-note')).toContainText('ไม่ใช่เนื้อหาบรรณาธิการจริง');
});

const fieldsByView = {
  guide:['Guide title','Guide city','Itinerary overview','Creator name','Day title','Stop title','Stop directions'],
  summary:['Guide title','Guide city','Guide summary'], creator:['Creator name','Creator bio','Guide title'],
  destinations:['Destination name','Destination description'],
  destination:['Destination name','Destination description','Guide title'],
  merchant:['Merchant name','Merchant city','Merchant tagline'],
} satisfies Record<string, (keyof typeof readings)[]>;
for (const [view, fields] of Object.entries(fieldsByView)) {
  test(view + ' switches published fields without changing source links or content', async ({page}) => {
    await mount(page,'ja',view,{readings:true});
    const toggle = page.locator('.published-reading-switch');
    const root = page.locator('#root');
    for (const field of fields) await expect(root.getByText(readings[field],{exact:true})).toBeVisible();
    if (view === 'guide' || view === 'summary') {
      await expect(root.getByText(/閲覧用の翻訳を表示しています/)).toBeVisible();
      const json = await root.locator('script[type="application/ld+json"]').textContent();
      expect(JSON.parse(json ?? 'null')?.name).toBe('Guide title');
    }
    if (view === 'destination') await expect(root.getByRole('link',{name:'記事の見出し'})).toHaveAttribute('lang','ja');
    const hrefs = () => root.locator('a').evaluateAll(links => links.map(link => link.getAttribute('href')));
    const before = (await hrefs()).filter(href => !href?.includes('sign-in'));
    await toggle.click();
    for (const field of fields) await expect(root.getByText(field,{exact:true})).toBeVisible();
    if (view === 'guide' || view === 'summary') await expect(root.getByText('作者が公開した原文を表示しています。')).toBeVisible();
    expect((await hrefs()).filter(href => !href?.includes('sign-in'))).toEqual(before);
    await toggle.click();
    await expect(root.getByText(readings[fields[0]],{exact:true})).toBeVisible();
  });
}
