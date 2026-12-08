import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { apiRequest } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthStore } from '@/store';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

const RESEND_SECONDS = 60;

/** Q6b: confirm the WhatsApp number with a 6-digit code before using the app. */
const VerifyPhonePage: React.FC = () => {
  useDocumentTitle('Verifikasi WhatsApp');
  const navigate = useNavigate();
  const currentUser = useAuthStore((state) => state.currentUser);
  const loadUserFromSession = useAuthStore((state) => state.loadUserFromSession);
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const send = async () => {
    setBusy(true);
    try {
      const result = await apiRequest<{ sentTo: string }>('/auth/phone-verification/send', { method: 'POST', body: {} });
      setSentTo(result.sentTo);
      setWait(RESEND_SECONDS);
      toast.success(`Kode dikirim lewat WhatsApp ke ${result.sentTo}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Kode gagal dikirim.');
    } finally { setBusy(false); }
  };

  const confirm = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/auth/phone-verification/confirm', { method: 'POST', body: { code } });
      await loadUserFromSession();
      toast.success('Nomor WhatsApp terverifikasi.');
      navigate('/', { replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Verifikasi gagal.');
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Verifikasi nomor WhatsApp</CardTitle>
          <CardDescription>
            Notifikasi TRF dan tiket dikirim lewat WhatsApp. Pastikan nomor {sentTo ?? currentUser?.phoneToVerify ?? 'Anda'} benar
            dengan memasukkan kode yang kami kirim. Kalau nomornya salah, hubungi HR.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {currentUser?.phoneMissing ? (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              Nomor WhatsApp Anda belum tercatat atau tidak valid, jadi password sementara belum bisa diganti.
              Hubungi HR untuk memperbaiki nomor, lalu login lagi.
            </p>
          ) : (<>
          <Button className="w-full" variant={sentTo ? 'outline' : 'default'} onClick={() => void send()} disabled={busy || wait > 0}>
            {wait > 0 ? `Kirim ulang dalam ${wait} detik` : sentTo ? 'Kirim ulang kode' : 'Kirim kode ke WhatsApp'}
          </Button>
          <form className="space-y-2" onSubmit={(event) => void confirm(event)}>
            <Label htmlFor="otp-code">Kode verifikasi (6 angka)</Label>
            <Input id="otp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
            <Button type="submit" className="w-full" disabled={busy || code.length !== 6}>Verifikasi</Button>
          </form>
          </>)}
        </CardContent>
      </Card>
    </div>
  );
};

export default VerifyPhonePage;
