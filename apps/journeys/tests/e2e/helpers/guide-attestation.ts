import {expect, type Page} from '@playwright/test';

export async function attestOriginalFixtureDraft(page: Page) {
  const form = page.getByTestId('draft-attestation');
  const recorded = form.getByTestId('draft-attestation-recorded');
  const rights = form.getByTestId('draft-attestation-rights');
  await expect(rights.or(recorded)).toBeVisible();
  if (await recorded.isVisible()) return;
  await rights.selectOption('original');
  await form.getByTestId('draft-attestation-statement').fill(
    'I wrote the original itinerary and directions for this isolated browser fixture.',
  );
  await form.getByTestId('draft-attestation-submit').click();
  await expect(recorded).toBeVisible();
}
