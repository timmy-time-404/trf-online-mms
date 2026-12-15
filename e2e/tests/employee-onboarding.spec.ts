import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

for (const [role, username] of [['HR', 'hr_dummy'], ['SUPER_ADMIN', 'superadmin']] as const) {
  test(`${role} creates a site and employee with a name-based login and planned cycle`, async ({ browser }) => {
    const page = await loginAs(browser, username);
    await page.goto('/employees');
    const suffix = Date.now().toString(36);
    const siteName = `Browser site ${role} ${suffix}`;
    // The minimal development seed has no SITE; follow the same setup path as HR.
    await page.getByRole('button', { name: 'Tambah SITE', exact: true }).click();
    const siteDialog = page.getByRole('dialog', { name: 'Tambah SITE', exact: true });
    await siteDialog.getByLabel('Nama SITE', { exact: true }).fill(siteName);
    await siteDialog.getByLabel('Kode SITE', { exact: true }).fill(`BROWSER_${role}_${suffix}`);
    await siteDialog.getByRole('button', { name: 'Simpan SITE', exact: true }).click();
    await expect(siteDialog).toBeHidden();
    const add = page.getByRole('button', { name: 'Add New Employee', exact: true });
    await expect(add).toBeEnabled();
    await add.click();
    const dialog = page.getByRole('dialog', { name: 'Add New Employee', exact: true });
    const name = `Browser ${role.replaceAll('_', ' ')} ${suffix}`;
    const expectedUsername = name.toLowerCase().replaceAll(' ', '.');
    const employeeCode = String(7000000 + Date.now() % 999999);
    await dialog.getByLabel('Employee ID *', { exact: true }).fill(employeeCode);
    await dialog.getByLabel('Nama Lengkap *', { exact: true }).fill(name);
    await dialog.getByLabel('Email Akun *', { exact: true }).fill(`${suffix}@example.invalid`);
    await dialog.getByLabel('Nomor WhatsApp *', { exact: true }).fill('081234567890');
    await dialog.getByLabel('Date of Hire *', { exact: true }).fill('2026-01-01');
    await dialog.getByLabel('Job Title *', { exact: true }).fill('Browser fixture');
    await dialog.getByLabel('Roster *', { exact: true }).selectOption('8:2');
    await dialog.getByLabel('Site *', { exact: true }).selectOption({ label: siteName });
    await dialog.getByLabel('Planned D1 *', { exact: true }).fill('2027-01-01');
    const responsePromise = page.waitForResponse(response => response.url().endsWith('/employee-management')
      && response.request().method() === 'POST' && response.request().postDataJSON().action === 'create');
    await dialog.getByRole('button', { name: 'Create Employee', exact: true }).click();
    const response = await responsePromise;
    expect(response.ok()).toBe(true);
    const created = await response.json();
    expect(created.credentials.username).toBe(expectedUsername);
    expect(created.credentials.temporaryPassword === employeeCode).toBe(true);
    expect(created.credentials.mustChangePassword).toBe(true);
    expect(created.result.site_cycle.status).toBe('PLANNED');
    expect(created.result.site_cycle.actual_site_in).toBeNull();
    await expect(dialog).toBeHidden();
    await page.reload();
    const row = page.getByRole('row').filter({ hasText: employeeCode });
    await expect(row).toContainText(name);
    await expect(row).toContainText(expectedUsername);
  });
}
