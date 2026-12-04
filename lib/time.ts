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
