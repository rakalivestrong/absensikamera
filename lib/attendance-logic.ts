import {
  AttendanceRecord,
  AttendanceType,
  EvaluatedShift,
  Shift,
} from "./types";
import { formatShortTime, timeToSeconds } from "./time";

export function evaluateShiftWindow(
  shift: Shift,
  nowSeconds: number
): EvaluatedShift {
  const openSec = timeToSeconds(shift.open_time);
  const onTimeSec = timeToSeconds(shift.on_time_deadline);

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

  return {
    stage: "COMPLETED",
    allowedActions: [],
    activeShift,
    clockInLockReason: null,
    breakStartedAt: null,
  };
}
