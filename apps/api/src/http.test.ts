import { describe, expect, it } from 'vitest';
import { applicationSqlError } from './http.ts';

describe('database business authorization errors', () => {
  it('returns 403 for an explicit business rejection raised by a database routine', () => {
    const error = Object.assign(new Error('PIC akun role belum ditetapkan atau tidak aktif.'), {
      code: '42501', where: 'PL/pgSQL function require_independent_employee_reviewer(uuid,uuid) line 12 at RAISE',
    });
    const response = applicationSqlError(error);
    expect(response?.status).toBe(403);
    expect(response?.message).toBe(error.message);
  });

  it('does not expose database grant failures as business messages', () => {
    const error = Object.assign(new Error('permission denied for table users'), {
      code: '42501', where: 'PL/pgSQL function example() line 1 at SQL statement',
    });
    expect(applicationSqlError(error)).toBeNull();
  });
});
