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

vi.mock("@/lib/whatsapp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/whatsapp")>();
  return {
    ...actual,
    sendWhatsAppToOwner: vi.fn(async () => ({ ok: true })),
  };
});

import {
  ADMIN_COOKIE_NAME,
  createAdminSessionToken,
  verifyAdminSessionToken,
} from "@/lib/admin-auth";
import {
  DELETE as adminLogoutDELETE,
  GET as adminLoginGET,
  POST as adminLoginPOST,
} from "@/app/api/admin/login/route";
import { GET as cronGET } from "@/app/api/cron/daily-check/route";

const originalEnv = { ...process.env };

function setEnv(overrides: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
}

describe("T2: Admin Auth fail-closed secrets, rate limiting & secure logout", () => {
  beforeEach(() => {
    mockCookieStore.clear();
    mockSupabaseRef.current = createMockSupabase();
    setEnv({
      NODE_ENV: "test",
      ADMIN_PASSWORD: "SuperStrongPassword!2026",
      ADMIN_SESSION_SECRET: "a".repeat(64),
      CRON_SECRET: "b".repeat(64),
      APP_BASE_URL: "https://kopitiam.example.com",
    });
  });

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
  });

  it("fails closed when ADMIN_PASSWORD or signing secret is unset (no admin1234/default-salt fallback)", () => {
    setEnv({ ADMIN_PASSWORD: undefined });
    expect(() => createAdminSessionToken()).toThrow();
    expect(verifyAdminSessionToken("9999999999999.deadbeef")).toBe(false);

    setEnv({
      ADMIN_PASSWORD: "SuperStrongPassword!2026",
      ADMIN_SESSION_SECRET: undefined,
      CRON_SECRET: undefined,
    });
    expect(() => createAdminSessionToken()).toThrow();
    expect(verifyAdminSessionToken("9999999999999.deadbeef")).toBe(false);
  });

  it("rejects default password 'admin1234' in production", async () => {
    setEnv({ NODE_ENV: "production", ADMIN_PASSWORD: "admin1234" });

    const req = new NextRequest("https://kopitiam.example.com/api/admin/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.10",
        origin: "https://kopitiam.example.com",
      },
      body: JSON.stringify({ password: "admin1234" }),
    });

    const res = await adminLoginPOST(req);
    expect([401, 503]).toContain(res.status);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("round-trips signed admin session token and rejects tampered/expired tokens", () => {
    const token = createAdminSessionToken();
    expect(verifyAdminSessionToken(token)).toBe(true);

    const [payload, sig] = token.split(".");
    const tamperedSig = (sig[0] === "a" ? "b" : "a") + sig.slice(1);
    expect(verifyAdminSessionToken(`${payload}.${tamperedSig}`)).toBe(false);
    expect(verifyAdminSessionToken(`1000.${sig}`)).toBe(false);
    expect(verifyAdminSessionToken("not-a-token")).toBe(false);
    expect(verifyAdminSessionToken(undefined)).toBe(false);
  });

  it("returns 503 on POST /api/admin/login when ADMIN_PASSWORD is missing", async () => {
    setEnv({ ADMIN_PASSWORD: "" });

    const req = new NextRequest("https://kopitiam.example.com/api/admin/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.11",
        origin: "https://kopitiam.example.com",
      },
      body: JSON.stringify({ password: "admin1234" }),
    });

    const res = await adminLoginPOST(req);
    expect(res.status).toBe(503);
  });

  it("returns 401 on wrong password and 429 + Retry-After after 5 attempts from same IP", async () => {
    const ip = "198.51.100.25";
    const makeReq = () =>
      new NextRequest("https://kopitiam.example.com/api/admin/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": ip,
          origin: "https://kopitiam.example.com",
        },
        body: JSON.stringify({ password: "wrong-password" }),
      });

    for (let i = 0; i < 5; i++) {
      const res = await adminLoginPOST(makeReq());
      expect(res.status).toBe(401);
    }

    const throttled = await adminLoginPOST(makeReq());
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("retry-after")).toBeTruthy();
  });

  it("issues HttpOnly SameSite=Lax cookie on valid login and Cache-Control: no-store on GET", async () => {
    const loginReq = new NextRequest(
      "https://kopitiam.example.com/api/admin/login",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.30",
          origin: "https://kopitiam.example.com",
        },
        body: JSON.stringify({ password: "SuperStrongPassword!2026" }),
      }
    );

    const loginRes = await adminLoginPOST(loginReq);
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.headers.get("set-cookie") || "";
    expect(setCookie).toContain(`${ADMIN_COOKIE_NAME}=`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");

    const getRes = await adminLoginGET();
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toContain("no-store");
  });

  it("sets Secure flag on DELETE /api/admin/login cookie in production and blocks cross-origin CSRF", async () => {
    setEnv({ NODE_ENV: "production" });

    const crossOriginReq = new NextRequest(
      "https://kopitiam.example.com/api/admin/login",
      {
        method: "DELETE",
        headers: { origin: "https://evil.attacker.example" },
      }
    );
    const blockedRes = await adminLogoutDELETE(crossOriginReq);
    expect(blockedRes.status).toBe(403);

    const validReq = new NextRequest(
      "https://kopitiam.example.com/api/admin/login",
      {
        method: "DELETE",
        headers: { origin: "https://kopitiam.example.com" },
      }
    );
    const res = await adminLogoutDELETE(validReq);
    expect(res.status).toBe(200);
    const setCookie = (res.headers.get("set-cookie") || "").toLowerCase();
    expect(setCookie).toContain("max-age=0");
    expect(setCookie).toContain("secure");
  });
});

describe("T3: Cron header-only auth (rejects ?secret= query param)", () => {
  beforeEach(() => {
    mockSupabaseRef.current = createMockSupabase({
      tables: {
        store_settings: {
          select: () => ({
            data: {
              id: "store-1",
              store_name: "Kopitiam",
              owner_wa_number: "6281234567890",
            },
            error: null,
          }),
        },
        attendances: {
          select: () => ({ data: [], error: null }),
        },
      },
    });
    setEnv({
      NODE_ENV: "test",
      CRON_SECRET: "super-cron-secret-value-123456",
    });
  });

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
  });

  it("rejects query-string ?secret=<valid> with 401", async () => {
    const req = new NextRequest(
      "https://kopitiam.example.com/api/cron/daily-check?mode=daily-digest&secret=super-cron-secret-value-123456"
    );
    const res = await cronGET(req);
    expect(res.status).toBe(401);
  });

  it("rejects wrong Bearer token and unset CRON_SECRET with 401", async () => {
    const wrongReq = new NextRequest(
      "https://kopitiam.example.com/api/cron/daily-check?mode=daily-digest",
      { headers: { authorization: "Bearer wrong-secret" } }
    );
    expect((await cronGET(wrongReq)).status).toBe(401);

    setEnv({ CRON_SECRET: undefined });
    const unsetReq = new NextRequest(
      "https://kopitiam.example.com/api/cron/daily-check?mode=daily-digest",
      { headers: { authorization: "Bearer super-cron-secret-value-123456" } }
    );
    expect((await cronGET(unsetReq)).status).toBe(401);
  });

  it("accepts valid Authorization: Bearer <CRON_SECRET>", async () => {
    const req = new NextRequest(
      "https://kopitiam.example.com/api/cron/daily-check?mode=daily-digest",
      { headers: { authorization: "Bearer super-cron-secret-value-123456" } }
    );
    const res = await cronGET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });
});
