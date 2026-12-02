import { expect, test } from '@playwright/test';
import { loginAs, submitTRF, USERS } from './helpers';

test('owner and reviewer see persisted cancellation details after reload', async ({ browser }) => {
  const { url, number } = await submitTRF(browser, 'E2E cancellation metadata');
  const reason = `E2E cancellation reason ${number}`;
  const owner = await loginAs(browser, USERS.employee);
  await owner.goto(url);
  await owner.getByRole('button', { name: 'Batalkan TRF' }).click();
  await owner.getByLabel('Alasan pembatalan').fill(reason);
  await owner.getByRole('button', { name: 'Konfirmasi pembatalan' }).click();
  await expect(owner.getByText(`Alasan: ${reason}`, { exact: true })).toBeVisible();
  await owner.reload();
  await expect(owner.getByText(`Alasan: ${reason}`, { exact: true })).toBeVisible();
  await expect(owner.getByText(/^Dibatalkan oleh: .+/)).toBeVisible();
  await expect(owner.getByText(/^Waktu: .*WITA$/)).toBeVisible();

  const reviewer = await loginAs(browser, USERS.hr);
  await reviewer.goto(url);
  await expect(reviewer.getByText(`Alasan: ${reason}`, { exact: true })).toBeVisible();
  await expect(reviewer.getByText(/^Waktu: .*WITA$/)).toBeVisible();
});
