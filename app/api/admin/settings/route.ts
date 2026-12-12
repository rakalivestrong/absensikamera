import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated, verifySameOrigin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  getWhatsAppConfigStatus,
  normalizePhoneNumber,
} from "@/lib/whatsapp";
import {
  isValidLat,
  isValidLng,
  isValidStringLength,
  isValidUuid,
  parseFiniteNumber,
} from "@/lib/validation";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("store_settings")
      .select("*")
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return NextResponse.json(
      { settings: data, wa_status: getWhatsAppConfigStatus() },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/admin/settings]", err);
    return NextResponse.json(
      { error: "Gagal memuat pengaturan." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function PUT(request: NextRequest) {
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

  try {
    let body: {
      id?: unknown;
      store_name?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      max_radius_meters?: unknown;
      owner_wa_number?: unknown;
      max_break_minutes?: unknown;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { error: "Format permintaan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (id && !isValidUuid(id)) {
      return NextResponse.json(
        { error: "ID pengaturan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const storeName =
      typeof body.store_name === "string" ? body.store_name.trim() : "";
    const latitude = parseFiniteNumber(body.latitude);
    const longitude = parseFiniteNumber(body.longitude);
    const rawRadius = parseFiniteNumber(body.max_radius_meters);
    const rawBreak = parseFiniteNumber(body.max_break_minutes);
    const rawOwnerWa =
      typeof body.owner_wa_number === "string" ? body.owner_wa_number : "";
    const ownerWa = normalizePhoneNumber(rawOwnerWa);

    if (
      !isValidStringLength(storeName, 1, 100) ||
      latitude === null ||
      longitude === null ||
      !isValidLat(latitude) ||
      !isValidLng(longitude)
    ) {
      return NextResponse.json(
        { error: "Nama toko (1–100 karakter) dan koordinat GPS wajib valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (rawRadius === null || rawRadius < 10 || rawRadius > 5000) {
      return NextResponse.json(
        { error: "Radius maksimal harus antara 10 hingga 5000 meter." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (rawBreak === null || rawBreak < 5 || rawBreak > 240) {
      return NextResponse.json(
        { error: "Batas istirahat harus antara 5 hingga 240 menit." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (ownerWa && !/^\d{10,15}$/.test(ownerWa)) {
      return NextResponse.json(
        { error: "Nomor WhatsApp Owner harus terdiri dari 10–15 digit angka." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const maxRadius = Math.round(rawRadius);
    const maxBreak = Math.round(rawBreak);

    const supabase = getSupabaseAdmin();
    const payload = {
      store_name: storeName,
      latitude,
      longitude,
      max_radius_meters: maxRadius,
      owner_wa_number: ownerWa,
      max_break_minutes: maxBreak,
      updated_at: new Date().toISOString(),
    };

    if (id) {
      const { data, error } = await supabase
        .from("store_settings")
        .update(payload)
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json(
        { settings: data, wa_status: getWhatsAppConfigStatus() },
        { headers: NO_STORE_HEADERS }
      );
    }

    const { data, error } = await supabase
      .from("store_settings")
      .insert(payload)
      .select("*")
      .single();
    if (error) throw error;
    return NextResponse.json(
      { settings: data, wa_status: getWhatsAppConfigStatus() },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[PUT /api/admin/settings]", err);
    return NextResponse.json(
      { error: "Gagal menyimpan pengaturan." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
