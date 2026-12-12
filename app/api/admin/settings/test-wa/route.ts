import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated, verifySameOrigin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getWibParts } from "@/lib/time";
import {
  getWhatsAppConfigStatus,
  normalizePhoneNumber,
  sendWhatsAppToOwner,
} from "@/lib/whatsapp";
import { StoreSettings } from "@/lib/types";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan ditolak." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(`rl:admin-test-wa:${ip}`, 5, 900);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan tes WhatsApp. Coba lagi nanti." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      }
    );
  }

  const waStatus = getWhatsAppConfigStatus();
  if (!waStatus.configured) {
    return NextResponse.json(
      {
        ok: false,
        provider: waStatus.provider,
        error: "Gateway WhatsApp belum dikonfigurasi dengan valid di server.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: storeRow, error: storeErr } = await supabase
      .from("store_settings")
      .select("store_name, owner_wa_number")
      .limit(1)
      .maybeSingle();

    if (storeErr) throw storeErr;

    const store = storeRow as Partial<StoreSettings> | null;
    const rawTarget = (
      store?.owner_wa_number ||
      process.env.OWNER_WA_NUMBER ||
      ""
    ).trim();
    const normalizedTarget = normalizePhoneNumber(rawTarget);

    if (!normalizedTarget || !/^\d{10,15}$/.test(normalizedTarget)) {
      return NextResponse.json(
        {
          ok: false,
          provider: waStatus.provider,
          error:
            "Nomor WhatsApp Owner belum diisi atau tidak valid di Pengaturan Toko.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const wib = getWibParts();
    const storeName = (store?.store_name || "Coffeeshop").toUpperCase();
    const message = [
      `*TES KONEKSI WHATSAPP - ${storeName}*`,
      "",
      "Pesan uji coba dari panel Admin Absensi.",
      `Provider: ${waStatus.provider.toUpperCase()}`,
      `Waktu: ${wib.displayStr}`,
    ].join("\n");

    const result = await sendWhatsAppToOwner({
      message,
      targetPhone: normalizedTarget,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          provider: waStatus.provider,
          error:
            "Gagal mengirim pesan tes WhatsApp. Periksa status gateway dan sesi WhatsApp Anda.",
        },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { ok: true, provider: waStatus.provider },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[POST /api/admin/settings/test-wa]", err);
    return NextResponse.json(
      {
        ok: false,
        provider: waStatus.provider,
        error: "Terjadi kesalahan saat mengirim pesan tes WhatsApp.",
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
