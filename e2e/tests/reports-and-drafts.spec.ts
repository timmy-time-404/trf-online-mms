import { expect, test } from '@playwright/test';
import { USERS, loginAs } from './helpers';

test('HR exports the lead time report', async ({ browser }) => {
  const page = await loginAs(browser, USERS.hr);
  await page.goto('/reports');
  const button = page.getByRole('button', { name: 'Ekspor Excel' });
  await expect(button).toBeEnabled();
  const downloadEvent = page.waitForEvent('download');
  await button.click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/^Lead_Time_TRF_.*\.xlsx$/);
  expect(await download.failure()).toBeNull();
});

test('employee saves an incomplete draft and deletes it', async ({ browser }) => {
  const page = await loginAs(browser, USERS.employee);
  await page.goto('/trf/new');
  await page.getByRole('button', { name: 'Simpan draft' }).click();
  await page.waitForURL(/\/trf\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog', { name: 'Hapus TRF' }).getByRole('button', { name: 'Hapus', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/trf');
  await expect(page.getByText('TRF berhasil dihapus.', { exact: true })).toBeVisible();
});
