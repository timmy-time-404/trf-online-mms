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
  const department = dialog.getByLabel('Department', { exact: false });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeVisible();
  expect(await department.evaluate((element: HTMLSelectElement) => element.validity.valueMissing)).toBe(true);

  await department.selectOption('HRMD');
  await dialog.getByLabel('Employee pemilik akun (PIC)', { exact: false }).selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog', { name: 'Akun berhasil dibuat' })).toBeVisible();
  await page.getByRole('button', { name: 'Selesai' }).click();

  await page.getByPlaceholder('Search by username...').fill(username);
  await page.getByRole('row').filter({ hasText:username }).getByRole('button', { name:'Edit' }).click();
  const edit = page.getByRole('dialog', { name:'Edit User' });
  const editDepartment = edit.getByLabel('Department', { exact: false });
  await editDepartment.selectOption('');
  await edit.getByRole('button', { name:'Save' }).click();
  await expect(edit).toBeVisible();
  expect(await editDepartment.evaluate((element: HTMLSelectElement) => element.validity.valueMissing)).toBe(true);
  await editDepartment.selectOption('HRMD');
  await edit.getByRole('button', { name:'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole('row').filter({ hasText:username })).toContainText('HRMD');
});
