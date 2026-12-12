import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { build } from 'esbuild';
import { actionAvailable } from '../lib/public-actions/policy.ts';
import { actionLabels } from '../lib/public-actions/labels.ts';
import { publicLanguages } from '../lib/seo/public-language.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const server = await build({
  stdin: { resolveDir: root, contents: `
    export * from './lib/seo/PublicCreatorContent';
    export * from './lib/seo/PublicMerchantContent';
    export * from './lib/seo/PublicSessionContent';
    export * from './lib/public-actions/PublicActionForm';
  ` },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'next/link'],
});
const backend = 'https://fixture.supabase.co';
const id = '44444444-4444-4444-8444-444444444444';
const env = {
  KINNSO_SITE_URL: 'https://journeys.example', KINNSO_SUPABASE_URL: backend,
  KINNSO_APPROVED_SUPABASE_ORIGIN: backend, KINNSO_LEGACY_AUTH_ORIGIN: backend,
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', KINNSO_SUPABASE_SECRET_KEY: 'sb_secret_test',
  ENQUIRY_SUBMISSION_SECRET: '{{SECRET_l4u7scp0}}',
};

function components(overrides = {}) {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', server.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports, { env: { ...env, ...overrides } },
  );
  return module.exports;
}
const creator = { id, name: 'Author <script>', handle: 'author', guides: [] };
const merchant = { id, companyName: 'A café', slug: 'cafe' };
const session = { id, title: 'A session', slug: 'session', startsAt: '2099-01-01T00:00:00Z', durationMinutes: 25, status: 'scheduled' };
function pages(locale, overrides = {}) {
  const ui = components(overrides);
  const config = { ...env, ...overrides };
  const render = (component, props) => renderToStaticMarkup(createElement(component, { locale, ...props }));
  return {
    creator: render(ui.PublicCreatorContent, { creator, canEnquire: actionAvailable('creator_collab', config) }),
    merchant: render(ui.PublicMerchantContent, { merchant, experiences: [], canEnquire: actionAvailable('merchant_contact', config) }),
    waitlist: render(ui.PublicSessionsContent, { discovery: { status: 'empty', items: [] } }),
    rsvp: render(ui.PublicSessionContent, { session }),
  };
}

test('all four actions have localized labels, explicit purpose-specific consent, honeypots and no public credentials', () => {
  assert.deepEqual(Object.keys(actionLabels).sort(), [...publicLanguages].sort());
  for (const locale of publicLanguages) {
    const copy = actionLabels[locale];
    const views = pages(locale);
    for (const [kind, html] of Object.entries(views)) {
      const enquiry = ['merchant', 'creator'].includes(kind);
      assert.match(html, /method="post"/);
      assert.match(html, /action="\/api\/public\/submissions"/);
      assert.match(html, /type="checkbox"[^>]*required=""/);
      assert.match(html, /name="website"/);
      assert.match(html, /type="email"[^>]*required=""/);
      assert.doesNotMatch(html, /checked=""|<script>|fixture\.supabase|sb_secret|server-only-fixture|@example/);
      assert.ok(html.includes(copy.email));
      assert.ok(html.includes(copy[enquiry ? 'enquiryConsent' : kind + 'Consent']));
      assert.ok(html.includes(copy[enquiry ? 'send' : kind]));
      assert.equal(html.includes('<textarea'), enquiry);
      assert.equal(html.includes('name="name"'), enquiry);
    }
    assert.match(views.creator, /<summary[^>]*>.*Author &lt;script&gt;.*<\/summary>/);
    assert.ok(views.merchant.includes(copy.merchant));
    for (const [key, text] of Object.entries(copy)) {
      assert.ok(text.trim(), locale + ' ' + key);
      if (locale !== 'en') assert.notEqual(text, actionLabels.en[key]);
    }
  }
});

test('missing action credentials never expose a dead form or withdraw the public page', () => {
  for (const overrides of [{ KINNSO_APPROVED_SUPABASE_ORIGIN: '' }, { KINNSO_SITE_URL: '' }]) {
    for (const html of Object.values(pages('en', overrides))) {
      assert.match(html, /<h1/);
      assert.doesNotMatch(html, /<form|<summary/);
    }
  }
  const unconfigured = pages('en', { KINNSO_SUPABASE_SECRET_KEY: '', ENQUIRY_SUBMISSION_SECRET: '' });
  assert.doesNotMatch(unconfigured.creator + unconfigured.merchant + unconfigured.waitlist, /<form|<summary/);
  assert.match(unconfigured.rsvp, /<form/);
  assert.match(pages('en', { KINNSO_SUPABASE_SECRET_KEY: '' }).merchant, /<form/);
  assert.match(pages('en', { ENQUIRY_SUBMISSION_SECRET: '' }).waitlist, /<form/);
});

test('unconfigured enquiries lead to the same-language contact page without passing any profile or visitor data', () => {
  for (const locale of [...publicLanguages, 'zh-hk']) {
    const canonical = locale === 'zh-hk' ? 'zh-HK' : locale;
    const views = pages(locale, {
      ENQUIRY_SUBMISSION_SECRET: undefined, KINNSO_SUPABASE_SECRET_KEY: undefined,
      KINNSO_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_fixture',
    });
    assert.match(views.rsvp, /<form/);
    assert.match(views.waitlist, /<form/);
    for (const html of [views.creator, views.merchant]) {
      assert.ok(html.includes('href="/' + canonical + '/contact">' + actionLabels[canonical].contact + '</a>'), locale);
      assert.doesNotMatch(html, /mailto:|\/contact\?|<form|<summary|targetId|@/);
    }
  }
});

test('browser-rendered profiles default to contact links and exclude server configuration from their import graph', async () => {
  const ui = components();
  const html = renderToStaticMarkup(createElement(ui.PublicCreatorContent, { creator, locale: 'ja' })) +
    renderToStaticMarkup(createElement(ui.PublicMerchantContent, { merchant, locale: 'ja', experiences: [] }));
  assert.equal(html.match(/href="\/ja\/contact"/g)?.length, 2);
  assert.doesNotMatch(html, /<form|<summary/);
  const browser = await build({
    stdin: { resolveDir: root, contents: `
      export * from './lib/seo/PublicCreatorContent';
      export * from './lib/seo/PublicMerchantContent';
    ` },
    bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic',
    external: ['next/link', 'react', 'react/jsx-runtime'],
  });
  assert.doesNotMatch(browser.outputFiles[0].text, /process\.env|ENQUIRY_SUBMISSION_SECRET|KINNSO_SUPABASE|backendTarget|actionAvailable/);
});

test('unavailable listings, visible entries, and replays never invite an inappropriate registration', () => {
  const { PublicSessionContent, PublicSessionsContent } = components();
  for (const patch of [{ status: 'ended' }, { status: 'cancelled' }, { id: 'invalid' }, { startsAt: '2000-01-01T00:00:00Z' }]) {
    assert.doesNotMatch(renderToStaticMarkup(PublicSessionContent({ locale: 'en', session: { ...session, ...patch } })), /<form/);
  }
  assert.match(renderToStaticMarkup(PublicSessionContent({ locale: 'en', session: { ...session, status: 'live' } })), /<form/);
  for (const discovery of [
    { status: 'unavailable', items: [] }, { status: 'ready', items: [session] },
    { status: 'ready', items: [{ ...session, status: 'ended' }] },
  ]) assert.doesNotMatch(renderToStaticMarkup(PublicSessionsContent({ locale: 'en', discovery })), /<form/);
});

const browserBundle = await build({
  stdin: { resolveDir: root, loader: 'tsx', contents: `
    import { hydrateRoot } from 'react-dom/client';
    import { PublicActionForm } from './lib/public-actions/PublicActionForm';
    hydrateRoot(document.getElementById('form'), <PublicActionForm {...window.formProps} />);
  ` },
  bundle: true, write: false, platform: 'browser', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
});

test('the hydration bundle has no backend, credentials or storage handlers', () => {
  assert.doesNotMatch(browserBundle.outputFiles[0].text, /ENQUIRY_SUBMISSION_SECRET|SUPABASE_|submit_enquiry|session_waitlist|session_rsvps|localStorage|sessionStorage/);
});

test('hydrated forms handle validation, retries, double submissions and confirmed success in an isolated browser', {
  skip: !process.env.CHECK_PUBLIC_ACTIONS_BROWSER && 'Set CHECK_PUBLIC_ACTIONS_BROWSER to a Playwright Chromium channel to exercise the offline fixture',
}, async t => {
  const { chromium, expect } = await import('@playwright/test');
  const browser = await chromium.launch({ channel: process.env.CHECK_PUBLIC_ACTIONS_BROWSER, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const origin = 'http://127.0.0.1:31947';
  const css = (await Promise.all(['globals.css', 'travel/workbench.css'].map(name =>
    readFile(new URL('../app/' + name, import.meta.url), 'utf8')))).join('\n');
  const errors = [];
  const { PublicActionForm } = components();
  let props, calls;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    if (request.url() === origin + '/' && request.method() === 'GET') {
      const markup = renderToString(createElement(PublicActionForm, props));
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="' + props.locale +
        '"><head><meta charset="utf-8"><style>' + css + '</style></head><body><main class="k-page" id="form">' +
        markup + '</main></body></html>' });
    }
    if (request.url() === origin + '/api/public/submissions' && request.method() === 'POST') {
      calls.push(request.postDataJSON());
      return calls.length === 1
        ? route.fulfill({ status: 429, json: { ok: false, code: 'RATE_LIMITED' } })
        : route.fulfill({ status: 200, json: { ok: true } });
    }
    errors.push(request.url());
    return route.abort();
  });
  for (const [action, locale, result] of [
    ['creator_collab', 'zh-HK', 'received'], ['merchant_contact', 'ja', 'received'],
    ['rsvp', 'ko', 'registered'], ['waitlist', 'th', 'joined'],
  ]) {
    const labels = actionLabels[locale];
    props = { action, locale, labels, ...(action !== 'waitlist' && { targetId: id }) };
    calls = [];
    await page.goto(origin);
    await page.evaluate(data => { window.formProps = data; }, props);
    await page.addScriptTag({ content: browserBundle.outputFiles[0].text });
    const email = page.getByLabel(labels.email, { exact: true });
    await expect(email).toBeEnabled();
    await email.fill('guest@example.test');
    if (result === 'received') {
      await page.getByLabel(labels.name, { exact: true }).fill('Guest');
      await page.getByLabel(labels.message, { exact: true }).fill('A synthetic question.');
    }
    const consent = page.getByRole('checkbox');
    await expect(consent).not.toBeChecked();
    await page.getByRole('button').click();
    await expect(consent).toBeFocused();
    assert.equal(calls.length, 0);
    await consent.check();
    await page.getByRole('button').click();
    await expect(page.getByRole('alert')).toHaveText(labels.limited);
    await expect(email).toHaveValue('guest@example.test');
    await page.getByRole('form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    await expect(page.getByRole('status')).toHaveText(labels[result]);
    await expect(page.getByRole('form')).toHaveCount(0);
    const expected = {
      action, locale, email: 'guest@example.test', consent: true, website: '',
      ...(action !== 'waitlist' && { targetId: id }),
      ...(result === 'received' && { name: 'Guest', message: 'A synthetic question.' }),
    };
    assert.deepEqual(calls, [expected, expected]);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  }
  assert.deepEqual(errors, []);
});
