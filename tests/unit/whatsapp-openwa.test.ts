import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatOpenWaChatId,
  getWhatsAppConfigStatus,
  sendWhatsAppToOwner,
} from "@/lib/whatsapp";

describe("OpenWA & Fonnte WhatsApp adapter (lib/whatsapp.ts)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("WA_PROVIDER", "");
    vi.stubEnv("WA_GATEWAY_URL", "");
    vi.stubEnv("WA_GATEWAY_TOKEN", "");
    vi.stubEnv("OWNER_WA_NUMBER", "");
    vi.stubEnv("OPENWA_BASE_URL", "");
    vi.stubEnv("OPENWA_API_KEY", "");
    vi.stubEnv("OPENWA_SESSION_ID", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("provider allowlist & Fonnte backwards compatibility", () => {
    it("defaults to fonnte when WA_PROVIDER is unset and sends form-urlencoded with Authorization header", async () => {
      vi.stubEnv("WA_GATEWAY_TOKEN", "fonnte-secret-token");
      fetchMock.mockResolvedValueOnce(new Response("ok", { status: 200 }));

      const res = await sendWhatsAppToOwner({
        message: "Halo Owner",
        imageUrl: "https://storage.example.com/photo.jpg",
        targetPhone: "0812-3456-7890",
      });

      expect(res.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.fonnte.com/send");
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("error");
      expect(init.headers).toMatchObject({
        Authorization: "fonnte-secret-token",
        "Content-Type": "application/x-www-form-urlencoded",
      });
      const params = new URLSearchParams(String(init.body));
      expect(params.get("target")).toBe("6281234567890");
      expect(params.get("message")).toBe("Halo Owner");
      expect(params.get("url")).toBe("https://storage.example.com/photo.jpg");
    });

    it("fails closed on unknown WA_PROVIDER without calling fetch", async () => {
      vi.stubEnv("WA_PROVIDER", "unknown-provider");
      vi.stubEnv("WA_GATEWAY_TOKEN", "some-token");

      const status = getWhatsAppConfigStatus();
      expect(status).toEqual({ provider: "invalid", configured: false });

      const res = await sendWhatsAppToOwner({
        message: "Test",
        targetPhone: "081234567890",
      });
      expect(res.ok).toBe(false);
      expect(res.error).toContain("WA_PROVIDER");
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("formatOpenWaChatId", () => {
    it("normalizes valid 10-15 digit numbers to <digits>@c.us", () => {
      expect(formatOpenWaChatId("0812-3456-7890")).toBe("6281234567890@c.us");
      expect(formatOpenWaChatId("+62 (812) 3456 7890")).toBe(
        "6281234567890@c.us"
      );
      expect(formatOpenWaChatId("8123456789")).toBe("628123456789@c.us");
    });

    it("rejects invalid numbers and never permits @g.us or @broadcast JIDs", () => {
      expect(formatOpenWaChatId("")).toBeNull();
      expect(formatOpenWaChatId("08123")).toBeNull();
      expect(formatOpenWaChatId("621234567890123456")).toBeNull();
      expect(formatOpenWaChatId("status@broadcast")).toBeNull();
      expect(formatOpenWaChatId("12345@g.us")).toBeNull();

      // Even if a group/broadcast string contains 10-15 digits, it must never produce @g.us or @broadcast
      const groupAttempt = formatOpenWaChatId("120363012345@g.us");
      if (groupAttempt !== null) {
        expect(groupAttempt).toMatch(/^\d{10,15}@c\.us$/);
        expect(groupAttempt).not.toContain("@g.us");
      }
      const broadcastAttempt = formatOpenWaChatId("6281234567890@broadcast");
      if (broadcastAttempt !== null) {
        expect(broadcastAttempt).toMatch(/^\d{10,15}@c\.us$/);
        expect(broadcastAttempt).not.toContain("@broadcast");
      }
    });
  });

  describe("WA_PROVIDER=openwa text, image & fallback behavior", () => {
    beforeEach(() => {
      vi.stubEnv("WA_PROVIDER", "openwa");
      vi.stubEnv("OPENWA_BASE_URL", "https://openwa.kopitiam.example///");
      vi.stubEnv("OPENWA_API_KEY", "owa_k1_test_operator_key");
      vi.stubEnv("OPENWA_SESSION_ID", "kopitiam-main");
    });

    it("sends text-only message via send-text with X-API-Key, redirect:error, and handles 201 Created", async () => {
      const res = await sendWhatsAppToOwner({
        message: "Laporan absensi masuk",
        targetPhone: "081234567890",
      });

      expect(res.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        "https://openwa.kopitiam.example/api/sessions/kopitiam-main/messages/send-text"
      );
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("error");
      expect(init.headers).toMatchObject({
        "X-API-Key": "owa_k1_test_operator_key",
        "Content-Type": "application/json",
      });
      expect(JSON.parse(String(init.body))).toEqual({
        chatId: "6281234567890@c.us",
        text: "Laporan absensi masuk",
      });
    });

    it("sends flat JSON payload to send-image when imageUrl is provided", async () => {
      const signedUrl =
        "https://proj.supabase.co/storage/v1/object/sign/attendance-photos/a.jpg?token=signedjwt";
      const res = await sendWhatsAppToOwner({
        message: "Selfie absen masuk",
        imageUrl: signedUrl,
        targetPhone: "081234567890",
      });

      expect(res.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        "https://openwa.kopitiam.example/api/sessions/kopitiam-main/messages/send-image"
      );
      expect(init.redirect).toBe("error");
      expect(JSON.parse(String(init.body))).toEqual({
        chatId: "6281234567890@c.us",
        url: signedUrl,
        caption: "Selfie absen masuk",
      });
    });

    it("falls back once from send-image to send-text on 500 or network error without leaking imageUrl", async () => {
      const signedUrl =
        "https://proj.supabase.co/storage/v1/object/sign/attendance-photos/a.jpg?token=supersecretjwt";

      // Case 1: 500 from send-image -> fallback to send-text succeeds
      fetchMock
        .mockResolvedValueOnce(new Response("Upstream error", { status: 500 }))
        .mockResolvedValueOnce(new Response('{"id":"msg1"}', { status: 201 }));

      const res500 = await sendWhatsAppToOwner({
        message: "Absen masuk Budi",
        imageUrl: signedUrl,
        targetPhone: "081234567890",
      });
      expect(res500.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [fallbackUrl, fallbackInit] = fetchMock.mock.calls[1] as [
        string,
        RequestInit,
      ];
      expect(fallbackUrl).toContain("/messages/send-text");
      const fallbackBody = JSON.parse(String(fallbackInit.body));
      expect(fallbackBody).toEqual({
        chatId: "6281234567890@c.us",
        text: "Absen masuk Budi",
      });
      expect(String(fallbackInit.body)).not.toContain("supersecretjwt");
      expect(String(fallbackInit.body)).not.toContain(signedUrl);

      // Case 2: Network failure on send-image -> fallback to send-text succeeds
      fetchMock.mockReset();
      fetchMock
        .mockRejectedValueOnce(new Error("socket hang up"))
        .mockResolvedValueOnce(new Response('{"id":"msg2"}', { status: 201 }));

      const resNet = await sendWhatsAppToOwner({
        message: "Absen masuk Ani",
        imageUrl: signedUrl,
        targetPhone: "081234567890",
      });
      expect(resNet.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1][0])).toContain("/messages/send-text");
      expect(String(fetchMock.mock.calls[1][1].body)).not.toContain(signedUrl);
    });

    it("does NOT fall back to send-text when send-image returns 401, 403, or 404", async () => {
      const signedUrl =
        "https://proj.supabase.co/storage/v1/object/sign/attendance-photos/a.jpg?token=abc";

      for (const status of [401, 403, 404]) {
        fetchMock.mockReset();
        fetchMock.mockResolvedValueOnce(
          new Response("auth/session error", { status })
        );

        const res = await sendWhatsAppToOwner({
          message: "Test",
          imageUrl: signedUrl,
          targetPhone: "081234567890",
        });
        expect(res.ok, `status ${status} should fail`).toBe(false);
        expect(
          fetchMock,
          `status ${status} must not retry via send-text`
        ).toHaveBeenCalledTimes(1);
      }
    });
  });

  describe("OpenWA security controls & secret redaction", () => {
    beforeEach(() => {
      vi.stubEnv("WA_PROVIDER", "openwa");
      vi.stubEnv("OPENWA_BASE_URL", "https://openwa.kopitiam.example");
      vi.stubEnv("OPENWA_API_KEY", "owa_k1_SuperSecretKey987654");
      vi.stubEnv("OPENWA_SESSION_ID", "default");
    });

    it("rejects OPENWA_SESSION_ID path-injection payloads and >64 char IDs", async () => {
      const badIds = [
        "../admin",
        "a/b",
        "default?foo=bar",
        "default#frag",
        "my session",
        "a".repeat(65),
      ];

      for (const badId of badIds) {
        vi.stubEnv("OPENWA_SESSION_ID", badId);
        expect(getWhatsAppConfigStatus()).toEqual({
          provider: "openwa",
          configured: false,
        });
        const res = await sendWhatsAppToOwner({
          message: "Test",
          targetPhone: "081234567890",
        });
        expect(res.ok, `sessionId "${badId}" must be rejected`).toBe(false);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects credentials, query strings, and fragments in OPENWA_BASE_URL", async () => {
      const badUrls = [
        "https://user:pass@openwa.kopitiam.example",
        "https://openwa.kopitiam.example?debug=1",
        "https://openwa.kopitiam.example#section",
      ];

      for (const badUrl of badUrls) {
        vi.stubEnv("OPENWA_BASE_URL", badUrl);
        expect(getWhatsAppConfigStatus().configured).toBe(false);
        const res = await sendWhatsAppToOwner({
          message: "Test",
          targetPhone: "081234567890",
        });
        expect(res.ok, `baseUrl "${badUrl}" must be rejected`).toBe(false);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("blocks HTTP and private/loopback/CGNAT/IPv6 OpenWA URLs in production, allowing http://localhost only in non-prod", async () => {
      vi.stubEnv("NODE_ENV", "production");
      const prodBlocked = [
        "http://openwa.kopitiam.example",
        "http://localhost:2785",
        "http://127.0.0.1:2785",
        "https://localhost:2785",
        "https://127.0.0.1:2785",
        "https://10.0.0.5:2785",
        "https://100.64.0.1:2785",
        "https://[::1]:2785",
        "https://[::ffff:127.0.0.1]:2785",
      ];

      for (const url of prodBlocked) {
        vi.stubEnv("OPENWA_BASE_URL", url);
        const res = await sendWhatsAppToOwner({
          message: "Test",
          targetPhone: "081234567890",
        });
        expect(res.ok, `prod URL "${url}" must be blocked`).toBe(false);
      }
      expect(fetchMock).not.toHaveBeenCalled();

      // In non-production, http://localhost and http://127.0.0.1 are permitted,
      // while non-loopback http:// remains blocked.
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("OPENWA_BASE_URL", "http://openwa.kopitiam.example");
      const nonLoopbackHttp = await sendWhatsAppToOwner({
        message: "Test",
        targetPhone: "081234567890",
      });
      expect(nonLoopbackHttp.ok).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();

      vi.stubEnv("OPENWA_BASE_URL", "http://localhost:2785");
      const devLocalhost = await sendWhatsAppToOwner({
        message: "Dev local test",
        targetPhone: "081234567890",
      });
      expect(devLocalhost.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("rejects non-HTTPS or private imageUrl for OpenWA send-image", async () => {
      const badImageUrls = [
        "http://cdn.example.com/photo.jpg",
        "https://127.0.0.1/photo.jpg",
        "https://10.0.0.2/photo.jpg",
        "https://169.254.169.254/latest/meta-data",
        "https://[::ffff:127.0.0.1]/photo.jpg",
      ];

      for (const badImg of badImageUrls) {
        fetchMock.mockClear();
        await sendWhatsAppToOwner({
          message: "Selfie",
          imageUrl: badImg,
          targetPhone: "081234567890",
        });
        // Must never transmit an unsafe imageUrl to send-image (or any endpoint)
        for (const call of fetchMock.mock.calls) {
          const [calledUrl, init] = call as [string, RequestInit];
          expect(calledUrl).not.toContain("/messages/send-image");
          expect(String(init.body || "")).not.toContain(badImg);
        }
      }
    });

    it("scrubs owa_k1_*, token=*, and Bearer secrets from error logs and never leaks secrets in getWhatsAppConfigStatus", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      fetchMock.mockResolvedValueOnce(
        new Response(
          "Unauthorized for key owa_k1_SuperSecretKey987654 with token=jwtSecretValue123 and Bearer secretBearer999 " +
            "x".repeat(300),
          { status: 401 }
        )
      );

      const res = await sendWhatsAppToOwner({
        message: "Test redaction",
        targetPhone: "081234567890",
      });
      expect(res.ok).toBe(false);

      const allLogged = [
        ...errorSpy.mock.calls.flat(),
        ...warnSpy.mock.calls.flat(),
        res.error || "",
      ].join(" ");

      expect(allLogged).not.toContain("owa_k1_SuperSecretKey987654");
      expect(allLogged).not.toContain("jwtSecretValue123");
      expect(allLogged).not.toContain("secretBearer999");

      const status = getWhatsAppConfigStatus();
      expect(status).toEqual({ provider: "openwa", configured: true });
      expect(Object.keys(status).sort()).toEqual(["configured", "provider"]);
      const serialized = JSON.stringify(status);
      expect(serialized).not.toContain("openwa.kopitiam.example");
      expect(serialized).not.toContain("owa_k1_");
      expect(serialized).not.toContain("default");
    });
  });
});
