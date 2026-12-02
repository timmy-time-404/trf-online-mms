import { expect, test } from '@playwright/test';
import { USERS, cardButton, loginAs, submitTRF, verifyYes } from './helpers';

test.describe.configure({ mode: 'serial' });

let trfUrl = '';
let trfNumber = '';

test('employee submits and admin dept verifies', async ({ browser }) => {
  ({ url: trfUrl, number: trfNumber } = await submitTRF(browser, 'E2E: revisi, versi pertama'));
  await verifyYes(browser, trfNumber);
});

test('HOD sends it back for revision with a reason', async ({ browser }) => {
  const page = await loginAs(browser, USERS.hod);
  await page.goto('/approvals');
  await cardButton(page, trfNumber, 'Revise').click();
  const dialog = page.getByRole('dialog', { name: 'Revise Request' });
  await dialog.getByPlaceholder('Berikan alasan kenapa TRF ini dikembalikan...').fill('E2E: tanggal perlu disesuaikan');
  await dialog.getByRole('button', { name: 'Confirm Revise' }).click();
  await expect(page.getByText(`TRF ${trfNumber} berhasil di-revise.`)).toBeVisible();
});

test('employee sees the HOD reason, edits and resubmits', async ({ browser }) => {
  const page = await loginAs(browser, USERS.employee);
  await page.goto(trfUrl);
  await expect(page.getByText('Needs Revision').first()).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.waitForURL(`${trfUrl}/edit`);
  // #64: the reason of the step that sent it back, not the Admin Dept verification remark.
  await expect(page.getByText('Alasan revisi: "E2E: tanggal perlu disesuaikan"')).toBeVisible();
  await page.getByPlaceholder('Tambahkan catatan tambahan jika diperlukan...').fill('E2E: revisi, tanggal sudah disesuaikan');
  await page.getByRole('button', { name: 'Resubmit TRF' }).click();
  await page.getByRole('dialog', { name: 'Confirm Resubmission' }).getByRole('button', { name: 'Resubmit', exact: true }).click();
  await expect(page.getByText('TRF berhasil diperbarui dan dikirim ulang untuk verifikasi')).toBeVisible();
});

test('it is back in the Admin Dept queue and can be verified again', async ({ browser }) => {
  await verifyYes(browser, trfNumber);
});
