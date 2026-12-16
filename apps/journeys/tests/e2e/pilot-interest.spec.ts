import { expect, test, type Page } from '@playwright/test';
import { analyticsConsentCookie } from '../../lib/journey-flow/consent';
import { draftPilotInterestNotice as notice } from '../../lib/pilot-interest/notice';
import { connectedPilotFixture } from './helpers/connected-pilot-fixture';

const fixture = connectedPilotFixture('interest');
const enabled = 'http://127.0.0.1:3496';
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

function join(expectedRevision: number, language = 'en') {
  return { action: 'join', expectedRevision, language, noticeVersion: notice.version, noticeDigest: notice.digest };
}

test('local public discovery, voluntary consent, withdrawal and active Operations boundaries', async ({ page, browser }) => {
  test.setTimeout(120_000);
  let posts = 0;
  let leaked = false;
  const label = fixture.suiteLabel;
  page.on('request', request => {
    if (new URL(request.url()).pathname === api && request.method() === 'POST') posts++;
  });
  const containsPrivateContent = (value: string) =>
    value.includes(label) || Object.values(notice.paragraphs).flat().some(paragraph => value.includes(paragraph));
  page.on('console', message => { leaked ||= containsPrivateContent(message.text()); });
  page.on('pageerror', error => { leaked ||= containsPrivateContent(error.message); });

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
  const sitemapPaths = async (origin: string) => {
    const response = await page.request.get(origin + '/sitemap.xml');
    expect(response.status()).toBe(200);
    return [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]).pathname).sort();
  };
  const disabledSitemap = await sitemapPaths(fixture.origin);
  expect(disabledSitemap).toEqual([]);
  expect(await sitemapPaths(enabled)).toEqual(disabledSitemap);

  const id = await fixture.signIn(page, 'member', label, { origin: enabled, next: path });
  const ledger = () => fixture.sql('select count(*) from kinnso_internal.journey_flow_events');
  const eventBaseline = ledger();
  const panel = page.getByRole('region', { name: 'Future pilot interest' });
  const language = panel.getByLabel('Contact language', { exact: true });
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

  await consent.check();
  await register.click();
  await expect(panel.getByText('Your interest is registered.', { exact: true })).toBeVisible();
  expect(await state(page)).toMatchObject({ status: 'interested-current', revision: 1, chosenLanguage: 'en' });
  await language.selectOption('zh-HK');
  await panel.getByRole('button', { name: 'Update language' }).click();
  await expect.poll(() => state(page)).toMatchObject({ revision: 2, chosenLanguage: 'zh-HK' });

  // Emulate the row left by a previously displayed notice without replacing the current notice loader.
  fixture.sql(`update kinnso_internal.pilot_interest set notice_version='preview-fixture',
    notice_digest=repeat('a',64) where user_id='${id}'::uuid`);
  await page.reload();
  await expect(panel.getByText('Your interest is registered under an earlier notice.')).toBeVisible();
  await expect(consent).not.toBeChecked();
  const oldNotice = await post(page, id, { ...join(2), noticeVersion: 'preview-fixture', noticeDigest: 'a'.repeat(64) });
  expect(oldNotice.status()).toBe(409);
  expect((await oldNotice.json()).code).toBe('NOTICE_CHANGED');

  const otherContext = await browser.newContext();
  const opsContext = await browser.newContext();
  try {
    const other = await otherContext.newPage();
    const otherId = await fixture.signIn(other, 'other', label, { origin: enabled, next: path });
    expect(await state(other)).toMatchObject({ status: 'none', revision: 0 });
    expect((await post(other, id, join(0))).status()).toBe(401);
    expect((await post(other, otherId, join(0))).status()).toBe(200);
    expect(await state(page)).toMatchObject({ status: 'interested-stale', revision: 2 });
    expect((await other.request.get(enabled + roster)).status()).toBe(403);

    const ops = await opsContext.newPage();
    const opsId = await fixture.signIn(ops, 'operator', label, { origin: enabled, next: path });
    fixture.sql(`insert into public.kinnso_ops_members(id,user_id,display_name,role)
      values ('${opsId}','${opsId}','Fixture operator','admin')`);
    const readRoster = async (query = '') => {
      const response = await ops.request.get(enabled + roster + query);
      expect(response.status()).toBe(200);
      return (await response.json()).data;
    };
    const previewExcluded = await readRoster();
    expect(previewExcluded.items.map((row: { userId: string }) => row.userId)).not.toContain(id);

    await language.selectOption('zh-HK');
    await consent.check();
    await panel.getByRole('button', { name: 'Renew interest' }).click();
    await expect.poll(() => state(page)).toMatchObject({ status: 'interested-current', revision: 3 });
    const current = await readRoster();
    expect(current.total).toBe(previewExcluded.total + 1);
    const filtered = await readRoster('?language=zh-HK');
    expect(filtered.items).toEqual(expect.arrayContaining([expect.objectContaining({ userId: id })]));
    expect(filtered.items.map((row: { userId: string }) => row.userId)).not.toContain(otherId);
    const first = await readRoster('?limit=1');
    const second = await readRoster('?limit=1&offset=1');
    expect(first.nextOffset).toBe(1);
    expect(first.items).toHaveLength(1);
    expect(second.items).toHaveLength(1);
    expect(first.items[0].userId).not.toBe(second.items[0].userId);

    await page.goto(fixture.origin + '/en/me');
    const withdraw = page.getByRole('button', { name: 'Withdraw interest' });
    await expect(withdraw).toBeEnabled();
    await expect(page.locator('a[href="' + path + '"]')).toHaveCount(0);
    expect((await post(page, id, join(3), fixture.origin)).status()).toBe(503);
    await withdraw.click();
    await expect.poll(() => state(page, fixture.origin)).toEqual({
      status: 'withdrawn', revision: 4, noticeMatches: false,
    });
    expect(fixture.sql(`select count(*) from kinnso_internal.pilot_interest where user_id='${id}'::uuid
      and chosen_language is null and notice_version is null and notice_digest is null`)).toBe('1');
    expect((await readRoster()).total).toBe(current.total - 1);
    const stale = await post(page, id, join(3));
    expect(stale.status()).toBe(409);
    expect(await state(page)).toMatchObject({ status: 'withdrawn', revision: 4 });

    await page.goto(enabled + path);
    await language.selectOption('en');
    await consent.check();
    await register.click();
    await expect.poll(() => state(page)).toMatchObject({ status: 'interested-current', revision: 5 });
    fixture.sql(`update public.kinnso_ops_members set status='suspended' where user_id='${opsId}'::uuid`);
    expect((await ops.request.get(enabled + roster)).status()).toBe(403);
    expect(ledger()).toBe(eventBaseline);
    expect((await page.context().cookies()).some(cookie => cookie.name === analyticsConsentCookie)).toBe(false);
    expect(leaked).toBe(false);
  } finally {
    await Promise.all([otherContext.close(), opsContext.close()]);
  }
});
