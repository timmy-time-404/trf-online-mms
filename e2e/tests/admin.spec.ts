import { expect, test } from '@playwright/test';
import { USERS, loginAs } from './helpers';

const stamp = Date.now().toString(36);

test('GA adds, renames and deletes a hotel', async ({ browser }) => {
  const page = await loginAs(browser, USERS.ga);
  await page.goto('/hotels');
  const name = `Hotel E2E ${stamp}`;
  await page.getByRole('textbox', { name: 'Nama hotel' }).fill(name);
  await page.getByRole('spinbutton', { name: 'Kapasitas kamar (opsional)' }).fill('40');
  await page.getByRole('button', { name: 'Tambah hotel' }).click();
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('40');
  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('textbox', { name: 'Nama hotel' }).fill(`${name} Baru`);
  await page.getByRole('button', { name: 'Simpan perubahan' }).click();
  const renamed = page.getByRole('row').filter({ hasText: `${name} Baru` });
  await expect(renamed).toBeVisible();
  await renamed.getByRole('button', { name: 'Hapus' }).click();
  await page.getByRole('dialog', { name: 'Hapus hotel' }).getByRole('button', { name: 'Hapus' }).click();
  await expect(page.getByRole('row').filter({ hasText: name })).toHaveCount(0);
});

test.describe('a new account', () => {
  test.describe.configure({ mode: 'serial' });
  const username = `e2e_${stamp}`;
  let temporaryPassword = '';
  const newPassword = `Ganti${stamp}9`;

  test('SUPER_ADMIN creates it and sees the temporary password once', async ({ browser }) => {
    const page = await loginAs(browser, 'superadmin');
    await page.goto('/admin/users');
    await page.getByRole('button', { name: '+ Create User' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add New User' });
    await dialog.getByPlaceholder('johndoe').fill(username);
    await dialog.getByPlaceholder('john@example.com').fill(`${username}@example.invalid`);
    await dialog.getByLabel('Role', { exact: true }).selectOption('GA');
    await dialog.getByLabel('Employee pemilik akun (PIC)', { exact: false }).selectOption({ index: 1 });
    const picLabel = await dialog.getByLabel('Employee pemilik akun (PIC)', { exact: false }).locator('option:checked').textContent();
    const expectedPassword = picLabel!.split(' · ')[1];
    await dialog.getByLabel('Department', { exact: true }).selectOption('HRMD');
    await dialog.getByRole('button', { name: 'Save' }).click();
    const created = page.getByRole('dialog', { name: 'Akun berhasil dibuat' });
    temporaryPassword = await created.getByRole('textbox', { name: 'Password sementara' }).inputValue();
    expect(temporaryPassword).toBe(expectedPassword);
    await created.getByRole('button', { name: 'Selesai' }).click();
    await expect(page.getByRole('row').filter({ hasText: username })).toContainText('GA');
  });

  test('the user must change the temporary password at first login', async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto('/login');
    await page.getByPlaceholder('Masukkan Username').fill(username);
    await page.getByPlaceholder('Masukkan Password').fill(temporaryPassword);
    await page.getByRole('button', { name: 'Login to Dashboard' }).click();
    await page.waitForURL('**/change-password');
    await page.getByLabel('Password Saat Ini').fill(temporaryPassword);
    await page.getByPlaceholder('Minimal 8 karakter, huruf dan angka').fill(newPassword);
    await page.getByPlaceholder('Ulangi password baru').fill(newPassword);
    await page.getByRole('button', { name: 'Simpan & Lanjutkan' }).click();
    await page.waitForURL((url) => url.pathname === '/');
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Data loads only after the password change; loading earlier was refused and left an error toast.
    await expect(page.getByText('Sebagian data gagal dimuat.')).toHaveCount(0);
  });

  test('SUPER_ADMIN disables it, the user cannot log in, and enables it again', async ({ browser }) => {
    const admin = await loginAs(browser, 'superadmin');
    await admin.goto('/admin/users');
    const row = admin.getByRole('row').filter({ hasText: username });
    admin.once('dialog', (dialog) => dialog.accept());
    await row.getByRole('button', { name: 'Disable' }).click();
    await expect(row.getByRole('button', { name: 'Enable' })).toBeVisible();

    const page = await (await browser.newContext()).newPage();
    await page.goto('/login');
    await page.getByPlaceholder('Masukkan Username').fill(username);
    await page.getByPlaceholder('Masukkan Password').fill(newPassword);
    await page.getByRole('button', { name: 'Login to Dashboard' }).click();
    await expect(page.getByText('Username atau password salah.')).toBeVisible();

    admin.once('dialog', (dialog) => dialog.accept());
    await row.getByRole('button', { name: 'Enable' }).click();
    await expect(row.getByRole('button', { name: 'Disable' })).toBeVisible();
    await page.getByRole('button', { name: 'Login to Dashboard' }).click();
    await page.waitForURL((url) => url.pathname === '/');
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  });
});
