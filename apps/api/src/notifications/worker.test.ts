import { afterEach, describe, expect, it, vi } from 'vitest';
import { fonnteSender } from './worker.ts';

const message = { text: 'Test notification' };
const send = fonnteSender('test-token');

afterEach(() => vi.unstubAllGlobals());

describe('Fonnte delivery acknowledgement', () => {
  it.each([
    ['HTML success page', '<html>proxy</html>', 200],
    ['invalid JSON', '{', 200],
    ['missing status', '{}', 200],
    ['string status', '{"status":"true"}', 200],
    ['negative status', '{"status":false,"reason":"Rejected"}', 200],
    ['HTTP error', '{"status":true}', 503],
  ])('rejects %s', async (_name, body, status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })));
    await expect(send('6281234567890', message)).rejects.toThrow();
  });

  it('keeps Fonnte\'s reason for a rejected attachment', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":false,"reason":"file format not supported"}', { status: 200 })));
    await expect(send('6281234567890', { text: 'Tiket', fileUrl: 'https://example.test/a.pdf' }))
      .rejects.toThrow('Fonnte rejected attachment: file format not supported');
  });

  it('accepts only an explicit positive acknowledgement', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":true}', { status: 200 })));
    await expect(send('6281234567890', message)).resolves.toBeUndefined();
  });
});
