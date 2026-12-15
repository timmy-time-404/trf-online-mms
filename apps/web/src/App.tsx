import React, {
  lazy,
  Suspense,
  useEffect,
} from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';

import { Toaster } from '@/components/ui/sonner';
import { toast } from 'sonner';
import PageErrorBoundary from '@/components/common/PageErrorBoundary';
import {
  APP_SESSION_INVALID_EVENT,
} from '@/lib/appSession';
import { useAuthStore, useTRFStore } from '@/store';
import type { UserRole } from '@/types';

// Layouts
import AuthLayout from '@/layout/AuthLayout';
const MainLayout = lazy(() => import('@/layout/MainLayout'));

// Pages
import LoginPage from '@/features/auth/LoginPage';
const ChangePasswordPage = lazy(() => import('@/features/auth/ChangePasswordPage'));
const VerifyPhonePage = lazy(() => import('@/features/auth/VerifyPhonePage'));
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'));
const ManpowerDashboardPage = lazy(() => import('@/features/manpower-dashboard/ManpowerDashboardPage'));
const TRFDetailPage = lazy(() => import('@/features/trf/TRFDetailPage'));
const TRFEditPage = lazy(() => import('@/features/trf/TRFEditPage'));
const TRFListPage = lazy(() => import('@/features/trf/TRFListPage'));
const TRFNewPage = lazy(() => import('@/features/trf/TRFNewPage'));
const EarlyRecallDetailPage = lazy(() => import('@/features/early-recall/EarlyRecallDetailPage'));
const EarlyRecallFormPage = lazy(() => import('@/features/early-recall/EarlyRecallFormPage'));
const EarlyRecallListPage = lazy(() => import('@/features/early-recall/EarlyRecallListPage'));
const MyRosterOSPage = lazy(() => import('@/features/roster/MyRosterOSPage'));
const RosterOperationsPage = lazy(() => import('@/features/roster/RosterOperationsPage'));

// Role-specific pages
const ApprovalPage = lazy(() => import('@/features/approval/ApprovalPage'));
const UsersPage = lazy(() => import('@/features/admin/users/UsersPage'));
const EmployeeManagementPage = lazy(() => import('@/features/employees/EmployeeManagementPage'));
const HotelManagementPage = lazy(() => import('@/features/hotels/HotelManagementPage'));
const ProcessPage = lazy(() => import('@/features/process/ProcessPage'));
const SuperAdminPage = lazy(() => import('@/features/super-admin/SuperAdminPage'));
const VerifyPage = lazy(() => import('@/features/verify/VerifyPage'));
const NotFoundPage = lazy(() => import('@/features/not-found/NotFoundPage'));
const ReportsPage = lazy(() => import('@/features/reports/ReportsPage'));

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
  requireDepartment?: boolean;
}

const LoadingScreen: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex min-h-screen items-center justify-center bg-gray-50">
    <div className="text-center">
      <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-gray-200 border-t-gray-900" />

      <p role="status" className="mt-3 text-sm text-gray-500">
        {label}
      </p>
    </div>
  </div>
);

const ProtectedRoute: React.FC<
  ProtectedRouteProps
> = ({
  children,
  allowedRoles,
  requireDepartment = false,
}) => {
  const location = useLocation();

  const currentUser = useAuthStore(
    (state) => state.currentUser,
  );

  const isAuthenticated = useAuthStore(
    (state) => state.isAuthenticated,
  );

  const isLoading = useAuthStore(
    (state) => state.isLoading,
  );

  if (isLoading) {
    return <LoadingScreen label="Memvalidasi sesi..." />;
  }

  if (
    !isAuthenticated ||
    !currentUser
  ) {
    return (
      <Navigate
        to="/login"
        replace
        // Return here after login, so a page left open past the session timeout is not lost.
        state={{ from: location.pathname }}
      />
    );
  }

  // Q6b: the WhatsApp number on file is confirmed first, before the temporary password
  // (the employee ID, D17) can be replaced, so knowing someone's ID is not enough.
  if (
    currentUser.phoneVerificationRequired &&
    location.pathname !== '/verify-phone'
  ) {
    return <Navigate to="/verify-phone" replace />;
  }

  /*
   * User dengan temporary password hanya boleh
   * mengakses halaman Change Password.
   */
  if (
    !currentUser.phoneVerificationRequired && currentUser.mustChangePassword &&
    location.pathname !==
      '/change-password'
  ) {
    return (
      <Navigate
        to="/change-password"
        replace
      />
    );
  }

  if (
    !currentUser.phoneVerificationRequired &&
    location.pathname === '/verify-phone'
  ) {
    return <Navigate to="/" replace />;
  }

  /*
   * User yang sudah mengganti password tidak perlu
   * kembali membuka halaman Change Password.
   */
  if (
    !currentUser.mustChangePassword &&
    location.pathname ===
      '/change-password'
  ) {
    return (
      <Navigate
        to="/"
        replace
      />
    );
  }

  if (
    allowedRoles &&
    !allowedRoles.includes(
      currentUser.role,
    )
  ) {
    return (
      <Navigate
        to="/"
        replace
      />
    );
  }

  /*
   * ADMIN_DEPT dan HOD wajib memiliki department.
   * SUPER_ADMIN dikecualikan karena memiliki akses global.
   */
  if (
    requireDepartment &&
    currentUser.role !==
      'SUPER_ADMIN'
  ) {
    const departmentRequired =
      currentUser.role ===
        'ADMIN_DEPT' ||
      currentUser.role === 'HOD';

    if (
      departmentRequired &&
      !currentUser.department
    ) {
      return (
        <Navigate
          to="/"
          replace
        />
      );
    }
  }

  return <>{children}</>;
};

const App: React.FC = () => {
  const fetchEmployees = useTRFStore(
    (state) => state.fetchEmployees,
  );

  const fetchTRFs = useTRFStore(
    (state) => state.fetchTRFs,
  );

  const fetchReferenceMaster =
    useTRFStore(
      (state) =>
        state.fetchReferenceMaster,
    );

  const isAuthenticated = useAuthStore(
    (state) => state.isAuthenticated,
  );

  const isLoading = useAuthStore(
    (state) => state.isLoading,
  );

  // The API refuses data to an account that must change its password or confirm its phone first,
  // so loading then only produces a failure toast. Load once the account is cleared.
  const accountPending = useAuthStore(
    (state) => !!state.currentUser?.mustChangePassword || !!state.currentUser?.phoneVerificationRequired,
  );

  const loadUserFromSession =
    useAuthStore(
      (state) =>
        state.loadUserFromSession,
    );

  const invalidateSession =
    useAuthStore(
      (state) =>
        state.invalidateSession,
    );

  /*
   * Satu handler pusat untuk seluruh authenticated Edge Function.
   * Ketika session invalid/revoked/expired, Zustand dan storage
   * dibersihkan sehingga ProtectedRoute mengarahkan ke Login.
   */
  useEffect(() => {
    const handleInvalidSession = () => {
      invalidateSession();
    };

    window.addEventListener(
      APP_SESSION_INVALID_EVENT,
      handleInvalidSession,
    );

    return () => {
      window.removeEventListener(
        APP_SESSION_INVALID_EVENT,
        handleInvalidSession,
      );
    };
  }, [invalidateSession]);

  /*
   * Saat website dibuka atau di-refresh, validasi
   * X-App-Session melalui Edge Function app-session.
   */
  useEffect(() => {
    void loadUserFromSession();
  }, [loadUserFromSession]);

  /*
   * Data aplikasi baru dimuat setelah session
   * selesai divalidasi dan user terautentikasi.
   */
  useEffect(() => {
    if (
      !isAuthenticated ||
      isLoading ||
      accountPending
    ) {
      return;
    }

    // Each load runs even if another fails, so one broken endpoint does not leave every list empty.
    // Kept in order: fetchTRFs must run after fetchEmployees, it merges TRF owners into `employees`.
    const loadData = async () => {
      let failed = false;
      for (const load of [fetchReferenceMaster, fetchEmployees, fetchTRFs])
        await load().catch(() => { failed = true; });
      if (failed)
        toast.error('Sebagian data gagal dimuat.', { id: 'initial-load', duration: Infinity,
          action: { label: 'Coba lagi', onClick: () => void loadData() } });
    };

    void loadData();
  }, [
    isAuthenticated,
    isLoading,
    accountPending,
    fetchReferenceMaster,
    fetchEmployees,
    fetchTRFs,
  ]);

  return (
    <BrowserRouter>
      <Toaster
        position="top-right"
        richColors
      />

      <PageErrorBoundary>
      <Suspense fallback={<LoadingScreen label="Memuat halaman..." />}>
      <Routes>
        {/* PUBLIC ROUTES */}
        <Route element={<AuthLayout />}>
          <Route
            path="/login"
            element={<LoginPage />}
          />
        </Route>

        {/* Q6b: WhatsApp number verification, also without the sidebar */}
        <Route
          path="/verify-phone"
          element={
            <ProtectedRoute>
              <VerifyPhonePage />
            </ProtectedRoute>
          }
        />

        {/* FORCE CHANGE PASSWORD — tanpa sidebar */}
        <Route
          path="/change-password"
          element={
            <ProtectedRoute>
              <ChangePasswordPage />
            </ProtectedRoute>
          }
        />

        {/* PROTECTED ROUTES — dengan MainLayout */}
        <Route
          element={
            <ProtectedRoute>
              <MainLayout />
            </ProtectedRoute>
          }
        >
          {/* DASHBOARD */}
          <Route
            path="/"
            element={<DashboardPage />}
          />

          {/* MANPOWER DASHBOARD */}
          <Route
            path="/manpower-dashboard"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'HOD',
                  'HR',
                  'PM',
                  'SUPER_ADMIN',
                ]}
                requireDepartment
              >
                <ManpowerDashboardPage />
              </ProtectedRoute>
            }
          />

          {/* TRF ROUTES */}
          <Route
            path="/trf"
            element={<TRFListPage />}
          />

          <Route
            path="/trf/:id"
            element={<TRFDetailPage />}
          />

          <Route
            path="/trf/new"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'EMPLOYEE',
                  'SUPER_ADMIN',
                ]}
              >
                <TRFNewPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/trf/:id/edit"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'EMPLOYEE',
                  'HR',
                  'GA',
                  'SUPER_ADMIN',
                ]}
              >
                <TRFEditPage />
              </ProtectedRoute>
            }
          />

          {/* EARLY RECALL */}
          <Route
            path="/early-recall"
            element={<EarlyRecallListPage />}
          />

          <Route
            path="/early-recall/new"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'HOD',
                  'PM',
                  'SUPER_ADMIN',
                ]}
              >
                <EarlyRecallFormPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/early-recall/:id"
            element={<EarlyRecallDetailPage />}
          />

          <Route
            path="/early-recall/:id/edit"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'HOD',
                  'PM',
                  'SUPER_ADMIN',
                ]}
              >
                <EarlyRecallFormPage />
              </ProtectedRoute>
            }
          />

          {/* EMPLOYEE SELF-SERVICE ROSTER & OS */}
          <Route
            path="/my-roster"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'EMPLOYEE',
                ]}
              >
                <MyRosterOSPage />
              </ProtectedRoute>
            }
          />

          {/* ROSTER & OS OPERATIONS */}
          <Route
            path="/roster-operations"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'GA',
                  'HOD',
                  'HR',
                  'SUPER_ADMIN',
                ]}
                requireDepartment
              >
                <RosterOperationsPage />
              </ProtectedRoute>
            }
          />

          {/* ADMIN DEPARTMENT */}
          <Route
            path="/verify"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'ADMIN_DEPT',
                  'SUPER_ADMIN',
                ]}
                requireDepartment
              >
                <VerifyPage />
              </ProtectedRoute>
            }
          />

          {/* HOD, HR, PM */}
          <Route
            path="/approvals"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'HOD',
                  'HR',
                  'PM',
                  'SUPER_ADMIN',
                ]}
              >
                <ApprovalPage />
              </ProtectedRoute>
            }
          />

          {/* GENERAL AFFAIRS */}
          <Route
            path="/process"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'GA',
                  'SUPER_ADMIN',
                ]}
              >
                <ProcessPage />
              </ProtectedRoute>
            }
          />

          {/* EMPLOYEE MANAGEMENT */}
          <Route
            path="/employees"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'HR',
                  'SUPER_ADMIN',
                ]}
              >
                <EmployeeManagementPage />
              </ProtectedRoute>
            }
          />

          {/* HOTEL MANAGEMENT */}
          <Route
            path="/hotels"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'GA',
                  'SUPER_ADMIN',
                ]}
              >
                <HotelManagementPage />
              </ProtectedRoute>
            }
          />

          {/* REPORTS */}
          <Route
            path="/reports"
            element={
              <ProtectedRoute allowedRoles={['HR', 'PM', 'SUPER_ADMIN']}>
                <ReportsPage />
              </ProtectedRoute>
            }
          />

          {/* USER MANAGEMENT */}
          <Route
            path="/admin/users"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'SUPER_ADMIN',
                ]}
              >
                <UsersPage />
              </ProtectedRoute>
            }
          />

          {/* SUPER ADMIN */}
          <Route
            path="/super-admin"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'SUPER_ADMIN',
                ]}
              >
                <SuperAdminPage />
              </ProtectedRoute>
            }
          />

          {/* SETTINGS */}
          <Route
            path="/settings"
            element={
              <ProtectedRoute
                allowedRoles={[
                  'SUPER_ADMIN',
                ]}
              >
                <div className="p-8 text-center">
                  <h2 className="text-xl font-semibold">
                    Pengaturan sistem belum tersedia
                  </h2>

                  <p className="mt-2 text-gray-500">
                    Belum ada pengaturan yang dapat diubah di halaman ini. Hubungi pengelola sistem untuk perubahan konfigurasi.
                  </p>
                </div>
              </ProtectedRoute>
            }
          />
        </Route>

        {/* FALLBACK */}
        <Route
          path="*"
          element={
            <ProtectedRoute>
              <NotFoundPage />
            </ProtectedRoute>
          }
        />
      </Routes>
      </Suspense>
      </PageErrorBoundary>
    </BrowserRouter>
  );
};

export default App;
