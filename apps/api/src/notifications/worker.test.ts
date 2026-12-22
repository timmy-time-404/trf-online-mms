import { afterEach, describe, expect, it, vi } from 'vitest';
import { fonnteSender } from './worker.ts';
import { renderOutbox } from './render.ts';

const message = { text: 'Test notification' };
const send = fonnteSender('test-token');

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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

  it('reports a rejected attachment with the provider reason but no sensitive request data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: false, reason: 'url unreachable', requestid: 2937124,
    }), { status: 200 })));
    await expect(send('6281234567890', { text: 'Ticket', fileUrl: 'https://example.invalid/private-token', fileName: 'ticket.pdf' }))
      .rejects.toThrow('Fonnte rejected attachment: url unreachable (request 2937124)');
  });

  it('does not accept a positive status that also reports an unsupported attachment', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: true, detail: 'file not supported by your package', requestid: 2937124,
    }), { status: 200 })));
    await expect(send('6281234567890', { text: 'Ticket', fileUrl: 'https://example.invalid/private-token' }))
      .rejects.toThrow('attachment not supported by current plan');
  });

  it.each(['token invalid', 'devices must belong to an account', 'JSON format invalid'])('keeps the documented reason %s', async (reason) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: false, reason }), { status: 200 })));
    await expect(send('6281234567890', message)).rejects.toThrow(`Fonnte rejected delivery: ${reason.toLowerCase()}`);
  });

  it('omits unknown provider details from rejection errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: false, reason: 'Rejected for 6281234567890 private-reference', requestid: 'private-reference',
    }), { status: 200 })));
    await expect(send('6281234567890', message))
      .rejects.toThrow(/^Fonnte rejected delivery: unrecognized reason$/);
  });

  it('does not log arbitrary text after a queue acknowledgement', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: true, detail: 'success! message in queue 6281234567890 private-reference',
    }), { status: 200 })));
    await send('6281234567890', { text: 'Ticket', fileUrl: 'https://example.invalid/private-reference' });
    expect(info).toHaveBeenCalledWith('Fonnte attachment queued', {
      requestId: null, messageIds: [], detail: 'success! message in queue',
    });
  });

  it('logs a safe queue acknowledgement for an attachment', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: true, detail: 'success! message in queue', id: ['80367170'], requestid: 2937124,
    }), { status: 200 })));
    await send('6281234567890', { text: 'Ticket', fileUrl: 'https://example.invalid/private-token', fileName: 'ticket.pdf' });
    expect(info).toHaveBeenCalledWith('Fonnte attachment queued', {
      requestId: '2937124', messageIds: ['80367170'], detail: 'success! message in queue',
    });
    expect(JSON.stringify(info.mock.calls)).not.toContain('private-token');
    info.mockRestore();
  });
});

describe('GA document notification', () => {
  it('provides an in-app download fallback in the status text without exposing a signed link', () => {
    const messages = renderOutbox({ id: 'outbox-1', trf_id: 'trf-1', early_recall_id: null,
      recipient_phone: '081234567890', template_key: 'TRF_STATUS_CHANGED', attempts: 0,
      payload: { newStatus: 'GA_PROCESSED', trfNumber: 'TRF-1', employeeName: 'Contoh Karyawan', actorName: 'GA' },
      delivered_parts: [],
    }, { flightTicket: { path: 'trf-1/ticket.pdf', name: 'ticket.pdf' } }, () => 'https://example.invalid/signed-secret');
    expect(messages).toHaveLength(2);
    expect(messages[0]?.text).toContain('detail TRF');
    expect(messages[0]?.text).not.toContain('signed-secret');
    expect(messages[1]?.fileUrl).toBe('https://example.invalid/signed-secret');
  });

  it.each([[3_999_999, true], [4_000_000, false], [10 * 1024 * 1024, false]])('attaches a %i byte document: %s', (size, attached) => {
    const [, document] = renderOutbox({ id: 'outbox-1', trf_id: 'trf-1', early_recall_id: null,
      recipient_phone: '081234567890', template_key: 'TRF_STATUS_CHANGED', attempts: 0, delivered_parts: [],
      payload: { newStatus: 'GA_PROCESSED', trfNumber: 'TRF-1', employeeName: 'Contoh Karyawan', actorName: 'GA' },
    }, { flightTicket: { path: 'trf-1/ticket.pdf', name: 'ticket.pdf', size } }, () => 'https://example.invalid/file.pdf');
    expect(document?.documentKey).toBe('flightTicket');
    expect(Boolean(document?.fileUrl)).toBe(attached);
    expect(document?.text.includes('terlalu besar')).toBe(!attached);
  });
});
