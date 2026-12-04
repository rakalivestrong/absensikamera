import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { normalizePhoneNumber } from "@/lib/whatsapp";

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("store_settings")
      .select("*")
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return NextResponse.json({ settings: data });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal memuat pengaturan.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      id?: string;
      store_name: string;
      latitude: number;
      longitude: number;
      max_radius_meters: number;
      owner_wa_number: string;
      max_break_minutes: number;
    };

    const storeName = (body.store_name || "").trim();
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const maxRadius = Math.max(10, Math.round(Number(body.max_radius_meters)));
    const maxBreak = Math.max(5, Math.round(Number(body.max_break_minutes)));
    const ownerWa = normalizePhoneNumber(body.owner_wa_number || "");

    if (!storeName || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return NextResponse.json(
        { error: "Nama toko dan koordinat GPS wajib valid." },
        { status: 400 }
      );
    }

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

    if (body.id) {
      const { data, error } = await supabase
        .from("store_settings")
        .update(payload)
        .eq("id", body.id)
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json({ settings: data });
    }

    const { data, error } = await supabase
      .from("store_settings")
      .insert(payload)
      .select("*")
      .single();
    if (error) throw error;
    return NextResponse.json({ settings: data });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal menyimpan pengaturan.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
