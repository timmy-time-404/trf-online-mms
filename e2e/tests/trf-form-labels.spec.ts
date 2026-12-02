import { expect, test } from '@playwright/test';
import { cardButton, loginAs, submitTRF, verifyYes, USERS } from './helpers';

test('repeated TRF controls have distinct names and labels focus the correct row', async ({ browser }) => {
  const page = await loginAs(browser, USERS.employee);
  await page.goto('/trf/new');
  await page.getByRole('button', { name: 'Add Period' }).click();
  await page.getByRole('button', { name: 'Add Accommodation' }).click();
  await page.getByRole('button', { name: 'Add Accommodation' }).click();
  await page.getByRole('button', { name: 'Add Travel In' }).click();
  await page.getByRole('button', { name: 'Add Travel Out' }).click();

  for (const row of [1, 2]) {
    for (const field of ['Start Date', 'End Date', 'Remarks / Catatan']) {
      await expect(page.getByRole('textbox', { name: new RegExp(`Travel Purpose #${row} ${field}`) })).toHaveCount(1);
    }
    for (const field of ['Accommodation Arrangement', 'Check-in Date', 'Check-out Date', 'Remarks']) {
      await expect(page.getByRole(field === 'Accommodation Arrangement' ? 'combobox' : 'textbox',
        { name: `Accommodation #${row} ${field}` })).toHaveCount(1);
    }
  }
  for (const [kind, row] of [['Travel In', 1], ['Travel Out', 2]] as const) {
    for (const field of ['Travel Date', 'From', 'To', 'Notes']) {
      await expect(page.getByRole('textbox', { name: `${kind} #${row} ${field}` })).toHaveCount(1);
    }
  }
  await expect(page.getByRole('checkbox', { name: 'Business Trip, Travel Purpose #1' })).toHaveCount(1);
  await expect(page.getByRole('radio', { name: 'Travel In #1, By Site Service' })).toHaveCount(1);
  const secondStart = page.getByRole('textbox', { name: /Travel Purpose #2 Start Date/ });
  await page.locator('label[for="' + await secondStart.getAttribute('id') + '"]').click();
  await expect(secondStart).toBeFocused();
  await secondStart.fill('2027-03-01');
  await page.getByText('Travel Purpose #1', { exact: true }).locator('xpath=parent::*').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('textbox', { name: /Travel Purpose #1 Start Date/ })).toHaveValue('2027-03-01');
  const secondCheckIn = page.getByRole('textbox', { name: 'Accommodation #2 Check-in Date' });
  await page.locator('label[for="' + await secondCheckIn.getAttribute('id') + '"]').click();
  await expect(secondCheckIn).toBeFocused();
  await secondCheckIn.fill('2027-03-02');
  await page.getByText('Accommodation #1', { exact: true }).locator('xpath=parent::*').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('textbox', { name: 'Accommodation #1 Check-in Date' })).toHaveValue('2027-03-02');
  await page.getByRole('textbox', { name: 'Travel Out #2 Travel Date' }).fill('2027-04-05');
  await page.getByRole('button', { name: 'Hapus perjalanan #1' }).click();
  await expect(page.getByRole('textbox', { name: 'Travel Out #1 Travel Date' })).toHaveValue('2027-04-05');
  const ids = await page.locator('[id]').evaluateAll(elements => elements.map(element => element.id));
  expect(new Set(ids).size).toBe(ids.length);
});

test('GA processing upload slots and notes have accessible labels', async ({ browser }) => {
  const { number } = await submitTRF(browser, 'E2E: GA processing accessible labels');
  await verifyYes(browser, number);
  for (const username of [USERS.hod, USERS.hr, USERS.pm]) {
    const approver = await loginAs(browser, username);
    await approver.goto('/approvals');
    await cardButton(approver, number, 'Approve').click();
    const approval = approver.getByRole('dialog');
    if (username === USERS.hr) {
      await approval.getByRole('combobox').click();
      await approver.getByRole('option').first().click();
      await approval.getByRole('button', { name: 'Approve & Save Lumpsum' }).click();
    } else {
      await approval.getByLabel('Catatan (opsional)').fill('E2E: approve label fixture');
      await approval.getByRole('button', { name: 'Approve', exact: true }).click();
    }
    await expect(approver.getByText(`TRF ${number} berhasil disetujui.`)).toBeVisible();
    await approver.context().close();
  }
  const page = await loginAs(browser, USERS.ga);
  await page.goto('/process');
  await cardButton(page, number, 'Process').click();
  const dialog = page.getByRole('dialog', { name: `Process TRF ${number}` });
  await expect(dialog).toBeVisible();
  for (const slot of ['Hotel Voucher', 'Flight Ticket', 'Ship Ticket']) {
    const input = dialog.getByLabel(slot);
    await expect(input).toHaveAttribute('type', 'file');
    expect(await input.evaluate(element => (element as HTMLInputElement).labels?.length)).toBe(1);
  }
  for (const label of ['Ground Transportation Details', 'Message to Employee']) {
    await expect(dialog.getByLabel(label)).toHaveCount(1);
  }
});
