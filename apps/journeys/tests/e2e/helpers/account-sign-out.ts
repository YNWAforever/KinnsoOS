import {expect, type Page} from '@playwright/test';

export async function signOutFromAccount(page: Page, locale: string = 'en', options?: {discardLocalEdits: boolean}) {
  await page.goto('/' + locale + '/me', {waitUntil: 'domcontentloaded'});
  await page.getByRole('button', {name: locale === 'en' ? 'Sign out' : '登出', exact: true}).click();
  if (options?.discardLocalEdits) {
    await page.getByRole('dialog').getByRole('button', {
      name: locale === 'en' ? 'Discard local edits and sign out' : '放棄本機修改並登出', exact: true,
    }).click();
  }
  await expect(page).toHaveURL('/' + locale);
  await expect(page.getByRole('link', {name: locale === 'en' ? 'Sign in' : '登入', exact: true})).toBeVisible();
  const session = await page.request.get('/api/session');
  expect(session.status()).toBe(200);
  expect(await session.json()).toMatchObject({ok: true, data: null});
}
