import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, Page } from '@playwright/test';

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
