import { expect, it } from 'vitest';
import { missingApprover } from './trfWorkflow';

it('accepts the request owner as an approver while retaining department scope', () => {
  const user = { role: 'HOD', department: 'Survey', accountEmployeeId: 'owner' };
  expect(missingApprover('PENDING_APPROVAL', [user], 'Survey', 'owner')).toBeNull();
  expect(missingApprover('PENDING_APPROVAL', [user, { ...user, accountEmployeeId: 'backup' }], 'Survey', 'owner')).toBeNull();
  expect(missingApprover('PENDING_APPROVAL', [{ ...user, department: 'Plant', accountEmployeeId: 'backup' }], 'Survey', 'owner')).toBe('HOD');
});
