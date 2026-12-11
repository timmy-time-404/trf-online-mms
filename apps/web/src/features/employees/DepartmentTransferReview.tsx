import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import type { EmployeeRoleAccount, EmployeeRoleDecision } from '@/lib/employeeManagementApi';
export type RoleDecisionInputs=Record<string,{action:EmployeeRoleDecision['action']|'';remarks:string}>;

export default function DepartmentTransferReview({accounts,decisions,onChange,disabled}: {
  accounts:EmployeeRoleAccount[];decisions:RoleDecisionInputs;onChange:(value:RoleDecisionInputs)=>void;disabled:boolean;
}) {
  return <section className="space-y-4 rounded-lg border border-amber-200 bg-amber-50 p-4" aria-label="Keputusan transfer role">
    <h3 className="font-medium">Tinjau penugasan akun role</h3>
    <p className="text-sm">Department employee berubah. Pilih keputusan untuk setiap akun role. Sesi akun terkait akan diakhiri setelah perubahan disimpan.</p>
    {accounts.length===0 && <p className="text-sm">Tidak ada akun role tambahan yang perlu ditinjau.</p>}
    {accounts.map(account=>{
      const value=decisions[account.id]??{action:'',remarks:''};
      return <div key={account.id} className="space-y-2 rounded-md border bg-white p-3">
        <p className="font-medium">{account.username} · {account.role}</p>
        <p className="text-sm text-gray-600">Department saat ini: {account.department||'Tidak ditetapkan'} · {account.isActive?'Aktif':'Nonaktif'}</p>
        <Label htmlFor={`role-decision-${account.id}`}>Keputusan untuk {account.username}</Label>
        <select id={`role-decision-${account.id}`} value={value.action} disabled={disabled} required className="flex h-10 w-full rounded-md border bg-white px-3"
          onChange={event=>onChange({...decisions,[account.id]:{...value,action:event.target.value as typeof value.action}})}>
          <option value="">Pilih keputusan</option><option value="MOVE">Pindahkan ke department baru</option>
          <option value="KEEP">Pertahankan penugasan saat ini</option><option value="DEACTIVATE">Nonaktifkan akun role</option>
        </select>
        <Label htmlFor={`role-reason-${account.id}`}>Alasan {value.action==='KEEP'?'(wajib)':'(opsional)'}</Label>
        <Input id={`role-reason-${account.id}`} value={value.remarks} required={value.action==='KEEP'} maxLength={1000} disabled={disabled}
          onChange={event=>onChange({...decisions,[account.id]:{...value,remarks:event.target.value}})} />
      </div>;
    })}
  </section>;
}
