import React from 'react';
import CreateSiteDialog from './CreateSiteDialog';
import { normalizeIndonesianPhone, normalizeDepartment } from '@trf/shared';
import DepartmentTransferReview, { type RoleDecisionInputs } from './DepartmentTransferReview';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  UserRound,
  UserX,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  createEmployeeOnboarding,
  createEmployeeOperationKey,
  dispatchEmployeeManagementUpdated,
  getEmployeeManagementMasterData,
  listEmployeeManagementRecords,
  resetEmployeeTemporaryPassword,
  setEmployeeManagementActive,
  updateEmployeeManagement,
  type EmployeeManagementMasterData,
  type EmployeeManagementRecord,
  type TemporaryCredential,
} from '@/lib/employeeManagementApi';
import { cn } from '@/lib/utils';
import {
  useAuthStore,
  useTRFStore,
} from '@/store';

type EmployeeFormMode =
  | 'CREATE'
  | 'EDIT';

interface EmployeeFormState {
  employeeCode: string;
  employeeName: string;
  employeeType:
    | 'EMPLOYEE'
    | 'VISITOR';
  email: string;
  phone: string;
  department: string;
  section: string;
  jobTitle: string;
  joinDate: string;
  birthDate: string;
  pointOfHire: string;

  rosterCode: string;
  siteLocationId: string;
  plannedD1: string;
}

interface EmployeeFormDialogState {
  mode: EmployeeFormMode;
  editSchedule: boolean;
  employee: EmployeeManagementRecord | null;
  form: EmployeeFormState;
}

interface EmployeeActionDialogState {
  action:
    | 'SET_ACTIVE'
    | 'RESET_PASSWORD';
  employee: EmployeeManagementRecord;
  nextActive?: boolean;
  remarks: string;
}

const EMPTY_MASTER_DATA: EmployeeManagementMasterData = {
  departments: [],
  rosters: [],
  sites: [],
  employee_types: [
    'EMPLOYEE',
    'VISITOR',
  ],
};

const EMPTY_FORM: EmployeeFormState = {
  employeeCode: '',
  employeeName: '',
  employeeType: 'EMPLOYEE',
  email: '',
  phone: '',
  department: '',
  section: '',
  jobTitle: '',
  joinDate: '',
  birthDate: '',
  pointOfHire: '',

  rosterCode: '',
  siteLocationId: '',
  plannedD1: '',
};

const formatDate = (
  value?: string | null,
): string => {
  if (!value) return '-';

  const date = new Date(
    `${value}T00:00:00`,
  );

  if (
    Number.isNaN(date.getTime())
  ) {
    return value;
  }

  return new Intl.DateTimeFormat(
    'id-ID',
    {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    },
  ).format(date);
};

const PAGE_SIZE = 50;

const formatCount = (value: number): string =>
  value.toLocaleString('id-ID');

const isSevenDigitEmployeeCode = (
  value: string,
): boolean =>
  /^[0-9]{7}$/.test(value);

const createFormForRecord = (
  record: EmployeeManagementRecord,
): EmployeeFormState => ({
  employeeCode:
    record.employee_code,
  employeeName:
    record.employee_name,
  employeeType:
    record.employee_type ??
    'EMPLOYEE',
  email: record.email ?? '',
  phone: record.phone ?? '',
  department:
    record.department ?? '',
  section: record.section ?? '',
  jobTitle:
    record.job_title ?? '',
  joinDate:
    record.join_date ?? '',
  birthDate:
    record.birth_date ?? '',
  pointOfHire:
    record.point_of_hire ?? '',

  rosterCode:
    record.roster_code ?? '',
  siteLocationId:
    record.site_location_id ?? '',
  plannedD1:
    record.planned_site_in ?? '',
});

const EmployeeManagementPage:
React.FC = () => {
  const currentUser = useAuthStore(
    state => state.currentUser,
  );

  const fetchEmployees =
    useTRFStore(
      state => state.fetchEmployees,
    );

  const [
    masterData,
    setMasterData,
  ] = React.useState<
    EmployeeManagementMasterData
  >(EMPTY_MASTER_DATA);

  const [
    records,
    setRecords,
  ] = React.useState<
    EmployeeManagementRecord[]
  >([]);

  const [
    search,
    setSearch,
  ] = React.useState('');

  // What the server was asked for; follows the search box once typing stops.
  const [query, setQuery] = React.useState({ search: '', page: 1 });
  const [total, setTotal] = React.useState(0);
  const [firstShown, setFirstShown] = React.useState(1);
  const [summary, setSummary] = React.useState({ total: 0, active: 0, planned: 0 });
  const latestRequest = React.useRef(0);

  const [
    includeInactive,
    setIncludeInactive,
  ] = React.useState(true);

  const [
    isLoading,
    setIsLoading,
  ] = React.useState(true);

  const [
    isSaving,
    setIsSaving,
  ] = React.useState(false);

  const [
    formDialog,
    setFormDialog,
  ] = React.useState<
    EmployeeFormDialogState | null
  >(null);

  const [
    actionDialog,
    setActionDialog,
  ] = React.useState<
    EmployeeActionDialogState | null
  >(null);
  const [roleDecisions,setRoleDecisions]=React.useState<RoleDecisionInputs>({});
  const isDepartmentTransfer=formDialog?.mode==='EDIT' && !!formDialog.employee
    && normalizeDepartment(formDialog.form.department)!==normalizeDepartment(formDialog.employee.department);

  const [
    credentials,
    setCredentials,
  ] = React.useState<
    TemporaryCredential | null
  >(null);

  const isAllowed =
    currentUser?.role === 'HR' ||
    currentUser?.role ===
      'SUPER_ADMIN';

  const loadData =
    React.useCallback(
      async (
        showSuccess = false,
      ) => {
        if (!isAllowed) return;

        const request = ++latestRequest.current;
        setIsLoading(true);

        try {
          const [
            masterResponse,
            listResponse,
          ] = await Promise.all([
            getEmployeeManagementMasterData(),
            listEmployeeManagementRecords({
              search: query.search,
              includeInactive,
              limit: PAGE_SIZE,
              offset: (query.page - 1) * PAGE_SIZE,
            }),
          ]);

          // A newer search or page is already on its way.
          if (request !== latestRequest.current) return;

          setMasterData(
            masterResponse.masterData,
          );

          setSummary(listResponse.summary);
          setTotal(listResponse.total);

          const lastPage = Math.max(1, Math.ceil(listResponse.total / PAGE_SIZE));
          if (query.page > lastPage) {
            setQuery(current => ({ ...current, page: lastPage }));
            return;
          }

          setFirstShown((query.page - 1) * PAGE_SIZE + 1);
          setRecords(
            listResponse.items,
          );

          if (showSuccess) {
            toast.success(
              'Employee data diperbarui.',
            );
          }
        } catch (error) {
          if (request !== latestRequest.current) return;
          toast.error(
            error instanceof Error
              ? error.message
              : 'Gagal mengambil Employee Management.',
          );
        } finally {
          if (request === latestRequest.current) setIsLoading(false);
        }
      },
      [
        includeInactive,
        isAllowed,
        query,
      ],
    );

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  React.useEffect(() => {
    const next = search.trim();
    if (next === query.search) return;
    const timer = window.setTimeout(() => setQuery({ search: next, page: 1 }), 300);
    return () => window.clearTimeout(timer);
  }, [search, query.search]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const openCreateDialog = () => {
    setRoleDecisions({});
    setFormDialog({
      mode: 'CREATE',
      editSchedule: true,
      employee: null,
      form: {
        ...EMPTY_FORM,
        department:
          masterData
            .departments[0] ?? '',
        rosterCode:
          masterData
            .rosters[0]
            ?.code ?? '',
        siteLocationId:
          masterData
            .sites[0]
            ?.id ?? '',
      },
    });
  };

  const openEditDialog = (
    employee:
      EmployeeManagementRecord,
  ) => {
    setRoleDecisions({});
    setFormDialog({
      mode: 'EDIT',
      editSchedule: false,
      employee,
      form:
        createFormForRecord(
          employee,
        ),
    });
  };

  const updateForm = <
    K extends keyof EmployeeFormState,
  >(
    field: K,
    value: EmployeeFormState[K],
  ) => {
    setFormDialog(current =>
      current
        ? {
            ...current,
            form: {
              ...current.form,
              [field]: value,
            },
          }
        : null,
    );
  };

  const validateForm = (
    state:
      EmployeeFormDialogState,
  ): string | null => {
    const { form } = state;

    if (
      !isSevenDigitEmployeeCode(
        form.employeeCode,
      )
    ) {
      return 'Employee ID wajib tepat 7 digit angka.';
    }

    if (
      !form.employeeName.trim()
    ) {
      return 'Nama employee wajib diisi.';
    }

    if (
      !form.email.trim()
    ) {
      return 'Email wajib diisi untuk akun login.';
    }

    if (
      !form.phone.trim()
    ) {
      return 'Nomor WhatsApp wajib diisi.';
    }
    if (!normalizeIndonesianPhone(form.phone)) return 'Nomor WhatsApp tidak valid.';

    if (
      !form.department
    ) {
      return 'Department wajib dipilih.';
    }

    if (
      !form.jobTitle.trim()
    ) {
      return 'Job Title wajib diisi.';
    }

    if (!form.joinDate) {
      return 'Date of Hire wajib diisi.';
    }

    if (state.mode==='EDIT' && !state.editSchedule) return null;

    if (
      !form.rosterCode
    ) {
      return 'Roster wajib dipilih.';
    }

    if (
      !form.siteLocationId
    ) {
      return 'Site wajib dipilih.';
    }

    if (
      !form.plannedD1
    ) {
      return 'D1 wajib diisi.';
    }

    return null;
  };

  const refreshAfterMutation =
    async () => {
      dispatchEmployeeManagementUpdated();

      await Promise.all([
        loadData(),
        fetchEmployees(),
      ]);
    };

  const submitForm = async (
    event: React.FormEvent,
  ) => {
    event.preventDefault();

    if (!formDialog) return;

    const validationError =
      validateForm(formDialog);

    if (validationError) {
      toast.error(validationError);
      return;
    }
    if (isDepartmentTransfer && (formDialog.employee?.role_accounts??[]).some(account=>
      !roleDecisions[account.id]?.action || (roleDecisions[account.id]?.action==='KEEP' && !roleDecisions[account.id]?.remarks.trim()))) {
      toast.error('Lengkapi keputusan setiap akun role dan alasan mempertahankan penugasan.'); return;
    }

    setIsSaving(true);

    try {
      const profileInput = {
        employeeName:
          formDialog.form
            .employeeName.trim(),
        employeeType:
          formDialog.form
            .employeeType,
        email:
          formDialog.form
            .email.trim(),
        phone:
          formDialog.form
            .phone.trim(),
        department:
          formDialog.form.department,
        section:
          formDialog.form
            .section.trim(),
        jobTitle:
          formDialog.form
            .jobTitle.trim(),
        joinDate:
          formDialog.form.joinDate,
        birthDate:
          formDialog.form.birthDate || null,
        pointOfHire:
          formDialog.form
            .pointOfHire.trim(),
      };
      const scheduleInput = {
        rosterCode:
          formDialog.form.rosterCode,
        siteLocationId:
          formDialog.form
            .siteLocationId,
        plannedD1:
          formDialog.form.plannedD1,
      };

      if (
        formDialog.mode ===
        'CREATE'
      ) {
        const response =
          await createEmployeeOnboarding({
            operationKey:
              createEmployeeOperationKey(
                'CREATE',
                formDialog.form
                  .employeeCode,
              ),
            employeeCode:
              formDialog.form
                .employeeCode,
            ...profileInput,
            ...scheduleInput,
          });

        setFormDialog(null);

        if (
          response.credentials
        ) {
          setCredentials(
            response.credentials,
          );
        }

        toast.success(
          'Employee, akun login, roster, dan planned cycle berhasil dibuat.',
        );
      } else {
        const employee =
          formDialog.employee;

        if (!employee) {
          throw new Error(
            'Employee edit tidak ditemukan.',
          );
        }

        await updateEmployeeManagement({
          operationKey:
            createEmployeeOperationKey(
              'UPDATE',
              employee.employee_id,
            ),
          employeeId:
            employee.employee_id,
          roleDecisions:isDepartmentTransfer ? (employee.role_accounts??[]).map(account=>({
            userId:account.id,role:account.role,department:account.department,isActive:account.isActive,
            action:roleDecisions[account.id]!.action as 'MOVE'|'KEEP'|'DEACTIVATE',remarks:roleDecisions[account.id]!.remarks.trim(),
          })) : undefined,
          ...profileInput,
          ...(formDialog.editSchedule ? scheduleInput : {}),
        });

        setFormDialog(null);

        toast.success(
          'Data employee berhasil diperbarui.',
        );
      }

      await refreshAfterMutation();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Employee gagal disimpan.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const submitAction =
    async () => {
      if (!actionDialog) return;

      if (
        !actionDialog.remarks.trim()
      ) {
        toast.error(
          'Remarks wajib diisi.',
        );
        return;
      }

      setIsSaving(true);

      try {
        if (
          actionDialog.action ===
          'SET_ACTIVE'
        ) {
          await setEmployeeManagementActive({
            operationKey:
              createEmployeeOperationKey(
                actionDialog
                  .nextActive
                  ? 'REACTIVATE'
                  : 'DEACTIVATE',
                actionDialog
                  .employee
                  .employee_id,
              ),
            employeeId:
              actionDialog
                .employee
                .employee_id,
            isActive:
              actionDialog
                .nextActive === true,
            remarks:
              actionDialog
                .remarks.trim(),
          });

          toast.success(
            actionDialog.nextActive
              ? 'Employee dan akun login berhasil diaktifkan.'
              : 'Employee dan akun login berhasil dinonaktifkan.',
          );
        } else {
          const response =
            await resetEmployeeTemporaryPassword({
              operationKey:
                createEmployeeOperationKey(
                  'RESET_PASSWORD',
                  actionDialog
                    .employee
                    .employee_id,
                ),
              employeeId:
                actionDialog
                  .employee
                  .employee_id,
              remarks:
                actionDialog
                  .remarks.trim(),
            });

          if (
            response.credentials
          ) {
            setCredentials(
              response.credentials,
            );
          }

          toast.success(
            'Password direset ke Employee ID.',
          );
        }

        setActionDialog(null);
        await refreshAfterMutation();
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : 'Tindakan employee gagal diproses.',
        );
      } finally {
        setIsSaving(false);
      }
    };

  const copyCredential = async (
    value: string,
    label: string,
  ) => {
    try {
      await navigator.clipboard
        .writeText(value);

      toast.success(
        `${label} disalin.`,
      );
    } catch {
      toast.error(
        `Gagal menyalin ${label}.`,
      );
    }
  };

  if (!isAllowed) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6">
        <h1 className="font-semibold text-red-900">
          Access denied
        </h1>

        <p className="mt-2 text-sm text-red-700">
          Hanya HR dan Super Admin
          yang dapat mengakses
          Employee Management.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Employee Management
          </h1>

          <p className="mt-1 text-sm text-gray-500">
            Tambah dan edit employee,
            akun login, roster, site,
            serta planned D1.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <CreateSiteDialog onCreated={() => loadData()} />
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void loadData(true)
            }
            disabled={isLoading}
          >
            <RefreshCw
              className={cn(
                'mr-2 h-4 w-4',
                isLoading &&
                  'animate-spin',
              )}
            />
            Refresh
          </Button>

          <Button
            type="button"
            onClick={
              openCreateDialog
            }
            disabled={
              isLoading ||
              masterData
                .departments
                .length === 0 ||
              masterData
                .rosters
                .length === 0 ||
              masterData
                .sites
                .length === 0
            }
          >
            <Plus className="mr-2 h-4 w-4" />
            Add New Employee
          </Button>
        </div>
      </div>

      {!isLoading && (masterData.sites.length === 0 || masterData.departments.length === 0 || masterData.rosters.length === 0) && (
        <div role="status" className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Tambah Employee memerlukan master data: {[
            masterData.sites.length === 0 ? 'SITE (gunakan tombol Tambah SITE)' : '',
            masterData.departments.length === 0 ? 'department (hubungi pengelola master data)' : '',
            masterData.rosters.length === 0 ? 'roster (hubungi pengelola master data)' : '',
          ].filter(Boolean).join(', ')}.
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center gap-4 p-5">
            <div className="rounded-full bg-blue-100 p-3 text-blue-700">
              <Users className="h-5 w-5" />
            </div>

            <div>
              <p className="text-sm text-gray-500">
                Total employee
              </p>
              <p className="text-2xl font-semibold text-gray-900">
                {formatCount(summary.total)}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center gap-4 p-5">
            <div className="rounded-full bg-emerald-100 p-3 text-emerald-700">
              <UserCheck className="h-5 w-5" />
            </div>

            <div>
              <p className="text-sm text-gray-500">
                Active account
              </p>
              <p className="text-2xl font-semibold text-gray-900">
                {formatCount(summary.active)}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center gap-4 p-5">
            <div className="rounded-full bg-amber-100 p-3 text-amber-700">
              <CalendarDays className="h-5 w-5" />
            </div>

            <div>
              <p className="text-sm text-gray-500">
                Planned cycle
              </p>
              <p className="text-2xl font-semibold text-gray-900">
                {formatCount(summary.planned)}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            Employee Directory
          </CardTitle>

          <CardDescription>
            Employee ID tidak dapat
            diedit. Delete tidak
            tersedia; gunakan
            deactivate.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-xl">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />

              <Input
                value={search}
                aria-label="Cari employee"
                onChange={event =>
                  setSearch(
                    event.target.value,
                  )
                }
                placeholder="Cari Employee ID, nama, department, jabatan, roster, atau site..."
                className="pl-9"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={
                  includeInactive
                }
                onChange={event => {
                  setIncludeInactive(
                    event.target
                      .checked,
                  );
                  setQuery(current =>
                    current.page === 1 ? current : { ...current, page: 1 },
                  );
                }}
                className="h-4 w-4 rounded border-gray-300"
              />
              Tampilkan employee
              nonaktif
            </label>
          </div>

          {isLoading && records.length === 0 ? (
            <div className="flex min-h-64 items-center justify-center text-sm text-gray-500">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Mengambil employee...
            </div>
          ) : records.length === 0 ? (
            <div className="rounded-lg border border-dashed p-12 text-center">
              <UserRound className="mx-auto h-10 w-10 text-gray-300" />

              <p className="mt-3 font-medium text-gray-900">
                Employee tidak
                ditemukan
              </p>

              <p className="mt-1 text-sm text-gray-500">
                Ubah pencarian atau
                tambahkan employee baru.
              </p>
            </div>
          ) : (
            <div aria-busy={isLoading} className={cn('overflow-x-auto', isLoading && 'opacity-60')}>
              <table className="w-full min-w-[1180px] border-collapse text-sm">
                <thead>
                  <tr className="border-b bg-gray-50 text-left text-xs font-medium uppercase tracking-wide text-gray-500">
                    <th className="px-3 py-3">
                      Employee
                    </th>
                    <th className="px-3 py-3">
                      Position
                    </th>
                    <th className="px-3 py-3">
                      Account
                    </th>
                    <th className="px-3 py-3">
                      Roster / Site
                    </th>
                    <th className="px-3 py-3">
                      Current Cycle
                    </th>
                    <th className="px-3 py-3 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {records.map(
                    employee => {
                      const active =
                        employee
                          .employee_is_active &&
                        employee
                          .user_is_active;

                      return (
                        <tr
                          key={
                            employee
                              .employee_id
                          }
                          className="border-b align-top last:border-0 hover:bg-gray-50"
                        >
                          <td className="px-3 py-4">
                            <p className="font-medium text-gray-900">
                              {
                                employee
                                  .employee_code
                              }
                              {' — '}
                              {
                                employee
                                  .employee_name
                              }
                            </p>

                            <p className="mt-1 text-xs text-gray-500">
                              {
                                employee
                                  .employee_type
                              }
                              {' · '}
                              {
                                employee
                                  .phone ||
                                '-'
                              }
                            </p>

                            <p className="mt-1 text-xs text-gray-500">
                              {
                                employee
                                  .email ||
                                '-'
                              }
                            </p>
                          </td>

                          <td className="px-3 py-4">
                            <p className="font-medium text-gray-800">
                              {
                                employee
                                  .job_title ||
                                '-'
                              }
                            </p>

                            <p className="mt-1 text-xs text-gray-500">
                              {
                                employee
                                  .department ||
                                '-'
                              }
                              {' · '}
                              {
                                employee
                                  .section ||
                                '-'
                              }
                            </p>

                            <p className="mt-1 text-xs text-gray-500">
                              Hire:{' '}
                              {formatDate(
                                employee
                                  .join_date,
                              )}
                            </p>
                          </td>

                          <td className="px-3 py-4">
                            <Badge
                              variant={
                                active
                                  ? 'default'
                                  : 'secondary'
                              }
                              className={cn(
                                active
                                  ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-100'
                                  : 'bg-gray-100 text-gray-600',
                              )}
                            >
                              {active
                                ? 'ACTIVE'
                                : 'INACTIVE'}
                            </Badge>

                            <p className="mt-2 text-xs text-gray-500">
                              Username:{' '}
                              {
                                employee
                                  .username ||
                                '-'
                              }
                            </p>

                            {employee.must_change_password && (
                              <p className="mt-1 text-xs font-medium text-amber-700">
                                Password change
                                required
                              </p>
                            )}
                            {employee.sourceInfo?.status && <p className="mt-2 text-xs text-gray-600">
                              Sumber HR {formatDate(employee.sourceInfo.asOfDate)}: <span className="font-medium">{employee.sourceInfo.status}</span>
                            </p>}
                          </td>

                          <td className="px-3 py-4">
                            <p className="font-medium text-gray-800">
                              {
                                employee
                                  .roster_code ||
                                'Belum ada roster'
                              }
                            </p>

                            <p className="mt-1 text-xs text-gray-500">
                              Site:{' '}
                              {
                                employee
                                  .site_name ||
                                '-'
                              }
                            </p>

                            <p className="mt-1 text-xs text-gray-500">
                              D1:{' '}
                              {formatDate(
                                employee
                                  .planned_site_in,
                              )}
                            </p>
                          </td>

                          <td className="px-3 py-4">
                            <Badge
                              variant="outline"
                            >
                              {
                                employee
                                  .cycle_status ||
                                'NO CYCLE'
                              }
                            </Badge>

                            <p className="mt-2 text-xs text-gray-500">
                              Site Out:{' '}
                              {formatDate(
                                employee
                                  .planned_site_out,
                              )}
                            </p>

                            <p className="mt-1 text-xs text-gray-500">
                              Leave:{' '}
                              {formatDate(
                                employee
                                  .planned_leave_start,
                              )}
                              {' – '}
                              {formatDate(
                                employee
                                  .planned_leave_end,
                              )}
                            </p>

                            {!employee.schedule_editable && (
                              <p className="mt-1 text-xs font-medium text-blue-700">
                                Schedule locked
                              </p>
                            )}
                          </td>

                          <td className="px-3 py-4">
                            <div className="flex justify-end gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  openEditDialog(
                                    employee,
                                  )
                                }
                              >
                                <Edit3 className="mr-1.5 h-3.5 w-3.5" />
                                Edit
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setActionDialog({
                                    action:
                                      'RESET_PASSWORD',
                                    employee,
                                    remarks:
                                      '',
                                  })
                                }
                                disabled={
                                  !employee
                                    .user_id
                                }
                              >
                                <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                                Reset
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                variant={
                                  active
                                    ? 'destructive'
                                    : 'default'
                                }
                                onClick={() =>
                                  setActionDialog({
                                    action:
                                      'SET_ACTIVE',
                                    employee,
                                    nextActive:
                                      !active,
                                    remarks:
                                      '',
                                  })
                                }
                              >
                                {active ? (
                                  <UserX className="mr-1.5 h-3.5 w-3.5" />
                                ) : (
                                  <UserCheck className="mr-1.5 h-3.5 w-3.5" />
                                )}

                                {active
                                  ? 'Deactivate'
                                  : 'Activate'}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    },
                  )}
                </tbody>
              </table>
            </div>
          )}

          {records.length > 0 && (
            <div className="mt-4 flex flex-col justify-between gap-3 border-t pt-4 sm:flex-row sm:items-center">
              <p role="status" className="text-sm text-gray-500">
                Menampilkan {formatCount(firstShown)}–{formatCount(firstShown + records.length - 1)} dari {formatCount(total)} employee
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setQuery(current => ({ ...current, page: current.page - 1 }))}
                  disabled={query.page <= 1}
                >
                  <ChevronLeft className="mr-1 h-4 w-4" />
                  Sebelumnya
                </Button>

                <span className="order-first w-full text-sm text-gray-600 sm:order-none sm:w-auto sm:min-w-24 sm:text-center">
                  Halaman {query.page} dari {totalPages}
                </span>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setQuery(current => ({ ...current, page: current.page + 1 }))}
                  disabled={query.page >= totalPages}
                >
                  Berikutnya
                  <ChevronRight className="ml-1 h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={formDialog !== null}
        onOpenChange={open => {
          if (
            !open &&
            !isSaving
          ) {
            setFormDialog(null);
          }
        }}
      >
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {formDialog?.mode ===
              'CREATE'
                ? 'Add New Employee'
                : 'Edit Employee'}
            </DialogTitle>

            <DialogDescription>
              {formDialog?.mode ===
              'CREATE'
                ? 'Data Employee, akun login, roster dan jadwal awal dibuat bersama. Kedatangan aktual dikonfirmasi terpisah.'
                : 'Employee ID bersifat mutlak dan tidak dapat diubah.'}
            </DialogDescription>
          </DialogHeader>

          {formDialog && (
            <form
              onSubmit={
                submitForm
              }
              className="space-y-6"
            >
              {formDialog.employee?.sourceInfo && <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <p className="font-medium">Data HR per {formatDate(formDialog.employee.sourceInfo.asOfDate)}</p>
                <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div><dt className="font-medium">Status sumber</dt><dd>{formDialog.employee.sourceInfo.status || 'Belum diisi'}</dd></div>
                  <div><dt className="font-medium">SITE sumber</dt><dd>{formDialog.employee.sourceInfo.siteName || 'Belum diisi'}</dd></div>
                  <div><dt className="font-medium">Planned D1 sumber</dt><dd>{formatDate(formDialog.employee.sourceInfo.plannedD1)}</dd></div>
                  <div><dt className="font-medium">Atasan pada sumber HR</dt><dd>{formDialog.employee.sourceInfo.supervisorName || 'Belum diisi'}</dd></div>
                </dl>
                <p className="mt-3">Tinjau makna tanggal sumber dan konfirmasikan pergerakan aktual sesuai kejadian. Status estimasi tetap memerlukan verifikasi HR.</p>
              </div>}
              <div className="rounded-lg border bg-gray-50 p-4">
                <div className="mb-4 flex items-center gap-2">
                  <UserRound className="h-4 w-4 text-blue-600" />
                  <h3 className="font-medium text-gray-900">
                    Employee Profile
                  </h3>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="employee-code">
                      Employee ID *
                    </Label>

                    <Input
                      id="employee-code"
                      inputMode="numeric"
                      maxLength={7}
                      value={
                        formDialog.form
                          .employeeCode
                      }
                      disabled={
                        formDialog.mode ===
                        'EDIT'
                      }
                      onChange={event =>
                        updateForm(
                          'employeeCode',
                          event.target.value
                            .replace(
                              /\D/g,
                              '',
                            )
                            .slice(0, 7),
                        )
                      }
                      placeholder="7 digit angka"
                    />

                    {formDialog.mode ===
                      'EDIT' && (
                      <p className="text-xs text-gray-500">
                        Employee ID tidak
                        dapat diedit.
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-name">
                      Nama Lengkap *
                    </Label>

                    <Input
                      id="employee-name"
                      value={
                        formDialog.form
                          .employeeName
                      }
                      onChange={event =>
                        updateForm(
                          'employeeName',
                          event.target.value,
                        )
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-type">
                      Employee Type *
                    </Label>

                    <select
                      id="employee-type"
                      value={
                        formDialog.form
                          .employeeType
                      }
                      onChange={event =>
                        updateForm(
                          'employeeType',
                          event.target.value as
                            EmployeeFormState['employeeType'],
                        )
                      }
                      className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {masterData
                        .employee_types
                        .map(type => (
                          <option
                            key={type}
                            value={type}
                          >
                            {type}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-email">
                      Email Akun *
                    </Label>

                    <Input
                      id="employee-email"
                      type="email"
                      value={
                        formDialog.form
                          .email
                      }
                      onChange={event =>
                        updateForm(
                          'email',
                          event.target.value,
                        )
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-phone">
                      Nomor WhatsApp *
                    </Label>

                    <Input
                      id="employee-phone"
                      value={
                        formDialog.form
                          .phone
                      }
                      onChange={event =>
                        updateForm(
                          'phone',
                          event.target.value,
                        )
                      }
                      placeholder="Contoh: 081234567890"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-hire-date">
                      Date of Hire *
                    </Label>

                    <Input
                      id="employee-hire-date"
                      type="date"
                      value={
                        formDialog.form
                          .joinDate
                      }
                      onChange={event =>
                        updateForm(
                          'joinDate',
                          event.target.value,
                        )
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-birth-date">
                      Tanggal Lahir (opsional)
                    </Label>

                    <Input
                      id="employee-birth-date"
                      type="date"
                      value={formDialog.form.birthDate}
                      max={new Date().toISOString().slice(0, 10)}
                      onChange={event =>
                        updateForm(
                          'birthDate',
                          event.target.value,
                        )
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-department">
                      Department *
                    </Label>

                    <select
                      id="employee-department"
                      value={
                        formDialog.form
                          .department
                      }
                      onChange={event =>
                        updateForm(
                          'department',
                          event.target.value,
                        )
                      }
                      className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <option value="">
                        Pilih department
                      </option>

                      {masterData
                        .departments
                        .map(department => (
                          <option
                            key={department}
                            value={department}
                          >
                            {department}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-section">
                      Section
                    </Label>

                    <Input
                      id="employee-section"
                      value={
                        formDialog.form
                          .section
                      }
                      onChange={event =>
                        updateForm(
                          'section',
                          event.target.value,
                        )
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-job-title">
                      Job Title *
                    </Label>

                    <Input
                      id="employee-job-title"
                      value={
                        formDialog.form
                          .jobTitle
                      }
                      onChange={event =>
                        updateForm(
                          'jobTitle',
                          event.target.value,
                        )
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-point-of-hire">
                      Point of Hire
                    </Label>

                    <Input
                      id="employee-point-of-hire"
                      value={
                        formDialog.form
                          .pointOfHire
                      }
                      onChange={event =>
                        updateForm(
                          'pointOfHire',
                          event.target.value,
                        )
                      }
                    />
                  </div>
                </div>
              </div>

              {isDepartmentTransfer && <DepartmentTransferReview accounts={formDialog.employee?.role_accounts??[]}
                decisions={roleDecisions} onChange={setRoleDecisions} disabled={isSaving} />}
              <div className="rounded-lg border bg-blue-50/40 p-4">
                <div className="mb-4 flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-blue-600" />

                  <h3 className="font-medium text-gray-900">
                    {formDialog.mode==='CREATE' ? 'Mandatory Roster and Planned Cycle' : 'Roster dan rencana cycle'}
                  </h3>
                </div>

                {formDialog.mode==='EDIT' && <div className="mb-4 space-y-2">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" checked={formDialog.editSchedule} disabled={!formDialog.employee?.schedule_editable}
                      onChange={event=>setFormDialog(current=>current ? {...current,editSchedule:event.target.checked} : current)} />
                    Ubah roster, SITE, dan Planned D1
                  </label>
                  <p className="text-sm text-gray-600">Profil dapat disimpan tanpa mengubah jadwal. Aktifkan perubahan jadwal setelah SITE dan tanggal rencana dikonfirmasi.</p>
                </div>}
                {formDialog.mode ===
                  'EDIT' &&
                  formDialog.employee &&
                  !formDialog.employee
                    .schedule_editable && (
                    <div className="mb-4 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
                      Roster, site, dan
                      D1 dikunci karena
                      cycle sudah memiliki
                      actual movement.
                      Data profile masih
                      dapat diedit.
                    </div>
                  )}

                <fieldset disabled={formDialog.mode==='EDIT' && !formDialog.editSchedule} className="grid gap-4 md:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="employee-roster">
                      Roster *
                    </Label>

                    <select
                      id="employee-roster"
                      value={
                        formDialog.form
                          .rosterCode
                      }
                      disabled={
                        formDialog.mode ===
                          'EDIT' &&
                        formDialog.employee
                          ?.schedule_editable ===
                          false
                      }
                      onChange={event =>
                        updateForm(
                          'rosterCode',
                          event.target.value,
                        )
                      }
                      className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <option value="">
                        Pilih roster
                      </option>

                      {masterData
                        .rosters
                        .map(roster => (
                          <option
                            key={roster.id}
                            value={roster.code}
                          >
                            {roster.code}
                            {' — '}
                            {
                              roster.site_days
                            }
                            {' site / '}
                            {
                              roster.leave_days
                            }
                            {' leave'}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-site">
                      Site *
                    </Label>

                    <select
                      id="employee-site"
                      value={
                        formDialog.form
                          .siteLocationId
                      }
                      disabled={
                        formDialog.mode ===
                          'EDIT' &&
                        formDialog.employee
                          ?.schedule_editable ===
                          false
                      }
                      onChange={event =>
                        updateForm(
                          'siteLocationId',
                          event.target.value,
                        )
                      }
                      className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <option value="">
                        Pilih site
                      </option>

                      {masterData
                        .sites
                        .map(site => (
                          <option
                            key={site.id}
                            value={site.id}
                          >
                            {site.name}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="employee-d1">
                      Planned D1 *
                    </Label>

                    <Input
                      id="employee-d1"
                      type="date"
                      value={
                        formDialog.form
                          .plannedD1
                      }
                      disabled={
                        formDialog.mode ===
                          'EDIT' &&
                        formDialog.employee
                          ?.schedule_editable ===
                          false
                      }
                      onChange={event =>
                        updateForm(
                          'plannedD1',
                          event.target.value,
                        )
                      }
                    />
                  </div>
                </fieldset>

                <p className="mt-3 text-xs text-gray-600">
                  {formDialog.mode==='CREATE' ? 'Employee baru dibuat sebagai PLANNED. ' : 'Perubahan jadwal hanya disimpan jika dipilih. '}
                  Actual Site In harus dikonfirmasi terpisah. OS tidak dibuat pada proses ini.
                </p>
              </div>

              {formDialog.mode ===
                'CREATE' && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                  <div className="flex gap-3">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />

                    <div>
                      <p className="font-medium text-amber-900">
                        Login account
                        otomatis
                      </p>

                      <p className="mt-1 text-sm text-amber-800">
                        Username dibuat dari
                        nama employee. Jika sudah
                        dipakai, sistem menambahkan
                        pembeda. Username ditampilkan
                        setelah akun dibuat.
                        Password awal juga
                        Employee ID,
                        wajib diganti saat login
                        pertama, dan tidak berlaku
                        lagi bila tidak dipakai
                        sampai batas waktu yang
                        diatur Super Admin.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setFormDialog(null)
                  }
                  disabled={isSaving}
                >
                  Cancel
                </Button>

                <Button
                  type="submit"
                  disabled={isSaving}
                >
                  {isSaving ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="mr-2 h-4 w-4" />
                  )}

                  {formDialog.mode ===
                  'CREATE'
                    ? 'Create Employee'
                    : 'Save Changes'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={actionDialog !== null}
        onOpenChange={open => {
          if (
            !open &&
            !isSaving
          ) {
            setActionDialog(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {actionDialog?.action ===
              'RESET_PASSWORD'
                ? 'Reset Temporary Password'
                : actionDialog?.nextActive
                  ? 'Activate Employee'
                  : 'Deactivate Employee'}
            </DialogTitle>

            <DialogDescription>
              {actionDialog
                ? `${actionDialog.employee.employee_code} — ${actionDialog.employee.employee_name}`
                : ''}
            </DialogDescription>
          </DialogHeader>

          {actionDialog && (
            <div className="space-y-4">
              <div className="rounded-md border bg-gray-50 px-3 py-2 text-sm text-gray-700">
                {actionDialog.action ===
                'RESET_PASSWORD'
                  ? 'Seluruh session lama akan dicabut. Password baru ditampilkan satu kali dan wajib diganti pada login berikutnya.'
                  : actionDialog.nextActive
                    ? 'Record employee dan akun login akan diaktifkan kembali.'
                    : 'Record employee dan akun login akan dinonaktifkan. Data history tidak dihapus.'}
              </div>

              <div className="space-y-2">
                <Label htmlFor="employee-action-remarks">
                  Remarks *
                </Label>

                <Textarea
                  id="employee-action-remarks"
                  value={
                    actionDialog.remarks
                  }
                  onChange={event =>
                    setActionDialog(
                      current =>
                        current
                          ? {
                              ...current,
                              remarks:
                                event
                                  .target
                                  .value,
                            }
                          : null,
                    )
                  }
                  rows={4}
                  placeholder="Tuliskan alasan atau referensi tindakan..."
                />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setActionDialog(null)
              }
              disabled={isSaving}
            >
              Cancel
            </Button>

            <Button
              type="button"
              variant={
                actionDialog?.action ===
                  'SET_ACTIVE' &&
                actionDialog
                  .nextActive ===
                  false
                  ? 'destructive'
                  : 'default'
              }
              onClick={() =>
                void submitAction()
              }
              disabled={isSaving}
            >
              {isSaving && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}

              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={credentials !== null}
        onOpenChange={open => {
          if (!open) {
            setCredentials(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Temporary Login
            </DialogTitle>

            <DialogDescription>
              Simpan sekarang. Password
              hanya ditampilkan satu kali.
            </DialogDescription>
          </DialogHeader>

          {credentials && (
            <div className="space-y-4">
              <div className="rounded-lg border bg-gray-50 p-4">
                <Label>
                  Username
                </Label>

                <div className="mt-2 flex gap-2">
                  <Input
                    readOnly
                    value={
                      credentials.username
                    }
                  />

                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Salin username"
                    title="Salin username"
                    onClick={() =>
                      void copyCredential(
                        credentials.username,
                        'Username',
                      )
                    }
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                <Label className="text-amber-900">
                  Temporary Password
                </Label>

                <div className="mt-2 flex gap-2">
                  <Input
                    readOnly
                    value={
                      credentials
                        .temporaryPassword
                    }
                    className="font-mono"
                  />

                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Salin password sementara"
                    title="Salin password sementara"
                    onClick={() =>
                      void copyCredential(
                        credentials
                          .temporaryPassword,
                        'Temporary password',
                      )
                    }
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>

                <p className="mt-3 text-xs text-amber-800">
                  Employee wajib
                  mengganti password saat
                  login pertama.
                </p>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              onClick={() =>
                setCredentials(null)
              }
            >
              Saya sudah menyimpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default EmployeeManagementPage;
