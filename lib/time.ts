const WIB_TIMEZONE = "Asia/Jakarta";

export interface WibParts {
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:mm:ss
  displayStr: string; // DD/MM/YYYY HH:mm:ss WIB
  minutesSinceMidnight: number;
  secondsSinceMidnight: number;
  iso: string;
  epochMs: number;
}

export function getWibParts(date: Date = new Date()): WibParts {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: WIB_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }

  const year = map.year;
  const month = map.month;
  const day = map.day;
  const hour = map.hour === "24" ? "00" : map.hour;
  const minute = map.minute;
  const second = map.second;

  const h = Number(hour);
  const m = Number(minute);
  const s = Number(second);

  return {
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${hour}:${minute}:${second}`,
    displayStr: `${day}/${month}/${year} ${hour}:${minute}:${second} WIB`,
    minutesSinceMidnight: h * 60 + m,
    secondsSinceMidnight: h * 3600 + m * 60 + s,
    iso: date.toISOString(),
    epochMs: date.getTime(),
  };
}

export function timeToSeconds(timeStr: string): number {
  const parts = timeStr.split(":").map((v) => Number(v));
  const h = parts[0] || 0;
  const m = parts[1] || 0;
  const s = parts[2] || 0;
  return h * 3600 + m * 60 + s;
}

export function timeToMinutes(timeStr: string): number {
  return Math.floor(timeToSeconds(timeStr) / 60);
}

export function formatWibTimestamp(isoTimestamp: string): string {
  return getWibParts(new Date(isoTimestamp)).displayStr;
}

export function formatShortTime(timeStr: string): string {
  return timeStr.slice(0, 5);
}

export function formatLateDuration(
  totalSeconds: number,
  fallbackMinutes = 0
): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  if (sec === 0 && fallbackMinutes > 0) {
    const h = Math.floor(fallbackMinutes / 60);
    const m = fallbackMinutes % 60;
    return h > 0 ? `${h} jam ${m} menit 0 detik` : `${m} menit 0 detik`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} jam`);
  if (m > 0 || h > 0) parts.push(`${m} menit`);
  parts.push(`${s} detik`);
  return parts.join(" ");
}

export function getLateSecondsFromRecord(
  serverTimestamp: string,
  onTimeDeadline?: string | null,
  fallbackMinutes = 0
): number {
  if (onTimeDeadline) {
    const wib = getWibParts(new Date(serverTimestamp));
    const deadlineSec = timeToSeconds(onTimeDeadline);
    const diff = wib.secondsSinceMidnight - deadlineSec;
    if (diff > 0) return diff;
  }
  return Math.max(0, Math.round(fallbackMinutes * 60));
}
