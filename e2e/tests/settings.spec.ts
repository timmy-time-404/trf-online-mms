import { expect, test, type Browser } from '@playwright/test';
import { loginAs } from './helpers';

/** SUPER_ADMIN settings: password validity, demo accounts, and the reset of a role account. */
test.describe.configure({ mode: 'serial' });

let gaPassword = '';
const signIn = async (browser: Browser, username: string, password: string) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await page.getByPlaceholder('Masukkan Username').fill(username);
  await page.getByPlaceholder('Masukkan Password').fill(password);
  await page.getByRole('button', { name: 'Login to Dashboard' }).click();
  return page;
};

test('SUPER_ADMIN changes how long a first password stays valid', async ({ browser }) => {
  const page = await loginAs(browser, 'superadmin');
  await page.getByRole('link', { name: 'Pengaturan' }).click();
  const days = page.getByLabel('Masa berlaku (hari)');
  await expect(days).toHaveValue('7');
  await days.fill('10');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByText('Masa berlaku password awal disimpan.')).toBeVisible();
  await page.reload();
  await expect(days).toHaveValue('10');
  await days.fill('7');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Simpan', exact: true })).toBeDisabled();
});

test('SUPER_ADMIN creates the demo accounts and one of them logs in', async ({ browser }) => {
  const page = await loginAs(browser, 'superadmin');
  await page.goto('/settings');
  await page.getByLabel('Nomor WhatsApp akun demo').fill('081200000000');
  await page.getByLabel('Department akun demo').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Buat akun demo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Buat akun' }).click();
  const rows = page.getByRole('table', { name: 'Password sementara akun demo' }).getByRole('row');
  await expect(rows).toHaveCount(7);
  gaPassword = (await rows.filter({ hasText: 'demo.ga' }).getByRole('cell').nth(1).textContent())!;
  const demo = await signIn(browser, 'demo.ga', gaPassword);
  await demo.waitForURL('**/change-password');
});

test('SUPER_ADMIN resets a role account; the old password stops working', async ({ browser }) => {
  const page = await loginAs(browser, 'superadmin');
  await page.goto('/admin/users');
  await page.getByRole('row').filter({ hasText: 'demo.ga' }).getByRole('button', { name: 'Reset password' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset password' }).click();
  const replacement = await page.getByRole('textbox', { name: 'Password sementara' }).inputValue();
  expect(replacement).not.toBe(gaPassword);
  await expect((await signIn(browser, 'demo.ga', gaPassword)).getByText('Username atau password salah.')).toBeVisible();
  await (await signIn(browser, 'demo.ga', replacement)).waitForURL('**/change-password');
  gaPassword = replacement;
});

test('SUPER_ADMIN deletes the demo accounts', async ({ browser }) => {
  const page = await loginAs(browser, 'superadmin');
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Hapus akun demo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Hapus akun demo' }).click();
  await expect(page.getByText(/6 akun demo dihapus/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hapus akun demo' })).toBeDisabled();
  await expect((await signIn(browser, 'demo.ga', gaPassword)).getByText('Username atau password salah.')).toBeVisible();
});
