import { formatPurposes } from '@/features/trf/components/travelPurposeEntries';
import TRFNotice from '@/features/trf/components/TRFNotice';
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useTRFStore, useAuthStore } from '@/store';
import { gaProcessTRF } from '@/store/gaProcess';
import type { TRF } from '@/types';
import {
  Plane,
  Eye,
  CheckCircle,
  FileText,
  User,
  Calendar,
  MapPin,
  Hotel,
  Ticket,
  Car,
  Ship,
  Send,
  Loader2,
  Edit,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest, ApiError } from '@/api/client';

/** Labels shown to GA; the keys are the API document slots. */
const DOCUMENT_LABELS: Record<string, string> = {
  hotelVoucher: 'Hotel Voucher',
  flightTicket: 'Flight Ticket',
  shipTicket: 'Ship Ticket',
};

const ProcessPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser } = useAuthStore();
  // ✅ MENGGUNAKAN forceRefreshTRFs agar UI lebih responsif
  const { getTRFsForProcessing, forceRefreshTRFs } = useTRFStore();

  const [selectedTRF, setSelectedTRF] = useState<TRF | null>(null);
  const [processDialogOpen, setProcessDialogOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [openingTRFId, setOpeningTRFId] = useState<string | null>(null);
  
  // State dengan tipe data yang sangat spesifik
  const [documents, setDocuments] = useState<Record<string, {name: string, url: string, path?: string}>>({});
  const [groundInfo, setGroundInfo] = useState('');
  const [remarksToEmployee, setRemarksToEmployee] = useState('');

  const trfsForProcessing = currentUser?.role==='GA' ? getTRFsForProcessing() : [];

  /* =========================================================================
     ✅ LOGIC PARSING SUPER AMAN (Menjawab "Lihat Setiap Kemungkinan")
  ========================================================================= */
  /* =========================================================================
     ✅ LOGIC PARSING SUPER AMAN (100% BEBAS ANY)
  ========================================================================= */
  const handleProcessClick = async (trf: TRF) => {
    setOpeningTRFId(trf.id);
    try {
      // The list may predate an upload or another user's edit. Open from the server snapshot.
      const current = await apiRequest<TRF>(`/trfs/${encodeURIComponent(trf.id)}`);
      setSelectedTRF(current);
    
      const rawDocs = (current.gaDocuments as Record<string, unknown> | undefined) ?? {};
      const parsedDocs: Record<string, { name: string; url: string; path?: string }> = {};
      let parsedGroundInfo = '';

      Object.entries(rawDocs).forEach(([key, value]) => {
        if (key === 'groundInfo') {
          parsedGroundInfo = typeof value === 'string' ? value : '';
        } else if (value !== null && typeof value === 'object' && 'url' in value) {
          const docValue = value as Record<string, unknown>;
          parsedDocs[key] = {
            name: String(docValue.name || 'Document'),
            url: String(docValue.url),
            path: typeof docValue.path === 'string' ? docValue.path : undefined,
          };
        }
      });

      setDocuments(parsedDocs);
      setGroundInfo(parsedGroundInfo);
      setRemarksToEmployee('');
      setProcessDialogOpen(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Gagal memuat TRF.');
    } finally {
      setOpeningTRFId(null);
    }
  };

  // Uploaded files live on the server; the response is the TRF with its new version.
  const applyDocuments = (trf: TRF) => {
    const parsed: Record<string, { name: string; url: string; path?: string }> = {};
    for (const [key, value] of Object.entries((trf.gaDocuments ?? {}) as Record<string, unknown>)) {
      if (value && typeof value === 'object' && 'url' in value) {
        const doc = value as Record<string, unknown>;
        parsed[key] = { name: String(doc.name || 'Document'), url: String(doc.url), path: typeof doc.path === 'string' ? doc.path : undefined };
      }
    }
    setDocuments(parsed);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: string) => {
    const file = e.target.files?.[0];
    if (!file || !selectedTRF) return;
    const label = DOCUMENT_LABELS[type] ?? type;
    setIsUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const updated = await apiRequest<TRF>(`/trf-documents/${selectedTRF.id}/${type}`, {
        method: 'POST', body: form, version: selectedTRF.version ?? 0,
      });
      setSelectedTRF(updated);
      applyDocuments(updated);
      toast.success(`${label} berhasil diunggah.`);
    } catch (err) {
      toast.error(err instanceof ApiError && err.status === 409
        ? 'Data sudah diubah orang lain, muat ulang sebelum mengunggah lagi.'
        : err instanceof Error ? err.message : `Gagal mengunggah ${label}.`);
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleDelete = async (type: string) => {
    if (!selectedTRF || selectedTRF.status !== 'PM_APPROVED' || isUploading) return;
    const document = documents[type];
    if (!document) return;
    const label = DOCUMENT_LABELS[type] ?? type;
    if (!window.confirm(`Hapus ${label} "${document.name}"?`)) return;
    setIsUploading(true);
    try {
      const updated = await apiRequest<TRF>(`/trf-documents/${selectedTRF.id}/${type}`, {
        method: 'DELETE', version: selectedTRF.version ?? 0,
      });
      setSelectedTRF(updated);
      applyDocuments(updated);
      toast.success(`${label} berhasil dihapus.`);
    } catch (err) {
      toast.error(err instanceof ApiError && (err.status === 409 || err.status === 412)
        ? 'Data sudah diubah orang lain, muat ulang TRF sebelum menghapus dokumen.'
        : err instanceof Error ? err.message : `Gagal menghapus ${label}.`);
    } finally {
      setIsUploading(false);
    }
  };

  const confirmProcess = async () => {
    if (!selectedTRF || !currentUser) return;

    const hasAtLeastOneDocument = Object.entries(documents).some(
      ([key, doc]) => key !== 'groundInfo' && doc?.url,
    );
    if (!hasAtLeastOneDocument) {
      toast.error('Upload minimal 1 dokumen (voucher/tiket) sebelum memproses TRF ini.');
      return;
    }

    try {
      // Update status workflow TRF
      await gaProcessTRF(
        selectedTRF.id,
        currentUser.id,
        currentUser.username,
        { transportation: groundInfo },
        remarksToEmployee,
        selectedTRF.version ?? 0,
      );

      await forceRefreshTRFs();
      
      toast.success(`TRF ${selectedTRF.trfNumber} berhasil diproses.`);
      setProcessDialogOpen(false);
      setSelectedTRF(null);
    } catch (error) {
      toast.error(error instanceof ApiError && error.status === 409
        ? 'Data sudah diubah orang lain, muat ulang sebelum memproses TRF.'
        : error instanceof Error ? error.message : 'Gagal memproses TRF.');
    }
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return '-';
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Process TRFs</h1>
        <p className="text-gray-500 mt-1">Terbitkan voucher dan tiket untuk travel request yang sudah disetujui</p>
      </div>

      <div className="flex gap-4">
        <Card className="flex-1 bg-green-50 border-green-200">
          <CardContent className="p-4 flex items-center gap-4">
            <div className="w-12 h-12 bg-green-100 rounded-xl flex items-center justify-center">
              <Plane className="w-6 h-6 text-green-600" />
            </div>
            <div>
              <p className="text-2xl font-bold text-green-900">{trfsForProcessing.length}</p>
              <p className="text-sm text-green-700">Siap diproses</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {trfsForProcessing.length === 0 ? (
        <Card className="border shadow-sm">
          <CardContent className="p-12 text-center">
            <CheckCircle className="w-16 h-16 text-gray-300 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-gray-900">Tidak ada TRF untuk diproses</h3>
            <p className="text-gray-500 mt-1">Semua TRF yang disetujui sudah diproses</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {trfsForProcessing.map((trf) => (
            <Card key={trf.id} className="border shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="p-6">
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-3">
                      <FileText className="w-5 h-5 text-gray-400" />
                      <h3 className="text-lg font-semibold text-gray-900">{trf.trfNumber}<TRFNotice trf={trf} /></h3>
                      <Badge variant="outline" className="bg-green-100 text-green-700 border-green-300">
                        PM APPROVED
                      </Badge>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                      <div className="flex items-center gap-2">
                        <User className="w-4 h-4 text-gray-400" />
                        <div>
                          <p className="text-xs text-gray-500">Requestor</p>
                          <p className="text-sm font-medium text-gray-900">{trf.employee?.employeeName}</p>
                          <p className="text-xs text-gray-600">Employee ID: {trf.employee?.employeeCode ?? '-'}</p>
                          <p className="text-xs text-gray-400">{trf.department}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-gray-400" />
                        <div>
                          <p className="text-xs text-gray-500">Travel Dates</p>
                          <p className="text-sm font-medium text-gray-900">
                            {formatDate(trf.startDate)} - {formatDate(trf.endDate)}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <MapPin className="w-4 h-4 text-gray-400" />
                        <div>
                          <p className="text-xs text-gray-500">Purpose</p>
                          <p className="text-sm font-medium text-gray-900">{formatPurposes(trf.travelPurpose)}</p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 ml-4">
                    <Button variant="outline" size="sm" onClick={() => navigate(`/trf/${trf.id}`)}>
                      <Eye className="w-4 h-4 mr-1" /> View
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-blue-600 border-blue-300 hover:bg-blue-50"
                      onClick={() => navigate(`/trf/${trf.id}/edit`)}
                    >
                      <Edit className="w-4 h-4 mr-1" /> Edit TRF
                    </Button>
                    <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => handleProcessClick(trf)} disabled={openingTRFId !== null}>
                      {openingTRFId === trf.id ? <Loader2 className="w-4 h-4 mr-1 animate-spin motion-reduce:animate-none" /> : <Plane className="w-4 h-4 mr-1" />} Process
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Process Dialog */}
      <Dialog open={processDialogOpen} onOpenChange={setProcessDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plane className="w-5 h-5 text-green-600" />
              Process TRF {selectedTRF?.trfNumber}
            </DialogTitle>
            <DialogDescription>
              Upload minimal 1 dokumen (PDF/PNG/JPG, maks. 10 MB) sebelum memproses TRF ini.
              File 4 MB ke atas tidak terkirim lewat WhatsApp; karyawan mengunduhnya di aplikasi.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            
            {/* Hotel Voucher */}
            <div className="space-y-2">
              <label htmlFor="ga-hotel-voucher" className="text-sm font-medium flex items-center justify-between">
                <span className="flex items-center gap-2"><Hotel className="w-4 h-4 text-blue-600" /> Hotel Voucher</span>
                {documents.hotelVoucher && <span className="text-xs text-green-600 font-semibold">Terunggah</span>}
              </label>
              <input
                id="ga-hotel-voucher"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                onChange={(e) => handleUpload(e, "hotelVoucher")}
                disabled={isUploading}
                className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 cursor-pointer border rounded-md p-1"
              />
              {documents.hotelVoucher && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <a href={documents.hotelVoucher.url} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all text-xs text-blue-700 hover:underline">
                    {documents.hotelVoucher.name} — buka / unduh (pilih file baru untuk mengganti)
                  </a>
                  {selectedTRF?.status === 'PM_APPROVED' && <Button type="button" variant="outline" size="sm" className="text-red-700" disabled={isUploading} onClick={() => handleDelete('hotelVoucher')} aria-label={`Hapus Hotel Voucher ${documents.hotelVoucher.name}`}>
                    <Trash2 className="mr-1 h-4 w-4" /> Hapus
                  </Button>}
                </div>
              )}
            </div>

            {/* Flight Ticket */}
            <div className="space-y-2">
              <label htmlFor="ga-flight-ticket" className="text-sm font-medium flex items-center justify-between">
                <span className="flex items-center gap-2"><Ticket className="w-4 h-4 text-green-600" /> Flight Ticket</span>
                {documents.flightTicket && <span className="text-xs text-green-600 font-semibold">Terunggah</span>}
              </label>
              <input
                id="ga-flight-ticket"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                onChange={(e) => handleUpload(e, "flightTicket")}
                disabled={isUploading}
                className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-green-50 file:text-green-700 hover:file:bg-green-100 cursor-pointer border rounded-md p-1"
              />
              {documents.flightTicket && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <a href={documents.flightTicket.url} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all text-xs text-blue-700 hover:underline">
                    {documents.flightTicket.name} — buka / unduh (pilih file baru untuk mengganti)
                  </a>
                  {selectedTRF?.status === 'PM_APPROVED' && <Button type="button" variant="outline" size="sm" className="text-red-700" disabled={isUploading} onClick={() => handleDelete('flightTicket')} aria-label={`Hapus Flight Ticket ${documents.flightTicket.name}`}>
                    <Trash2 className="mr-1 h-4 w-4" /> Hapus
                  </Button>}
                </div>
              )}
            </div>

            {/* Ship Ticket */}
            <div className="space-y-2">
              <label htmlFor="ga-ship-ticket" className="text-sm font-medium flex items-center justify-between">
                <span className="flex items-center gap-2"><Ship className="w-4 h-4 text-cyan-600" /> Ship Ticket</span>
                {documents.shipTicket && <span className="text-xs text-green-600 font-semibold">Terunggah</span>}
              </label>
              <input
                id="ga-ship-ticket"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                onChange={(e) => handleUpload(e, "shipTicket")}
                disabled={isUploading}
                className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-cyan-50 file:text-cyan-700 hover:file:bg-cyan-100 cursor-pointer border rounded-md p-1"
              />
              {documents.shipTicket && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <a href={documents.shipTicket.url} target="_blank" rel="noopener noreferrer" className="min-w-0 break-all text-xs text-blue-700 hover:underline">
                    {documents.shipTicket.name} — buka / unduh (pilih file baru untuk mengganti)
                  </a>
                  {selectedTRF?.status === 'PM_APPROVED' && <Button type="button" variant="outline" size="sm" className="text-red-700" disabled={isUploading} onClick={() => handleDelete('shipTicket')} aria-label={`Hapus Ship Ticket ${documents.shipTicket.name}`}>
                    <Trash2 className="mr-1 h-4 w-4" /> Hapus
                  </Button>}
                </div>
              )}
            </div>

            {/* Ground Info Textarea */}
            <div className="space-y-2">
              <label htmlFor="ga-ground-details" className="text-sm font-medium flex items-center gap-2">
                <Car className="w-4 h-4 text-orange-600" />
                Ground Transportation Details
              </label>
              <Textarea
                id="ga-ground-details"
                placeholder="contoh: Driver Budi menjemput pukul 08.00"
                value={groundInfo}
                onChange={(e) => setGroundInfo(e.target.value)}
                rows={2}
                className="resize-none text-sm"
              />
            </div>

            {/* Remarks to Employee */}
            <div className="space-y-2">
              <label htmlFor="ga-message-to-employee" className="text-sm font-medium flex items-center gap-2">
                <Send className="w-4 h-4 text-indigo-600" />
                Message to Employee
              </label>
              <Textarea
                id="ga-message-to-employee"
                placeholder="Petunjuk untuk karyawan, misalnya pengambilan tiket dan check-in"
                value={remarksToEmployee}
                onChange={(e) => setRemarksToEmployee(e.target.value)}
                rows={2}
                className="resize-none text-sm"
              />
            </div>
          </div>

          <DialogFooter className="gap-3 sm:gap-0">
            <Button variant="outline" onClick={() => setProcessDialogOpen(false)} className="flex-1" disabled={isUploading}>
              Cancel
            </Button>
            <Button onClick={confirmProcess} className="flex-1 bg-green-600 hover:bg-green-700" disabled={isUploading}>
              {isUploading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle className="w-4 h-4 mr-2" />}
              Complete Processing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ProcessPage;
