import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeAttendanceState,
  evaluateShiftWindow,
} from "@/lib/attendance-logic";
import { haversineDistanceMeters } from "@/lib/geo";
import {
  formatLateDuration,
  formatShortTime,
  getLateSecondsFromRecord,
  getWibParts,
  timeToMinutes,
  timeToSeconds,
} from "@/lib/time";
import { normalizePhoneNumber, sendWhatsAppToOwner } from "@/lib/whatsapp";
import type { AttendanceRecord, Shift } from "@/lib/types";

const morningShift: Shift = {
  id: "s1",
  name: "Shift Pagi",
  open_time: "07:00:00",
  on_time_deadline: "07:15:00",
  is_active: true,
};

const afternoonShift: Shift = {
  id: "s2",
  name: "Shift Sore",
  open_time: "14:00:00",
  on_time_deadline: "14:15:00",
  is_active: true,
};

describe("attendance-logic (ported from scripts/check-attendance-logic.ts)", () => {
  it("evaluates BEFORE_OPEN, ON_TIME, LATE_ALLOWED, and very late windows", () => {
    // Before open (06:59:59)
    const before = evaluateShiftWindow(morningShift, 6 * 3600 + 59 * 60 + 59);
    expect(before.window_state).toBe("BEFORE_OPEN");
    expect(before.late_seconds).toBe(0);
    expect(before.late_minutes).toBe(0);

    // Exact on-time boundary (07:15:00)
    const onTime = evaluateShiftWindow(morningShift, 7 * 3600 + 15 * 60);
    expect(onTime.window_state).toBe("ON_TIME");
    expect(onTime.late_seconds).toBe(0);

    // Late by 1 jam 2 menit 5 detik (08:17:05) -> still allowed
    const late = evaluateShiftWindow(morningShift, 8 * 3600 + 17 * 60 + 5);
    expect(late.window_state).toBe("LATE_ALLOWED");
    expect(late.late_seconds).toBe(3725);
    expect(late.late_minutes).toBe(62);
    expect(formatLateDuration(late.late_seconds)).toBe("1 jam 2 menit 5 detik");

    // Very late (23:59:59) -> still allowed
    const veryLate = evaluateShiftWindow(morningShift, 23 * 3600 + 59 * 60 + 59);
    expect(veryLate.window_state).toBe("LATE_ALLOWED");
  });

  it("allows only CLOCK_IN before punching, then transitions to COMPLETED", () => {
    const late = evaluateShiftWindow(morningShift, 8 * 3600 + 17 * 60 + 5);

    const beforeClockIn = computeAttendanceState([late], []);
    expect(beforeClockIn.stage).toBe("NOT_CLOCKED_IN");
    expect(beforeClockIn.allowedActions).toEqual(["CLOCK_IN"]);
    expect(beforeClockIn.activeShift?.id).toBe("s1");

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
      photo_url: "",
      device_id: "d1",
      is_different_device: false,
      closing_checklist: null,
    };

    const afterClockIn = computeAttendanceState([late], [clockInRecord]);
    expect(afterClockIn.stage).toBe("COMPLETED");
    expect(afterClockIn.allowedActions).toEqual([]);
    expect(afterClockIn.activeShift?.id).toBe("s1");
  });

  it("handles empty shifts, all-upcoming shifts, and multiple open shifts", () => {
    const noShifts = computeAttendanceState([], []);
    expect(noShifts.allowedActions).toEqual([]);
    expect(noShifts.clockInLockReason).toContain("Belum ada jadwal shift aktif");

    const bothUpcoming = computeAttendanceState(
      [
        evaluateShiftWindow(morningShift, 6 * 3600),
        evaluateShiftWindow(afternoonShift, 6 * 3600),
      ],
      []
    );
    expect(bothUpcoming.allowedActions).toEqual([]);
    expect(bothUpcoming.clockInLockReason).toContain("Shift Pagi buka 07:00 WIB");

    const bothOpen = computeAttendanceState(
      [
        evaluateShiftWindow(morningShift, 14 * 3600 + 5 * 60),
        evaluateShiftWindow(afternoonShift, 14 * 3600 + 5 * 60),
      ],
      []
    );
    expect(bothOpen.allowedActions).toEqual(["CLOCK_IN"]);
    expect(bothOpen.activeShift).toBeNull();
  });
});

describe("time helpers (WIB Asia/Jakarta)", () => {
  it("computes exact late seconds from UTC server_timestamp against WIB deadline", () => {
    expect(
      getLateSecondsFromRecord("2026-12-04T01:17:05.000Z", "07:15:00", 62)
    ).toBe(3725);
  });

  it("converts UTC midnight boundary (17:00:00Z) to next-day 00:00:00 WIB", () => {
    const wib = getWibParts(new Date("2026-12-08T17:00:00.000Z"));
    expect(wib.dateStr).toBe("2026-12-09");
    expect(wib.timeStr).toBe("00:00:00");
    expect(wib.secondsSinceMidnight).toBe(0);
    expect(wib.minutesSinceMidnight).toBe(0);
  });

  it("parses and formats times and late durations accurately", () => {
    expect(timeToSeconds("07:15:30")).toBe(7 * 3600 + 15 * 60 + 30);
    expect(timeToMinutes("07:15:59")).toBe(7 * 60 + 15);
    expect(formatShortTime("07:15:00")).toBe("07:15");
    expect(formatLateDuration(45)).toBe("45 detik");
    expect(formatLateDuration(0, 12)).toBe("12 menit 0 detik");
    expect(formatLateDuration(0, 75)).toBe("1 jam 15 menit 0 detik");
  });
});

describe("geo helpers", () => {
  it("returns 0m for identical coordinates and accurate short distances", () => {
    expect(haversineDistanceMeters(-6.5971, 106.806, -6.5971, 106.806)).toBe(0);
    // ~0.001 degree latitude ≈ 111 meters
    const d = haversineDistanceMeters(-6.5971, 106.806, -6.5981, 106.806);
    expect(d).toBeGreaterThanOrEqual(108);
    expect(d).toBeLessThanOrEqual(114);
  });
});

describe("whatsapp phone normalization & SSRF gateway host checks", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("normalizes Indonesian phone formats cleanly", () => {
    expect(normalizePhoneNumber("0812-3456-7890")).toBe("6281234567890");
    expect(normalizePhoneNumber("+62 (812) 3456 7890")).toBe("6281234567890");
    expect(normalizePhoneNumber("8123456789")).toBe("628123456789");
    expect(normalizePhoneNumber("   ")).toBe("");
  });

  it("allows normal fc* HTTPS hostnames while blocking IPv4-mapped IPv6 and CGNAT in production", async () => {
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("WA_GATEWAY_TOKEN", "test-wa-token");

    // Normal domain starting with "fc" must be allowed
    vi.stubEnv("WA_GATEWAY_URL", "https://fcm.googleapis.com/send");
    const okRes = await sendWhatsAppToOwner({
      message: "test",
      targetPhone: "081234567890",
    });
    expect(okRes.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]?.redirect
    ).toBe("error");

    fetchMock.mockClear();

    // Blocked hosts in production: IPv4-mapped IPv6, unspecified IPv6, and IPv4 CGNAT
    for (const blockedUrl of [
      "https://[::ffff:127.0.0.1]/send",
      "https://[::]/send",
      "https://100.64.0.1/send",
    ]) {
      vi.stubEnv("WA_GATEWAY_URL", blockedUrl);
      const res = await sendWhatsAppToOwner({
        message: "test",
        targetPhone: "081234567890",
      });
      expect(res.ok, `expected ${blockedUrl} to be blocked`).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
