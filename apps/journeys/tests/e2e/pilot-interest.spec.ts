import { expect, test, type Page, type Route } from '@playwright/test';
import { analyticsConsentCookie } from '../../lib/journey-flow/consent';
import { draftPilotInterestNotice as notice, renewedDraftPilotInterestNotice as renewedNotice } from '../../lib/pilot-interest/notice';
import { connectedPilotFixture } from './helpers/connected-pilot-fixture';

const fixture = connectedPilotFixture('interest');
const enabled = 'http://127.0.0.1:3496';
const renewed = 'http://127.0.0.1:3497';
const path = '/en/pilot-interest';
const api = '/api/pilot-interest';
const roster = '/api/ops/pilot-interest';

async function post(page: Page, id: string, data: object, origin = enabled) {
  return page.request.post(origin + api, {
    data, headers: { Origin: origin, 'X-Kinnso-Intent-Actor': id },
  });
}

async function state(page: Page, origin = enabled) {
  const response = await page.request.get(origin + api);
  expect(response.status()).toBe(200);
  return (await response.json()).data;
}

function join(expectedRevision: number, language = 'en', displayed = notice) {
  return { action: 'join', expectedRevision, language, noticeVersion: displayed.version, noticeDigest: displayed.digest };
}

test('local public discovery, voluntary consent, withdrawal and active Operations boundaries', async ({ page, browser }) => {
  test.setTimeout(120_000);
  let posts = 0;
  let leaked = false;
  const label = fixture.suiteLabel;
  page.on('request', request => {
    if (new URL(request.url()).pathname === api && request.method() === 'POST') posts++;
  });
  const sensitive = [label, ...['member', 'other', 'operator'].map(role => label + '-' + role + '@example.test'),
    ...[notice, renewedNotice].flatMap(draft => [draft.digest, ...Object.values(draft.paragraphs).flat()])];
  const collectLeaks = (observed: Page) => {
    const inspect = (text: string) => { leaked ||= text.includes('\0') || sensitive.some(value => text.includes(value)); };
    observed.on('console', message => inspect(message.text()));
    observed.on('pageerror', error => inspect(error.stack ?? error.message));
  };
  collectLeaks(page);

  expect((await page.goto(fixture.origin + path))?.status()).toBe(404);
  for (const locale of ['en', 'zh-HK']) {
    const localized = '/' + locale + '/pilot-interest';
    expect((await page.goto(enabled + localized))?.status()).toBe(200);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /^noindex,\s*nofollow$/);
    const panel = page.locator('main');
    for (const [route, name] of [
      ['sign-in', locale === 'en' ? 'Sign in' : '登入'],
      ['sign-up', locale === 'en' ? 'Create an account' : '建立帳戶'],
    ]) {
      const link = panel.getByRole('link', { name, exact: true });
      await expect(link).toHaveAttribute('href', '/' + locale + '/' + route + '?next=' + encodeURIComponent(localized));
      await link.click();
      await page.waitForURL(url => url.pathname === '/' + locale + '/' + route && url.searchParams.get('next') === localized);
      await page.goto(enabled + localized);
    }
  }
  const { publicDiscoveryPaths } = await import('../helpers/public-discovery-sitemap.mjs');
  const baseline = await publicDiscoveryPaths(false);
  expect(baseline).toHaveLength(415);
  expect(new Set(baseline).size).toBe(415);
  expect(baseline.some((url: string) => url.includes('pilot-interest'))).toBe(false);
  expect(await publicDiscoveryPaths(true)).toEqual(baseline);

  const id = await fixture.signIn(page, 'member', label, { origin: enabled, next: path });
  const unavailableRead = (route: Route) => route.request().method() === 'GET'
    ? route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: false,
          code: 'UNAVAILABLE',
          retryable: true,
          requestId: '00000000-0000-4000-8000-000000000000',
        }),
      })
    : route.continue();
  await page.route(fixture.origin + api, unavailableRead);
  const disabledRead = page.waitForResponse(response =>
    response.url() === fixture.origin + api && response.request().method() === 'GET');
  await page.goto(fixture.origin + '/en/me');
  expect((await disabledRead).status()).toBe(503);
  await expect(page.locator('.k-account-center')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Future pilot interest' })).toHaveCount(0);
  await page.unroute(fixture.origin + api, unavailableRead);
  await page.goto(enabled + path);
  const ledger = () => fixture.sql('select count(*) from kinnso_internal.journey_flow_events');
  const eventBaseline = ledger();
  const panel = page.getByRole('region', { name: 'Future pilot interest' });
  const language = panel.locator('select');
  const consent = panel.getByRole('checkbox');
  const register = panel.getByRole('button', { name: 'Register interest' });
  await expect(register).toBeEnabled();
  await expect(consent).not.toBeChecked();
  await expect(language).toHaveValue('');
  await consent.check();
  await register.click();
  await consent.uncheck();
  await language.selectOption('en');
  await register.click();
  expect(posts).toBe(0);
  expect(await state(page)).toMatchObject({ status: 'none', revision: 0 });

  await expect(panel.getByText(notice.paragraphs.en[0], { exact: true })).toBeVisible();
  await consent.check();
  const initialPost = page.waitForRequest(request => request.url() === enabled + api && request.method() === 'POST');
  await register.click();
  const displayedJoin = (await initialPost).postDataJSON();
  expect(displayedJoin).toEqual(join(0));
  await expect(panel.getByText('Your interest is registered.', { exact: true })).toBeVisible();
  expect(await state(page)).toMatchObject({ status: 'interested-current', revision: 1, chosenLanguage: 'en' });
  await language.selectOption('zh-HK');
  await panel.getByRole('button', { name: 'Update language' }).click();
  await expect.poll(() => state(page)).toMatchObject({ revision: 2, chosenLanguage: 'zh-HK' });

  const oldNotice = await post(page, id, { ...displayedJoin, expectedRevision: 2 }, renewed);
  expect(oldNotice.status()).toBe(409);
  expect((await oldNotice.json()).code).toBe('NOTICE_CHANGED');

  const otherContext = await browser.newContext();
  const opsContext = await browser.newContext();
  try {
    const other = await otherContext.newPage();
    collectLeaks(other);
    const otherId = await fixture.signIn(other, 'other', label, { origin: enabled, next: path });
    expect(await state(other)).toMatchObject({ status: 'none', revision: 0 });
    expect((await post(other, id, join(0))).status()).toBe(401);
    expect((await post(other, otherId, join(0))).status()).toBe(200);
    expect(await state(page, renewed)).toMatchObject({ status: 'interested-stale', revision: 2,
      activeNotice: { version: renewedNotice.version, digest: renewedNotice.digest } });
    await page.goto(renewed + path);
    await expect(panel.getByText(renewedNotice.paragraphs.en[2], { exact: true })).toBeVisible();
    await expect(panel.getByText('Your interest is registered under an earlier notice.')).toBeVisible();
    await expect(consent).not.toBeChecked();
    expect((await other.request.get(enabled + roster)).status()).toBe(403);

    const ops = await opsContext.newPage();
    collectLeaks(ops);
    const opsId = await fixture.signIn(ops, 'operator', label, { origin: enabled, next: path });
    fixture.sql(`insert into public.kinnso_ops_members(id,user_id,display_name,role)
      values ('${opsId}','${opsId}','Fixture operator','admin')`);
    const readRoster = async (query = '', origin = renewed) => {
      const response = await ops.request.get(origin + roster + query);
      expect(response.status()).toBe(200);
      return (await response.json()).data;
    };
    const first = await readRoster('?limit=1', enabled);
    const second = await readRoster('?limit=1&offset=1', enabled);
    expect(first.nextOffset).toBe(1);
    expect(first.items).toHaveLength(1);
    expect(second.items).toHaveLength(1);
    expect(first.items[0].userId).not.toBe(second.items[0].userId);
    expect(await readRoster()).toMatchObject({ total: 0, items: [] });

    await language.selectOption('zh-HK');
    await panel.getByRole('button', { name: 'Renew interest' }).click();
    expect(await state(page, renewed)).toMatchObject({ status: 'interested-stale', revision: 2 });
    await consent.check();
    await panel.getByRole('button', { name: 'Renew interest' }).click();
    await expect.poll(() => state(page, renewed)).toMatchObject({ status: 'interested-current', revision: 3 });
    const current = await readRoster();
    expect(current.total).toBe(1);
    expect(current.items).toEqual([expect.objectContaining({ userId: id, noticeVersion: renewedNotice.version })]);
    expect((await readRoster('?language=zh-HK')).items).toEqual(current.items);
    expect((await readRoster('?language=en')).items).toEqual([]);

    await page.goto(fixture.origin + '/en/me');
    const withdraw = page.getByRole('button', { name: 'Withdraw interest' });
    await expect(withdraw).toBeEnabled();
    await expect(page.locator('a[href="' + path + '"]')).toHaveCount(0);
    const disabledState = {
      status: 'interested-stale', revision: 3, chosenLanguage: 'zh-HK', noticeMatches: false,
    };
    expect(await state(page, fixture.origin)).toEqual(disabledState);
    const unavailable = await post(page, id, join(3, 'en', renewedNotice), fixture.origin);
    expect(unavailable.status()).toBe(503);
    expect((await unavailable.json()).code).toBe('UNAVAILABLE');
    expect(await state(page, fixture.origin)).toEqual(disabledState);
    await withdraw.click();
    await expect.poll(() => state(page, fixture.origin)).toEqual({
      status: 'withdrawn', revision: 4, noticeMatches: false,
    });
    expect(fixture.sql(`select count(*) from kinnso_internal.pilot_interest where user_id='${id}'::uuid
      and chosen_language is null and notice_version is null and notice_digest is null`)).toBe('1');
    expect((await readRoster()).total).toBe(current.total - 1);
    const stale = await post(page, id, join(3, 'en', renewedNotice), renewed);
    expect(stale.status()).toBe(409);
    expect(await state(page, renewed)).toMatchObject({ status: 'withdrawn', revision: 4 });

    await page.goto(enabled + path);
    await language.selectOption('en');
    await consent.check();
    await register.click();
    await expect.poll(() => state(page)).toMatchObject({ status: 'interested-current', revision: 5 });
    fixture.sql(`update public.kinnso_ops_members set status='suspended' where user_id='${opsId}'::uuid`);
    expect((await ops.request.get(enabled + roster)).status()).toBe(403);
    expect(ledger()).toBe(eventBaseline);
    expect((await page.context().cookies()).some(cookie => cookie.name === analyticsConsentCookie)).toBe(false);
  } finally {
    await Promise.all([otherContext.close(), opsContext.close()]);
    expect(leaked, 'Pilot-interest console or page error contained private content').toBe(false);
  }
});
