/** Indonesian WhatsApp numbers: accept ordinary separators, never discard arbitrary text. */
export function normalizeIndonesianPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let cleaned = phone.replace(/[\s\-()]/g, '').replace(/^\+/, '');
  if (cleaned.startsWith('0')) cleaned = `62${cleaned.slice(1)}`;
  else if (!cleaned.startsWith('62')) cleaned = `62${cleaned}`;
  return /^62\d{8,13}$/.test(cleaned) ? cleaned : null;
}
