import { normalizeDepartment } from '@trf/shared';

/** The API also enforces this scope; the picker mirrors it for HOD accounts. */
export function scopeEarlyRecallEmployees<T extends { department?: string | null }>(
  employees: T[], role: string | undefined, department: string | null | undefined,
): T[] {
  if (role !== 'HOD') return employees;
  const scope = normalizeDepartment(department);
  return scope ? employees.filter((employee) => normalizeDepartment(employee.department) === scope) : [];
}
