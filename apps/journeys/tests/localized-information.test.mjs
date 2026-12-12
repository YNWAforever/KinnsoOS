import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { readPublicPlannerCatalogue } from '../lib/seo/localized-information-planner.ts';
import { matchPlannerGuides } from '../lib/seo/localized-information-planner-match.ts';

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../lib/seo/LocalizedInformation.tsx', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
});
const require = createRequire(import.meta.url);
function renderer(env = {}, fetcher = async () => { throw Error("unexpected read"); }) {
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, { require, module, exports: module.exports, process: { env }, URL, URLSearchParams, Buffer, AbortSignal, TextDecoder, fetch: fetcher });
  const { LocalizedInformation, localizedInformationTitle: title, localizedInformationDescription: description } = module.exports;
  const render = (locale, path, props = {}) => renderToStaticMarkup(createElement(LocalizedInformation, { locale, path, ...props }));
  const renderAgent = async (locale, props = {}) => {
    const stream = await renderToReadableStream(createElement(LocalizedInformation, { locale, path: 'agent', ...props }));
    await stream.allReady;
    return new Response(stream).text();
  };
  return { title, description, render, renderAgent };
}

const site = renderer();
const extra = ['ja', 'ko', 'th', 'zh-cn', 'zh-tw'];
const locales = ['en', 'zh-HK', ...extra];
const paths = ['about', 'contact', 'for-creators', 'for-business', 'legal/creator-terms'];
const catalog = {
  KINNSO_ENVIRONMENT: 'local', KINNSO_SUPABASE_URL: 'http://localhost:58421',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'http://localhost:58421', KINNSO_LEGACY_AUTH_ORIGIN: 'http://localhost:58421',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
};

test('five shared information bodies supply their own metadata and one correctly nested heading in all seven languages', () => {
  for (const locale of locales) {
    for (const path of paths) {
      const html = site.render(locale, path);
      assert.equal(html.match(/<h1\b/g)?.length, 1, `${locale}/${path}`);
      assert.doesNotMatch(html, /<(?:main|header|footer)\b/);
      assert.ok(site.title(locale, path).length > 0);
      const description = site.description(locale, path);
      assert.ok(description.length > 0 && html.includes(renderToStaticMarkup(description)), `description for ${locale}/${path}`);
      if (!extra.includes(locale)) {
        const embedded = site.render(locale, path, { embedded: true });
        assert.doesNotMatch(embedded, /<h1\b/);
        assert.match(embedded, /<h2 id="localized-information-/);
      }
    }
  }
});

test('contact, creator onboarding and mission briefs retain real destinations and label the workspace language', () => {
  const languages = { ja: '英語', ko: '영어', th: 'ภาษาอังกฤษ', 'zh-cn': '香港繁体中文', 'zh-tw': '香港繁體中文' };
  for (const locale of locales) {
    const contact = site.render(locale, 'contact');
    assert.match(contact, /href="mailto:business@kinnso\.ai"[^>]*>[^<]*business@kinnso\.ai<\/a>/);
    const target = locale.startsWith('zh-') ? 'zh-HK' : 'en';
    for (const [path, task] of [['about', 'studio'], ['for-creators', 'studio'], ['for-business', 'merchant?section=post']]) {
      const html = site.render(locale, path);
      const anchor = html.match(/<a\b[^>]*>[^<]*<\/a>/g).find(link => link.includes(`href="/${target}/${task}"`));
      assert.ok(anchor, `${locale}/${path} → ${task}`);
      if (locale !== target) assert.ok(anchor.includes(languages[locale]));
      assert.doesNotMatch(html, /<form|href="\/api\//);
    }
    assert.ok(site.render(locale, 'for-creators').includes(`href="/${locale}/legal/creator-terms"`));
    assert.ok(site.render(locale, 'for-business').includes(`href="/${locale}/contact"`));
  }
});

test('the complete published English draft stays intact alongside each six-clause reading translation', () => {
  const english = site.render('en', 'legal/creator-terms');
  const clauses = [...english.matchAll(/<section><h2>(.*?)<\/h2><p>(.*?)<\/p><\/section>/gs)];
  assert.equal(clauses.length, 6);
  const text = clauses.flatMap(([, heading, body]) => [heading, body].map(value => value.replace(/<[^>]*>/g, '').replaceAll('&amp;', '&')));
  // Digest of the six headings and paragraphs in the published v1 CreatorTermsView.
  assert.equal(createHash('sha256').update(text.join('\n')).digest('hex'), '3a347bcb8abc32b07daf78abc735c0c7a359a062fa55d341d9376ef1cc9b4134');
  const original = clauses.map(match => match[0]).join('');
  for (const locale of locales.filter(value => value !== 'en')) {
    const html = site.render(locale, 'legal/creator-terms');
    const [reading, disclosure] = html.split('<details>');
    assert.equal(reading.match(/<section>/g)?.length, 6);
    assert.doesNotMatch(reading, /Who these terms cover/);
    assert.match(reading, /href="mailto:business@kinnso\.ai"/);
    assert.ok(reading.includes(renderToStaticMarkup(site.description(locale, 'legal/creator-terms'))));
    assert.match(disclosure, /^<summary>[^<]+<\/summary>/);
    assert.ok(disclosure.includes(`<div lang="en">${original}</div></details>`), locale);
  }
});

const creatorId = '11111111-1111-4111-8111-111111111111';
const guideId = '22222222-2222-4222-8222-222222222222';
const privateCreator = '33333333-3333-4333-8333-333333333333';
const cityQuestions = {
  en: 'What can I see in Hong Kong?', 'zh-HK': '香港有咩地方可以行下？', ja: '香港で散歩するならどこがおすすめですか？',
  ko: '홍콩에서 어디를 걸으면 좋을까요?', th: 'ช่วยแนะนำที่เที่ยวในฮ่องกงหน่อย',
  'zh-cn': '我想去香港散步，有什么推荐？', 'zh-tw': '我想去香港散步，有什麼推薦？',
};

function publishedCatalogue() {
  const requests = [];
  async function fetcher(input, init) {
    const url = new URL(input);
    requests.push(url);
    assert.equal(init.method, 'GET');
    assert.equal(url.origin, catalog.KINNSO_SUPABASE_URL);
    assert.equal(init.body, undefined);
    const guide = {
      id: guideId, title: 'Harbour architecture', summary: 'Follow the harbour waterfront.', city: 'Hong Kong',
      cover_url: null, saves_count: 1, published_at: '2026-01-01T00:00:00Z', creator_id: creatorId, creator_handle: 'writer',
    };
    if (url.pathname === '/rest/v1/guides') {
      assert.equal(url.searchParams.get('status'), 'eq.published');
      assert.equal(url.searchParams.get('limit'), '36');
      return Response.json([
        guide, { ...guide, id: '44444444-4444-4444-8444-444444444444', creator_id: privateCreator },
        { ...guide, id: '55555555-5555-4555-8555-555555555555', summary: 'Synthetic pilot route.' },
      ]);
    }
    if (url.pathname === '/rest/v1/creators') {
      assert.equal(url.searchParams.get('status'), 'eq.active');
      assert.equal(url.searchParams.get('public_profile'), 'not.is.null');
      return Response.json([{ id: creatorId }]);
    }
    assert.equal(url.pathname, '/rest/v1/destination_index');
    const offset = Number(url.searchParams.get('offset'));
    // Both pages advertise more data. A third page would exceed the request budget.
    return Response.json(Array.from({ length: 13 }, (_, n) => ({
      slug: offset + n === 0 ? 'hong-kong' : 'place-' + (offset + n),
      name: offset + n === 0 ? 'Hong Kong' : 'Place ' + (offset + n),
      match_terms: offset + n === 0 ? ['Fragrant Harbour'] : [],
      guide_count: 1, experience_count: 0, description: null, hero_image_url: null, latest_published_at: null,
    })));
  }
  return { requests, fetcher };
}

test('bounded public GETs supply recommendations for natural questions in every locale and exclude ineligible guides', async () => {
  for (const locale of locales) {
    const { requests, fetcher } = publishedCatalogue();
    const catalogue = await readPublicPlannerCatalogue(locale, catalog, fetcher);
    assert.equal(catalogue.available, true);
    assert.equal(requests.length, 4);
    assert.deepEqual(catalogue.guides.map(guide => guide.id), [guideId]);
    const answer = matchPlannerGuides(cityQuestions[locale], locale, catalogue.guides);
    assert.equal(answer.destinationMatch, true, locale);
    assert.deepEqual(answer.guides.map(guide => guide.id), [guideId]);
    assert.equal(matchPlannerGuides('Fragrant Harbour', locale, catalogue.guides).destinationMatch, true);
    assert.equal(matchPlannerGuides('Where can I see architecture?', locale, catalogue.guides).guides[0].id, guideId);
    assert.deepEqual(matchPlannerGuides('Atlantis xyzzy', locale, catalogue.guides).guides, []);
    assert.equal(requests.length, 4, 'asking another question uses only local cards');
  }
  const failure = await readPublicPlannerCatalogue('ja', catalog, async () => new Response(null, { status: 503 }));
  assert.equal(failure.available, false);
  const empty = await readPublicPlannerCatalogue('ja', catalog, async () => Response.json([]));
  assert.deepEqual(empty, { available: true, guides: [] });
});

test('all seven agents have an unnamed public question field and accessible status independent of the signed-in feature', async () => {
  const nativeOff = renderer(catalog, publishedCatalogue().fetcher);
  const nativeOn = renderer({ ...catalog, KINNSO_ENABLED_CAPABILITIES: 'agent' }, publishedCatalogue().fetcher);
  for (const locale of locales) {
    const native = locale === 'en' || locale === 'zh-HK';
    const closed = await nativeOff.renderAgent(locale, { embedded: native });
    const opened = await nativeOn.renderAgent(locale, { embedded: native });
    for (const html of [closed, opened]) {
      assert.match(html, /<label for="public-travel-question">[^<]+<\/label>/);
      const field = html.match(/<textarea\b[^>]*>/)[0];
      assert.match(field, /id="public-travel-question"/);
      assert.doesNotMatch(field, /\bname=/);
      assert.match(html, /role="status"/);
      assert.match(html, /<button[^>]*type="submit"[^>]*>[^<]+<\/button>/);
      assert.ok(html.includes(renderToStaticMarkup(nativeOff.description(locale, 'agent'))));
      assert.doesNotMatch(html, /<main|method="post"|\/api\//);
      if (native) {
        assert.doesNotMatch(html, /<h1\b/);
        assert.match(html, /<h2 id="localized-information-agent"/);
      } else {
        assert.equal(html.match(/<h1\b/g)?.length, 1);
      }
    }
    if (!native) {
      const target = locale.startsWith('zh-') ? 'zh-HK' : 'en';
      assert.ok(!closed.includes(`href="/${target}/agent"`));
      assert.ok(opened.includes(`href="/${target}/agent"`));
    }
  }
});
// Run the actual client form handlers with hook state held between renders. Unit
// CI can exercise submission and focus without a browser binary or any network.
const formBundle = await build({
  entryPoints: [fileURLToPath(new URL('../lib/seo/localized-information-planner-form.tsx', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
});
const { default: pageCopy } = await import('../lib/seo/localized-information-copy.json', { with: { type: 'json' } });

function mountForm(locale, catalogue) {
  let index = 0;
  let focused = false;
  const state = [];
  const input = {value: '', focus() { focused = true; }};
  const hooks = {
    useState(initial) {
      const slot = index++;
      if (!(slot in state)) state[slot] = initial;
      return [state[slot], next => { state[slot] = next; }];
    },
    useRef: () => ({current: input}),
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useMemo: derive => derive(),
  };
  const module = { exports: {} };
  runInNewContext(formBundle.outputFiles[0].text, {
    module, exports: module.exports, require: name => name === 'react' ? hooks : require(name),
  });
  const render = () => {
    index = 0;
    return module.exports.PublicPlannerForm({ locale, catalogue, labels: pageCopy[locale].agent });
  };
  function find(node, match) {
    if (!node || typeof node !== 'object') return null;
    if (match(node)) return node;
    for (const child of [node.props?.children].flat(Infinity)) {
      const result = find(child, match);
      if (result) return result;
    }
    return null;
  }
  const ask = value => {
    find(render(), el => el.type === 'textarea').props.ref.current.value = value;
    let prevented = false;
    find(render(), el => el.type === 'form').props.onSubmit({ preventDefault() { prevented = true; } });
    assert.ok(prevented);
    return renderToStaticMarkup(render());
  };
  const next = () => {
    find(render(), el => el.type === 'button' && el.props.type === 'button').props.onClick();
    assert.ok(focused);
    assert.equal(input.value, '');
    return renderToStaticMarkup(render());
  };
  return { ask, next };
}

test('client submissions retain the question locally, link a matching source, report no match, and focus the next question', async () => {
  for (const locale of locales) {
    const { requests, fetcher } = publishedCatalogue();
    const catalogue = await readPublicPlannerCatalogue(locale, catalog, fetcher);
    const form = mountForm(locale, catalogue);
    const html = form.ask(cityQuestions[locale]);
    assert.ok(html.includes('<q>' + cityQuestions[locale] + '</q>'));
    assert.ok(html.includes(`href="/${locale}/g/${guideId}"`));
    assert.ok(!html.includes('href="/' + locale + '/agent?'));
    assert.ok(form.next().includes('<textarea'));
    const empty = form.ask('Atlantis xyzzy');
    assert.ok(empty.includes(pageCopy[locale].agent.noMatch));
    assert.doesNotMatch(empty, /href="[^"]+\/g\//);
    const reset = form.next();
    assert.ok(!reset.includes('Atlantis xyzzy'));
    assert.equal(requests.length, 4);
  }
});