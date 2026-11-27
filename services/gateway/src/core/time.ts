const ISO_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(Z|([+-])(\d{2}):(\d{2}))$/;

/**
 * Parses a timezone-qualified ISO 8601 string into epoch milliseconds.
 * Invalid or out-of-domain input returns null; no current time is consulted.
 */
export function parseIsoToEpoch(iso: string): number | null {
  if (typeof iso !== 'string') {
    return null;
  }
  const match = ISO_PATTERN.exec(iso);
  if (match === null) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const millisecond = Number(match[7] ?? '0');
  const zone = match[8];
  const offsetSign = match[9];
  const offsetHour = Number(match[10] ?? '0');
  const offsetMinute = Number(match[11] ?? '0');

  if (
    !isValidDate(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    return null;
  }

  const offsetMinutes =
    zone === 'Z'
      ? 0
      : (offsetSign === '+' ? 1 : -1) * (offsetHour * 60 + offsetMinute);
  const localAsUtc = new Date(0);
  localAsUtc.setUTCFullYear(year, month - 1, day);
  localAsUtc.setUTCHours(hour, minute, second, millisecond);

  const epochMs = localAsUtc.getTime() - offsetMinutes * 60_000;
  return Number.isSafeInteger(epochMs) ? epochMs : null;
}

/** Formats a whole-second epoch value as deterministic UTC ISO 8601. */
export function toIsoString(epochMs: number): string {
  if (!Number.isSafeInteger(epochMs)) {
    throw new TypeError('epochMs must be a safe integer');
  }
  if (epochMs % 1000 !== 0) {
    throw new RangeError('epochMs must be aligned to whole seconds');
  }

  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('epochMs is outside the supported Date range');
  }

  const iso = date.toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(iso)) {
    throw new RangeError('epochMs must be within the four-digit ISO year range');
  }
  return iso;
}

function isValidDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1]!;
}
