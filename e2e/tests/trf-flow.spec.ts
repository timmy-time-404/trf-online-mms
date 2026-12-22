import { expect, test, type Page } from '@playwright/test';
import { USERS, cardButton, gaProcess, loginAs, submitTRF, verifyYes } from './helpers';

test.describe.configure({ mode: 'serial' });

let trfUrl = '';
let trfNumber = '';

test('employee submits a new TRF', async ({ browser }) => {
  ({ url: trfUrl, number: trfNumber } = await submitTRF(browser, 'E2E: kunjungan kerja'));
  expect(trfNumber).toMatch(/^TRF-/);
});

test('admin dept verifies it', async ({ browser }) => {
  await verifyYes(browser, trfNumber);
});

/** Approve from the approvals queue. HOD and PM confirm with a note; HR must pick a lumpsum. */
async function approve(page: Page, lumpsum = false) {
  await page.goto('/approvals');
  await cardButton(page, trfNumber, 'Approve').click();
  const dialog = page.getByRole('dialog');
  if (lumpsum) {
    await dialog.getByRole('combobox').click();
    await page.getByRole('option', { name: 'Rp0 (tanpa lumpsum)', exact: true }).click();
    await dialog.getByPlaceholder('Tambahkan catatan terkait lumpsum...').fill('E2E: tanpa lumpsum');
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
  await gaProcess(browser, trfNumber, true);
});

test('employee sees the processed TRF and can download the replacement ticket', async ({ browser }) => {
  const page = await loginAs(browser, USERS.employee);
  await page.goto(trfUrl);
  await expect(page.getByText('GA Processed').first()).toBeVisible();
  await expect(page.getByText(trfNumber).first()).toBeVisible();
  await expect(page.getByText('Rp0 (tanpa lumpsum)', { exact: true })).toBeVisible();
  const ticket = page.getByRole('link', { name: 'Download tiket-pengganti-e2e.pdf', exact: true });
  await expect(ticket).toBeVisible();
  const href = `/api/trf-documents/${trfUrl.split('/').pop()}/flightTicket`;
  await expect(ticket).toHaveAttribute('href', href);
  const response = await page.request.get(href);
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-disposition']).toBe('attachment; filename="tiket-pengganti-e2e.pdf"');
  expect(await response.text()).toBe('%PDF-1.4\n% E2E replacement\n%%EOF\n');
});
