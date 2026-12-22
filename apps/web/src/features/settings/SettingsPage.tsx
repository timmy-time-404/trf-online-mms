import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { apiRequest } from '@/api/client';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getEmployeeManagementMasterData } from '@/lib/employeeManagementApi';

interface Overview {
  temporaryPassword: { days: number; updatedAt: string; waiting: number; expired: number; nextExpiry: string | null };
  roles: { role: string; real: number; demo: number }[];
  demo: { phone: string | null; department: string | null;
    accounts: { id: string; username: string; role: string; isActive: boolean; mustChangePassword: boolean }[] };
}
interface Message {
  id: string; status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED'; attempts: number; note: string | null; phone: string | null;
  createdAt: string; sentAt: string | null; trfId: string | null; trfNumber: string | null;
}
interface Credential { username: string; role: string; temporaryPassword: string }
type Confirmation = { kind: 'renew' } | { kind: 'deleteDemo' } | { kind: 'saveDemo' } | { kind: 'resend'; message: Message };

const STATUS = {
  PENDING: { label: 'Antre', className: 'bg-amber-100 text-amber-800' },
  SENT: { label: 'Diterima Fonnte', className: 'bg-green-100 text-green-800' },
  FAILED: { label: 'Gagal', className: 'bg-red-100 text-red-800' },
  SKIPPED: { label: 'Dilewati', className: 'bg-gray-100 text-gray-700' },
} as const;
const dateTime = (value: string) => `${new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short',
  timeZone: 'Asia/Makassar' }).format(new Date(value))} WITA`;
const roleList = new Intl.ListFormat('id-ID');
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Permintaan gagal. Silakan coba kembali.';

const SettingsPage: React.FC = () => {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  const [loadError, setLoadError] = useState('');
  const [days, setDays] = useState('');
  const [phone, setPhone] = useState('');
  const [department, setDepartment] = useState('');
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);

  const showOverview = useCallback((next: Overview) => { setOverview(next); setDays(String(next.temporaryPassword.days)); }, []);
  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [next, sent, master] = await Promise.all([apiRequest<Overview>('/settings'),
        apiRequest<Message[]>('/settings/whatsapp'), getEmployeeManagementMasterData()]);
      showOverview(next); setMessages(sent); setDepartments(master.masterData.departments);
      setDepartment((current) => current || next.demo.department || '');
    } catch (error) { setLoadError(messageOf(error)); }
  }, [showOverview]);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); setConfirmation(null); } catch (error) { toast.error(messageOf(error), { id: 'settings' }); } finally { setBusy(false); }
  };
  const saveDays = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      showOverview(await apiRequest<Overview>('/settings', { method: 'PUT', body: { temporaryPasswordDays: Number(days) } }));
      toast.success('Masa berlaku password awal disimpan.');
    });
  };
  const confirm = () => void run(async () => {
    if (confirmation?.kind === 'renew') {
      showOverview(await apiRequest<Overview>('/settings/temporary-passwords/renew', { method: 'POST' }));
      toast.success('Masa berlaku password awal dimulai ulang.');
    } else if (confirmation?.kind === 'saveDemo') {
      const result = await apiRequest<{ credentials: Credential[] }>('/settings/demo-accounts', { method: 'POST', body: { phone, department } });
      setCredentials(result.credentials); setPhone('');
      showOverview(await apiRequest<Overview>('/settings'));
    } else if (confirmation?.kind === 'deleteDemo') {
      const result = await apiRequest<{ deleted: number; deactivated: number }>('/settings/demo-accounts', { method: 'DELETE' });
      setCredentials([]);
      showOverview(await apiRequest<Overview>('/settings'));
      toast.success(`${result.deleted} akun demo dihapus, ${result.deactivated} dinonaktifkan karena punya riwayat.`);
    } else if (confirmation?.kind === 'resend') {
      await apiRequest(`/settings/whatsapp/${confirmation.message.id}/resend`, { method: 'POST' });
      setMessages(await apiRequest<Message[]>('/settings/whatsapp'));
      toast.success('Pesan masuk antrean. Pengiriman berjalan dalam beberapa detik.');
    }
  });

  if (!overview || !messages) return <div className="space-y-4">
    <h1 className="text-2xl font-bold text-gray-900">Pengaturan</h1>
    {loadError ? <div role="alert" className="space-y-3"><p className="text-red-700">{loadError}</p>
      <Button variant="outline" onClick={() => void load()}>Coba lagi</Button></div>
      : <p role="status" className="text-gray-600">Memuat pengaturan...</p>}
  </div>;

  const { temporaryPassword, roles, demo } = overview;
  const activeDemo = demo.accounts.filter((account) => account.isActive);
  const uncovered = roles.filter((row) => row.real === 0).map((row) => row.role);
  const dialog = confirmation && {
    renew: { title: 'Mulai ulang masa berlaku?', confirmText: 'Mulai ulang', variant: 'default' as const,
      description: `Password awal ${temporaryPassword.waiting} akun berlaku lagi ${temporaryPassword.days} hari dari sekarang, termasuk yang sudah kedaluwarsa. Password-nya tidak berubah.` },
    saveDemo: { title: demo.accounts.length ? 'Aktifkan ulang akun demo?' : 'Buat akun demo?', confirmText: demo.accounts.length ? 'Aktifkan ulang' : 'Buat akun', variant: 'warning' as const,
      description: 'Akun demo bisa membuka dan memproses data karyawan asli sesuai perannya. Semua password demo lama diganti dan sesi yang masih terbuka berakhir.' },
    deleteDemo: { title: 'Hapus akun demo?', confirmText: 'Hapus akun demo', variant: 'danger' as const,
      description: `Akun yang pernah memproses TRF dinonaktifkan, bukan dihapus, supaya riwayat TRF tetap utuh.${uncovered.length ? ` ${roleList.format(uncovered)} belum punya akun resmi, jadi TRF akan tertahan di tahap itu.` : ''}` },
    resend: { title: 'Kirim ulang pesan ini?', confirmText: 'Kirim ulang', variant: 'warning' as const,
      description: confirmation.kind === 'resend' ? `Pesan WhatsApp ${confirmation.message.trfNumber ?? 'Early Recall'} dikirim lagi ke nomor ${confirmation.message.phone ?? '-'}.` : '' },
  }[confirmation.kind];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Pengaturan</h1>
        <p className="mt-1 text-gray-600">Setiap perubahan di halaman ini langsung berlaku dan tercatat dalam audit.</p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-lg">Password awal karyawan</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="max-w-prose text-sm text-gray-700">
            {temporaryPassword.waiting === 0 ? 'Semua akun aktif sudah mengganti password awal.' : <>
              <strong>{temporaryPassword.waiting}</strong> akun belum mengganti password awal, <strong>{temporaryPassword.expired}</strong> di
              antaranya sudah kedaluwarsa.{temporaryPassword.nextExpiry && ` Yang berikutnya kedaluwarsa ${dateTime(temporaryPassword.nextExpiry)}.`}
            </>}
          </p>
          <form onSubmit={saveDays} className="flex flex-wrap items-end gap-3">
            <div className="space-y-2">
              <label htmlFor="password-days" className="block text-sm font-medium">Masa berlaku (hari)</label>
              <Input id="password-days" type="number" inputMode="numeric" min={1} max={30} step={1} required className="w-32"
                aria-describedby="password-days-help" value={days} onChange={(event) => setDays(event.target.value)} disabled={busy} />
            </div>
            <Button type="submit" disabled={busy || days === String(temporaryPassword.days)}>Simpan</Button>
            <Button type="button" variant="outline" disabled={busy || temporaryPassword.waiting === 0}
              onClick={() => setConfirmation({ kind: 'renew' })}>Mulai ulang masa berlaku</Button>
          </form>
          <p id="password-days-help" className="max-w-prose text-sm text-gray-600">
            1 sampai 30 hari, dihitung sejak password dibuat, dan berlaku juga untuk password yang sudah dibagikan. Password awal karyawan
            adalah Employee ID yang mudah ditebak, jadi pilih waktu sependek mungkin.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-lg">Akun role dan akun demo</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <div className="relative overflow-x-auto">
            <table className="w-full max-w-xl text-sm">
              <caption className="sr-only">Jumlah akun aktif per role</caption>
              <thead><tr className="border-b text-left"><th scope="col" className="p-2">Role</th><th scope="col" className="p-2">Akun resmi aktif</th><th scope="col" className="p-2">Akun demo aktif</th></tr></thead>
              <tbody>{roles.map((row) => <tr key={row.role} className="border-b">
                <th scope="row" className="p-2 text-left font-medium">{row.role}</th>
                <td className="p-2 tabular-nums">{row.real === 0 ? <span className="font-medium text-red-700">Belum ada</span> : row.real}</td>
                <td className="p-2 tabular-nums">{row.demo}</td></tr>)}</tbody>
            </table>
          </div>
          {uncovered.length > 0 && <p className="max-w-prose text-sm text-gray-700">
            Buat akun resmi untuk {roleList.format(uncovered)} di <Link to="/admin/users" className="font-medium text-blue-700 underline">User Management</Link> sebelum
            akun demo dihapus.
          </p>}

          <form onSubmit={(event) => { event.preventDefault(); setConfirmation({ kind: 'saveDemo' }); }} className="flex flex-wrap items-end gap-3">
            <div className="space-y-2">
              <label htmlFor="demo-phone" className="block text-sm font-medium">Nomor WhatsApp akun demo</label>
              <Input id="demo-phone" type="tel" required maxLength={30} placeholder="08..." autoComplete="off" className="w-56"
                aria-describedby="demo-help" value={phone} onChange={(event) => setPhone(event.target.value)} disabled={busy} />
            </div>
            <div className="space-y-2">
              <label htmlFor="demo-department" className="block text-sm font-medium">Department akun demo</label>
              <select id="demo-department" required value={department} onChange={(event) => setDepartment(event.target.value)} disabled={busy}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <option value="">Pilih department</option>
                {departments.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>
            <Button type="submit" disabled={busy}>{demo.accounts.length ? 'Aktifkan ulang akun demo' : 'Buat akun demo'}</Button>
            <Button type="button" variant="destructive" disabled={busy || activeDemo.length === 0}
              onClick={() => setConfirmation({ kind: 'deleteDemo' })}>Hapus akun demo</Button>
          </form>
          <p id="demo-help" className="max-w-prose text-sm text-gray-600">
            Membuat enam akun: Employee, Admin Dept, HOD, HR, PM, dan GA. Kode verifikasi login dikirim ke nomor ini.
            {demo.phone && ` Nomor sekarang: ${demo.phone}.`}
          </p>
          {credentials.length > 0 && <div role="status" className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-4">
            <p className="text-sm text-amber-900">Salin sekarang. Password hanya ditampilkan sekali dan wajib diganti saat login pertama.</p>
            <div className="relative overflow-x-auto"><table className="text-sm">
              <caption className="sr-only">Password sementara akun demo</caption>
              <thead><tr className="text-left"><th scope="col" className="py-1 pr-6">Username</th><th scope="col" className="py-1">Password sementara</th></tr></thead>
              <tbody>{credentials.map((row) => <tr key={row.username}><td className="py-1 pr-6">{row.username}</td>
                <td className="py-1 font-mono">{row.temporaryPassword}</td></tr>)}</tbody></table></div>
            <Button type="button" variant="outline" onClick={() => setCredentials([])}>Sudah disalin</Button>
          </div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-lg">Pesan WhatsApp</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="max-w-prose text-sm text-gray-600">
            50 pesan terakhir, yang gagal di urutan atas. &quot;Diterima Fonnte&quot; belum berarti pesan sudah masuk ke HP penerima.
          </p>
          {messages.length === 0 ? <p className="py-6 text-center text-gray-600">Belum ada pesan WhatsApp.</p> :
            <div className="relative overflow-x-auto"><table className="w-full text-sm">
              <caption className="sr-only">Pesan WhatsApp terakhir</caption>
              <thead><tr className="border-b text-left"><th scope="col" className="p-2">Status</th><th scope="col" className="p-2">Pengajuan</th><th scope="col" className="p-2">Penerima</th><th scope="col" className="p-2">Waktu</th><th scope="col" className="p-2"><span className="sr-only">Aksi</span></th></tr></thead>
              <tbody>{messages.map((row) => <tr key={row.id} className="border-b align-top">
                <td className="p-2"><Badge className={STATUS[row.status].className}>{STATUS[row.status].label}</Badge>
                  {row.note && row.status !== 'SENT' && <p className="mt-1 max-w-xs break-words text-gray-700">{row.note}</p>}</td>
                <td className="whitespace-nowrap p-2">{row.trfId ? <Link to={`/trf/${row.trfId}`} className="text-blue-700 underline">{row.trfNumber}</Link> : 'Early Recall'}</td>
                <td className="p-2 tabular-nums">{row.phone ?? '-'}</td>
                <td className="whitespace-nowrap p-2 tabular-nums">{dateTime(row.sentAt ?? row.createdAt)}</td>
                <td className="p-2 text-right"><Button size="sm" variant="outline" disabled={busy || row.status === 'PENDING'}
                  aria-label={`Kirim ulang pesan ${row.trfNumber ?? 'Early Recall'}`}
                  onClick={() => setConfirmation({ kind: 'resend', message: row })}>Kirim ulang</Button></td>
              </tr>)}</tbody></table></div>}
        </CardContent>
      </Card>

      {dialog && <ConfirmDialog open onOpenChange={(open) => { if (!open && !busy) setConfirmation(null); }} title={dialog.title}
        description={dialog.description} confirmText={dialog.confirmText} cancelText="Batal" variant={dialog.variant} loading={busy} onConfirm={confirm} />}
    </div>
  );
};

export default SettingsPage;
