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

export async function sendWhatsAppToOwner({
  message,
  imageUrl,
  targetPhone,
}: SendWhatsAppParams): Promise<SendWhatsAppResult> {
  const gatewayUrl = process.env.WA_GATEWAY_URL || "https://api.fonnte.com/send";
  const token = process.env.WA_GATEWAY_TOKEN;
  const rawTarget = targetPhone || process.env.OWNER_WA_NUMBER || "";
  const target = normalizePhoneNumber(rawTarget);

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
      signal: controller.signal,
    });

    const text = await res.text();
    if (!res.ok) {
      console.error("[WA] Gateway HTTP error:", res.status, text);
      return { ok: false, error: `HTTP ${res.status}: ${text}` };
    }

    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[WA] Gagal mengirim WhatsApp:", msg);
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}
