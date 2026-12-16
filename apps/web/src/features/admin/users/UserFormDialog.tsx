import React, { useState, useEffect } from "react";
import { useTRFStore } from "@/store";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Link } from "react-router-dom";

import type { Employee, User, UserRole } from "@/types";
import { apiRequest } from '@/api/client';
import { getEmployeeManagementMasterData } from '@/lib/employeeManagementApi';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user?: User | null; 
}

const roleUsername = (username: string, role: UserRole) => `${username.slice(0, 127 - role.length)}.${role.toLowerCase()}`;

export default function UserFormDialog({ open, onOpenChange, user }: Props) {
  const { createUser, updateUser } = useTRFStore();

  const isEdit = !!user;
  const isEmployeeAccount = user?.role === 'EMPLOYEE';
  const employeeOwnerId = user?.accountEmployeeId || user?.employeeId;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const [picOptions, setPicOptions] = useState<Employee[]>([]);
  const [picLoading, setPicLoading] = useState(false);
  const [picError, setPicError] = useState(false);
  const [departmentOptions, setDepartmentOptions] = useState<string[]>([]);
  const [departmentLoading, setDepartmentLoading] = useState(false);
  const [departmentError, setDepartmentError] = useState(false);
  const closeDialog = (nextOpen: boolean) => { if (!nextOpen) setTemporaryPassword(null); onOpenChange(nextOpen); };

  const [form, setForm] = useState<{
    username: string;
    email: string;
    role: UserRole;
    department: string;
    account_employee_id: string;
  }>({
    username: "",
    email: "",
    role: "HR",
    department: "",
    account_employee_id: "",
  });
  const createsRoleAccount = isEmployeeAccount && form.role !== 'EMPLOYEE';

  const changeRole = (role: UserRole) => setForm((current) => {
    if (!isEmployeeAccount || !user) return { ...current, role };
    const previousSuggestion = current.role === 'EMPLOYEE' ? user.username : roleUsername(user.username, current.role);
    const nextSuggestion = role === 'EMPLOYEE' ? user.username : roleUsername(user.username, role);
    return { ...current, role, account_employee_id: employeeOwnerId || '',
      username: current.username === previousSuggestion ? nextSuggestion : current.username };
  });

  useEffect(() => {
    if (user) {
      setForm({
        username: user.username,
        email: user.email,
        role: user.role,
        department: user.department || "",
        account_employee_id: user.accountEmployeeId || user.employeeId || "",
      });
    } else {
      setForm({
        username: "",
        email: "",
        role: "HR",
        department: "",
        account_employee_id: "",
      });
    }
  }, [user, open]);
  useEffect(() => {
    if (!open) return;
    if (isEmployeeAccount) { setPicOptions([]); setPicLoading(false); setPicError(false); return; }
    let cancelled = false;
    setPicLoading(true); setPicError(false);
    apiRequest<Employee[]>('/employees').then((employees) => { if (!cancelled) setPicOptions(employees); })
      .catch(() => { if (!cancelled) { setPicOptions([]); setPicError(true); } })
      .finally(() => { if (!cancelled) setPicLoading(false); });
    return () => { cancelled = true; };
  }, [open, isEmployeeAccount]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDepartmentLoading(true); setDepartmentError(false);
    getEmployeeManagementMasterData().then(({ masterData }) => {
      if (!cancelled) setDepartmentOptions(masterData.departments);
    }).catch(() => {
      if (!cancelled) { setDepartmentOptions([]); setDepartmentError(true); }
    }).finally(() => { if (!cancelled) setDepartmentLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createsRoleAccount && !employeeOwnerId) {
      toast.error('Akun Employee belum terhubung ke data karyawan. Periksa data pada halaman Employees.');
      return;
    }
    if ((form.role === 'HOD' || form.role === 'ADMIN_DEPT') && !form.department.trim()) {
      toast.error('Department wajib diisi untuk akun HOD atau ADMIN_DEPT.');
      return;
    }
    if ((form.role === 'HOD' || form.role === 'ADMIN_DEPT') && (departmentLoading || departmentError)) {
      toast.error('Daftar department belum tersedia. Tutup lalu buka kembali formulir.');
      return;
    }
    if (!['EMPLOYEE', 'SUPER_ADMIN'].includes(form.role) && !form.account_employee_id) {
      toast.error('Pilih Employee pemilik akun role (PIC). Satu akun hanya untuk satu orang.');
      return;
    }
    const input = { ...form, username: form.username.trim(), email: form.email.trim(), department: form.department.trim(),
      account_employee_id: (createsRoleAccount ? employeeOwnerId : form.account_employee_id) || null };
    setIsSubmitting(true);
    try {
      if (isEdit && user && !createsRoleAccount) {
        await updateUser(user.id, { username: input.username, email: input.email, role: input.role,
          department: form.department === (user.department || '') ? undefined : input.department });
        toast.success("User berhasil diperbarui.");
      } else {
        const password = await createUser(input);
        setTemporaryPassword(password);
        toast.success(createsRoleAccount ? 'Akun role dibuat. Akun Employee tetap dipertahankan.' : 'User berhasil dibuat.');
        return;
      }
      closeDialog(false);
    } catch (error) { 
      console.error(error);
      const errorMessage = error instanceof Error ? error.message : "Permintaan gagal. Silakan coba kembali.";
      toast.error(errorMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={closeDialog}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{temporaryPassword ? 'Akun berhasil dibuat' : createsRoleAccount ? 'Create Role Account' : isEdit ? "Edit User" : "Add New User"}</DialogTitle>
          <DialogDescription>
            {temporaryPassword ? 'Password awal wajib diganti saat login pertama.' : createsRoleAccount
              ? `Akun Employee ${user?.username} tetap dipertahankan. Form ini membuat akun role terpisah untuk Employee yang sama.`
              : isEdit ? 'Perbarui data akun. Perubahan role atau department mengakhiri sesi aktif akun ini.'
              : 'Buat akun role dan pilih Employee pemiliknya.'}
          </DialogDescription>
        </DialogHeader>

        {temporaryPassword ? <div className="space-y-4 py-4">
          <p>Password sementara untuk <strong>{form.username}</strong>. Salin sekarang; password hanya ditampilkan sekali dan wajib diganti saat login pertama.</p>
          <Input aria-label="Password sementara" readOnly value={temporaryPassword} autoComplete="off" />
          <Button type="button" onClick={() => closeDialog(false)}>Selesai</Button>
        </div> : <form onSubmit={handleSubmit} className="space-y-4 py-4">
          {!isEdit && <p className="text-sm text-gray-600">
            Akun EMPLOYEE dibuat melalui onboarding HR di <Link to="/employees" onClick={() => closeDialog(false)} className="font-medium text-blue-700 underline">halaman Employees</Link>.
          </p>}
          {isEmployeeAccount && !createsRoleAccount && <p className="text-sm text-gray-600">
            Memilih role lain akan membuat akun role tambahan; akun Employee pribadi tetap dipertahankan.
          </p>}
          <div className="space-y-2">
            <label htmlFor="user-username" className="text-sm font-medium">Username</label>
            <Input
              id="user-username"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              required
              placeholder="johndoe"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="user-email" className="text-sm font-medium">Email</label>
            <Input
              id="user-email"
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
              placeholder="john@example.com"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="user-role" className="text-sm font-medium">Role</label>
            <select
              id="user-role"
              className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={form.role}
              onChange={(e) => changeRole(e.target.value as UserRole)}
            >
              <option value="EMPLOYEE" disabled={!isEmployeeAccount}>EMPLOYEE (akun pribadi)</option>
              <option value="ADMIN_DEPT">ADMIN_DEPT</option>
              <option value="HOD">HOD</option>
              <option value="HR">HR</option>
              <option value="PM">PM</option>
              <option value="GA">GA</option>
              <option value="SUPER_ADMIN">SUPER_ADMIN</option>
            </select>
          </div>

          {form.role !== 'EMPLOYEE' && <div className="space-y-2">
            {createsRoleAccount ? <p className="text-sm text-gray-600">Employee pemilik akun (PIC): <strong>{user?.username}</strong>. Pemilik akun tetap orang yang sama.</p> : <>
              <label htmlFor="user-pic" className="text-sm font-medium">Employee pemilik akun (PIC){form.role !== 'SUPER_ADMIN' && ' *'}</label>
              <select id="user-pic" className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={form.account_employee_id} onChange={(event) => setForm({ ...form, account_employee_id: event.target.value })}
                disabled={isEdit || picLoading || picError}>
                <option value="">{picLoading ? 'Memuat Employee...' : 'Pilih PIC resmi'}</option>
                {picOptions.map((employee) => <option key={employee.id} value={employee.id}>
                  {employee.employeeName} · {employee.employeeCode} · {employee.department}
                </option>)}
              </select>
              <p className="text-sm text-gray-600">Akun Employee untuk pengajuan pribadi. Akun role dipegang satu PIC dan boleh memproses pengajuan sendiri pada tahap yang menjadi wewenangnya; setiap tindakan dicatat dalam audit.</p>
              {isEdit && <p className="text-sm text-gray-600">PIC akun ini tetap. Untuk pengganti, nonaktifkan akun lama dan buat akun role baru agar kredensial serta riwayat tiap orang tetap terpisah.</p>}
              {picError && <p role="alert" className="text-sm text-red-700">Daftar PIC gagal dimuat. Tutup lalu buka kembali formulir untuk mencoba lagi.</p>}
            </>}
          </div>}

          <div className="space-y-2">
            <label htmlFor="user-department" className="text-sm font-medium">Department{(form.role === 'HOD' || form.role === 'ADMIN_DEPT') && ' *'}</label>
            <select
              id="user-department"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={form.department}
              onChange={(e) => setForm({ ...form, department: e.target.value })}
              required={form.role === 'HOD' || form.role === 'ADMIN_DEPT'}
              aria-describedby={departmentError ? 'user-department-error' : undefined}
            >
              <option value="">{departmentLoading ? 'Memuat department...' : 'Pilih department'}</option>
              {form.department && !departmentOptions.includes(form.department) &&
                <option value={form.department}>{form.department} (nilai lama)</option>}
              {departmentOptions.map((department) => <option key={department} value={department}>{department}</option>)}
            </select>
            {departmentError && <p id="user-department-error" role="alert" className="text-sm text-red-700">Daftar department gagal dimuat. Tutup lalu buka kembali formulir.</p>}
            {form.role === 'EMPLOYEE' && <p className="text-xs text-gray-500">Department ini berlaku untuk akun. Perubahan department karyawan dilakukan melalui halaman Employees.</p>}
          </div>

          <DialogFooter className="pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => closeDialog(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || (!createsRoleAccount && form.role !== 'EMPLOYEE' && (picLoading || picError))}>
              {isSubmitting ? "Saving..." : createsRoleAccount ? 'Create Role Account' : "Save"}
            </Button>
          </DialogFooter>
        </form>}
      </DialogContent>
    </Dialog>
  );
}
