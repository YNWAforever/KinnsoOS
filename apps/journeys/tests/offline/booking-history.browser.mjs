import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';

const actor = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';
const origin = 'https://booking-fixture.invalid';
let browser, script;

before(async () => {
  const result = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../../', import.meta.url)), loader: 'jsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { AppContext } from './app/travel/ui';
      import { MyBookingRequests } from './app/travel/MyBookingRequests';
      import { CreatorBookingInbox } from './app/travel/CreatorBookingInbox';
      const [,locale,path] = location.pathname.split('/');
      const app = {locale, href: path => '/' + locale + '/' + path, t: (en, zh) => locale === 'en' ? en : zh};
      createRoot(document.getElementById('test')).render(<AppContext.Provider value={app}>
        {path === 'studio' ? <CreatorBookingInbox/> : <MyBookingRequests actorId="${actor}"/>}
      </AppContext.Provider>);` },
    bundle: true, write: false, platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  script = result.outputFiles[0].text;
  try { browser = await chromium.launch({ headless: true }); }
  catch { browser = await chromium.launch({ headless: true, channel: 'chrome' }); }
});
after(async () => { await browser?.close(); });

const row = { id, guideId: id, guideTitle: 'Local guide', startsOn: '2021-01-01', partySize: 2, createdAt: '2020-10-10T01:00:00Z' };
const saved = { id, createdAt: row.createdAt, experience: null, booking: null };
const record = { ...saved, experience: { title: 'Local experience', city: 'City', merchant: 'Host', slug: 'local' },
  booking: { status: 'completed', date: null, quantity: 3, currency: 'HKD', totalAmount: 47.55 } };

for (const locale of ['en', 'zh-HK']) test('offline booking requests, recovery and paid trip completion in ' + locale, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const errors = [], writes = [];
  let withdrawn = false, completed = false, removed = false, deny = false, failSaved = true;
  try {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) { errors.push('unexpected network request'); return route.abort(); }
      if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: '<main id="test"></main>' });
      const path = url.pathname, method = req.method();
      const ok = data => route.fulfill({ json: { ok: true, data } });
      if (deny) return route.fulfill({ status: 401, json: { ok: false, code: 'AUTH_REQUIRED' } });
      if (method !== 'GET') writes.push([method, path, req.headers()['x-kinnso-intent-actor']]);
      if (path.endsWith('/upcoming')) return ok({ items: [] });
      if (path === '/api/booking-requests/experiences') {
        if (method === 'DELETE' && url.searchParams.get('id') === id) { removed = true; return ok({ id }); }
        if (url.searchParams.get('list') === 'bookings') return ok({ actorId: actor, items: [record], nextCursor: null });
        if (failSaved) { failSaved = false; return route.fulfill({ status: 503, json: { ok: false, code: 'UNAVAILABLE' } }); }
        return ok({ actorId: actor, items: removed ? [] : [saved], nextCursor: null });
      }
      if (path === '/api/booking-requests/' + id && method === 'PATCH') { withdrawn = true; return ok({ id, status: 'withdrawn' }); }
      if (path === '/api/booking-requests') return ok({ actorId: actor, items: [
        { ...row, status: withdrawn ? 'withdrawn' : 'requested' },
        { ...row, id: actor, status: 'awaiting_payment', amountMinor: 1300, currency: 'HKD', paymentsEnabled: false },
      ], hasMore: false });
      if (path === '/api/creator/booking-requests') {
        if (method === 'PATCH' && req.postDataJSON().status === 'completed') { completed = true; return ok({ id, status: 'completed' }); }
        return ok({ actorId: actor, items: [
          { ...row, status: completed ? 'completed' : 'paid', amountMinor: 1300, currency: 'HKD', paymentStatus: 'paid' },
          { ...row, id: actor, status: 'paid', endsOn: '2999-01-01' },
        ], hasMore: false });
      }
      errors.push(path);
      return route.abort();
    });
    const mount = async path => {
      await page.goto(origin + '/' + locale + '/' + path);
      await page.addScriptTag({ content: script });
    };
    await mount('requests?paid=1#experiences');
    await expect(page.getByTestId('my-booking-checkout-return')).toBeVisible();
    await expect(page.getByTestId('my-booking-payment-paused')).toBeVisible();
    await expect(page.getByTestId('my-booking-pay')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/Payment received|已收到付款/);
    const history = page.getByTestId('experience-bookings');
    await expect(history).toContainText('HKD 47.55');
    await expect(history.getByRole('button')).toHaveCount(0);
    await expect(history.getByRole('link')).toHaveAttribute('href', '/' + locale + '/experiences/local');
    const list = page.getByTestId('experience-saved');
    await list.getByRole('alert').getByRole('button').click();
    await expect(list).toContainText(locale === 'en' ? 'Experience unavailable' : '體驗暫未能查看');
    await list.getByRole('button').click();
    await expect(list.getByRole('listitem')).toHaveCount(0);
    await expect(history).toContainText('Local experience');
    await page.getByTestId('my-booking-withdraw').click();
    await expect(page.locator('[data-status="withdrawn"]')).toHaveCount(1);
    await page.getByTestId('my-booking-filter-history').click();
    await expect(page.getByTestId('my-booking-row')).toHaveCount(1);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('kinnso:account-invalidated', { detail: { ownerId: null } })));
    await expect(history).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Local guide');
    const signIn = page.getByRole('link', { name: locale === 'en' ? 'Sign in to see your requests' : '登入後查看你的申請' });
    const next = '/' + locale + '/requests#experiences';
    await expect(signIn).toHaveAttribute('href', '/' + locale + '/sign-in?next=' + encodeURIComponent(next));
    deny = true;
    await mount('requests');
    await expect(signIn).toHaveAttribute('href', '/' + locale + '/sign-in?next=' + encodeURIComponent('/' + locale + '/requests'));
    deny = false;
    await mount('studio');
    await expect(page.getByTestId('creator-booking-complete')).toHaveCount(1);
    await page.getByTestId('creator-booking-complete').click();
    await expect(page.locator('[data-status="completed"]')).toHaveCount(1);
    await expect(page.getByTestId('creator-booking-complete')).toHaveCount(0);
    assert.deepEqual(writes, [['DELETE', '/api/booking-requests/experiences', actor], ['PATCH', '/api/booking-requests/' + id, actor], ['PATCH', '/api/creator/booking-requests', actor]]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
