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
  const closeSec = timeToSeconds(shift.close_deadline);

  if (nowSeconds < openSec) {
    return { ...shift, window_state: "BEFORE_OPEN", late_minutes: 0 };
  }
  if (nowSeconds <= onTimeSec) {
    return { ...shift, window_state: "ON_TIME", late_minutes: 0 };
  }
  if (nowSeconds <= closeSec) {
    const lateMinutes = Math.max(1, Math.ceil((nowSeconds - onTimeSec) / 60));
    return {
      ...shift,
      window_state: "LATE_ALLOWED",
      late_minutes: lateMinutes,
    };
  }
  return { ...shift, window_state: "CLOSED", late_minutes: 0 };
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
        : upcomingShifts.length > 0
          ? `Belum waktunya absen masuk (${upcomingShifts
              .map((s) => `${s.name} buka ${formatShortTime(s.open_time)} WIB`)
              .join(", ")}).`
          : "Batas waktu absensi masuk telah berakhir, hubungi Owner.";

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

  if (clockOutRecord) {
    return {
      stage: "COMPLETED",
      allowedActions: [],
      activeShift,
      clockInLockReason: null,
      breakStartedAt: null,
    };
  }

  const breakStarts = sorted.filter((a) => a.attendance_type === "BREAK_START");
  const breakEnds = sorted.filter((a) => a.attendance_type === "BREAK_END");
  const lastBreakStart = breakStarts[breakStarts.length - 1];
  const lastBreakEnd = breakEnds[breakEnds.length - 1];

  const isOnBreak =
    Boolean(lastBreakStart) &&
    (!lastBreakEnd ||
      lastBreakStart.server_timestamp > lastBreakEnd.server_timestamp);

  if (isOnBreak && lastBreakStart) {
    return {
      stage: "ON_BREAK",
      allowedActions: ["BREAK_END"],
      activeShift,
      clockInLockReason: null,
      breakStartedAt: lastBreakStart.server_timestamp,
    };
  }

  return {
    stage: "WORKING",
    allowedActions: ["BREAK_START", "CLOCK_OUT"],
    activeShift,
    clockInLockReason: null,
    breakStartedAt: null,
  };
}
