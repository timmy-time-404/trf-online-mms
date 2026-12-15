import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

test('User Management directs employee onboarding and requires a scoped HOD department', async ({ browser }) => {
  const page = await loginAs(browser, 'superadmin');
  await page.goto('/admin/users');
  await page.getByRole('button', { name: '+ Create User' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add New User' });
  await expect(dialog.getByRole('link', { name: 'halaman Employees' })).toHaveAttribute('href', '/employees');
  await expect(dialog.locator('option[value="EMPLOYEE"]')).toBeDisabled();
  await page.waitForTimeout(300);
  await page.screenshot({ path:'test-results/issue-69-user-prerequisites.png' });
  await dialog.getByRole('link', { name: 'halaman Employees' }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByPlaceholder('johndoe')).toBeFocused();

  const username = `hod_issue_69_${Date.now()}`;
  await dialog.getByPlaceholder('johndoe').fill(username);
  await dialog.getByPlaceholder('john@example.com').fill(`${username}@example.invalid`);
  await dialog.getByLabel('Role', { exact: true }).selectOption('HOD');
  await dialog.getByPlaceholder('e.g. IT, HR, Finance').fill('   ');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeVisible();
  await expect(page.getByText('Department wajib diisi untuk akun HOD atau ADMIN_DEPT.')).toBeVisible();

  await dialog.getByPlaceholder('e.g. IT, HR, Finance').fill('HRMD');
  await dialog.getByLabel('Employee pemilik akun (PIC)', { exact: false }).selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog', { name: 'Akun berhasil dibuat' })).toBeVisible();
  await page.getByRole('button', { name: 'Selesai' }).click();

  await page.getByPlaceholder('Search by username...').fill(username);
  await page.getByRole('row').filter({ hasText:username }).getByRole('button', { name:'Edit' }).click();
  const edit = page.getByRole('dialog', { name:'Edit User' });
  await edit.getByPlaceholder('e.g. IT, HR, Finance').fill('   ');
  await edit.getByRole('button', { name:'Save' }).click();
  await expect(edit).toBeVisible();
  await edit.getByPlaceholder('e.g. IT, HR, Finance').fill('Survey');
  await edit.getByRole('button', { name:'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole('row').filter({ hasText:username })).toContainText('Survey');
});
