import { cn } from '@/lib/utils';
import type { User, UserRole } from '@/types';

export type RoleFilterValue = UserRole | 'ALL';

const ROLES: UserRole[] = ['EMPLOYEE', 'ADMIN_DEPT', 'HOD', 'HR', 'PM', 'GA', 'SUPER_ADMIN'];

interface RoleFilterProps {
  /** Users left after the page's other filters, so each count matches what a click shows. */
  users: User[];
  value: RoleFilterValue;
  onChange: (value: RoleFilterValue) => void;
}

/** One button per role with its number of accounts. */
export default function RoleFilter({ users, value, onChange }: RoleFilterProps) {
  const options = [
    { role: 'ALL' as const, label: 'Semua', count: users.length },
    ...ROLES.map((role) => ({ role, label: role, count: users.filter((user) => user.role === role).length })),
  ];

  return (
    <div role="group" aria-label="Filter role" className="flex flex-wrap gap-2">
      {options.map(({ role, label, count }) => (
        <button
          key={role}
          type="button"
          aria-pressed={value === role}
          onClick={() => onChange(role)}
          className={cn(
            'inline-flex h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400 focus-visible:ring-offset-1',
            value === role ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50',
          )}
        >
          {label}
          <span className={cn('tabular-nums', value === role ? 'text-gray-300' : 'text-gray-500')}>
            {count.toLocaleString('id-ID')}
          </span>
        </button>
      ))}
    </div>
  );
}
