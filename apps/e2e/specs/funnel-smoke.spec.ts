import { test, expect } from '@playwright/test'
import { findAttributedExperience, findPublishedGuideLinks } from '../funnel-guide'

const bookingLive = process.env.BOOKING_LIVE === 'true'

test.beforeEach(async ({ page }) => {
  if (!bookingLive) {
    // Keep anonymous remote smoke runs read-only even if page scripts attempt a write.
    await page.route('**/*', route => route.request().method() === 'GET'
      ? route.continue()
      : route.abort('blockedbyclient'))
  }
})

test('home to a published guide to its linked experience', async ({ page }) => {
  const homeResponse = await page.goto('/en')
  expect(homeResponse?.status(), 'home should return HTTP 200').toBe(200)
  await expect(page.locator('h1')).toBeVisible()

  const guideLinks = await findPublishedGuideLinks(page)
  test.skip(
    guideLinks.length === 0,
    'PILOT_EMPTY: no published /en/g/ guides are available; guide-to-experience funnel not exercised.',
  )

  const experienceHref = await findAttributedExperience(page, guideLinks)
  const experienceResponse = await page.goto(experienceHref as string)
  expect(experienceResponse?.status(), `${experienceHref} should return HTTP 200`).toBe(200)
  await expect(page.locator('h1')).toBeVisible()
  await expect(page.locator('body')).toContainText(/(?:HKD|USD|SGD|JPY|KRW|THB|TWD|CNY)\s*[\d,]+/)

  if (bookingLive) {
    // Global Booking ON is not pilot approval; anonymous visitors stay in interest capture.
    await expect(page.locator('#booking-email')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /book now/i })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Get notified when booking opens', exact: true })).toBeVisible()
  }
})

test('anonymous KinnsoOS navigation uses traveller-first entry points', async ({ page }) => {
  const homeResponse = await page.goto('/en')
  expect(homeResponse?.status(), 'home should return HTTP 200').toBe(200)

  // Local R7.10 and the web deploy gate use apps/web Navbar; Nightly uses Workbench links.
  const links = process.env.R7_10_LOCAL === '1' || test.info().config.metadata.navigationShell === 'web'
    ? [
        ['Explore', '/en/explore'],
        ['For Creators', '/en/for-creators'],
        ['For Merchants', '/en/for-merchants'],
        ['Sign in', '/en/sign-in'],
        ['Sign up', '/en/sign-up'],
      ] as const
    : [
        ['Explore', '/en/explore'],
        ['My trips', '/en/trips'],
        ['Record', '/en/record'],
        ['For creators', '/en/studio'],
        ['For business', '/en/merchants/dashboard'],
      ] as const

  const header = page.getByRole('banner')
  for (const [name, href] of links) {
    await expect(header.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
  }
})
