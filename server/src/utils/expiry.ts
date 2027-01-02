const DEFAULT_SHELF_LIFE_MONTHS = 60;

/** Parse a Date or a date string as a local calendar date (no UTC off-by-one). */
export function parseCalendarDate(value: Date | string | null | undefined): Date | null {
  if (value === undefined || value === null || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const text = String(value).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    const parsed = new Date(y, m - 1, d);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/** Add months using calendar months, clamping the day to the target month's end. */
export function addMonthsClamped(date: Date, months: number): Date {
  const y = date.getFullYear();
  const m = date.getMonth() + months;
  const targetYear = y + Math.floor(m / 12);
  const targetMonth = ((m % 12) + 12) % 12;
  const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  return new Date(targetYear, targetMonth, Math.min(date.getDate(), lastDay));
}

/**
 * Expiry = manufacturing date + product shelf life (months) - 1 day.
 * Example: 25/08/2026 + 24 months - 1 day = 24/08/2028.
 */
export function computeExpiryDate(
  manufacturingDate: Date | string | null | undefined,
  shelfLifeMonths?: number | string | null,
): Date | null {
  const base = parseCalendarDate(manufacturingDate);
  if (!base) return null;
  const numeric = Number(shelfLifeMonths);
  const months =
    Number.isFinite(numeric) && numeric > 0
      ? Math.trunc(numeric)
      : DEFAULT_SHELF_LIFE_MONTHS;
  const expiry = addMonthsClamped(base, months);
  expiry.setDate(expiry.getDate() - 1);
  return expiry;
}
