import { expect, test } from '@playwright/test';
import { inDays, loginAs, USERS } from './helpers';

test('PM can approve their own Early Recall with an explicit audit marker', async ({ browser }) => {
  const hod = await loginAs(browser, USERS.hod);
  await hod.goto('/early-recall/new');
  await hod.getByPlaceholder('Cari Employee ID, nama, department, atau job title...').fill('TEST-PM');
  await hod.getByRole('button', { name: /Dummy PM TEST-PM/ }).click();
  const dates = hod.locator('input[type="date"]');
  await dates.nth(0).fill(inDays(-45));
  await dates.nth(1).fill(inDays(-32));
  await dates.nth(2).fill(inDays(-39));
  await hod.getByPlaceholder(/Kebutuhan operasional site/).fill('Browser fixture: owner-approved self-processing');
  await hod.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await hod.waitForURL(/\/early-recall\/[0-9a-f-]{36}$/);
  const url = new URL(hod.url()).pathname;
  const earlyRecallId = url.split('/').at(-1)!;
  await hod.getByRole('button', { name: 'Submit to HR', exact: true }).click();
  await hod.getByRole('dialog').getByRole('button', { name: 'Submit to HR', exact: true }).click();
  await expect(hod.getByRole('dialog')).toBeHidden();

  const hr = await loginAs(browser, USERS.hr);
  await hr.goto(url);
  await hr.getByRole('button', { name: 'Validate & Forward', exact: true }).click();
  await hr.getByRole('dialog').getByRole('button', { name: 'Validate & Forward', exact: true }).click();
  await expect(hr.getByRole('dialog')).toBeHidden();

  const pm = await loginAs(browser, USERS.pm);
  await pm.goto(url);
  const headers = { Origin: new URL(pm.url()).origin };
  const read = async () => {
    const response = await pm.request.post('/api/early-recall-workflow', { headers, data: { action: 'detail', earlyRecallId } });
    expect(response.ok()).toBe(true);
    return (await response.json()).item;
  };
  const before = await read();
  expect(before.status).toBe('PENDING_PM_APPROVAL');
  expect(before.linked_trf).toBeNull();
  await pm.getByRole('button', { name: 'Approve Early Recall', exact: true }).click();
  const approved = pm.waitForResponse(response => response.url().endsWith('/early-recall-workflow')
    && response.request().method() === 'POST' && response.request().postDataJSON().action === 'pm_approve');
  await pm.getByRole('dialog').getByRole('button', { name: 'Approve Early Recall', exact: true }).click();
  expect((await approved).status()).toBe(200);
  await expect(pm.getByRole('dialog')).toBeHidden();
  const after=await read();
  expect(after.status).toBe('PM_APPROVED');
  expect(after.linked_trf).not.toBeNull();
  expect(after.history.some((row:{metadata:{reviewContext?:{selfProcessing:boolean}}})=>row.metadata.reviewContext?.selfProcessing)).toBe(true);
  await expect(pm.getByText('Diproses pemilik pengajuan melalui akun role.',{exact:true})).toBeVisible();
  await pm.reload();
  await expect(pm.getByText('Diproses pemilik pengajuan melalui akun role.',{exact:true})).toBeVisible();

  // Withdrawal remains available; it also leaves the fictional fixture safe to rerun.
  const cancelled = await pm.request.post('/api/early-recall-workflow', { headers,
    data: { action: 'cancel', earlyRecallId, cancellationReason: 'Browser fixture complete' } });
  expect(cancelled.ok()).toBe(true);
  expect((await cancelled.json()).item.status).toBe('CANCELLED');
});
