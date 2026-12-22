import { Button } from '@/components/ui/button';
import { ApiError, apiRequest } from '@/api/client';
import { useAuthStore } from '@/store';
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import TRFDetailView from './components/TRFDetailView';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { useTRFStore } from '@/store';
import type { TRF } from '@/types';
import { toast } from 'sonner';
import ExportTRFButton from '@/features/trf/components/ExportTRFButton';

// ✅ IMPORT COMPONENT CARD
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Banknote } from 'lucide-react';

const TRFDetailContent: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { getTRFById, deleteTRF, fetchAllData } = useTRFStore();
  const {currentUser} = useAuthStore();
  const [cancelOpen,setCancelOpen] = useState(false);
  const [cancelReason,setCancelReason] = useState('');
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  
  useEffect(() => {
    fetchAllData();
  }, [fetchAllData]);

  // The store holds recent TRFs only (Q4). An older one, e.g. opened from a notification,
  // is read from the server; null means the server does not know it or hides it.
  const [fetched, setFetched] = useState<TRF | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let current = true;
    setLoadError(false);
    apiRequest<TRF>('/trfs/' + encodeURIComponent(id))
      .then((item) => { if (current) setFetched(item); })
      .catch((error: unknown) => {
        if (!current) return;
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) setFetched(null);
        else setLoadError(true);
      });
    return () => { current = false; };
  }, [id, attempt]);

  const trf = fetched === null ? undefined : fetched ?? (id ? getTRFById(id) : undefined);

  if (loadError) return (
    <div className="text-center py-12" role="alert">
      <h2 className="text-xl font-semibold text-gray-900">TRF gagal dimuat</h2>
      <p className="text-gray-500 mt-2">Periksa koneksi dan coba kembali.</p>
      <Button className="mt-4" onClick={() => setAttempt((value) => value + 1)}>Coba lagi</Button>
    </div>
  );

  if (!trf) {
    return (
      <div className="text-center py-12">
        <h2 className="text-xl font-semibold text-gray-900">{fetched === null ? 'TRF tidak ditemukan' : 'Memuat TRF...'}</h2>
        <p className="text-gray-500 mt-2">{fetched === null ? 'TRF ini tidak ada atau Anda tidak berhak melihatnya.' : 'Mengambil data terbaru...'}</p>
        <button
          onClick={() => navigate('/trf')}
          className="mt-4 text-blue-600 hover:text-blue-700"
        >
          Back to TRF List
        </button>
      </div>
    );
  }

  const handleEdit = () => {
    navigate(`/trf/${trf.id}/edit`);
  };

  const handleDelete = () => {
    setDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      if (!await deleteTRF(trf.id,trf.version)) {
        toast.error('TRF gagal dihapus. Muat ulang data dan coba kembali.');
        return;
      }
      toast.success('TRF berhasil dihapus.');
      navigate('/trf');
    } finally {
      setIsDeleting(false);
    }
  };


  return (
    <div className="space-y-6">
      <TRFDetailView
        trf={trf}
        onEdit={handleEdit}
        onDelete={handleDelete}
      />
      {trf.status === 'CANCELLED' && (
        <Card className="max-w-4xl border-amber-200 bg-amber-50">
          <CardHeader><CardTitle className="text-lg">Pembatalan TRF</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p><strong>Alasan:</strong> {trf.cancellation?.reason || 'Alasan tidak tersedia untuk record ini.'}</p>
            <p><strong>Dibatalkan oleh:</strong> {trf.cancellation?.actorName || 'Pelaku tidak tercatat.'}</p>
            <p><strong>Waktu:</strong> {trf.cancellation?.cancelledAt
              ? new Date(trf.cancellation.cancelledAt).toLocaleString('id-ID', { timeZone: 'Asia/Makassar', dateStyle: 'medium', timeStyle: 'short' }) + ' WITA'
              : 'Waktu tidak tercatat.'}</p>
          </CardContent>
        </Card>
      )}
        <div className="flex justify-end max-w-4xl">
        <ExportTRFButton trf={trf} />
      </div>
      {/* ✅ KOTAK LUMPSUM (TAMBAHAN MAHA RAJA) */}
      {trf.lumpsumAmount !== undefined && (
        <Card className="max-w-4xl border shadow-sm">
          <CardHeader className="bg-green-50 rounded-t-xl border-b border-green-100 pb-4">
            <div className="flex items-center gap-2">
              <Banknote className="w-5 h-5 text-green-700" />
              <CardTitle className="text-green-800 text-lg">HR Lumpsum Allowance</CardTitle>
            </div>
          </CardHeader>

          <CardContent className="pt-6">
            <div className="text-3xl font-bold text-green-600">
              {trf.lumpsumAmount === 0 ? 'Rp0 (tanpa lumpsum)' : `Rp ${trf.lumpsumAmount.toLocaleString("id-ID")}`}
            </div>

            {trf.lumpsumNote && (
              <div className="mt-4 p-3 bg-gray-50 border-l-4 border-green-400 rounded-r-md">
                <p className="text-xs font-medium text-gray-500 uppercase mb-1">Catatan HR:</p>
                <p className="text-sm text-gray-700 italic">
                  "{trf.lumpsumNote}"
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {currentUser?.employeeId===trf.employeeId && trf.travelPurpose==='EARLY_RECALL' &&
        !['GA_PROCESSED','REJECTED','CANCELLED'].includes(trf.status) &&
        <p className="text-sm text-gray-600">TRF ini dikelola melalui Early Recall. Untuk pembatalan, hubungi PM atau SUPER_ADMIN.</p>}
      {currentUser?.employeeId===trf.employeeId && trf.travelPurpose!=='EARLY_RECALL' && !['GA_PROCESSED','REJECTED','CANCELLED'].includes(trf.status) &&
        <Button variant="destructive" onClick={()=>setCancelOpen(true)}>Batalkan TRF</Button>}
      {cancelOpen && <div className="rounded-xl border p-4 space-y-3">
        <label htmlFor="cancel-reason">Alasan pembatalan</label>
        <textarea id="cancel-reason" className="block w-full border rounded p-3" value={cancelReason} onChange={(e)=>setCancelReason(e.target.value)} maxLength={4000} />
        <Button disabled={!cancelReason.trim() || isDeleting} onClick={async()=>{
          setIsDeleting(true);
          try { const cancelled = await apiRequest<TRF>('/trfs/'+trf.id+'/cancel',{method:'POST',version:trf.version ?? 0,body:{remarks:cancelReason}});
            setFetched(cancelled); await fetchAllData(); setCancelOpen(false); toast.success('TRF dibatalkan'); }
          catch { /* API client displays the actionable server error. */ }
          finally {setIsDeleting(false);}
        }}>Konfirmasi pembatalan</Button>
        <Button variant="outline" onClick={()=>setCancelOpen(false)}>Kembali</Button>
      </div>}
      <ConfirmDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        title="Hapus TRF"
        description={`Hapus ${trf.trfNumber}? Tindakan ini tidak dapat dibatalkan.`}
        onConfirm={confirmDelete}
        confirmText="Hapus"
        cancelText="Cancel"
        variant="danger"
        loading={isDeleting}
      />
    </div>
  );
};

export default function TRFDetailPage() {
  const { id } = useParams<{ id: string }>();
  // Navigation between records must also discard the previous record's open confirmation dialogs.
  return <TRFDetailContent key={id} />;
}
