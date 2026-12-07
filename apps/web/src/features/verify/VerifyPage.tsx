import { formatPurposes } from '@/features/trf/components/travelPurposeEntries';
import TRFNotice from '@/features/trf/components/TRFNotice';
import React, { useState, useEffect } from 'react';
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
import type { TRF } from '@/types';
import {
  CheckCircle,
  XCircle,
  Eye,
  FileText,
  User,
  Calendar,
  MapPin,
  AlertCircle,
  CheckSquare
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import TRFPagination from '@/features/trf/TRFPagination';
import type { WorkflowAction } from '@/workflow/trfWorkflow';

const VerifyPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser } = useAuthStore();

  const {
    getTRFsForVerification,
    fetchTRFs, trfPage, trfTotal, trfLoading, trfError,
    handleVerify
  } = useTRFStore();

  const [selectedTRF, setSelectedTRF] = useState<TRF | null>(null);
  const [verifyDialogOpen, setVerifyDialogOpen] = useState(false);
  const [verifyAction, setVerifyAction] = useState<'YES' | 'NO' | null>(null);
  const [remarks, setRemarks] = useState('');

  // Auto Fetch
  useEffect(() => {
    void fetchTRFs({ status: 'SUBMITTED', page: 1, search: undefined });
  }, [fetchTRFs]);

  // Get TRFs for current Admin Dept's department
  const trfsForVerification = currentUser?.role==='ADMIN_DEPT' && currentUser.department
    ? getTRFsForVerification(currentUser.department)
    : [];

  const handleVerifyClick = (trf: TRF, action: 'YES' | 'NO') => {
    setSelectedTRF(trf);
    setVerifyAction(action);
    setRemarks('');
    setVerifyDialogOpen(true);
  };

  const confirmVerify = async () => {
    if (!selectedTRF || !currentUser || !verifyAction) return;

    // ✅ Perubahan diterapkan di sini:
    const actionToEngine: WorkflowAction = verifyAction === 'YES' ? 'VERIFY' : 'REVISE';

    // Panggil sang Mandor
    const success = await handleVerify(
        selectedTRF.id,
        currentUser,
        actionToEngine,
        remarks, selectedTRF.version
    );

    if (success) {
      if (verifyAction === 'YES') {
        toast.success(`TRF ${selectedTRF.trfNumber} berhasil diverifikasi!`);
      } else {
        toast.error(`TRF ${selectedTRF.trfNumber} dikembalikan ke karyawan.`);
      }
    } else {
      toast.error('Gagal memproses verifikasi. Cek izin workflow.');
    }

    setVerifyDialogOpen(false);
    setSelectedTRF(null);
    setVerifyAction(null);
    setRemarks('');
    if (success) await fetchTRFs({ status: 'SUBMITTED', page: 1 });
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
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Verify TRFs</h1>
        <p className="mt-1 text-gray-500">
          Verify travel requests for compliance and budget availability
        </p>
      </div>

      {/* Stats */}
      <div className="flex gap-4">
        <Card className="flex-1 border-purple-200 bg-purple-50">
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex items-center justify-center w-12 h-12 bg-purple-100 rounded-xl">
              <CheckSquare className="w-6 h-6 text-purple-600" />
            </div>
            <div>
              <p className="text-2xl font-bold text-purple-900">{trfTotal}</p>
              <p className="text-sm text-purple-700">Pending Verification</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Department Info */}
      <div className="flex items-start gap-3 p-4 border border-blue-200 rounded-lg bg-blue-50">
        <AlertCircle className="w-5 h-5 text-blue-600 mt-0.5 flex-shrink-0" />
        <div>
          <p className="font-medium text-blue-900">Department: {currentUser?.department}</p>
          <p className="mt-1 text-sm text-blue-700">
            You can only verify TRFs from your department. Check dates, budget, and policy compliance.
          </p>
        </div>
      </div>

      {/* TRF List */}
      {trfLoading && <p role="status">Memuat TRF...</p>}
      {trfError && <p role="alert">{trfError}</p>}
      {!trfLoading && !trfError && trfsForVerification.length === 0 ? (
        <Card className="border shadow-sm">
          <CardContent className="p-12 text-center">
            <CheckCircle className="w-16 h-16 mx-auto mb-4 text-gray-300" />
            <h3 className="text-lg font-medium text-gray-900">Tidak ada TRF untuk diverifikasi</h3>
            <p className="mt-1 text-gray-500">Semua travel request sudah diverifikasi</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {trfsForVerification.map((trf) => (
            <Card key={trf.id} className="transition-shadow border shadow-sm hover:shadow-md">
              <CardContent className="p-6">
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-3">
                      <FileText className="w-5 h-5 text-gray-400" />
                      <h3 className="text-lg font-semibold text-gray-900">{trf.trfNumber}<TRFNotice trf={trf} /></h3>
                      <Badge variant="outline" className="text-blue-700 bg-blue-100 border-blue-300">
                        SUBMITTED
                      </Badge>
                    </div>

                    <div className="grid grid-cols-1 gap-4 mb-4 md:grid-cols-3">
                      <div className="flex items-center gap-2">
                        <User className="w-4 h-4 text-gray-400" />
                        <div>
                          <p className="text-xs text-gray-500">Requestor</p>
                          <p className="text-sm font-medium text-gray-900">{trf.employee?.employeeName}</p>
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

                    {trf.purposeRemarks && (
                      <div className="p-3 mb-3 rounded-lg bg-gray-50">
                        <p className="text-xs text-gray-500">Remarks</p>
                        <p className="text-sm text-gray-700">{trf.purposeRemarks}</p>
                      </div>
                    )}

                    <p className="text-sm text-gray-500">
                      Submitted on {formatDate(trf.submittedAt)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 ml-4">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate(`/trf/${trf.id}`)}
                    >
                      <Eye className="w-4 h-4 mr-1" />
                      View
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-green-600 border-green-200 hover:bg-green-50"
                      onClick={() => handleVerifyClick(trf, 'YES')}
                    >
                      <CheckCircle className="w-4 h-4 mr-1" />
                      Verify Yes
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-red-600 border-red-200 hover:bg-red-50"
                      onClick={() => handleVerifyClick(trf, 'NO')}
                    >
                      <XCircle className="w-4 h-4 mr-1" />
                      Verify No
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Verify Dialog */}
      <TRFPagination page={trfPage} total={trfTotal} loading={trfLoading}
        onPage={(page) => void fetchTRFs({ page })} />
      <Dialog open={verifyDialogOpen} onOpenChange={setVerifyDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="gap-4">
            <div className={cn(
              "w-12 h-12 rounded-full flex items-center justify-center mx-auto",
              verifyAction === 'YES' ? "bg-green-100" : "bg-red-100"
            )}>
              {verifyAction === 'YES' ? (
                <CheckCircle className="w-6 h-6 text-green-600" />
              ) : (
                <XCircle className="w-6 h-6 text-red-600" />
              )}
            </div>
            <DialogTitle className="text-xl text-center">
              {verifyAction === 'YES' ? 'Verify TRF' : 'Return to Employee'}
            </DialogTitle>
            <DialogDescription className="text-base text-center">
              {verifyAction === 'YES'
                ? `Verify ${selectedTRF?.trfNumber} and send to approval process?`
                : `Return ${selectedTRF?.trfNumber} to employee for revision?`
              }
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <label className="text-sm font-medium">
              Remarks {verifyAction === 'NO' && <span className="text-red-500">*</span>}
            </label>
            <Textarea
              placeholder={verifyAction === 'YES'
                ? "Add any comments (optional)..."
                : "Jelaskan alasan TRF ini belum bisa diverifikasi..."
              }
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              rows={3}
              className="resize-none"
              required={verifyAction === 'NO'}
            />
          </div>

          <DialogFooter className="gap-3 mt-4 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => setVerifyDialogOpen(false)}
              className="flex-1"
            >
              Cancel
            </Button>
            <Button
              onClick={confirmVerify}
              className={cn(
                "flex-1",
                verifyAction === 'YES'
                  ? "bg-green-600 hover:bg-green-700 text-white"
                  : "bg-red-600 hover:bg-red-700 text-white"
              )}
              disabled={verifyAction === 'NO' && !remarks.trim()}
            >
              {verifyAction === 'YES' ? 'Verify Yes' : 'Verify No'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default VerifyPage;
