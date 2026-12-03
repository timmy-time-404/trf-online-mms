import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';

/** Accounts written by the dummy seed (apps/api/src/db/seed.ts). */
const accounts: Record<string, string> = Object.fromEntries(
  (JSON.parse(readFileSync(resolve(process.env.E2E_ACCOUNTS ?? '../.dev/e2e-accounts.json'), 'utf8')) as
    { accounts: { username: string; password: string }[] }).accounts.map((a) => [a.username, a.password]),
);

export const USERS = {
  employee: 'employee_dummy', adminDept: 'adm_hrmd_01', hod: 'hod_dummy',
  hr: 'hr_dummy', pm: 'pm_dummy', ga: 'ga_dummy',
} as const;

/** A fresh browser context per role, so sessions never leak between steps. */
export async function loginAs(browser: Browser, username: string): Promise<Page> {
  const password = accounts[username];
  if (!password) throw new Error(`No seeded password for ${username}`);
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await page.getByPlaceholder('Masukkan Username').fill(username);
  await page.getByPlaceholder('Masukkan Password').fill(password);
  await page.getByRole('button', { name: 'Login to Dashboard' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  return page;
}

/** YYYY-MM-DD, `days` from today (local time is fine: only the date matters here). */
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** The queue card for `trfNumber`: the nearest ancestor of its heading holding `button`. */
export const cardButton = (page: Page, trfNumber: string, button: string) => page
  .getByRole('heading', { name: trfNumber })
  .locator(`xpath=ancestor::*[.//button[normalize-space()="${button}"]][1]`)
  .getByRole('button', { name: button, exact: true });

/** Employee fills and submits a new TRF; returns its detail path and number. */
export async function submitTRF(browser: Browser, remarks: string) {
  const page = await loginAs(browser, USERS.employee);
  await page.goto('/trf/new');
  await page.getByRole('checkbox', { name: 'Business Trip' }).check();
  const dates = page.locator('input[type="date"]');
  await dates.nth(0).fill(inDays(30));
  await dates.nth(1).fill(inDays(33));
  await page.getByPlaceholder('Tambahkan catatan tambahan jika diperlukan...').fill(remarks);
  await page.getByRole('button', { name: 'Submit TRF' }).click();
  await page.getByRole('button', { name: 'Kirim', exact: true }).click();
  await page.waitForURL(/\/trf\/[0-9a-f-]{36}$/);
  const number = (await page.getByText(/TRF-\d{8}-\d{4}/).first().textContent())!.match(/TRF-\d{8}-\d{4}/)![0];
  return { url: new URL(page.url()).pathname, number };
}

/** Admin Dept approves the verification of `trfNumber`. Waits for the toast, which follows the API commit. */
export async function verifyYes(browser: Browser, trfNumber: string) {
  const page = await loginAs(browser, USERS.adminDept);
  await page.goto('/verify');
  await cardButton(page, trfNumber, 'Verify Yes').click();
  const dialog = page.getByRole('dialog', { name: 'Verify TRF' });
  await dialog.getByPlaceholder('Add any comments (optional)...').fill('E2E: dokumen lengkap');
  await dialog.getByRole('button', { name: 'Verify Yes' }).click();
  await expect(page.getByText(`TRF ${trfNumber} berhasil diverifikasi!`)).toBeVisible();
}

/** GA uploads a ticket for `trfNumber` and completes processing (D4: at least one document). */
export async function gaProcess(browser: Browser, trfNumber: string, reopenAfterUpload = false) {
  const page = await loginAs(browser, USERS.ga);
  await page.goto('/process');
  await cardButton(page, trfNumber, 'Process').click();
  const dialog = page.getByRole('dialog', { name: `Process TRF ${trfNumber}` });
  // Slots are Hotel Voucher, Flight Ticket, Ship Ticket.
  await dialog.locator('input[type="file"]').nth(1).setInputFiles({
    name: 'tiket-e2e.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% E2E ticket\n%%EOF\n'),
  });
  await expect(page.getByText('Flight Ticket berhasil diunggah.')).toBeVisible();
  if (reopenAfterUpload) {
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await cardButton(page, trfNumber, 'Process').click();
    await expect(dialog.getByText('tiket-e2e.pdf', { exact: false })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await cardButton(page, trfNumber, 'Process').click();
    await expect(dialog.getByText('tiket-e2e.pdf', { exact: false })).toBeVisible();
    await dialog.locator('input[type="file"]').nth(1).setInputFiles({
      name: 'tiket-pengganti-e2e.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% E2E replacement\n%%EOF\n'),
    });
    await expect(dialog.getByText('tiket-pengganti-e2e.pdf', { exact: false })).toBeVisible();
    await page.screenshot({ path: 'test-results/ga-document-reopen.png' });
    await dialog.getByRole('button', { name: 'Cancel' }).focus();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Complete Processing' })).toBeFocused();
  }
  await dialog.getByPlaceholder('Petunjuk untuk karyawan, misalnya pengambilan tiket dan check-in').fill('E2E: tiket terlampir');
  await dialog.getByRole('button', { name: 'Complete Processing' }).click();
  await expect(page.getByText(`TRF ${trfNumber} berhasil diproses.`)).toBeVisible();
}
