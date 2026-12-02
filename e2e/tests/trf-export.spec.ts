import { stat } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { loginAs, USERS } from './helpers';

test('detail and bulk Excel exports download usable workbooks', async ({ browser }) => {
  const page = await loginAs(browser, USERS.hr);
  await page.goto('/trf');
  const bulkButton = page.getByRole('button', { name: /^Export Excel \(\d+\)$/ });
  await expect(bulkButton).toBeEnabled();
  const [bulk] = await Promise.all([page.waitForEvent('download'), bulkButton.click()]);
  expect(bulk.suggestedFilename()).toMatch(/^TRF_Export_HR_\d{4}-\d{2}-\d{2}\.xlsx$/);
  expect((await stat((await bulk.path())!)).size).toBeGreaterThan(1000);

  await page.getByRole('button', { name: /^Lihat TRF / }).first().click();
  const detailButton = page.getByRole('button', { name: 'Export Excel', exact: true });
  await expect(detailButton).toBeEnabled();
  const [detail] = await Promise.all([page.waitForEvent('download'), detailButton.click()]);
  expect(detail.suggestedFilename()).toMatch(/^TRF_.+_\d{4}-\d{2}-\d{2}\.xlsx$/);
  expect((await stat((await detail.path())!)).size).toBeGreaterThan(1000);
});
