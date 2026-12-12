import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createMockSupabase } from "../helpers/supabase-mock";

const { mockCookieStore, mockSupabaseRef, sendWaMock } = vi.hoisted(() => ({
  mockCookieStore: new Map<string, string>(),
  mockSupabaseRef: {
    current: null as ReturnType<typeof createMockSupabase> | null,
  },
  sendWaMock: vi.fn(async () => ({ ok: true }) as { ok: boolean; error?: string }),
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

vi.mock("@/lib/whatsapp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/whatsapp")>();
  return {
    ...actual,
    sendWhatsAppToOwner: sendWaMock,
  };
});

import { ADMIN_COOKIE_NAME, createAdminSessionToken } from "@/lib/admin-auth";
import { GET as adminSettingsGET } from "@/app/api/admin/settings/route";

describe("Admin Settings wa_status & POST /api/admin/settings/test-wa security", () => {
  beforeEach(() => {
    mockCookieStore.clear();
    sendWaMock.mockReset();
    sendWaMock.mockResolvedValue({ ok: true });
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("ADMIN_PASSWORD", "StrongAdminPassword!2026");
    vi.stubEnv("ADMIN_SESSION_SECRET", "a".repeat(64));
    vi.stubEnv("APP_BASE_URL", "https://kopitiam.example.com");
    vi.stubEnv("WA_PROVIDER", "openwa");
    vi.stubEnv("OPENWA_BASE_URL", "https://openwa.kopitiam.example");
    vi.stubEnv("OPENWA_API_KEY", "owa_k1_SuperSecretAdminKey");
    vi.stubEnv("OPENWA_SESSION_ID", "kopitiam-prod");

    mockSupabaseRef.current = createMockSupabase({
      tables: {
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
      },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function importTestWaRoute() {
    const routePath = "@/app/api/admin/settings/test-wa/route";
    return (await import(routePath)) as {
      POST: (req: NextRequest) => Promise<Response>;
    };
  }

  it("GET /api/admin/settings exposes only non-sensitive wa_status metadata (zero secrets)", async () => {
    mockCookieStore.set(ADMIN_COOKIE_NAME, createAdminSessionToken());

    const res = await adminSettingsGET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");

    const body = await res.json();
    expect(body.wa_status).toEqual({
      provider: "openwa",
      configured: true,
    });
    expect(Object.keys(body.wa_status).sort()).toEqual([
      "configured",
      "provider",
    ]);

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("openwa.kopitiam.example");
    expect(serialized).not.toContain("owa_k1_SuperSecretAdminKey");
    expect(serialized).not.toContain("kopitiam-prod");
  });

  it("POST /api/admin/settings/test-wa returns 401 when unauthenticated and 403 on cross-origin CSRF", async () => {
    const { POST: testWaPOST } = await importTestWaRoute();

    const unauthRes = await testWaPOST(
      new NextRequest("https://kopitiam.example.com/api/admin/settings/test-wa", {
        method: "POST",
        headers: {
          origin: "https://kopitiam.example.com",
          "x-forwarded-for": "198.51.100.200",
        },
      })
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get("cache-control")).toContain("no-store");
    expect(sendWaMock).not.toHaveBeenCalled();

    // Authenticated but cross-origin -> 403
    mockCookieStore.set(ADMIN_COOKIE_NAME, createAdminSessionToken());
    const csrfRes = await testWaPOST(
      new NextRequest("https://kopitiam.example.com/api/admin/settings/test-wa", {
        method: "POST",
        headers: {
          origin: "https://evil.attacker.example",
          "x-forwarded-for": "198.51.100.201",
        },
      })
    );
    expect(csrfRes.status).toBe(403);
    expect(sendWaMock).not.toHaveBeenCalled();
  });

  it("POST /api/admin/settings/test-wa sends test WA to DB owner_wa_number, handles failure cleanly, and returns no-store", async () => {
    const { POST: testWaPOST } = await importTestWaRoute();
    mockCookieStore.set(ADMIN_COOKIE_NAME, createAdminSessionToken());

    // Success case
    const okRes = await testWaPOST(
      new NextRequest("https://kopitiam.example.com/api/admin/settings/test-wa", {
        method: "POST",
        headers: {
          origin: "https://kopitiam.example.com",
          "x-forwarded-for": "198.51.100.202",
        },
      })
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toContain("no-store");
    const okBody = await okRes.json();
    expect(okBody.ok).toBe(true);
    expect(okBody.provider).toBe("openwa");
    expect(JSON.stringify(okBody)).not.toContain("owa_k1_SuperSecretAdminKey");
    expect(sendWaMock).toHaveBeenCalledTimes(1);
    const waCallArg = (
      sendWaMock.mock.calls[0] as unknown as [{ targetPhone?: string; message: string }]
    )[0];
    expect(waCallArg.targetPhone).toBe("6281234567890");

    // Gateway failure case
    sendWaMock.mockResolvedValueOnce({
      ok: false,
      error: "Gagal mengirim WhatsApp",
    });
    const failRes = await testWaPOST(
      new NextRequest("https://kopitiam.example.com/api/admin/settings/test-wa", {
        method: "POST",
        headers: {
          origin: "https://kopitiam.example.com",
          "x-forwarded-for": "198.51.100.203",
        },
      })
    );
    expect(failRes.status).toBeGreaterThanOrEqual(400);
    expect(failRes.headers.get("cache-control")).toContain("no-store");
    const failBody = await failRes.json();
    expect(failBody.error).toBeTruthy();
    expect(failBody.provider).toBe("openwa");
  });

  it("POST /api/admin/settings/test-wa enforces 5/15m per-IP rate limit with 429 + Retry-After", async () => {
    const { POST: testWaPOST } = await importTestWaRoute();
    mockCookieStore.set(ADMIN_COOKIE_NAME, createAdminSessionToken());

    const ip = "198.51.100.210";
    const makeReq = () =>
      new NextRequest("https://kopitiam.example.com/api/admin/settings/test-wa", {
        method: "POST",
        headers: {
          origin: "https://kopitiam.example.com",
          "x-forwarded-for": ip,
        },
      });

    for (let i = 0; i < 5; i++) {
      const res = await testWaPOST(makeReq());
      expect(res.status, `attempt ${i + 1} should succeed`).toBe(200);
    }

    const limited = await testWaPOST(makeReq());
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    expect(limited.headers.get("cache-control")).toContain("no-store");
  });
});
