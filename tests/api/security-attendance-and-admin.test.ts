import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createMockSupabase } from "../helpers/supabase-mock";

const { mockCookieStore, mockSupabaseRef } = vi.hoisted(() => ({
  mockCookieStore: new Map<string, string>(),
  mockSupabaseRef: { current: null as ReturnType<typeof createMockSupabase> | null },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const value = mockCookieStore.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  })),
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: vi.fn(() => {
    if (!mockSupabaseRef.current) {
      mockSupabaseRef.current = createMockSupabase();
    }
    return mockSupabaseRef.current.client;
  }),
}));

import { ADMIN_COOKIE_NAME, createAdminSessionToken } from "@/lib/admin-auth";
import { POST as attendancePOST } from "@/app/api/attendance/route";
import { GET as adminAttendancesGET } from "@/app/api/admin/attendances/route";
import { PUT as adminSettingsPUT } from "@/app/api/admin/settings/route";
import {
  DELETE as adminShiftsDELETE,
  POST as adminShiftsPOST,
  PUT as adminShiftsPUT,
} from "@/app/api/admin/shifts/route";
import { PUT as adminEmployeesPUT } from "@/app/api/admin/employees/route";
import {
  GET as adminLeavesGET,
  PATCH as adminLeavesPATCH,
} from "@/app/api/admin/leaves/route";
import nextConfig from "@/next.config";

const EMP_ID = "11111111-1111-4111-8111-111111111111";
const SHIFT_ID = "33333333-3333-4333-8333-333333333333";
const ATT_ID = "44444444-4444-4444-8444-444444444444";
const EMP_TOKEN = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

// Minimal valid JPEG header bytes
const VALID_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

function makeAttendanceForm(overrides: Record<string, string | Blob | null> = {}) {
  const fd = new FormData();
  const defaults: Record<string, string | Blob> = {
    token: EMP_TOKEN,
    attendance_type: "CLOCK_IN",
    shift_id: SHIFT_ID,
    latitude: "-6.5971",
    longitude: "106.8060",
    gps_accuracy: "15",
    device_id: "device-abc-123456",
    photo: new Blob([VALID_JPEG_BYTES], { type: "image/jpeg" }),
  };

  for (const [key, value] of Object.entries({ ...defaults, ...overrides })) {
    if (value !== null) {
      fd.set(key, value);
    }
  }
  return fd;
}

function makeAttendanceDb(insertOverride?: () => { data: unknown; error: { message: string; code?: string } | null }) {
  return createMockSupabase({
    tables: {
      employees: {
        select: () => ({
          data: {
            id: EMP_ID,
            name: "Budi",
            role: "Barista",
            registered_device_id: "device-abc-123456",
            is_active: true,
          },
          error: null,
        }),
      },
      store_settings: {
        select: () => ({
          data: {
            id: "22222222-2222-4222-8222-222222222222",
            store_name: "Kopitiam",
            latitude: -6.5971,
            longitude: 106.806,
            max_radius_meters: 50,
            owner_wa_number: "6281234567890",
            max_break_minutes: 45,
          },
          error: null,
        }),
      },
      shifts: {
        select: () => ({
          data: [
            {
              id: SHIFT_ID,
              name: "Shift Pagi",
              open_time: "00:00:00",
              on_time_deadline: "23:59:59",
              is_active: true,
            },
          ],
          error: null,
        }),
      },
      attendances: {
        select: () => ({ data: [], error: null }),
        insert:
          insertOverride ??
          (() => ({
            data: {
              id: ATT_ID,
              employee_id: EMP_ID,
              shift_id: SHIFT_ID,
              attendance_type: "CLOCK_IN",
            },
            error: null,
          })),
      },
    },
  });
}

describe("T6 & T7: Upload hardening, race rollback, private photo proxy, input bounds & sanitized 500s", () => {
  beforeEach(() => {
    mockCookieStore.clear();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("ADMIN_PASSWORD", "StrongAdminPassword!2026");
    vi.stubEnv("ADMIN_SESSION_SECRET", "a".repeat(64));
    vi.stubEnv("APP_BASE_URL", "https://kopitiam.example.com");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("T6: rejects Content-Length > 3MB with 413 before buffering, plus empty, >2MB, and non-image uploads", async () => {
    mockSupabaseRef.current = makeAttendanceDb();

    // Content-Length > 3MB rejected immediately with 413
    const hugeHeaderRes = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: {
          "x-forwarded-for": "198.51.100.59",
          "content-length": String(3 * 1024 * 1024 + 1024),
        },
        body: "tiny",
      })
    );
    expect(hugeHeaderRes.status).toBe(413);

    // Empty file
    const emptyRes = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.60" },
        body: makeAttendanceForm({ photo: new Blob([], { type: "image/jpeg" }) }),
      })
    );
    expect(emptyRes.status).toBe(400);

    // Oversized file (>2MB)
    const bigBuf = new Uint8Array(2 * 1024 * 1024 + 10);
    bigBuf.set(VALID_JPEG_BYTES, 0);
    const bigRes = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.61" },
        body: makeAttendanceForm({ photo: new Blob([bigBuf], { type: "image/jpeg" }) }),
      })
    );
    expect([400, 413]).toContain(bigRes.status);

    // Spoofed extension / MIME with HTML/text payload
    const spoofedRes = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.62" },
        body: makeAttendanceForm({
          photo: new Blob(["<script>alert(1)</script>"], { type: "image/jpeg" }),
        }),
      })
    );
    expect(spoofedRes.status).toBe(400);
    expect(mockSupabaseRef.current.mocks.upload).not.toHaveBeenCalled();
  });

  it("T6: rolls back uploaded photo and returns 409 on duplicate concurrent CLOCK_IN (23505)", async () => {
    const db = makeAttendanceDb(() => ({
      data: null,
      error: { message: "duplicate key value violates unique constraint", code: "23505" },
    }));
    mockSupabaseRef.current = db;

    const res = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.63" },
        body: makeAttendanceForm(),
      })
    );
    expect(res.status).toBe(409);
    expect(db.mocks.upload).toHaveBeenCalledTimes(1);
    expect(db.mocks.remove).toHaveBeenCalledTimes(1);
  });

  it("T6: stores relative storage path and returns sanitized 500 on unexpected DB error", async () => {
    const okDb = makeAttendanceDb();
    mockSupabaseRef.current = okDb;

    const okRes = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.64" },
        body: makeAttendanceForm(),
      })
    );
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json();
    expect(okBody.attendance.photo_url).toBe("");
    expect(okBody.attendance.device_id).toBe("");
    expect(okBody.waSent).toBeUndefined();
    const insertCall = okDb.calls.find(
      (c) => c.table === "attendances" && c.op === "insert"
    );
    const insertedPayload = insertCall?.payload as { photo_url?: string } | undefined;
    expect(insertedPayload?.photo_url).toBeTruthy();
    expect(insertedPayload?.photo_url).not.toContain("http://");
    expect(insertedPayload?.photo_url).not.toContain("https://");

    // Unexpected DB error must rollback photo AND not leak raw error string
    const errDb = makeAttendanceDb(() => ({
      data: null,
      error: { message: "FATAL: password authentication failed for user postgres" },
    }));
    mockSupabaseRef.current = errDb;

    const errRes = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.65" },
        body: makeAttendanceForm(),
      })
    );
    expect(errRes.status).toBe(500);
    expect(errDb.mocks.remove).toHaveBeenCalledTimes(1);
    const errBody = await errRes.json();
    expect(JSON.stringify(errBody)).not.toContain("password authentication failed");
  });

  it("allows CLOCK_OUT after CLOCK_IN and stores NORMAL status", async () => {
    const db = createMockSupabase({
      tables: {
        employees: {
          select: () => ({
            data: {
              id: EMP_ID,
              name: "Budi",
              role: "Barista",
              registered_device_id: "device-abc-123456",
              is_active: true,
            },
            error: null,
          }),
        },
        store_settings: {
          select: () => ({
            data: {
              id: "22222222-2222-4222-8222-222222222222",
              store_name: "Kopitiam",
              latitude: -6.5971,
              longitude: 106.806,
              max_radius_meters: 50,
              owner_wa_number: "",
              max_break_minutes: 45,
            },
            error: null,
          }),
        },
        shifts: {
          select: () => ({
            data: [
              {
                id: SHIFT_ID,
                name: "Shift Pagi",
                open_time: "00:00:00",
                on_time_deadline: "23:59:59",
                is_active: true,
              },
            ],
            error: null,
          }),
        },
        attendances: {
          select: () => ({
            data: [
              {
                id: ATT_ID,
                employee_id: EMP_ID,
                shift_id: SHIFT_ID,
                attendance_type: "CLOCK_IN",
                attendance_date: "2026-12-29",
                server_timestamp: "2026-12-29T00:05:00.000Z",
                status: "TEPAT_WAKTU",
                late_minutes: 0,
              },
            ],
            error: null,
          }),
          insert: () => ({
            data: {
              id: "55555555-5555-4555-8555-555555555555",
              employee_id: EMP_ID,
              shift_id: SHIFT_ID,
              attendance_type: "CLOCK_OUT",
              status: "NORMAL",
            },
            error: null,
          }),
        },
      },
    });
    mockSupabaseRef.current = db;

    const res = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.66" },
        body: makeAttendanceForm({ attendance_type: "CLOCK_OUT" }),
      })
    );
    expect(res.status).toBe(200);
    const insertCall = db.calls.find(
      (c) => c.table === "attendances" && c.op === "insert"
    );
    const insertedPayload = insertCall?.payload as {
      attendance_type?: string;
      status?: string;
      shift_id?: string | null;
    };
    expect(insertedPayload.attendance_type).toBe("CLOCK_OUT");
    expect(insertedPayload.status).toBe("NORMAL");
    expect(insertedPayload.shift_id).toBe(SHIFT_ID);
  });

  it("T6: admin photo proxy requires auth, validates UUID, and streams private image with nosniff", async () => {
    // Dynamic import so suite cleanly reports if route file hasn't been created yet
    const photoRoutePath = "@/app/api/admin/attendances/photo/route";
    const photoRoute = (await import(photoRoutePath)) as {
      GET: (req: NextRequest) => Promise<Response>;
    };

    mockSupabaseRef.current = createMockSupabase({
      tables: {
        attendances: {
          select: () => ({
            data: { photo_url: "2026-12-08/emp_CLOCK_IN_123.jpg" },
            error: null,
          }),
        },
      },
    });

    // Unauthenticated -> 401
    const unauthRes = await photoRoute.GET(
      new NextRequest(
        `https://kopitiam.example.com/api/admin/attendances/photo?id=${ATT_ID}`
      )
    );
    expect(unauthRes.status).toBe(401);

    // Authenticate admin
    mockCookieStore.set(ADMIN_COOKIE_NAME, createAdminSessionToken());

    // Invalid UUID -> 400
    const badIdRes = await photoRoute.GET(
      new NextRequest(
        "https://kopitiam.example.com/api/admin/attendances/photo?id=not-a-uuid"
      )
    );
    expect(badIdRes.status).toBe(400);

    // Valid authenticated request -> 200 image bytes with nosniff + private cache
    const okRes = await photoRoute.GET(
      new NextRequest(
        `https://kopitiam.example.com/api/admin/attendances/photo?id=${ATT_ID}`
      )
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(okRes.headers.get("cache-control")).toContain("private");
    expect(okRes.headers.get("content-type")).toContain("image/");
  });

  it("T7: rejects empty GPS strings (no coercion to 0), negative accuracy, and out-of-range coords", async () => {
    mockSupabaseRef.current = makeAttendanceDb();

    const cases = [
      { latitude: "", longitude: "106.806", gps_accuracy: "10" },
      { latitude: "-6.5971", longitude: "", gps_accuracy: "10" },
      { latitude: "-6.5971", longitude: "106.806", gps_accuracy: "" },
      { latitude: "-6.5971", longitude: "106.806", gps_accuracy: "-5" },
      { latitude: "95", longitude: "106.806", gps_accuracy: "10" },
      { latitude: "-6.5971", longitude: "200", gps_accuracy: "10" },
    ];

    for (let i = 0; i < cases.length; i++) {
      const res = await attendancePOST(
        new NextRequest("https://kopitiam.example.com/api/attendance", {
          method: "POST",
          headers: { "x-forwarded-for": `198.51.100.${70 + i}` },
          body: makeAttendanceForm(cases[i]),
        })
      );
      expect(res.status, `case ${i} (${JSON.stringify(cases[i])})`).toBe(400);
    }
  });

  it("T7: validates admin settings, shifts, employees, and attendances filters & rewrites photo_url", async () => {
    mockCookieStore.set(ADMIN_COOKIE_NAME, createAdminSessionToken());
    mockSupabaseRef.current = createMockSupabase({
      tables: {
        attendances: {
          select: () => ({
            data: [
              {
                id: ATT_ID,
                employee_id: EMP_ID,
                photo_url: "2026-12-08/emp_CLOCK_IN_123.jpg",
              },
            ],
            error: null,
          }),
        },
      },
    });

    // GET /api/admin/attendances rewrites photo_url & sets no-store
    const attOk = await adminAttendancesGET(
      new NextRequest(
        "https://kopitiam.example.com/api/admin/attendances?start=2026-12-01&end=2026-12-08"
      )
    );
    expect(attOk.status).toBe(200);
    expect(attOk.headers.get("cache-control")).toContain("no-store");
    const attBody = await attOk.json();
    expect(attBody.attendances[0].photo_url).toBe(
      `/api/admin/attendances/photo?id=${ATT_ID}`
    );

    // Invalid date / reversed range / invalid employeeId UUID -> 400
    expect(
      (
        await adminAttendancesGET(
          new NextRequest(
            "https://kopitiam.example.com/api/admin/attendances?start=2026-02-31&end=2026-12-08"
          )
        )
      ).status
    ).toBe(400);
    expect(
      (
        await adminAttendancesGET(
          new NextRequest(
            "https://kopitiam.example.com/api/admin/attendances?start=2026-12-10&end=2026-12-01"
          )
        )
      ).status
    ).toBe(400);
    expect(
      (
        await adminAttendancesGET(
          new NextRequest(
            "https://kopitiam.example.com/api/admin/attendances?start=2026-12-01&end=2026-12-08&employeeId=bad-uuid"
          )
        )
      ).status
    ).toBe(400);

    // PUT /api/admin/settings NaN max_radius_meters -> 400
    const badSettings = await adminSettingsPUT(
      new NextRequest("https://kopitiam.example.com/api/admin/settings", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          origin: "https://kopitiam.example.com",
        },
        body: JSON.stringify({
          store_name: "Kopitiam",
          latitude: -6.5971,
          longitude: 106.806,
          max_radius_meters: "not-a-number",
          max_break_minutes: 45,
          owner_wa_number: "6281234567890",
        }),
      })
    );
    expect(badSettings.status).toBe(400);

    // Cross-origin PUT /api/admin/settings -> 403
    const csrfSettings = await adminSettingsPUT(
      new NextRequest("https://kopitiam.example.com/api/admin/settings", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.attacker.example",
        },
        body: JSON.stringify({
          store_name: "Kopitiam",
          latitude: -6.5971,
          longitude: 106.806,
          max_radius_meters: 50,
          max_break_minutes: 45,
          owner_wa_number: "6281234567890",
        }),
      })
    );
    expect(csrfSettings.status).toBe(403);

    // POST /api/admin/shifts invalid time -> 400
    const badShiftPost = await adminShiftsPOST(
      new NextRequest("https://kopitiam.example.com/api/admin/shifts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://kopitiam.example.com",
        },
        body: JSON.stringify({
          name: "Shift Pagi",
          open_time: "25:99",
          on_time_deadline: "07:15",
        }),
      })
    );
    expect(badShiftPost.status).toBe(400);

    // PUT /api/admin/shifts missing name -> 400 (must not throw 500)
    const badShiftPut = await adminShiftsPUT(
      new NextRequest("https://kopitiam.example.com/api/admin/shifts", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          origin: "https://kopitiam.example.com",
        },
        body: JSON.stringify({
          id: SHIFT_ID,
          open_time: "07:00",
          on_time_deadline: "07:15",
          is_active: true,
        }),
      })
    );
    expect(badShiftPut.status).toBe(400);

    // DELETE /api/admin/shifts invalid UUID -> 400
    const badShiftDel = await adminShiftsDELETE(
      new NextRequest(
        "https://kopitiam.example.com/api/admin/shifts?id=not-a-uuid",
        {
          method: "DELETE",
          headers: { origin: "https://kopitiam.example.com" },
        }
      )
    );
    expect(badShiftDel.status).toBe(400);

    // PUT /api/admin/employees empty update fields -> 400
    const emptyEmpPut = await adminEmployeesPUT(
      new NextRequest("https://kopitiam.example.com/api/admin/employees", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          origin: "https://kopitiam.example.com",
        },
        body: JSON.stringify({ id: EMP_ID }),
      })
    );
    expect(emptyEmpPut.status).toBe(400);

    // POST /api/attendance rejects non-open requestedShiftId even if 1 other shift is open
    mockSupabaseRef.current = makeAttendanceDb();
    const badShiftAtt = await attendancePOST(
      new NextRequest("https://kopitiam.example.com/api/attendance", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.77" },
        body: makeAttendanceForm({
          shift_id: "99999999-9999-4999-8999-999999999999",
        }),
      })
    );
    expect(badShiftAtt.status).toBe(400);

    // GET /api/admin/attendances returns truncated: true when > 500 rows
    const manyRows = Array.from({ length: 501 }, (_, i) => ({
      id: `att-${i}`,
      employee_id: EMP_ID,
      photo_url: "",
    }));
    mockSupabaseRef.current = createMockSupabase({
      tables: {
        attendances: {
          select: () => ({ data: manyRows, error: null }),
        },
      },
    });
    const truncRes = await adminAttendancesGET(
      new NextRequest(
        "https://kopitiam.example.com/api/admin/attendances?start=2026-12-01&end=2026-12-30"
      )
    );
    expect(truncRes.status).toBe(200);
    const truncBody = await truncRes.json();
    expect(truncBody.truncated).toBe(true);
    expect(truncBody.attendances).toHaveLength(500);

    // GET & PATCH /api/admin/leaves
    mockSupabaseRef.current = createMockSupabase({
      tables: {
        leave_requests: {
          select: () => ({
            data: [
              {
                id: ATT_ID,
                employee_id: EMP_ID,
                type: "IZIN",
                date: "2026-12-30",
                reason: "Urusan keluarga",
                attachment_url: null,
                status: "PENDING",
                created_at: "2026-12-30T01:00:00.000Z",
                employees: { name: "Budi", role: "Barista" },
              },
            ],
            error: null,
          }),
          update: () => ({
            data: {
              id: ATT_ID,
              employee_id: EMP_ID,
              type: "IZIN",
              date: "2026-12-30",
              reason: "Urusan keluarga",
              attachment_url: null,
              status: "APPROVED",
              created_at: "2026-12-30T01:00:00.000Z",
              employees: { name: "Budi", role: "Barista" },
            },
            error: null,
          }),
        },
      },
    });
    const leavesListRes = await adminLeavesGET();
    expect(leavesListRes.status).toBe(200);
    const leavesListBody = await leavesListRes.json();
    expect(leavesListBody.leaves).toHaveLength(1);

    const leavePatchRes = await adminLeavesPATCH(
      new NextRequest("https://kopitiam.example.com/api/admin/leaves", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: "https://kopitiam.example.com",
        },
        body: JSON.stringify({ id: ATT_ID, status: "APPROVED" }),
      })
    );
    expect(leavePatchRes.status).toBe(200);
    const leavePatchBody = await leavePatchRes.json();
    expect(leavePatchBody.leave.status).toBe("APPROVED");
  });
});

describe("T8: Security headers (next.config.ts) & Supabase RLS / constraint SQL", () => {
  it("configures poweredByHeader=false and full static security headers in next.config.ts", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(typeof nextConfig.headers).toBe("function");

    const rules = await nextConfig.headers!();
    const globalRule = rules.find(
      (r) => r.source === "/(.*)" || r.source === "/:path*"
    );
    expect(globalRule).toBeDefined();

    const headerMap = new Map(
      (globalRule?.headers || []).map((h) => [h.key.toLowerCase(), h.value])
    );
    expect(headerMap.get("x-content-type-options")).toBe("nosniff");
    expect(headerMap.get("x-frame-options")).toBe("DENY");
    expect(headerMap.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    const perms = headerMap.get("permissions-policy") || "";
    expect(perms).toContain("camera=(self)");
    expect(perms).toContain("geolocation=(self)");

    const csp = headerMap.get("content-security-policy") || "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("img-src 'self' blob: data:");
    expect(csp).toContain("media-src 'self' blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");

    // /absen and /api/leave/respond should override Referrer-Policy to no-referrer
    const hasNoReferrerFor = (routePath: string) =>
      rules.some(
        (r) =>
          (r.source === routePath || r.source.includes(routePath)) &&
          r.headers.some(
            (h) =>
              h.key.toLowerCase() === "referrer-policy" &&
              h.value === "no-referrer"
          )
      );
    expect(hasNoReferrerFor("/absen")).toBe(true);
    expect(hasNoReferrerFor("/api/leave/respond")).toBe(true);
  });

  it("enables RLS, revokes anon/authenticated, adds unique attendance index, and sets private bucket in SQL", () => {
    const root = process.cwd();
    const schemaSql = fs.readFileSync(
      path.join(root, "supabase", "schema.sql"),
      "utf8"
    );
    const migrationPath = path.join(
      root,
      "supabase",
      "migrations",
      "20261208_security_hardening.sql"
    );
    expect(fs.existsSync(migrationPath)).toBe(true);
    const migrationSql = fs.readFileSync(migrationPath, "utf8");

    const tables = [
      "store_settings",
      "shifts",
      "employees",
      "attendances",
      "leave_requests",
      "rate_limits",
    ];
    for (const tbl of tables) {
      expect(schemaSql.toLowerCase()).toContain(
        `enable row level security`
      );
      expect(migrationSql.toLowerCase()).toMatch(
        new RegExp(`alter table (public\\.)?${tbl} enable row level security`)
      );
      expect(migrationSql.toLowerCase()).toMatch(
        new RegExp(`revoke all on (table )?(public\\.)?${tbl} from anon, authenticated`)
      );
    }

    expect(migrationSql.toLowerCase()).toContain("uq_attendances_emp_date_type");
    expect(migrationSql.toLowerCase()).toContain("check_rate_limit");
    expect(migrationSql.toLowerCase()).toMatch(
      /update storage\.buckets[\s\S]*public\s*=\s*false[\s\S]*where id\s*=\s*'attendance-photos'/
    );
  });
});
