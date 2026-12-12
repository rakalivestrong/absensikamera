export type WhatsAppProvider = "fonnte" | "openwa";

export interface WhatsAppConfigStatus {
  provider: WhatsAppProvider | "invalid";
  configured: boolean;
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

const OPENWA_SESSION_ID_REGEX = /^[A-Za-z0-9-]{1,64}$/;
const E164_DIGITS_REGEX = /^\d{10,15}$/;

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

export function formatOpenWaChatId(rawTarget: string): string | null {
  const trimmed = (rawTarget || "").trim();
  if (!trimmed || /[@a-zA-Z]/.test(trimmed)) {
    return null;
  }
  const digits = normalizePhoneNumber(trimmed);
  if (!E164_DIGITS_REGEX.test(digits)) {
    return null;
  }
  return `${digits}@c.us`;
}

export function getWhatsAppProvider(): WhatsAppProvider | "invalid" {
  const raw = (process.env.WA_PROVIDER || "").trim().toLowerCase();
  if (!raw || raw === "fonnte") return "fonnte";
  if (raw === "openwa") return "openwa";
  return "invalid";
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

function isDevLoopbackHttpHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1";
}

function validateGatewayUrl(
  rawUrl: string,
  options: { isOpenWaBase?: boolean } = {}
): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      return null;
    }

    if (options.isOpenWaBase && (parsed.search || parsed.hash)) {
      return null;
    }

    const isProd = process.env.NODE_ENV === "production";
    if (parsed.protocol === "https:") {
      if (isProd && isPrivateOrLoopbackHost(parsed.hostname)) {
        return null;
      }
    } else if (
      !isProd &&
      parsed.protocol === "http:" &&
      isDevLoopbackHttpHost(parsed.hostname)
    ) {
      // Permitted only for local development against localhost / 127.0.0.1
    } else {
      return null;
    }

    if (options.isOpenWaBase) {
      const cleanPath = parsed.pathname.replace(/\/+$/, "");
      return `${parsed.origin}${cleanPath}`;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

function validateExternalImageUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function redactSecretsForLog(input: string): string {
  return input
    .replace(/owa_k1_[a-zA-Z0-9_-]+/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/token=[^\s&"']+/gi, "token=[REDACTED]")
    .slice(0, 200);
}

export function getWhatsAppConfigStatus(): WhatsAppConfigStatus {
  const provider = getWhatsAppProvider();
  if (provider === "invalid") {
    return { provider: "invalid", configured: false };
  }

  if (provider === "openwa") {
    const rawBaseUrl = (
      process.env.OPENWA_BASE_URL ||
      process.env.WA_GATEWAY_URL ||
      ""
    ).trim();
    const apiKey = (
      process.env.OPENWA_API_KEY ||
      process.env.WA_GATEWAY_TOKEN ||
      ""
    ).trim();
    const sessionId = (process.env.OPENWA_SESSION_ID || "default").trim();

    const validBaseUrl = Boolean(
      validateGatewayUrl(rawBaseUrl, { isOpenWaBase: true })
    );
    const validSession = OPENWA_SESSION_ID_REGEX.test(sessionId);

    return {
      provider: "openwa",
      configured: Boolean(validBaseUrl && apiKey && validSession),
    };
  }

  const rawGatewayUrl = (
    process.env.WA_GATEWAY_URL || "https://api.fonnte.com/send"
  ).trim();
  const token = (process.env.WA_GATEWAY_TOKEN || "").trim();
  const validGatewayUrl = Boolean(validateGatewayUrl(rawGatewayUrl));

  return {
    provider: "fonnte",
    configured: Boolean(validGatewayUrl && token),
  };
}

async function sendViaFonnte({
  message,
  imageUrl,
  targetPhone,
}: SendWhatsAppParams): Promise<SendWhatsAppResult> {
  const rawGatewayUrl = (
    process.env.WA_GATEWAY_URL || "https://api.fonnte.com/send"
  ).trim();
  const gatewayUrl = validateGatewayUrl(rawGatewayUrl);
  const token = (process.env.WA_GATEWAY_TOKEN || "").trim();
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
      console.error(
        "[WA] Gateway HTTP error:",
        res.status,
        redactSecretsForLog(text)
      );
      return { ok: false, error: `HTTP ${res.status}` };
    }

    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[WA] Gagal mengirim WhatsApp:", redactSecretsForLog(msg));
    return { ok: false, error: "Gagal mengirim WhatsApp" };
  } finally {
    clearTimeout(timer);
  }
}

interface OpenWaPostOutcome {
  ok: boolean;
  status?: number;
}

async function postOpenWaJson(
  endpointUrl: string,
  apiKey: string,
  payload: Record<string, string>,
  timeoutMs: number
): Promise<OpenWaPostOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(endpointUrl, {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal,
    });

    const text = await res.text();
    if (!res.ok) {
      console.error(
        "[WA][OpenWA] Gateway HTTP error:",
        res.status,
        redactSecretsForLog(text)
      );
      return { ok: false, status: res.status };
    }

    return { ok: true, status: res.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      "[WA][OpenWA] Gagal mengirim WhatsApp:",
      redactSecretsForLog(msg)
    );
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaOpenWa({
  message,
  imageUrl,
  targetPhone,
}: SendWhatsAppParams): Promise<SendWhatsAppResult> {
  const rawBaseUrl = (
    process.env.OPENWA_BASE_URL ||
    process.env.WA_GATEWAY_URL ||
    ""
  ).trim();
  const baseUrl = validateGatewayUrl(rawBaseUrl, { isOpenWaBase: true });
  const apiKey = (
    process.env.OPENWA_API_KEY ||
    process.env.WA_GATEWAY_TOKEN ||
    ""
  ).trim();
  const sessionId = (process.env.OPENWA_SESSION_ID || "default").trim();
  const rawTarget = targetPhone || process.env.OWNER_WA_NUMBER || "";
  const chatId = formatOpenWaChatId(rawTarget);

  if (!baseUrl) {
    console.error("[WA][OpenWA] OPENWA_BASE_URL tidak valid.");
    return { ok: false, error: "OPENWA_BASE_URL tidak valid" };
  }

  if (!apiKey) {
    console.warn("[WA][OpenWA] OPENWA_API_KEY belum dikonfigurasi; skip kirim WA.");
    return { ok: false, error: "OPENWA_API_KEY belum diisi" };
  }

  if (!OPENWA_SESSION_ID_REGEX.test(sessionId)) {
    console.error("[WA][OpenWA] OPENWA_SESSION_ID tidak valid.");
    return { ok: false, error: "OPENWA_SESSION_ID tidak valid" };
  }

  if (!chatId) {
    console.warn("[WA][OpenWA] Nomor WA Owner tidak valid; skip kirim WA.");
    return { ok: false, error: "Nomor WA Owner tidak valid" };
  }

  const encodedSession = encodeURIComponent(sessionId);
  const textEndpoint = `${baseUrl}/api/sessions/${encodedSession}/messages/send-text`;
  const imageEndpoint = `${baseUrl}/api/sessions/${encodedSession}/messages/send-image`;

  if (imageUrl) {
    const safeImageUrl = validateExternalImageUrl(imageUrl);
    if (!safeImageUrl) {
      console.error("[WA][OpenWA] URL gambar tidak valid; skip kirim WA.");
      return { ok: false, error: "URL gambar tidak valid" };
    }

    const imageOutcome = await postOpenWaJson(
      imageEndpoint,
      apiKey,
      {
        chatId,
        url: safeImageUrl,
        caption: message,
      },
      9000
    );

    if (imageOutcome.ok) {
      return { ok: true };
    }

    // Do not fall back on auth / missing-session errors
    if (
      imageOutcome.status === 401 ||
      imageOutcome.status === 403 ||
      imageOutcome.status === 404
    ) {
      return { ok: false, error: `HTTP ${imageOutcome.status}` };
    }

    console.warn(
      "[WA][OpenWA] send-image gagal, mencoba fallback ke send-text."
    );
    const fallbackOutcome = await postOpenWaJson(
      textEndpoint,
      apiKey,
      {
        chatId,
        text: message,
      },
      5000
    );

    if (fallbackOutcome.ok) {
      return { ok: true };
    }

    return {
      ok: false,
      error: fallbackOutcome.status
        ? `HTTP ${fallbackOutcome.status}`
        : "Gagal mengirim WhatsApp",
    };
  }

  const textOutcome = await postOpenWaJson(
    textEndpoint,
    apiKey,
    {
      chatId,
      text: message,
    },
    12000
  );

  if (textOutcome.ok) {
    return { ok: true };
  }

  return {
    ok: false,
    error: textOutcome.status
      ? `HTTP ${textOutcome.status}`
      : "Gagal mengirim WhatsApp",
  };
}

export async function sendWhatsAppToOwner(
  params: SendWhatsAppParams
): Promise<SendWhatsAppResult> {
  const provider = getWhatsAppProvider();
  if (provider === "invalid") {
    console.error("[WA] WA_PROVIDER tidak valid.");
    return { ok: false, error: "WA_PROVIDER tidak valid" };
  }

  if (provider === "openwa") {
    return sendViaOpenWa(params);
  }

  return sendViaFonnte(params);
}
