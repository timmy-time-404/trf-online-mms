import { expect, test, type Page } from '@playwright/test';
import { USERS, cardButton, inDays, loginAs } from './helpers';

test.describe.configure({ mode: 'serial' });

let trfUrl = '';
let trfNumber = '';

test('employee submits a new TRF', async ({ browser }) => {
  const page = await loginAs(browser, USERS.employee);
  await page.goto('/trf/new');
  await page.getByRole('checkbox', { name: 'Business Trip' }).check();
  const dates = page.locator('input[type="date"]');
  await dates.nth(0).fill(inDays(30));
  await dates.nth(1).fill(inDays(33));
  await page.getByPlaceholder('Tambahkan catatan tambahan jika diperlukan...').fill('E2E: kunjungan kerja');
  await page.getByRole('button', { name: 'Submit TRF' }).click();
  await page.getByRole('button', { name: 'Kirim', exact: true }).click();
  await page.waitForURL(/\/trf\/[0-9a-f-]{36}$/);
  trfUrl = new URL(page.url()).pathname;
  trfNumber = (await page.getByText(/TRF-\d{8}-\d{4}/).first().textContent())!.match(/TRF-\d{8}-\d{4}/)![0];
  expect(trfNumber).toMatch(/^TRF-/);
});

test('admin dept verifies it', async ({ browser }) => {
  const page = await loginAs(browser, USERS.adminDept);
  await page.goto('/verify');
  await cardButton(page, trfNumber, 'Verify Yes').click();
  const dialog = page.getByRole('dialog', { name: 'Verify TRF' });
  await dialog.getByPlaceholder('Add any comments (optional)...').fill('E2E: dokumen lengkap');
  await dialog.getByRole('button', { name: 'Verify Yes' }).click();
  // The toast appears only after the API confirmed; the card can vanish earlier.
  await expect(page.getByText(`TRF ${trfNumber} berhasil diverifikasi!`)).toBeVisible();
});

/** Approve from the approvals queue. HOD and PM confirm with a note; HR must pick a lumpsum. */
async function approve(page: Page, lumpsum = false) {
  await page.goto('/approvals');
  await cardButton(page, trfNumber, 'Approve').click();
  const dialog = page.getByRole('dialog');
  if (lumpsum) {
    await dialog.getByRole('combobox').click();
    await page.getByRole('option').first().click();
    await dialog.getByPlaceholder('Tambahkan catatan terkait lumpsum...').fill('E2E: lumpsum standar');
    await dialog.getByRole('button', { name: 'Approve & Save Lumpsum' }).click();
  } else {
    await dialog.getByLabel('Catatan (opsional)').fill('E2E: disetujui');
    await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
  }
  await expect(page.getByText(`TRF ${trfNumber} berhasil disetujui.`)).toBeVisible();
}

test('HOD approves', async ({ browser }) => {
  await approve(await loginAs(browser, USERS.hod));
});

test('HR approves with a lumpsum', async ({ browser }) => {
  await approve(await loginAs(browser, USERS.hr), true);
});

test('PM approves', async ({ browser }) => {
  await approve(await loginAs(browser, USERS.pm));
});

test('GA uploads a ticket and processes it', async ({ browser }) => {
  const page = await loginAs(browser, USERS.ga);
  await page.goto('/process');
  await cardButton(page, trfNumber, 'Process').click();
  const dialog = page.getByRole('dialog', { name: `Process TRF ${trfNumber}` });
  // D4: at least one document. Slots are Hotel Voucher, Flight Ticket, Ship Ticket.
  await dialog.locator('input[type="file"]').nth(1).setInputFiles({
    name: 'tiket-e2e.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% E2E ticket\n%%EOF\n'),
  });
  await expect(page.getByText('Flight Ticket berhasil diunggah.')).toBeVisible();
  await dialog.getByPlaceholder('Petunjuk untuk karyawan, misalnya pengambilan tiket dan check-in').fill('E2E: tiket terlampir');
  await dialog.getByRole('button', { name: 'Complete Processing' }).click();
  await expect(page.getByText(`TRF ${trfNumber} berhasil diproses.`)).toBeVisible();
});

test('employee sees the TRF processed', async ({ browser }) => {
  const page = await loginAs(browser, USERS.employee);
  await page.goto(trfUrl);
  await expect(page.getByText('GA Processed').first()).toBeVisible();
  await expect(page.getByText(trfNumber).first()).toBeVisible();
});
