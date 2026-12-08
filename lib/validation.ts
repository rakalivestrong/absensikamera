const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const DEVICE_ID_REGEX = /^[a-zA-Z0-9._:-]+$/;
const TOKEN_REGEX = /^[a-zA-Z0-9_-]+$/;
const HEX_REGEX = /^[0-9a-fA-F]+$/;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function isValidDateStr(value: string): boolean {
  const match = DATE_REGEX.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function dateDiffDays(startDate: string, endDate: string): number {
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  return Math.round((endMs - startMs) / 86_400_000);
}

export function isValidTimeStr(value: string): boolean {
  return TIME_REGEX.test(value);
}

export function isValidLat(value: number): boolean {
  return Number.isFinite(value) && value >= -90 && value <= 90;
}

export function isValidLng(value: number): boolean {
  return Number.isFinite(value) && value >= -180 && value <= 180;
}

export function isValidDeviceId(value: string): boolean {
  return (
    value.length >= 8 &&
    value.length <= 128 &&
    DEVICE_ID_REGEX.test(value)
  );
}

export function isValidToken(value: string): boolean {
  return value.length >= 16 && value.length <= 128 && TOKEN_REGEX.test(value);
}

export function isValidHexToken(
  value: string,
  minLen = 32,
  maxLen = 64
): boolean {
  return (
    value.length >= minLen &&
    value.length <= maxLen &&
    HEX_REGEX.test(value)
  );
}

export function parseFiniteNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "boolean") return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  return null;
}

export function isValidStringLength(
  value: string,
  min: number,
  max: number
): boolean {
  return value.length >= min && value.length <= max;
}
