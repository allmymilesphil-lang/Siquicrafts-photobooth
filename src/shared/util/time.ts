/**
 * Time helpers. All timestamps are stored as UTC ISO-8601 strings.
 * Displayed local times always use Asia/Manila (UTC+08:00, no daylight saving time).
 */
export const BUSINESS_TIME_ZONE = 'Asia/Manila';
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

export function nowIso(): string {
  return new Date().toISOString();
}

/** Returns the calendar date (YYYY-MM-DD) in Manila for the given instant. */
export function manilaDate(instant: Date | string = new Date()): string {
  const d = typeof instant === 'string' ? new Date(instant) : instant;
  return new Date(d.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC ISO range [start, end) covering one Manila calendar day. */
export function manilaDayRange(date: string = manilaDate()): { start: string; end: string } {
  const start = new Date(`${date}T00:00:00+08:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function formatManilaDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: BUSINESS_TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(iso));
}

/** Formats a plain calendar date (YYYY-MM-DD) without shifting it through time zones. */
export function formatCalendarDate(date: string | null | undefined): string {
  if (!date) return '—';
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  return new Intl.DateTimeFormat('en-PH', { timeZone: 'UTC', dateStyle: 'medium' }).format(
    new Date(Date.UTC(y, m - 1, d))
  );
}
