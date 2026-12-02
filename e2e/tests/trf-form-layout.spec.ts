import { expect, test, type Locator } from '@playwright/test';
import { loginAs, USERS } from './helpers';

async function fullyVisible(button: Locator, width: number) {
  await button.evaluate(element => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 200));
  const box = await button.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  await button.focus();
  await expect(button).toBeFocused();
}

for (const width of [320, 768, 1024, 1440]) {
  test(`TRF form actions stay visible at ${width}px`, async ({ browser }) => {
    const page = await loginAs(browser, USERS.employee);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/trf/new');
    const addHotel = page.getByRole('button', { name: 'Add Accommodation' });
    const footer = page.getByRole('button', { name: 'Submit TRF' }).locator('xpath=parent::*');
    for (const name of ['Add Period', 'Add Accommodation', 'Add Travel In', 'Add Travel Out']) {
      await fullyVisible(page.getByRole('button', { name }), width);
    }
    for (const name of ['Cancel', 'Simpan draft', 'Submit TRF']) {
      await fullyVisible(footer.getByRole('button', { name, exact: true }), width);
    }
    await addHotel.click();
    await addHotel.click();
    await page.getByRole('button', { name: 'Add Period' }).click();
    await page.getByRole('button', { name: 'Add Travel In' }).click();
    await page.getByRole('button', { name: 'Add Travel Out' }).click();
    await fullyVisible(addHotel, width);
    await fullyVisible(footer.getByRole('button', { name: 'Cancel' }), width);
    await page.getByRole('button', { name: 'Submit TRF' }).click();
    await expect(page.getByRole('dialog', { name: 'Kirim TRF' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Kirim TRF' }).getByRole('button', { name: 'Cancel' }).click();
    await footer.evaluate(element => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 200));
    await page.screenshot({ path: `../docs/evidence/issue-78-after-footer-${width}.png` });
    await addHotel.evaluate(element => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 200));
    await page.screenshot({ path: `../docs/evidence/issue-78-after-header-${width}.png` });
  });
}

test('draft, Edit and Cancel remain usable at 320px', async ({ browser }) => {
  const page = await loginAs(browser, USERS.employee);
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/trf/new');
  const saveDraft = page.getByRole('button', { name: 'Simpan draft' });
  await expect(saveDraft).toBeEnabled();
  await saveDraft.click();
  await expect(page).toHaveURL(/\/trf\/[0-9a-f-]{36}$/);

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await fullyVisible(page.getByRole('button', { name: 'Add Accommodation' }), 320);
  const editFooter = page.getByRole('button', { name: 'Simpan Draft' }).locator('xpath=parent::*');
  await fullyVisible(editFooter.getByRole('button', { name: 'Cancel' }), 320);
  await fullyVisible(editFooter.getByRole('button', { name: 'Simpan Draft' }), 320);
  await editFooter.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/trf\/[0-9a-f-]{36}$/);

  await page.goto('/trf/new');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL(/\/trf$/);
});
