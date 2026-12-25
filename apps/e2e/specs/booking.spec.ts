import { test, expect } from '@playwright/test'
import { FIXTURES } from '../fixtures'

/** Anonymous checkout is denied after the server-side pilot gate. */
test('guest cannot start checkout from a public experience page', async ({ page }) => {
  await page.goto(FIXTURES.booking.experiencePath)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Book now' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Get notified when booking opens', exact: true })).toBeVisible()
  expect(page.url()).not.toContain('checkout.stripe.com')
})
