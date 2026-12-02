import { expect, test } from '@playwright/test';
import { loginAs, USERS } from './helpers';

for (const [width, role] of [[320, USERS.employee], [768, USERS.hr]] as const) {
  test(`mobile navigation keeps keyboard focus inside only while open at ${width}px`, async ({ browser }) => {
    const page = await loginAs(browser, role);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/trf');
    const trigger = page.getByRole('button', { name: 'Buka menu' });
    await expect(trigger).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'TRF Online' })).toHaveCount(0);
    await trigger.focus();
    for (let index = 0; index < 12; index++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.closest('[aria-hidden="true"]'))).toBeNull();
    }

    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'TRF Online' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Tutup menu' })).toBeFocused();
    for (let index = 0; index < 20; index++) {
      await page.keyboard.press(index % 3 === 0 ? 'Shift+Tab' : 'Tab');
      expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    await dialog.getByRole('button', { name: 'Tutup menu' }).click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.getByTestId('mobile-menu-overlay').click({ position: { x: width - 8, y: 120 } });
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    await dialog.getByRole('link', { name: 'Dashboard', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
    await trigger.click();
    await page.setViewportSize({ width: 1024, height: 900 });
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeHidden();
  });
}

for (const width of [1024, 1440]) {
  test(`desktop navigation has no focusable mobile menu at ${width}px`, async ({ browser }) => {
    const page = await loginAs(browser, USERS.employee);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/trf');
    await expect(page.getByRole('button', { name: 'Buka menu' })).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'TRF Online' })).toHaveCount(0);
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Travel Requests' })).toBeVisible();
  });
}
