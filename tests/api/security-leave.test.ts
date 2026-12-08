import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createMockSupabase } from "../helpers/supabase-mock";

const { mockSupabaseRef, sendWaMock } = vi.hoisted(() => ({
  mockSupabaseRef: { current: null as ReturnType<typeof createMockSupabase> | null },
  sendWaMock: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdmin: vi.fn(() => {
    if (!mockSupabaseRef.current) {
      mockSupabaseRef.current = createMockSupabase();
    }
    return mockSupabaseRef.current.client;
  }),
}));

vi.mock("@/lib/whatsapp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/whatsapp")>();
  return {
    ...actual,
    sendWhatsAppToOwner: sendWaMock,
  };
});

import { GET as serverStatusGET } from "@/app/api/server-status/route";
import { POST as leavePOST } from "@/app/api/leave/route";
import * as leaveRespondRoute from "@/app/api/leave/respond/route";

const EMP_TOKEN = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const LEAVE_APPROVAL_TOKEN = "f0e1d2c3b4a5968778695a4b3c2d1e0f11223344";

describe("T1 & T5: Leave token stripping, server-status contract & trusted origin", () => {
  beforeEach(() => {
    sendWaMock.mockClear();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("APP_BASE_URL", "https://kopitiam.example.com");
    vi.stubEnv("ADMIN_SESSION_SECRET", "s".repeat(64));
    vi.stubEnv("ADMIN_PASSWORD", "StrongAdminPassword!2026");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("T1: GET /api/server-status strips approval_token, registered_device_id, and photo_url, and accepts X-Employee-Token + X-Device-Id", async () => {
    const db = createMockSupabase({
      tables: {
        employees: {
          select: () => ({
            data: {
              id: "11111111-1111-4111-8111-111111111111",
              name: "Budi",
              role: "Barista",
              registered_device_id: "device-registered-123",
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
                id: "33333333-3333-4333-8333-333333333333",
                name: "Shift Pagi",
                open_time: "07:00:00",
                on_time_deadline: "07:15:00",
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
                id: "44444444-4444-4444-8444-444444444444",
                employee_id: "11111111-1111-4111-8111-111111111111",
                shift_id: "33333333-3333-4333-8333-333333333333",
                attendance_type: "CLOCK_IN",
                attendance_date: "2026-12-08",
                server_timestamp: "2026-12-08T00:05:00.000Z",
                status: "TEPAT_WAKTU",
                late_minutes: 0,
                latitude: -6.5971,
                longitude: 106.806,
                distance_meters: 3,
                gps_accuracy: 10,
                photo_url: "2026-12-08/secret-path.jpg",
                device_id: "device-registered-123",
                is_different_device: false,
                closing_checklist: null,
              },
            ],
            error: null,
          }),
        },
        leave_requests: {
          select: (call) => {
            // Assert route explicitly selects safe columns (not '*')
            const selectArg = String(
              call.filters.find((f) => f.method === "select")?.args[0] || ""
            );
            expect(selectArg).not.toBe("*");
            expect(selectArg).not.toContain("approval_token");
            return {
              data: [
                {
                  id: "55555555-5555-4555-8555-555555555555",
                  employee_id: "11111111-1111-4111-8111-111111111111",
                  type: "IZIN",
                  date: "2026-12-10",
                  reason: "Urusan keluarga",
                  attachment_url: null,
                  status: "PENDING",
                  created_at: "2026-12-08T01:00:00.000Z",
                },
              ],
              error: null,
            };
          },
        },
      },
    });
    mockSupabaseRef.current = db;

    const req = new NextRequest("https://kopitiam.example.com/api/server-status", {
      headers: {
        "x-employee-token": EMP_TOKEN,
        "x-device-id": "device-other-999",
        "x-forwarded-for": "198.51.100.40",
      },
    });

    const res = await serverStatusGET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    const serialized = JSON.stringify(body);

    expect(serialized).not.toContain("approval_token");
    expect(serialized).not.toContain("device-registered-123");
    expect(serialized).not.toContain("secret-path.jpg");
    expect(body.employee.has_registered_device).toBe(true);
    expect(body.employee.is_different_device).toBe(true);
    expect(body.employee.registered_device_id).toBeUndefined();
    expect(body.todayAttendances[0].photo_url).toBe("");
    expect(body.store.owner_wa_number).toBe("");
  });

  it("T1 & T5: POST /api/leave omits approval_token, uses APP_BASE_URL (ignores spoofed Host), and validates real calendar dates", async () => {
    const db = createMockSupabase({
      tables: {
        employees: {
          select: () => ({
            data: {
              id: "11111111-1111-4111-8111-111111111111",
              name: "Budi",
              role: "Barista",
              is_active: true,
            },
            error: null,
          }),
        },
        store_settings: {
          select: () => ({
            data: { store_name: "Kopitiam", owner_wa_number: "6281234567890" },
            error: null,
          }),
        },
        leave_requests: {
          insert: (call) => {
            const selectArg = String(
              call.filters.find((f) => f.method === "select")?.args[0] || ""
            );
            expect(selectArg).not.toBe("*");
            expect(selectArg).not.toContain("approval_token");
            return {
              data: {
                id: "55555555-5555-4555-8555-555555555555",
                employee_id: "11111111-1111-4111-8111-111111111111",
                type: "IZIN",
                date: "2026-12-20",
                reason: "Acara keluarga penting",
                attachment_url: null,
                status: "PENDING",
                created_at: "2026-12-08T01:00:00.000Z",
              },
              error: null,
            };
          },
        },
      },
    });
    mockSupabaseRef.current = db;

    // Invalid calendar date (Feb 31) must return 400
    const badDateReq = new NextRequest("https://kopitiam.example.com/api/leave", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.41",
      },
      body: JSON.stringify({
        token: EMP_TOKEN,
        type: "IZIN",
        date: "2026-02-31",
        reason: "Tanggal tidak nyata",
      }),
    });
    expect((await leavePOST(badDateReq)).status).toBe(400);

    // Oversized reason (>500 chars) must return 400
    const longReasonReq = new NextRequest("https://kopitiam.example.com/api/leave", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.42",
      },
      body: JSON.stringify({
        token: EMP_TOKEN,
        type: "IZIN",
        date: "2026-12-20",
        reason: "x".repeat(501),
      }),
    });
    expect((await leavePOST(longReasonReq)).status).toBe(400);

    // Valid leave request with spoofed Host / X-Forwarded-Host
    const req = new NextRequest("https://evil.attacker.example/api/leave", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "evil.attacker.example",
        "x-forwarded-host": "evil.attacker.example",
        "x-forwarded-for": "198.51.100.43",
      },
      body: JSON.stringify({
        token: EMP_TOKEN,
        type: "IZIN",
        date: "2026-12-20",
        reason: "Acara keluarga penting",
      }),
    });

    const res = await leavePOST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(JSON.stringify(body)).not.toContain("approval_token");
    expect(body.leave.approval_token).toBeUndefined();

    // WA link must use trusted APP_BASE_URL, never evil.attacker.example
    expect(sendWaMock).toHaveBeenCalledTimes(1);
    const waPayload = (sendWaMock.mock.calls[0] as unknown as [{ message: string }])[0];
    expect(waPayload.message).toContain(
      "https://kopitiam.example.com/api/leave/respond?token="
    );
    expect(waPayload.message).not.toContain("evil.attacker.example");
  });
});

describe("T4: Safe GET confirmation vs atomic POST mutation on /api/leave/respond", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("APP_BASE_URL", "https://kopitiam.example.com");
    vi.stubEnv("ADMIN_SESSION_SECRET", "s".repeat(64));
    vi.stubEnv("ADMIN_PASSWORD", "StrongAdminPassword!2026");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("GET renders confirmation form with security headers and NEVER mutates DB", async () => {
    const db = createMockSupabase({
      tables: {
        leave_requests: {
          select: () => ({
            data: {
              id: "55555555-5555-4555-8555-555555555555",
              type: "IZIN",
              date: "2026-12-20",
              reason: "Acara keluarga",
              status: "PENDING",
              approval_token: LEAVE_APPROVAL_TOKEN,
              employees: { name: "Budi", role: "Barista" },
            },
            error: null,
          }),
        },
      },
    });
    mockSupabaseRef.current = db;

    const req = new NextRequest(
      `https://kopitiam.example.com/api/leave/respond?token=${LEAVE_APPROVAL_TOKEN}&action=APPROVED`
    );
    const res = await leaveRespondRoute.GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");

    const html = await res.text();
    expect(html.toLowerCase()).toContain('method="post"');
    expect(html).toContain('name="csrf"');
    expect(html).toContain('name="token"');
    expect(html).toContain('name="action"');

    // Critical invariant: GET must NEVER call .update()
    const updateCalls = db.calls.filter((c) => c.op === "update");
    expect(updateCalls).toHaveLength(0);
  });

  it("POST verifies CSRF + Same-Origin and executes atomic PENDING-guarded update", async () => {
    const postHandler = (
      leaveRespondRoute as unknown as {
        POST?: (req: NextRequest) => Promise<Response>;
      }
    ).POST;
    expect(postHandler).toBeTypeOf("function");

    const db = createMockSupabase({
      tables: {
        leave_requests: {
          select: () => ({
            data: {
              id: "55555555-5555-4555-8555-555555555555",
              type: "IZIN",
              date: "2026-12-20",
              reason: "Acara keluarga",
              status: "PENDING",
              approval_token: LEAVE_APPROVAL_TOKEN,
              employees: { name: "Budi", role: "Barista" },
            },
            error: null,
          }),
          update: () => ({
            data: { id: "55555555-5555-4555-8555-555555555555" },
            error: null,
          }),
        },
      },
    });
    mockSupabaseRef.current = db;

    // Step 1: GET to obtain the signed CSRF token
    const getRes = await leaveRespondRoute.GET(
      new NextRequest(
        `https://kopitiam.example.com/api/leave/respond?token=${LEAVE_APPROVAL_TOKEN}&action=APPROVED`
      )
    );
    const html = await getRes.text();
    const csrfMatch = html.match(/name="csrf"[^>]*value="([^"]+)"/i);
    expect(csrfMatch?.[1]).toBeTruthy();
    const csrfToken = csrfMatch![1];

    // Step 2: Bad CSRF must be rejected without mutating DB
    const badForm = new FormData();
    badForm.set("token", LEAVE_APPROVAL_TOKEN);
    badForm.set("action", "APPROVED");
    badForm.set("csrf", "invalid.csrf.value");
    const badRes = await postHandler!(
      new NextRequest("https://kopitiam.example.com/api/leave/respond", {
        method: "POST",
        headers: {
          origin: "https://kopitiam.example.com",
          "x-forwarded-for": "198.51.100.50",
        },
        body: badForm,
      })
    );
    expect(badRes.status).toBeGreaterThanOrEqual(400);
    expect(db.calls.filter((c) => c.op === "update")).toHaveLength(0);

    // Step 3: Valid POST performs atomic conditional update with .eq("status", "PENDING")
    const goodForm = new FormData();
    goodForm.set("token", LEAVE_APPROVAL_TOKEN);
    goodForm.set("action", "APPROVED");
    goodForm.set("csrf", csrfToken);
    const okRes = await postHandler!(
      new NextRequest("https://kopitiam.example.com/api/leave/respond", {
        method: "POST",
        headers: {
          origin: "https://kopitiam.example.com",
          "x-forwarded-for": "198.51.100.51",
        },
        body: goodForm,
      })
    );
    expect(okRes.status).toBe(200);
    const updateCall = db.calls.find((c) => c.op === "update");
    expect(updateCall).toBeDefined();
    expect(updateCall?.payload).toEqual({ status: "APPROVED" });
    const hasPendingGuard = updateCall?.filters.some(
      (f) => f.method === "eq" && f.args[0] === "status" && f.args[1] === "PENDING"
    );
    expect(hasPendingGuard).toBe(true);
  });
});
