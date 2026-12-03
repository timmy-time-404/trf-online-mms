import { expect, it } from 'vitest';
import { scopeEarlyRecallEmployees } from './employeeScope';

const own = { department: 'HRMD', employeeCode: 'TEST-EMPLOYEE', employeeName: 'Dummy EMPLOYEE' };
const other = { department: 'Survey', employeeCode: 'OTHER', employeeName: 'Other' };
const employees = [own, other];

it('matches HOD departments with D6 normalization without expanding an empty scope', () => {
  expect(scopeEarlyRecallEmployees(employees, 'HOD', ' hrmd ')).toEqual([own]);
  expect(scopeEarlyRecallEmployees(employees, 'HOD', 'HrMd')).toEqual([own]);
  expect(scopeEarlyRecallEmployees(employees, 'HOD', '  ')).toEqual([]);
  expect(scopeEarlyRecallEmployees(employees, 'HOD', undefined)).toEqual([]);
});

it('does not add a HOD-only filter to PM or SUPER_ADMIN', () => {
  expect(scopeEarlyRecallEmployees(employees, 'PM', ' hrmd ')).toEqual(employees);
  expect(scopeEarlyRecallEmployees(employees, 'SUPER_ADMIN', undefined)).toEqual(employees);
});
