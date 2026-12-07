import LateSubmissionField from './components/LateSubmissionField';
import { apiRequest } from '@/api/client';
import { businessDate } from '@trf/shared';
import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import EmployeeInfoSection from './components/EmployeeInfoSection';
import TravelPurposeSection from './components/TravelPurposeSection';
import { createEmptyPurposeEntry } from './components/travelPurposeEntries';
import AccommodationSection from './components/AccommodationSection';
import type { AccommodationEntry } from './components/accommodationEntries';
import TravelArrangementSection from './components/TravelArrangementSection';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { useTRFStore, useAuthStore } from '@/store';
import {
  HR_LUMPSUM_OPTIONS,
  isHRLumpsumAmount,
} from '@/lib/lumpsumOptions';
import type { TRF, UpdateTRFInput, TravelArrangement, TravelPurposeEntry } from '@/types';
import { Send, ArrowLeft, AlertTriangle, MessageSquare, CheckCircle2, Banknote } from 'lucide-react';
import { toast } from 'sonner';
import { validateTravelPurposeEntries } from '@/lib/trfValidation';

const TRFEditPage: React.FC = () => {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const { currentUser } = useAuthStore();
  const { getTRFById, updateTRF, resubmitTRF, editAndApproveTRF, fetchAllData } = useTRFStore();

  const [fetchedTRF, setFetchedTRF] = useState<TRF | null | undefined>(undefined);
  const trf = fetchedTRF === null ? undefined : fetchedTRF ?? (id ? getTRFById(id) : undefined);

  useEffect(() => {
    if (!id) return;
    let current = true;
    void apiRequest<TRF>('/trfs/' + encodeURIComponent(id))
      .then((item) => { if (current) setFetchedTRF(item); })
      .catch(() => { if (current) setFetchedTRF(null); });
    return () => { current = false; };
  }, [id]);

  const [purposeEntries, setPurposeEntries] = useState<TravelPurposeEntry[]>([
    createEmptyPurposeEntry(),
  ]);

  const [accommodationEntries, setAccommodationEntries] = useState<AccommodationEntry[]>([]);

  const [travelArrangements, setTravelArrangements] = useState<TravelArrangement[]>([]);

  const [lateSubmissionReason,setLateSubmissionReason] = useState('');
  const [displayVersion,setDisplayVersion] = useState<number | undefined>();
  const [isLoaded, setIsLoaded] = useState(false);
  const [submitDialogOpen, setSubmitDialogOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [noteToEmployee, setNoteToEmployee] = useState('');
  const [lumpsum, setLumpsum] = useState<number | ''>('');
  const [lumpsumNote, setLumpsumNote] = useState('');

  const isHREditApprove =
    currentUser?.role === 'HR' && trf?.status === 'HOD_APPROVED';
  const isGAEditOnly =
    currentUser?.role === 'GA' && trf?.status === 'PM_APPROVED';
  const isEditApproveMode = isHREditApprove || isGAEditOnly;
  const isSystemRecallEdit = isGAEditOnly && trf?.travelPurpose === 'EARLY_RECALL';

  useEffect(() => {
    if (!trf || isLoaded) return;

    const existingPurposeEntries = trf.purposeEntries;
    if (Array.isArray(existingPurposeEntries) && existingPurposeEntries.length > 0) {
      setPurposeEntries(existingPurposeEntries);
    } else {
      setPurposeEntries([
        {
          id: 'legacy',
          travelPurpose: trf.travelPurpose ?? '',
          startDate: trf.startDate ?? '',
          endDate: trf.endDate ?? '',
          purposeRemarks: trf.purposeRemarks ?? '',
        },
      ]);
    }

    const existingAccommodations = trf.accommodations;
    if (Array.isArray(existingAccommodations) && existingAccommodations.length > 0) {
      setAccommodationEntries(
        existingAccommodations.map((a) => ({
          _id: `accom-${Math.random().toString(36).slice(2, 9)}`,
          hotelName: a.hotelName ?? '',
          checkInDate: a.checkInDate ?? '',
          checkOutDate: a.checkOutDate ?? '',
          remarks: a.remarks ?? '',
        })),
      );
    } else if (trf.accommodation) {
      setAccommodationEntries([
        {
          _id: `accom-${Math.random().toString(36).slice(2, 9)}`,
          hotelName: trf.accommodation.hotelName ?? '',
          checkInDate: trf.accommodation.checkInDate ?? '',
          checkOutDate: trf.accommodation.checkOutDate ?? '',
          remarks: trf.accommodation.remarks ?? '',
        },
      ]);
    } else {
      setAccommodationEntries([]);
    }

    setTravelArrangements(trf.travelArrangements ?? []);
    setLateSubmissionReason(trf.lateSubmissionReason ?? '');
    setDisplayVersion(trf.version);

    if (
      trf.lumpsumAmount !== undefined &&
      isHRLumpsumAmount(trf.lumpsumAmount)
    ) {
      setLumpsum(trf.lumpsumAmount);
    }

    setLumpsumNote(trf.lumpsumNote ?? '');
    setIsLoaded(true);
  }, [trf, isLoaded]);

  if (!trf) {
    return (
      <div className="text-center py-12">
        <h2 className="text-xl font-semibold text-gray-900">{fetchedTRF === null ? 'TRF tidak ditemukan' : 'Loading TRF...'}</h2>
        <p className="text-gray-500 mt-2">{fetchedTRF === null ? 'TRF ini tidak ada atau Anda tidak berhak melihatnya.' : 'Fetching latest data....'}</p>
        <button
          onClick={() => navigate('/trf')}
          className="mt-4 text-blue-600 hover:text-blue-700"
        >
          Back to TRF List
        </button>
      </div>
    );
  }

  const isEmployeeEditableStatus = trf.status === 'DRAFT' || trf.status === 'NEEDS_REVISION';
  const isEditable = (isEmployeeEditableStatus && currentUser?.employeeId===trf.employeeId) || isEditApproveMode;

  if (!isEditable) {
    return (
      <div className="max-w-2xl mx-auto text-center py-16">
        <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto mb-4" />
        <h2 className="text-xl font-semibold text-gray-900">TRF ini tidak dapat diedit</h2>
        <p className="text-gray-500 mt-2">
          Status saat ini: <span className="font-medium">{trf.status}</span>.{' '}
          {currentUser?.role === 'HR' &&
            'HR hanya dapat mengedit TRF dengan status HOD Approved.'}
          {currentUser?.role === 'GA' &&
            'GA hanya dapat mengedit TRF dengan status PM Approved.'}
          {currentUser?.role !== 'HR' &&
            currentUser?.role !== 'GA' &&
            'Hanya TRF dengan status Draft atau Needs Revision yang dapat diedit.'}
        </p>
        <Button className="mt-6" variant="outline" onClick={() => navigate(`/trf/${trf.id}`)}>
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Detail
        </Button>
      </div>
    );
  }

  const buildUpdateInput = (): UpdateTRFInput => {
    const firstPurpose = purposeEntries[0];
    const firstAccom = accommodationEntries[0];

    return {
      travelPurpose: firstPurpose?.travelPurpose ?? '',
      startDate: firstPurpose?.startDate ?? '',
      endDate: firstPurpose?.endDate ?? '',
      purposeRemarks: firstPurpose?.purposeRemarks ?? '',

      purposeEntries,
      accommodations: accommodationEntries.map(({ _id, ...rest }) => rest),

      accommodation: firstAccom
        ? {
            hotelName: firstAccom.hotelName,
            checkInDate: firstAccom.checkInDate,
            checkOutDate: firstAccom.checkOutDate,
            remarks: firstAccom.remarks,
          }
        : undefined,

      travelArrangements,
    };
  };

  const validateForm = (): boolean => {
    const error = validateTravelPurposeEntries(purposeEntries, isSystemRecallEdit);
    if (error) {
      toast.error(error);
      return false;
    }

    if (
      isHREditApprove &&
      (
        lumpsum === '' ||
        !isHRLumpsumAmount(lumpsum)
      )
    ) {
      toast.error(
        'Pilih nominal lumpsum sebelum menyimpan & approve.',
      );
      return false;
    }

    if (isEditApproveMode && !noteToEmployee.trim()) {
      toast.error('Catatan untuk employee wajib diisi sebelum menyimpan & approve.');
      return false;
    }

    return true;
  };

  const handleSubmit = async (send = false) => {
    if (!currentUser || !trf || ((trf.status!=='DRAFT' || send) && !validateForm())) return;

    setIsSubmitting(true);
    try {
      const input = {...buildUpdateInput(),lateSubmissionReason,expectedVersion:displayVersion};

      if (isEditApproveMode) {
        if (isHREditApprove && (lumpsum === '' || !isHRLumpsumAmount(lumpsum))) {
          toast.error('Pilih nominal lumpsum sebelum menyimpan & approve.');
          return;
        }

        const success = await editAndApproveTRF(trf.id, currentUser, input, noteToEmployee,
          isHREditApprove && lumpsum !== '' ? { amount: lumpsum, note: lumpsumNote } : undefined);
        if (!success) throw new Error('Gagal menyimpan perubahan TRF');

        await fetchAllData();

        if (isGAEditOnly) {
          // GA TIDAK auto-approve: TRF masih PM_APPROVED, GA tetap harus
          // upload dokumen lewat halaman Process untuk menyelesaikannya.
          toast.success(
            'Perubahan TRF tersimpan. TRF ini belum disetujui silakan lanjut upload dokumen di halaman Process.',
          );
          navigate('/process');
        } else {
          toast.success(
            'TRF berhasil diperbarui dan disetujui. Notifikasi telah dikirim ke employee.',
          );
          navigate(`/trf/${trf.id}`);
        }
        return;
      }

      const success = trf.status === 'DRAFT' && !send
        ? await updateTRF(trf.id, input)
        : await resubmitTRF(trf.id, currentUser.id, currentUser.username, input);

      if (!success) throw new Error('Gagal resubmit TRF');

      await fetchAllData();
      toast.success(trf.status === 'DRAFT' ? 'Draft TRF berhasil diperbarui' : 'TRF berhasil diperbarui dan dikirim ulang untuk verifikasi');
      navigate(`/trf/${trf.id}`);
    } catch {
      toast.error(isEditApproveMode ? 'Gagal menyimpan perubahan TRF' : 'Gagal mengirim ulang TRF');
    } finally {
      setIsSubmitting(false);
      setSubmitDialogOpen(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div>
        <Button
          variant="ghost"
          size="sm"
          className="mb-4 -ml-2 text-gray-500"
          onClick={() => navigate(`/trf/${trf.id}`)}
        >
          <ArrowLeft className="w-4 h-4 mr-1" />
          Back to Detail
        </Button>

        <h1 className="text-2xl font-bold text-gray-900">
          {isHREditApprove
            ? 'Edit & Approve Travel Request'
            : isGAEditOnly
              ? 'Edit Travel Request (GA)'
              : 'Edit Travel Request'}
        </h1>

        <p className="text-gray-500 mt-1">
          {trf.trfNumber} &middot; Status: <span className="font-medium">{trf.status}</span>
        </p>

        {trf.status === 'NEEDS_REVISION' && (
          <div className="mt-4 p-4 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 flex-shrink-0" />

            <div>
              <p className="text-sm font-medium text-amber-900">
                TRF ini dikembalikan untuk revisi
              </p>

              {/* Any approver can send a TRF back; the reason comes from that step, not from Admin Dept. */}
              {trf.revisionNote && (
                <p className="text-sm text-amber-800 mt-1">
                  Alasan revisi: "{trf.revisionNote}"
                </p>
              )}
            </div>
          </div>
        )}

        {isEditApproveMode && (
          <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-blue-600 mt-0.5 flex-shrink-0" />
            <div>
              <p className="text-sm font-medium text-blue-900">
                {isHREditApprove ? 'Mode Edit & Approve (HR)' : 'Mode Edit (GA)'}
              </p>
              <p className="text-sm text-blue-800 mt-1">
                {isHREditApprove
                  ? 'Perubahan yang kamu simpan di sini akan langsung menyetujui TRF ini (status akan maju ke tahap berikutnya) dan employee akan mendapat notifikasi berisi catatan yang kamu tulis di bawah.'
                  : 'Perubahan yang kamu simpan di sini TIDAK langsung menyetujui TRF ini. Employee akan mendapat notifikasi bahwa TRF-nya diedit, tapi kamu tetap harus upload dokumen (voucher/tiket) di halaman Process untuk benar-benar menyelesaikan TRF ini.'}
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-6">
        <EmployeeInfoSection selectedEmployeeId={trf.employeeId} disabled />

        <TravelPurposeSection entries={purposeEntries} onChange={setPurposeEntries} lockedPurpose={isSystemRecallEdit} />

        <AccommodationSection
          entries={accommodationEntries}
          onChange={setAccommodationEntries}
        />

        <TravelArrangementSection
          arrangements={travelArrangements}
          onChange={setTravelArrangements}
        />

        {isHREditApprove && (
          <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-4">
            <label className="text-sm font-medium flex items-center gap-2 text-gray-900">
              <Banknote className="w-4 h-4 text-green-600" />
              Lumpsum
            </label>
            <div>
              <label className="text-xs text-gray-500">Nominal Lumpsum (Rp)</label>
              <Select
                value={
                  lumpsum === ''
                    ? undefined
                    : String(lumpsum)
                }
                onValueChange={value =>
                  setLumpsum(Number(value))
                }
              >
                <SelectTrigger className="mt-1 w-full">
                  <SelectValue placeholder="Pilih nominal lumpsum" />
                </SelectTrigger>

                <SelectContent
                  position="popper"
                  className="max-h-72"
                >
                  {HR_LUMPSUM_OPTIONS.map(
                    option => (
                      <SelectItem
                        key={option.value}
                        value={String(
                          option.value,
                        )}
                      >
                        {option.label}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>

              <p className="mt-1 text-xs text-gray-500">
                Nominal wajib dipilih dari daftar yang telah ditetapkan.
              </p>
            </div>
            <div>
              <label className="text-xs text-gray-500">Catatan Lumpsum (opsional)</label>
              <Textarea
                placeholder="Tambahkan catatan terkait lumpsum..."
                value={lumpsumNote}
                onChange={(e) => setLumpsumNote(e.target.value)}
                rows={2}
              />
            </div>
          </div>
        )}

        {isEditApproveMode && (
          <div className="bg-white border border-gray-200 rounded-xl p-6 space-y-2">
            <label className="text-sm font-medium flex items-center gap-2 text-gray-900">
              <MessageSquare className="w-4 h-4 text-blue-600" />
              Catatan untuk Employee <span className="text-red-500">*</span>
            </label>
            <p className="text-xs text-gray-500">
              Catatan ini akan dikirim sebagai notifikasi ke employee saat kamu menyimpan
              perubahan.
            </p>
            <Textarea
              placeholder={
                isHREditApprove
                  ? 'Contoh: Tanggal keberangkatan disesuaikan mengikuti jadwal HOD, mohon dicek kembali.'
                  : 'Contoh: Tiket & akomodasi sudah kami sesuaikan, dokumen menyusul setelah diproses.'
              }
              value={noteToEmployee}
              onChange={(e) => setNoteToEmployee(e.target.value)}
              rows={4}
            />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-gray-200 pt-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        <Button className="w-full sm:w-auto" variant="outline" onClick={() => navigate(`/trf/${trf.id}`)}>
          Cancel
        </Button>

        <Button
          onClick={() => setSubmitDialogOpen(true)}
          disabled={isSubmitting}
          className={`${isEditApproveMode ? 'bg-green-600 hover:bg-green-700' : ''} w-full sm:w-auto`}
        >
          {isHREditApprove ? (
            <>
              <CheckCircle2 className="w-4 h-4 mr-2" />
              Simpan & Approve
            </>
          ) : isGAEditOnly ? (
            <>
              <Send className="w-4 h-4 mr-2" />
              Simpan Perubahan
            </>
          ) : (
            <>
              <Send className="w-4 h-4 mr-2" />
              {trf.status === 'DRAFT' ? 'Simpan Draft' : 'Resubmit TRF'}
            </>
          )}
        </Button>
      </div>

      <LateSubmissionField start={purposeEntries[0]?.startDate} value={lateSubmissionReason} onChange={setLateSubmissionReason}
        submissionDate={isEditApproveMode && purposeEntries[0]?.startDate === (trf.purposeEntries?.[0]?.startDate ?? trf.startDate)
          ? trf.urgencyReferenceDate ?? (trf.submittedAt ? businessDate(new Date(trf.submittedAt)) : undefined) : undefined} />
      {trf.status==='DRAFT' && <Button disabled={isSubmitting} onClick={()=>void handleSubmit(true)}>Kirim</Button>}
      <ConfirmDialog
        open={submitDialogOpen}
        onOpenChange={setSubmitDialogOpen}
        title={
          isHREditApprove
            ? 'Konfirmasi Simpan & Approve'
            : isGAEditOnly
              ? 'Konfirmasi Simpan Perubahan'
              : trf.status === 'DRAFT' ? 'Konfirmasi Simpan Draft' : 'Confirm Resubmission'
        }
        description={
          isHREditApprove
            ? 'Perubahan akan disimpan, TRF akan langsung disetujui ke tahap berikutnya, dan notifikasi berisi catatanmu akan dikirim ke employee. Lanjutkan?'
            : isGAEditOnly
              ? 'Perubahan akan disimpan dan employee akan mendapat notifikasi. TRF ini BELUM disetujui kamu akan diarahkan ke halaman Process untuk upload dokumen. Lanjutkan?'
              : trf.status === 'DRAFT' ? 'Simpan perubahan draft TRF ini?' : 'Apakah kamu yakin ingin mengirim ulang TRF ini untuk diverifikasi?'
        }
        onConfirm={()=>handleSubmit(false)}
        confirmText={isHREditApprove ? 'Simpan & Approve' : isGAEditOnly || trf.status === 'DRAFT' ? 'Simpan Perubahan' : 'Resubmit'}
        cancelText="Cancel"
        variant="warning"
        loading={isSubmitting}
      />
    </div>
  );
};

export default TRFEditPage;
