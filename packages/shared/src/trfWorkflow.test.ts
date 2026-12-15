import { expect, it } from 'vitest';
import { missingApprover } from './trfWorkflow';

it('requires another person when the only matching approver owns the request', () => {
  const user = { role: 'HOD', department: 'Survey', accountEmployeeId: 'owner' };
  expect(missingApprover('PENDING_APPROVAL', [user], 'Survey', 'owner')).toBe('HOD');
  expect(missingApprover('PENDING_APPROVAL', [user, { ...user, accountEmployeeId: 'backup' }], 'Survey', 'owner')).toBeNull();
  expect(missingApprover('PENDING_APPROVAL', [{ ...user, department: 'Plant', accountEmployeeId: 'backup' }], 'Survey', 'owner')).toBe('HOD');
});
