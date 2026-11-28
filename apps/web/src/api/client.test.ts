// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { apiRequest, ApiError } from './client';
import { APP_SESSION_INVALID_EVENT } from '@/lib/appSession';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => vi.unstubAllGlobals());
describe('API transport', () => {
  it('sends cookies and JSON to the same origin', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ id: 'created' }));
    vi.stubGlobal('fetch', fetcher);
    expect(await apiRequest('/trfs', { method: 'POST', body: { test: true } })).toEqual({ id: 'created' });
    expect(fetcher).toHaveBeenCalledWith('/api/trfs', expect.objectContaining({
      method: 'POST', credentials: 'include', body: '{"test":true}',
    }));
  });
  it('invalidates the session on 401 and retains the server message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'Sesi berakhir.' }, { status: 401 })));
    const listener = vi.fn();
    window.addEventListener(APP_SESSION_INVALID_EVENT, listener, { once: true });
    await expect(apiRequest('/trfs')).rejects.toMatchObject({ status: 401, message: 'Sesi berakhir.' });
    expect(listener).toHaveBeenCalledOnce();
  });
  it('handles a non-JSON gateway failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Bad gateway', { status: 502 })));
    await expect(apiRequest('/trfs')).rejects.toBeInstanceOf(ApiError);
  });
  it('turns a network failure into ApiError 0 with a connection message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(apiRequest('/trfs')).rejects.toMatchObject({ status: 0 });
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Tidak ada koneksi'), { id: 'api-network' });
  });
  it('explains a refused action and a server error, but stays quiet on a GET 403', async () => {
    const respond = (status: number) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, { status })));
    respond(403);
    await expect(apiRequest('/users', { method: 'POST', body: {} })).rejects.toBeInstanceOf(ApiError);
    expect(toast.error).toHaveBeenLastCalledWith('Anda tidak berwenang melakukan aksi ini.');
    vi.mocked(toast.error).mockClear();
    respond(403);
    await expect(apiRequest('/users')).rejects.toMatchObject({ status: 403 });
    expect(toast.error).not.toHaveBeenCalled();
    respond(503);
    await expect(apiRequest('/trfs')).rejects.toMatchObject({ status: 503 });
    expect(toast.error).toHaveBeenLastCalledWith(expect.stringContaining('Server sedang bermasalah'), { id: 'api-server' });
  });
});
