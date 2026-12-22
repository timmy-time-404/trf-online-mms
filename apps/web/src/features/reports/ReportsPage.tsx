import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { LEAD_TIME_TARGET_DAYS, addDays, businessDate } from '@trf/shared';
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Stage = 'DRAFT' | 'ADMIN_DEPT' | 'HOD' | 'HR' | 'PM' | 'GA' | 'REVISION';
interface LeadTimeItem {
  id: string; trfNumber: string; employeeName: string; employeeCode: string; department: string; status: string; createdAt: string;
  outcome: 'DONE' | 'OPEN' | 'REJECTED' | 'CANCELLED'; stages: Record<Stage, number>;
  totalDays: number; closedAt: string | null; overTarget: boolean;
}

const STAGES: { key: Stage; label: string }[] = [
  { key: 'DRAFT', label: 'Draft' }, { key: 'ADMIN_DEPT', label: 'Admin Dept' }, { key: 'HOD', label: 'HOD' },
  { key: 'HR', label: 'HR' }, { key: 'PM', label: 'PM' }, { key: 'GA', label: 'GA' },
  { key: 'REVISION', label: 'Revisi*' },
];
const OUTCOME_LABEL = { DONE: 'Selesai', OPEN: 'Berjalan', REJECTED: 'Ditolak', CANCELLED: 'Dibatalkan' };
const formatDays = (days: number) => days.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const formatDate = (value: string) => new Date(value).toLocaleDateString('id-ID', { timeZone: 'Asia/Makassar', day: 'numeric', month: 'short', year: 'numeric' });
const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Q1/Q2: lead time from TRF creation to GA_PROCESSED, in WITA working days, per stage. */
const ReportsPage: React.FC = () => {
  const today = businessDate();
  const [from, setFrom] = useState(addDays(today, -89));
  const [to, setTo] = useState(today);
  const [items, setItems] = useState<LeadTimeItem[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let current = true;
    setItems(null);
    setError(false);
    void (async () => {
      try {
        const result = await apiRequest<{ items: LeadTimeItem[] }>(`/reports/lead-time?${new URLSearchParams({ from, to })}`);
        if (current) setItems(result.items);
      } catch {
        if (current) { setError(true); setItems([]); }
      }
    })();
    return () => { current = false; };
  }, [from, to]);

  const done = useMemo(() => (items ?? []).filter((item) => item.outcome === 'DONE'), [items]);
  const summary = useMemo(() => ({
    done: done.length,
    open: (items ?? []).filter((item) => item.outcome === 'OPEN').length,
    average: average(done.map((item) => item.totalDays)),
    median: median(done.map((item) => item.totalDays)),
    overTarget: done.length ? done.filter((item) => item.overTarget).length / done.length : 0,
    stages: STAGES.map(({ key, label }) => ({ label, days: average(done.map((item) => item.stages[key])) })),
  }), [items, done]);

  const exportExcel = async () => {
    if (!items?.length || error) return;
    try {
      const { default: writeXlsxFile } = await import('write-excel-file/browser');
      const header = ['No. TRF', 'Karyawan', 'Employee ID', 'Department', 'Dibuat', 'Status', ...STAGES.map((s) => s.label), 'Total (hari kerja)', `Lewat target ${LEAD_TIME_TARGET_DAYS} hari`];
      const rows = items.map((item) => [item.trfNumber, item.employeeName, item.employeeCode, item.department, formatDate(item.createdAt),
        OUTCOME_LABEL[item.outcome], ...STAGES.map((s) => item.stages[s.key]), item.totalDays, item.overTarget ? 'Ya' : 'Tidak']);
      await writeXlsxFile([header, ...rows], { sheet: 'Lead time', stickyRowsCount: 1 }).toFile(`Lead_Time_TRF_${from}_${to}.xlsx`);
    } catch { toast.error('Ekspor Excel gagal. Silakan coba kembali.'); }
  };

  return (
    <div className="space-y-6" aria-busy={items === null}>
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Laporan Lead Time</h1>
        <p className="text-gray-500">
          Waktu dari TRF dibuat sampai tiket/voucher diproses GA, dalam hari kerja WITA (Senin–Jumat).
          Target: {LEAD_TIME_TARGET_DAYS} hari kerja.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <Label htmlFor="lead-from">Dibuat dari</Label>
          <Input id="lead-from" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="lead-to">sampai</Label>
          <Input id="lead-to" type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </div>
        <Button variant="outline" onClick={() => void exportExcel()} disabled={!items?.length || error}>
          <Download className="mr-2 h-4 w-4" /> Ekspor Excel
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['TRF selesai', String(summary.done), `${summary.open} masih berjalan`],
          ['Rata-rata lead time', `${formatDays(summary.average)} hari`, 'TRF selesai'],
          ['Median lead time', `${formatDays(summary.median)} hari`, 'setengah TRF lebih cepat dari ini'],
          ['Melewati target', `${Math.round(summary.overTarget * 100)}%`, `lebih dari ${LEAD_TIME_TARGET_DAYS} hari kerja`],
        ].map(([title, value, note]) => (
          <Card key={title}>
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-gray-500">{title}</CardTitle></CardHeader>
            <CardContent><p className="text-2xl font-bold">{items === null || error ? '—' : value}</p><p className="text-xs text-gray-500">{items === null ? 'Memuat laporan...' : error ? 'Laporan gagal dimuat' : note}</p></CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Rata-rata per tahap (TRF selesai)</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {items !== null && !error && summary.stages.map(({ label, days }) => (
            <div key={label} className="flex items-center gap-3 text-sm">
              <span className="w-24 shrink-0">{label}</span>
              <div className="h-2 flex-1 rounded bg-gray-100">
                <div className="h-2 rounded bg-blue-500" style={{ width: `${Math.min(100, (days / LEAD_TIME_TARGET_DAYS) * 100)}%` }} />
              </div>
              <span className="w-20 text-right tabular-nums">{formatDays(days)} hari</span>
            </div>
          ))}
          {items !== null && !error && <p className="pt-2 text-xs text-gray-500">* Waktu di karyawan untuk revisi ditampilkan, tetapi tidak dihitung dalam lead time.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="overflow-x-auto p-0">
          {items === null ? <p className="p-6 text-gray-500">Memuat laporan...</p>
            : error ? <p className="p-6 text-red-700" role="alert">Gagal memuat laporan. Muat ulang halaman atau pilih rentang tanggal lain.</p>
            : !items.length ? <p className="p-6 text-gray-500">Tidak ada TRF yang dibuat pada rentang tanggal ini.</p> : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-gray-600">
                <tr>
                  <th className="px-3 py-2">No. TRF</th><th className="px-3 py-2">Karyawan</th><th className="px-3 py-2">Dibuat</th>
                  <th className="px-3 py-2">Status</th>
                  {STAGES.map((s) => <th key={s.key} className="px-3 py-2 text-right">{s.label}</th>)}
                  <th className="px-3 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-t">
                    <td className="px-3 py-2"><Link className="text-blue-600 hover:underline" to={`/trf/${item.id}`}>{item.trfNumber}</Link></td>
                    <td className="px-3 py-2">{item.employeeName}<div className="text-xs text-gray-600">{item.employeeCode} · {item.department}</div></td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatDate(item.createdAt)}</td>
                    <td className="px-3 py-2">{OUTCOME_LABEL[item.outcome]}</td>
                    {STAGES.map((s) => <td key={s.key} className="px-3 py-2 text-right tabular-nums">{formatDays(item.stages[s.key])}</td>)}
                    <td className={`px-3 py-2 text-right font-semibold tabular-nums ${item.overTarget ? 'text-red-600' : ''}`}
                      title={item.overTarget ? `Melewati target ${LEAD_TIME_TARGET_DAYS} hari kerja` : undefined}>
                      {formatDays(item.totalDays)}{item.outcome === 'OPEN' ? '+' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default ReportsPage;
