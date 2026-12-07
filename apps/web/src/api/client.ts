import { toast } from 'sonner';
import { APP_SESSION_INVALID_EVENT } from '@/lib/appSession';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.name = 'ApiError'; this.status = status; }
}
export const apiRequest = async <T>(path: string, options: { method?: string; body?: unknown; version?: number; idempotencyKey?: string } = {}): Promise<T> => {
  const base = import.meta.env.VITE_API_BASE_URL || '/api';
  if (!/^\/[a-zA-Z0-9][a-zA-Z0-9/_-]*$/.test(base) || !/^\/[a-zA-Z0-9]/.test(path)) throw new ApiError(500, 'Konfigurasi API tidak valid.');
  const method = options.method ?? 'GET';
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method, credentials: 'include',
      headers: { Accept: 'application/json', ...(options.version===undefined ? {} : { 'If-Match': `"${options.version}"` }),
        ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
        // FormData sets its own multipart boundary header.
        ...(options.body === undefined || options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
      body: options.body === undefined ? undefined : options.body instanceof FormData ? options.body : JSON.stringify(options.body),
    });
  } catch {
    // fetch rejects only when the request never got an answer (offline, DNS, connection reset).
    toast.error('Tidak ada koneksi ke server. Periksa jaringan lalu coba lagi.', { id: 'api-network' });
    throw new ApiError(0, 'Tidak ada koneksi ke server.');
  }
  const payload = await response.json().catch(() => null);
  // Q6b: the number changed mid-session; a full load re-reads the session and routes to verification.
  if (response.status === 403 && (payload?.code === 'PHONE_UNVERIFIED' || payload?.code === 'PHONE_MISSING')
    && window.location.pathname !== '/verify-phone')
    window.location.assign('/verify-phone');
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(APP_SESSION_INVALID_EVENT));
    if (path.startsWith('/trfs') && response.status===409) toast.error('Data sudah diubah orang lain, muat ulang.');
    else if (response.status===400 && typeof payload?.message==='string') toast.error(payload.message);
    // GET 403s happen when a page probes data a role cannot see; only a refused action needs telling.
    else if (response.status===403 && method!=='GET') toast.error(typeof payload?.message==='string' ? payload.message : 'Anda tidak berwenang melakukan aksi ini.');
    else if (response.status>=500) toast.error('Server sedang bermasalah. Coba lagi beberapa saat lagi.', { id: 'api-server' });
    throw new ApiError(response.status, typeof payload?.message === 'string' ? payload.message : 'Permintaan gagal. Silakan coba kembali.');
  }
  return payload as T;
};
