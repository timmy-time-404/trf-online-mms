/**
 * Sends a browser crash to the API log (`POST /api/client-errors`), so "the page went
 * blank" reports can be traced. Best effort: never throws, never retries, and each distinct
 * message is sent once per page load so a render loop cannot flood the endpoint.
 */
const sent = new Set<string>();

export function reportClientError(kind: 'render' | 'error' | 'unhandledrejection', error: unknown) {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  if (sent.has(message) || sent.size >= 20) return;
  sent.add(message);
  const stack = error instanceof Error ? error.stack?.slice(0, 4000) : undefined;
  const base = import.meta.env.VITE_API_BASE_URL || '/api';
  try {
    void fetch(`${base}/client-errors`, {
      method: 'POST', credentials: 'include', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, message, stack, path: window.location.pathname }),
    }).catch(() => undefined);
  } catch { /* reporting must never break the page */ }
}
