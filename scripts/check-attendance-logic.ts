import assert from "node:assert/strict";
import { computeAttendanceState, evaluateShiftWindow } from "../lib/attendance-logic";
import { formatLateDuration, getLateSecondsFromRecord } from "../lib/time";
import type { AttendanceRecord, Shift } from "../lib/types";

const shift: Shift = {
  id: "s1",
  name: "Shift Pagi",
  open_time: "07:00:00",
  on_time_deadline: "07:15:00",
  is_active: true,
};

// Before open (06:59:59)
assert.equal(evaluateShiftWindow(shift, 6 * 3600 + 59 * 60 + 59).window_state, "BEFORE_OPEN");

// On time (07:15:00)
const onTime = evaluateShiftWindow(shift, 7 * 3600 + 15 * 60);
assert.equal(onTime.window_state, "ON_TIME");
assert.equal(onTime.late_seconds, 0);

// Late by 1 jam 2 menit 5 detik (08:17:05) -> still allowed!
const late = evaluateShiftWindow(shift, 8 * 3600 + 17 * 60 + 5);
assert.equal(late.window_state, "LATE_ALLOWED");
assert.equal(late.late_seconds, 3725);
assert.equal(late.late_minutes, 62);
assert.equal(formatLateDuration(late.late_seconds), "1 jam 2 menit 5 detik");

// Very late (23:59:59) -> still allowed!
const veryLate = evaluateShiftWindow(shift, 23 * 3600 + 59 * 60 + 59);
assert.equal(veryLate.window_state, "LATE_ALLOWED");

// CLOCK_IN allowed before punching, then WORKING (CLOCK_OUT allowed), then COMPLETED
const beforeClockIn = computeAttendanceState([late], []);
assert.deepEqual(beforeClockIn.allowedActions, ["CLOCK_IN"]);
assert.equal(beforeClockIn.stage, "NOT_CLOCKED_IN");

const clockInRecord: AttendanceRecord = {
  id: "a1",
  employee_id: "e1",
  shift_id: "s1",
  attendance_type: "CLOCK_IN",
  attendance_date: "2026-12-04",
  server_timestamp: "2026-12-04T01:17:05.000Z", // 08:17:05 WIB
  status: "TERLAMBAT",
  late_minutes: 62,
  latitude: 0,
  longitude: 0,
  distance_meters: 5,
  gps_accuracy: 10,
  photo_url: "https://example.com/a.jpg",
  device_id: "d1",
  is_different_device: false,
  closing_checklist: null,
};

const afterClockIn = computeAttendanceState([late], [clockInRecord]);
assert.equal(afterClockIn.stage, "WORKING");
assert.deepEqual(afterClockIn.allowedActions, ["CLOCK_OUT"]);

const afterClockOut = computeAttendanceState([late], [
  clockInRecord,
  {
    ...clockInRecord,
    id: "a2",
    attendance_type: "CLOCK_OUT",
    status: "NORMAL",
    late_minutes: 0,
  },
]);
assert.equal(afterClockOut.stage, "COMPLETED");
assert.deepEqual(afterClockOut.allowedActions, []);

// Exact seconds computed from server_timestamp (08:17:05 WIB) vs 07:15:00
assert.equal(
  getLateSecondsFromRecord("2026-12-04T01:17:05.000Z", "07:15:00", 62),
  3725
);

console.log("OK");
