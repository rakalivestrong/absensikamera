import {
  AttendanceRecord,
  AttendanceType,
  EvaluatedShift,
  Shift,
} from "./types";
import { formatShortTime, timeToSeconds } from "./time";

// ponytail: assumes overnight open->deadline late window is <= 8h before next day's open; use close_deadline if longer
const MAX_OVERNIGHT_LATE_SECONDS = 8 * 3600;
// ponytail: assumes overnight shift <= 18h so forgotten yesterday clock-out won't block today's shift
const MAX_OVERNIGHT_SHIFT_MS = 18 * 3600 * 1000;

export function evaluateShiftWindow(
  shift: Shift,
  nowSeconds: number
): EvaluatedShift {
  const openSec = timeToSeconds(shift.open_time);
  const onTimeSec = timeToSeconds(shift.on_time_deadline);

  if (openSec > onTimeSec) {
    if (nowSeconds >= openSec || nowSeconds <= onTimeSec) {
      return {
        ...shift,
        window_state: "ON_TIME",
        late_minutes: 0,
        late_seconds: 0,
      };
    }
    const lateSeconds = nowSeconds - onTimeSec;
    if (lateSeconds <= MAX_OVERNIGHT_LATE_SECONDS) {
      return {
        ...shift,
        window_state: "LATE_ALLOWED",
        late_minutes: Math.floor(lateSeconds / 60),
        late_seconds: lateSeconds,
      };
    }
    return {
      ...shift,
      window_state: "BEFORE_OPEN",
      late_minutes: 0,
      late_seconds: 0,
    };
  }

  if (nowSeconds < openSec) {
    return {
      ...shift,
      window_state: "BEFORE_OPEN",
      late_minutes: 0,
      late_seconds: 0,
    };
  }
  if (nowSeconds <= onTimeSec) {
    return {
      ...shift,
      window_state: "ON_TIME",
      late_minutes: 0,
      late_seconds: 0,
    };
  }

  const lateSeconds = Math.max(1, nowSeconds - onTimeSec);
  const lateMinutes = Math.floor(lateSeconds / 60);
  return {
    ...shift,
    window_state: "LATE_ALLOWED",
    late_minutes: lateMinutes,
    late_seconds: lateSeconds,
  };
}

export function resolveActiveAttendanceSession(
  rows: AttendanceRecord[],
  todayDateStr: string,
  yesterdayDateStr: string,
  nowEpochMs: number
): AttendanceRecord[] {
  const todayRows = rows.filter((r) => r.attendance_date === todayDateStr);
  if (todayRows.length > 0) return todayRows;

  const yesterdayRows = rows.filter(
    (r) => r.attendance_date === yesterdayDateStr
  );
  const clockIn = yesterdayRows.find((r) => r.attendance_type === "CLOCK_IN");
  const clockOut = yesterdayRows.find((r) => r.attendance_type === "CLOCK_OUT");

  if (clockIn && !clockOut) {
    const clockInMs = new Date(clockIn.server_timestamp).getTime();
    if (Number.isFinite(clockInMs) && nowEpochMs - clockInMs <= MAX_OVERNIGHT_SHIFT_MS) {
      return yesterdayRows;
    }
  }

  return todayRows;
}

export interface ComputedAttendanceState {
  stage: "NOT_CLOCKED_IN" | "WORKING" | "ON_BREAK" | "COMPLETED";
  allowedActions: AttendanceType[];
  activeShift: EvaluatedShift | null;
  clockInLockReason: string | null;
  breakStartedAt: string | null;
}

export function computeAttendanceState(
  evaluatedShifts: EvaluatedShift[],
  todayAttendances: AttendanceRecord[]
): ComputedAttendanceState {
  const sorted = [...todayAttendances].sort((a, b) =>
    a.server_timestamp.localeCompare(b.server_timestamp)
  );

  const clockInRecord = sorted.find((a) => a.attendance_type === "CLOCK_IN");
  const clockOutRecord = sorted.find((a) => a.attendance_type === "CLOCK_OUT");

  if (!clockInRecord) {
    const openShifts = evaluatedShifts.filter(
      (s) => s.window_state === "ON_TIME" || s.window_state === "LATE_ALLOWED"
    );

    if (openShifts.length > 0) {
      return {
        stage: "NOT_CLOCKED_IN",
        allowedActions: ["CLOCK_IN"],
        activeShift: openShifts.length === 1 ? openShifts[0] : null,
        clockInLockReason: null,
        breakStartedAt: null,
      };
    }

    const upcomingShifts = evaluatedShifts.filter(
      (s) => s.window_state === "BEFORE_OPEN"
    );
    const lockReason =
      evaluatedShifts.length === 0
        ? "Belum ada jadwal shift aktif. Hubungi Owner."
        : `Belum waktunya absen masuk (${upcomingShifts
            .map((s) => `${s.name} buka ${formatShortTime(s.open_time)} WIB`)
            .join(", ")}).`;

    return {
      stage: "NOT_CLOCKED_IN",
      allowedActions: [],
      activeShift: null,
      clockInLockReason: lockReason,
      breakStartedAt: null,
    };
  }

  const activeShift =
    evaluatedShifts.find((s) => s.id === clockInRecord.shift_id) || null;

  if (!clockOutRecord) {
    return {
      stage: "WORKING",
      allowedActions: ["CLOCK_OUT"],
      activeShift,
      clockInLockReason: null,
      breakStartedAt: null,
    };
  }

  return {
    stage: "COMPLETED",
    allowedActions: [],
    activeShift,
    clockInLockReason: null,
    breakStartedAt: null,
  };
}
