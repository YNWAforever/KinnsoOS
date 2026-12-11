import { findForbiddenPlaceholderTokens } from '@kinnso/honesty'
import { expect, test } from '@playwright/test'
import { productionWebContent } from '../production-web-content'
import { waitForRoute } from '../r7-10-accessibility'
import { R7_10_ROUTES, type R710RouteId } from '../r7-10-routes'

for (const route of R7_10_ROUTES) {
  test(`${route.id}: public route renders its landmarks and published content`, async ({ page }) => {
    const content = productionWebContent()
    const targets: Partial<Record<R710RouteId, string>> = {
      article: content.articlePath,
      guide: content.guidePath,
      experience: content.experiencePath,
    }
    const path = targets[route.id] ?? route.path
    await waitForRoute(page, { ...route, path })
    await expect(page.locator('main:visible').first()).toBeVisible()
    expect(findForbiddenPlaceholderTokens(await page.content())).toEqual([])
  })
}

test('article listing links to the selected article and both locales render it', async ({ page }) => {
  const content = productionWebContent()

  expect((await page.goto(content.listingPath))?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(page.locator(`a[href="${content.articlePath}"]`).first()).toBeVisible()

  for (const path of [content.articlePath, content.articleHkPath]) {
    expect((await page.goto(path))?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  }
})
