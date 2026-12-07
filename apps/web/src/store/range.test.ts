import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TRF, User } from '@/types';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/api/client', () => ({ apiRequest: request }));

import { useAuthStore, useTRFStore } from './index';

const user: User = { id: 'hr-1', username: 'hr', email: 'hr@example.invalid', role: 'HR' };
const row = (id: string): TRF => ({ id, trfNumber: id, employeeId: 'employee-1',
  status: 'GA_PROCESSED', travelPurpose: 'TRAINING', startDate: '2026-01-01', endDate: '2026-01-02',
  travelArrangements: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  request.mockReset();
  useAuthStore.setState({ currentUser: user, isAuthenticated: true });
  useTRFStore.setState({ trfs: [], trfRange: 'recent', employees: [] });
});

describe('TRF range responses', () => {
  for (const [first, second] of [['all', 'recent'], ['recent', 'all']] as const) {
    it(`keeps ${second} when ${first} resolves last`, async () => {
      const firstResponse = deferred<TRF[]>(), secondResponse = deferred<TRF[]>();
      const requests: string[] = [];
      request.mockImplementation((path: string) => {
        if (path === '/trfs/context') return Promise.resolve({ employees: [] });
        requests.push(path);
        return requests.length === 1 ? firstResponse.promise : secondResponse.promise;
      });
      const oldFetch = useTRFStore.getState().setTRFRange(first);
      const latestFetch = useTRFStore.getState().setTRFRange(second);
      expect(requests).toEqual([first === 'all' ? '/trfs?from=all' : '/trfs',
        second === 'all' ? '/trfs?from=all' : '/trfs']);
      expect(useTRFStore.getState().trfs).toEqual([]);
      secondResponse.resolve([row('latest')]);
      await latestFetch;
      expect(useTRFStore.getState().trfs.map((trf) => trf.id)).toEqual(['latest']);
      firstResponse.resolve([row('stale')]);
      await oldFetch;
      expect(useTRFStore.getState().trfRange).toBe(second);
      expect(useTRFStore.getState().trfs.map((trf) => trf.id)).toEqual(['latest']);
    });
  }

  it('rejects a pending response after logout and login as the same user', async () => {
    const response = deferred<TRF[]>();
    request.mockImplementation((path: string) => path === '/trfs/context'
      ? Promise.resolve({ employees: [] }) : response.promise);
    const pending = useTRFStore.getState().fetchTRFs();
    useAuthStore.getState().invalidateSession();
    useAuthStore.setState({ currentUser: user, isAuthenticated: true });
    response.resolve([row('old-session')]);
    await pending;
    expect(useTRFStore.getState().trfs).toEqual([]);
  });

  it('only accepts the latest refresh within the same range', async () => {
    const older = deferred<TRF[]>(), newer = deferred<TRF[]>();
    let calls = 0;
    request.mockImplementation((path: string) => path === '/trfs/context'
      ? Promise.resolve({ employees: [] }) : ++calls === 1 ? older.promise : newer.promise);
    const first = useTRFStore.getState().fetchTRFs();
    const latest = useTRFStore.getState().fetchTRFs();
    newer.resolve([row('latest')]); await latest;
    older.resolve([row('stale')]); await first;
    expect(useTRFStore.getState().trfs.map((trf) => trf.id)).toEqual(['latest']);
  });
});
