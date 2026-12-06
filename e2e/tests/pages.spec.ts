import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

/**
 * Every static page, for every role (docs/spec/roles.md + App.tsx): an allowed role sees the
 * page without a crash, a JavaScript error or a server error; any other role is sent to "/".
 */
const ALL = ['EMPLOYEE', 'ADMIN_DEPT', 'HOD', 'HR', 'PM', 'GA', 'SUPER_ADMIN'] as const;
type Role = (typeof ALL)[number];
const PAGES: Record<string, readonly Role[]> = {
  '/': ALL, '/trf': ALL, '/early-recall': ALL,
  '/trf/new': ['EMPLOYEE', 'SUPER_ADMIN'],
  '/early-recall/new': ['HOD', 'PM', 'SUPER_ADMIN'],
  '/my-roster': ['EMPLOYEE'],
  '/roster-operations': ['GA', 'HOD', 'HR', 'SUPER_ADMIN'],
  '/manpower-dashboard': ['HOD', 'HR', 'PM', 'SUPER_ADMIN'],
  '/verify': ['ADMIN_DEPT', 'SUPER_ADMIN'],
  '/approvals': ['HOD', 'HR', 'PM', 'SUPER_ADMIN'],
  '/process': ['GA', 'SUPER_ADMIN'],
  '/employees': ['HR', 'SUPER_ADMIN'],
  '/hotels': ['GA', 'SUPER_ADMIN'],
  '/reports': ['HR', 'PM', 'SUPER_ADMIN'],
  '/admin/users': ['SUPER_ADMIN'],
  '/super-admin': ['SUPER_ADMIN'],
  '/settings': ['SUPER_ADMIN'],
};
const USERNAME: Record<Role, string> = {
  EMPLOYEE: 'employee_dummy', ADMIN_DEPT: 'adm_hrmd_01', HOD: 'hod_dummy', HR: 'hr_dummy',
  PM: 'pm_dummy', GA: 'ga_dummy', SUPER_ADMIN: 'superadmin',
};

for (const role of ALL) {
  test(`${role}: every page opens or is refused`, async ({ browser }) => {
    const page = await loginAs(browser, USERNAME[role]);
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`JS error: ${error.message}`));
    page.on('response', (response) => {
      if (response.status() >= 500) problems.push(`${response.status()} ${response.url()}`);
    });
    for (const [path, roles] of Object.entries(PAGES)) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      if (roles.includes(role)) {
        expect(new URL(page.url()).pathname, `${role} should stay on ${path}`).toBe(path);
        await expect(page.getByRole('main').getByRole('heading').first(), `${path} has content`).toBeVisible();
        await expect(page.getByText(/Halaman (ini )?gagal dimuat/), `${path} did not crash`).toHaveCount(0);
      } else {
        expect(new URL(page.url()).pathname, `${role} must not open ${path}`).toBe('/');
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
