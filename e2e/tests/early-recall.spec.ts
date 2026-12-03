import { expect, test, type Page } from '@playwright/test';
import { USERS, gaProcess, inDays, loginAs } from './helpers';

test.describe.configure({ mode: 'serial' });

// D16 refuses a leave period that overlaps one already turned into OS for the same employee.
// A random past window lets the spec run again on the same database.
const back = 20 + Math.floor(Math.random() * 600);
const leave = { start: inDays(-back - 10), end: inDays(-back + 10), proposedReturn: inDays(-back) };
let recallUrl = '';
let linkedTrf = '';

test('HOD drafts an Early Recall for an employee on leave', async ({ browser }) => {
  const page = await loginAs(browser, USERS.hod);
  await page.goto('/early-recall/new');
  const search = page.getByPlaceholder('Cari Employee ID, nama, department, atau job title...');
  await search.fill('TEST-EMPLOYEE');
  await expect(page.getByRole('button', { name: /Dummy EMPLOYEE TEST-EMPLOYEE/ })).toBeVisible();
  await search.fill('Dummy EMPLOYEE');
  await expect(page.getByRole('button', { name: /Dummy EMPLOYEE TEST-EMPLOYEE/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/issue-75-hod-picker.png' });
  await page.getByRole('button', { name: /Dummy EMPLOYEE TEST-EMPLOYEE/ }).click();
  const dates = page.locator('input[type="date"]');
  await dates.nth(0).fill(leave.start);
  await dates.nth(1).fill(leave.end);
  await dates.nth(2).fill(leave.proposedReturn);
  await page.getByPlaceholder(/Kebutuhan operasional site/).fill('E2E: kebutuhan operasional site');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/early-recall\/[0-9a-f-]{36}$/);
  recallUrl = new URL(page.url()).pathname;
  await page.goto(`${recallUrl}/edit`);
  await expect(page.getByText('Dummy EMPLOYEE').first()).toBeVisible();
});

/** Run an action from "Available Actions" and confirm its dialog (`confirm` defaults to the action's name). */
async function recallAction(page: Page, action: string, fill: Record<string, string> = {}, confirm = action, date?: string) {
  await page.goto(recallUrl);
  await page.getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog');
  for (const [placeholder, value] of Object.entries(fill)) await dialog.getByPlaceholder(placeholder).fill(value);
  if (date) await dialog.locator('input[type="date"]').fill(date);
  await dialog.getByRole('button', { name: confirm, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test('HOD submits it to HR', async ({ browser }) => {
  await recallAction(await loginAs(browser, USERS.hod), 'Submit to HR', { 'Catatan tambahan untuk HR (opsional)...': 'E2E: mohon diproses' });
});

test('HR validates and forwards to PM', async ({ browser }) => {
  await recallAction(await loginAs(browser, USERS.hr), 'Validate & Forward', { 'Catatan hasil validasi HR (opsional)...': 'E2E: cuti valid' });
});

test('PM approves, which creates the linked Travel-In TRF', async ({ browser }) => {
  await recallAction(await loginAs(browser, USERS.pm), 'Approve Early Recall', { 'Catatan persetujuan PM (opsional)...': 'E2E: disetujui PM' });
});

test('GA starts processing', async ({ browser }) => {
  await recallAction(await loginAs(browser, USERS.ga), 'Start GA Processing',
    { 'Catatan awal proses GA (opsional)...': 'E2E: tiket dipesan' }, 'Start Processing');
});

test('GA processes the linked Travel-In TRF', async ({ browser }) => {
  const page = await loginAs(browser, USERS.ga);
  await page.goto(recallUrl);
  const linked = page.getByRole('term').filter({ hasText: 'TRF Number' }).locator('xpath=following-sibling::dd[1]');
  linkedTrf = (await linked.textContent())!.trim();
  expect(linkedTrf).toMatch(/^TRF-/);
  await gaProcess(browser, linkedTrf);
});

test('GA marks the travel booked', async ({ browser }) => {
  await recallAction(await loginAs(browser, USERS.ga), 'Mark Travel Booked',
    { 'Keterangan perjalanan untuk employee (opsional)...': 'E2E: tiket terkirim' });
});

test('HR confirms the actual return, which generates the OS days', async ({ browser }) => {
  const page = await loginAs(browser, USERS.hr);
  // D16: unused leave counted inclusively; returning on proposedReturn leaves 11 of 21 days.
  await recallAction(page, 'Confirm Actual Return', {}, 'Confirm & Generate OS', leave.proposedReturn);
  await page.reload();
  await expect(page.getByText('OS Generated').first()).toBeVisible();
  const ledger = (term: string) => page.getByRole('term').filter({ hasText: term }).locator('xpath=following-sibling::dd[1]');
  await expect(ledger('Original Days')).toHaveText('11 days');
  await expect(ledger('Remaining Days')).toHaveText('11 days');
  await expect(ledger('OS Status')).toHaveText('AVAILABLE');
});
