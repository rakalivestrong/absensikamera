export function normalizePhoneNumber(phone: string): string {
  const cleaned = phone.replace(/[\s\-()+]/g, "").replace(/[^0-9]/g, "");
  if (!cleaned) return "";
  if (cleaned.startsWith("08")) {
    return `62${cleaned.slice(1)}`;
  }
  if (cleaned.startsWith("8")) {
    return `62${cleaned}`;
  }
  return cleaned;
}

export interface SendWhatsAppParams {
  message: string;
  imageUrl?: string;
  targetPhone?: string | null;
}

export interface SendWhatsAppResult {
  ok: boolean;
  error?: string;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }

  // IPv4 private / loopback / link-local / CGNAT ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }

  // IPv6 unspecified / loopback / IPv4-mapped / unique-local / link-local
  if (lower.includes(":")) {
    if (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("::ffff:") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80")
    ) {
      return true;
    }
  }

  return false;
}

function validateGatewayUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") {
      return null;
    }
    if (
      process.env.NODE_ENV === "production" &&
      isPrivateOrLoopbackHost(parsed.hostname)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function sendWhatsAppToOwner({
  message,
  imageUrl,
  targetPhone,
}: SendWhatsAppParams): Promise<SendWhatsAppResult> {
  const rawGatewayUrl =
    (process.env.WA_GATEWAY_URL || "https://api.fonnte.com/send").trim();
  const gatewayUrl = validateGatewayUrl(rawGatewayUrl);
  const token = process.env.WA_GATEWAY_TOKEN;
  const rawTarget = targetPhone || process.env.OWNER_WA_NUMBER || "";
  const target = normalizePhoneNumber(rawTarget);

  if (!gatewayUrl) {
    console.error("[WA] WA_GATEWAY_URL tidak valid atau tidak menggunakan HTTPS.");
    return { ok: false, error: "WA_GATEWAY_URL tidak valid" };
  }

  if (!token) {
    console.warn("[WA] WA_GATEWAY_TOKEN belum dikonfigurasi; skip kirim WA.");
    return { ok: false, error: "WA_GATEWAY_TOKEN belum diisi" };
  }

  if (!target) {
    console.warn("[WA] Nomor WA Owner kosong; skip kirim WA.");
    return { ok: false, error: "Nomor WA Owner belum diisi" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const body = new URLSearchParams();
    body.set("target", target);
    body.set("message", message);
    if (imageUrl) {
      body.set("url", imageUrl);
    }

    const res = await fetch(gatewayUrl, {
      method: "POST",
      headers: {
        Authorization: token,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      redirect: "error",
      signal: controller.signal,
    });

    const text = await res.text();
    if (!res.ok) {
      const truncated = text.slice(0, 200);
      console.error("[WA] Gateway HTTP error:", res.status, truncated);
      return { ok: false, error: `HTTP ${res.status}` };
    }

    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[WA] Gagal mengirim WhatsApp:", msg.slice(0, 200));
    return { ok: false, error: "Gagal mengirim WhatsApp" };
  } finally {
    clearTimeout(timer);
  }
}
