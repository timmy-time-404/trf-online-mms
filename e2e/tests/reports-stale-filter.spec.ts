import { expect, test } from '@playwright/test';
import { loginAs, USERS } from './helpers';

test('late lead-time response cannot replace newer rows or export range', async ({ browser }) => {
  const page = await loginAs(browser, USERS.hr);
  await page.goto('/reports');
  await expect(page.getByText('Memuat laporan...', { exact:true }).last()).toBeHidden();
  const today = await page.locator('#lead-to').inputValue();
  let releaseOld!: () => void;
  let markOldReceived!: () => void;
  let markOldDone!: () => void;
  const oldGate = new Promise<void>((resolve) => { releaseOld = resolve; });
  const oldReceived = new Promise<void>((resolve) => { markOldReceived = resolve; });
  const oldDone = new Promise<void>((resolve) => { markOldDone = resolve; });
  await page.route('**/api/reports/lead-time?*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('to') === '2025-01-02') {
      const response = await route.fetch();
      markOldReceived();
      await oldGate;
      await route.fulfill({ response });
      markOldDone();
    } else await route.continue();
  });

  await page.locator('#lead-from').fill('2025-01-01');
  await page.locator('#lead-to').fill('2025-01-02');
  await oldReceived;
  await expect(page.getByText('Memuat laporan...', { exact:true }).last()).toBeVisible();
  await page.locator('#lead-to').fill(today);
  await expect(page.locator('tbody tr').first()).toBeVisible();
  const rows = await page.locator('tbody tr').count();
  const firstNumber = await page.locator('tbody tr').first().locator('td').first().textContent();
  releaseOld();
  await oldDone;
  await expect(page.locator('tbody tr')).toHaveCount(rows);
  await expect(page.locator('tbody tr').first().locator('td').first()).toHaveText(firstNumber!.trim());
  await expect(page.locator('#lead-to')).toHaveValue(today);
  await page.screenshot({ path:'test-results/issue-73-current-report.png' });
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name:'Ekspor Excel' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(`Lead_Time_TRF_2025-01-01_${today}.xlsx`);
});
