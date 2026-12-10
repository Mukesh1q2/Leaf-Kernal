/**
 * Converts between ISO 8601 UTC timestamps and HTML <input type="datetime-local"> strings
 * using the user's local timezone (e.g., IST +05:30) rather than truncating UTC strings.
 */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toDateTimeLocalInput(isoOrDate?: string | null): string {
  if (!isoOrDate) return "";
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return "";
  const year = d.getFullYear();
  const month = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const hours = pad2(d.getHours());
  const minutes = pad2(d.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export function fromDateTimeLocalInput(localValue?: string | null): string | null {
  const trimmed = (localValue || "").trim();
  if (!trimmed) return null;

  // Deterministic local parse for YYYY-MM-DDTHH:mm
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (match) {
    const [, y, m, d, hh, mm, ss] = match;
    const localDate = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss || "0"),
      0
    );
    return Number.isNaN(localDate.getTime()) ? null : localDate.toISOString();
  }

  const fallback = new Date(trimmed);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}
