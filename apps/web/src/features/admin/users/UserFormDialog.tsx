import React, { useState, useEffect } from "react";
import { useTRFStore } from "@/store";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Link } from "react-router-dom";

// ✅ 1. IMPORT TIPE USER
import type { Employee, User, UserRole } from "@/types";
import { apiRequest } from '@/api/client';

// ✅ 2. HILANGKAN ANY PADA PROPS
interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user?: User | null; 
}

export default function UserFormDialog({ open, onOpenChange, user }: Props) {
  const { createUser, updateUser } = useTRFStore();

  const isEdit = !!user;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const [picOptions, setPicOptions] = useState<Employee[]>([]);
  const [picLoading, setPicLoading] = useState(false);
  const [picError, setPicError] = useState(false);
  const closeDialog = (nextOpen: boolean) => { if (!nextOpen) setTemporaryPassword(null); onOpenChange(nextOpen); };

  // ✅ 3. TIPE STATE FORM TEGAS AGAR USEEFFECT TIDAK ERROR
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
    let cancelled = false;
    setPicLoading(true); setPicError(false);
    apiRequest<Employee[]>('/employees').then((employees) => { if (!cancelled) setPicOptions(employees); })
      .catch(() => { if (!cancelled) { setPicOptions([]); setPicError(true); } })
      .finally(() => { if (!cancelled) setPicLoading(false); });
    return () => { cancelled = true; };
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((form.role === 'HOD' || form.role === 'ADMIN_DEPT') && !form.department.trim()) {
      toast.error('Department wajib diisi untuk akun HOD atau ADMIN_DEPT.');
      return;
    }
    if (!['EMPLOYEE', 'SUPER_ADMIN'].includes(form.role) && !form.account_employee_id) {
      toast.error('Pilih Employee pemilik akun role (PIC). Satu akun hanya untuk satu orang.');
      return;
    }
    const input = { ...form, account_employee_id: form.account_employee_id || null };
    setIsSubmitting(true);
    try {
      if (isEdit && user) {
        await updateUser(user.id, input);
        toast.success("User berhasil diperbarui.");
      } else {
        const password = await createUser(input);
        setTemporaryPassword(password);
        toast.success("User berhasil dibuat.");
        return;
      }
      closeDialog(false);
    } catch (error) { 
      // ✅ 4. HILANGKAN ANY DI CATCH BLOCK!
      console.error(error);
      // Pengecekan tipe error yang aman ala Enterprise
      const errorMessage = error instanceof Error ? error.message : "Permintaan gagal. Silakan coba kembali.";
      toast.error(errorMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={closeDialog}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{temporaryPassword ? 'Akun berhasil dibuat' : isEdit ? "Edit User" : "Add New User"}</DialogTitle>
        </DialogHeader>

        {temporaryPassword ? <div className="space-y-4 py-4">
          <p>Password sementara untuk <strong>{form.username}</strong>. Salin sekarang; password hanya ditampilkan sekali dan wajib diganti saat login pertama.</p>
          <Input aria-label="Password sementara" readOnly value={temporaryPassword} autoComplete="off" />
          <Button type="button" onClick={() => closeDialog(false)}>Selesai</Button>
        </div> : <form onSubmit={handleSubmit} className="space-y-4 py-4">
          {!isEdit && <p className="text-sm text-gray-600">
            Akun EMPLOYEE dibuat melalui onboarding HR di <Link to="/employees" onClick={() => closeDialog(false)} className="font-medium text-blue-700 underline">halaman Employees</Link>.
          </p>}
          <div className="space-y-2">
            <label className="text-sm font-medium">Username</label>
            <Input
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              required
              placeholder="johndoe"
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Email</label>
            <Input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
              placeholder="john@example.com"
              disabled={isEdit} 
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="user-role" className="text-sm font-medium">Role</label>
            <select
              id="user-role"
              className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
              disabled={user?.role === 'EMPLOYEE'}
            >
              <option value="EMPLOYEE" disabled={user?.role !== 'EMPLOYEE'}>EMPLOYEE (onboarding HR)</option>
              <option value="ADMIN_DEPT">ADMIN_DEPT</option>
              <option value="HOD">HOD</option>
              <option value="HR">HR</option>
              <option value="PM">PM</option>
              <option value="GA">GA</option>
              <option value="SUPER_ADMIN">SUPER_ADMIN</option>
            </select>
          </div>

          {form.role !== 'EMPLOYEE' && <div className="space-y-2">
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
          </div>}

          <div className="space-y-2">
            <label className="text-sm font-medium">Department{(form.role === 'HOD' || form.role === 'ADMIN_DEPT') && ' *'}</label>
            <Input
              value={form.department}
              onChange={(e) => setForm({ ...form, department: e.target.value })}
              placeholder="e.g. IT, HR, Finance"
              required={form.role === 'HOD' || form.role === 'ADMIN_DEPT'}
            />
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
            <Button type="submit" disabled={isSubmitting || (form.role !== 'EMPLOYEE' && (picLoading || picError))}>
              {isSubmitting ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </form>}
      </DialogContent>
    </Dialog>
  );
}
