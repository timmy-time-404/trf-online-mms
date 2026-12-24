import LateSubmissionField from './components/LateSubmissionField';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import SearchableEmployeeInfoSection from './components/SearchableEmployeeInfoSection';
import TravelPurposeSection from './components/TravelPurposeSection';
import { createEmptyPurposeEntry, parsePurposes } from './components/travelPurposeEntries';
import AccommodationSection from './components/AccommodationSection';
import type { AccommodationEntry } from './components/accommodationEntries';
import TravelArrangementSection from './components/TravelArrangementSection';
import TravelAttention from './components/TravelAttention';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { useTRFStore, useAuthStore } from '@/store';
import type { CreateTRFInput, TravelArrangement, TravelPurposeEntry } from '@/types';
import { Send, ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { validateTravelPurposeEntries } from '@/lib/trfValidation';

interface SavedForm {
  idempotencyKey?: string;
  purposeEntries: TravelPurposeEntry[]; accommodationEntries: AccommodationEntry[];
  travelArrangements: TravelArrangement[]; lateSubmissionReason: string;
}
const hasFormContent = (form: SavedForm): boolean => Boolean(
  form.lateSubmissionReason.trim() ||
  form.purposeEntries.some((entry) => parsePurposes(entry.travelPurpose).length > 0 ||
    entry.startDate || entry.endDate || entry.purposeRemarks?.trim()) ||
  form.accommodationEntries.some((entry) => entry.hotelName.trim() || entry.checkInDate ||
    entry.checkOutDate || entry.remarks?.trim()) ||
  form.travelArrangements.some((entry) => entry.travelDate || entry.fromLocation.trim() ||
    entry.toLocation.trim() || entry.specialArrangement || entry.justification?.trim() || entry.remarks?.trim() ||
    entry.arrangementType === 'SELF_ARRANGEMENT'),
);
// sessionStorage survives a session timeout and re-login in the same tab, and is gone when
// the tab closes, so a shared site PC does not keep someone's travel plans.
const savedFormKey = (userId?: string) => `trf-new-form:${userId ?? ''}`;
const readSavedForm = (userId?: string): SavedForm | null => {
  if (!userId) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(savedFormKey(userId)) ?? 'null') as SavedForm | null;
    return saved && hasFormContent(saved) ? saved : null;
  }
  catch { return null; }
};

const TRFNewPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser } = useAuthStore();
  const { createTRF, fetchAllData, employees } = useTRFStore();
  // One key per form: a double click or network retry creates the TRF only once.
  const [saved] = useState(() => readSavedForm(currentUser?.id));
  const idempotencyKey = useRef(saved?.idempotencyKey && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved.idempotencyKey)
    ? saved.idempotencyKey : crypto.randomUUID());

  // ── State: multi-purpose entries ──────────────────────────
  const [purposeEntries, setPurposeEntries] = useState<TravelPurposeEntry[]>(saved?.purposeEntries ?? [
    createEmptyPurposeEntry(),
  ]);

  // ── State: multi-accommodation entries ────────────────────
  const [accommodationEntries, setAccommodationEntries] = useState<AccommodationEntry[]>(saved?.accommodationEntries ?? []);

  // ── State: travel arrangements (sudah multi dari sebelumnya) ─
  const [travelArrangements, setTravelArrangements] = useState<TravelArrangement[]>(saved?.travelArrangements ?? []);

  // ── State: employee ID ────────────────────────────────────
  const [lateSubmissionReason,setLateSubmissionReason] = useState(saved?.lateSubmissionReason ?? '');

  // ── Keep the form if the session times out mid-entry ──────
  const restoredToast = useRef(false);
  useEffect(() => {
    if (saved && !restoredToast.current) { restoredToast.current = true; toast.info('Isian TRF sebelumnya dipulihkan.'); }
  }, [saved]);
  useEffect(() => {
    if (!currentUser?.id) return;
    try {
      const form: SavedForm = { idempotencyKey: idempotencyKey.current, purposeEntries, accommodationEntries, travelArrangements, lateSubmissionReason };
      // Generated row IDs and empty defaults are not user input.
      if (hasFormContent(form)) sessionStorage.setItem(savedFormKey(currentUser.id), JSON.stringify(form));
      else sessionStorage.removeItem(savedFormKey(currentUser.id));
    } catch { /* storage blocked or full: the form still works, only without recovery */ }
  }, [currentUser?.id, purposeEntries, accommodationEntries, travelArrangements, lateSubmissionReason]);
  const discardSavedForm = () => { try { sessionStorage.removeItem(savedFormKey(currentUser?.id)); } catch { /* ignore */ } };
  const [employeeId, setEmployeeId] = useState('');
  const [department, setDepartment]  = useState('');

  const [submitDialogOpen, setSubmitDialogOpen] = useState(false);
  const [isSubmitting, setIsSubmitting]         = useState(false);

  // ── Auto-fill employee untuk role EMPLOYEE ────────────────
  useEffect(() => {
    if (currentUser?.role === 'EMPLOYEE') {
      const emp = employees.find(e => e.userId === currentUser.id);
      if (emp) {
        setEmployeeId(emp.id);
        setDepartment(emp.department);
      }
    }
  }, [currentUser, employees]);

  const handleEmployeeChange = (nextEmployeeId: string) => {
    const selectedEmployee = employees.find(
      employee => employee.id === nextEmployeeId,
    );

    setEmployeeId(nextEmployeeId);
    setDepartment(selectedEmployee?.department ?? '');
  };

  // ── Build CreateTRFInput dari state ───────────────────────
  // Field lama diisi dari entry pertama untuk backward-compat dengan store.
  const buildCreateInput = (): CreateTRFInput => {
    const firstPurpose = purposeEntries[0];
    const firstAccom   = accommodationEntries[0];

    return {
      employeeId, lateSubmissionReason,
      department,

      // Backward-compat: single fields dari entry pertama
      travelPurpose : firstPurpose?.travelPurpose ?? '',
      startDate     : firstPurpose?.startDate     ?? '',
      endDate       : firstPurpose?.endDate       ?? '',
      purposeRemarks: firstPurpose?.purposeRemarks ?? '',

      // Multi entries (untuk PDF)
      purposeEntries  : purposeEntries,
      accommodations  : accommodationEntries.map(({ _id, ...rest }) => rest),

      // Backward-compat: single accommodation
      accommodation: firstAccom
        ? {
            hotelName   : firstAccom.hotelName,
            checkInDate : firstAccom.checkInDate,
            checkOutDate: firstAccom.checkOutDate,
            remarks     : firstAccom.remarks,
          }
        : undefined,

      travelArrangements,
    };
  };

  // ── Validation ────────────────────────────────────────────
  const validateForm = (): boolean => {
    if (!employeeId) {
      toast.error('Akun employee tidak tertaut dengan sistem.');
      return false;
    }

    const error = validateTravelPurposeEntries(purposeEntries);
    if (error) {
      toast.error(error);
      return false;
    }

    return true;
  };

  // ── Submit ────────────────────────────────────────────────
  const handleSubmit = async (draft = false) => {
    if (!currentUser || (draft ? !employeeId : !validateForm())) return;

    setIsSubmitting(true);
    try {
      const input  = buildCreateInput();
      const newTRF = await createTRF({...input,draft}, idempotencyKey.current);
      if (!newTRF) throw new Error('Gagal membuat data');

      discardSavedForm();
      await fetchAllData();

      toast.success(draft ? 'Draft tersimpan' : 'TRF terkirim');
      navigate(`/trf/${newTRF.id}`);
    } catch {
      toast.error('TRF gagal dikirim. Silakan coba kembali.');
    } finally {
      setIsSubmitting(false);
      setSubmitDialogOpen(false);
    }
  };

  // ── Render ────────────────────────────────────────────────
  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Page header */}
      <div>
        <Button
          variant="ghost"
          size="sm"
          className="mb-4 -ml-2 text-gray-500"
          onClick={() => navigate('/trf')}
        >
          <ArrowLeft className="w-4 h-4 mr-1" />
          Back to List
        </Button>
        <h1 className="text-2xl font-bold text-gray-900">New Travel Request</h1>
        <p className="text-gray-500 mt-1">Buat Formulir Permintaan Perjalanan Baru</p>
      </div>

      {/* Form sections */}
      <div className="space-y-6">
        <SearchableEmployeeInfoSection
          employees={employees}
          selectedEmployeeId={employeeId}
          onEmployeeChange={handleEmployeeChange}
          selectionLocked={currentUser?.role === 'EMPLOYEE'}
        />

        {/* ── Multi Travel Purpose ── */}
        <TravelPurposeSection
          entries={purposeEntries}
          onChange={setPurposeEntries}
        />

        <LateSubmissionField start={purposeEntries[0]?.startDate} value={lateSubmissionReason} onChange={setLateSubmissionReason} />
        {/* ── Multi Accommodation ── */}
        <AccommodationSection
          entries={accommodationEntries}
          onChange={setAccommodationEntries}
        />

        {/* ── Travel Arrangement (sudah multi dari sebelumnya) ── */}
        <TravelArrangementSection
          arrangements={travelArrangements}
          onChange={setTravelArrangements}
        />
        <TravelAttention />
      </div>

      {/* Action buttons */}
      <div className="flex flex-col gap-3 border-t border-gray-200 pt-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        <Button className="w-full sm:w-auto" variant="outline" onClick={() => { discardSavedForm(); navigate('/trf'); }}>
          Cancel
        </Button>
        <Button className="w-full sm:w-auto" variant="outline" disabled={isSubmitting || !employeeId} onClick={()=>void handleSubmit(true)}>
          Simpan draft
        </Button>
        <Button className="w-full sm:w-auto" onClick={() => setSubmitDialogOpen(true)} disabled={isSubmitting}>
          <Send className="w-4 h-4 mr-2" />
          Submit TRF
        </Button>
      </div>
      <ConfirmDialog
        open={submitDialogOpen}
        onOpenChange={setSubmitDialogOpen}
        title="Kirim TRF"
        description="Kirim TRF ini untuk diproses approval?"
        onConfirm={()=>handleSubmit(false)}
        confirmText="Kirim"
        cancelText="Cancel"
        variant="warning"
        loading={isSubmitting}
      />
    </div>
  );
};

export default TRFNewPage;
