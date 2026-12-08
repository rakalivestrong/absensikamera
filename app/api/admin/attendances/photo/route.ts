import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ATTENDANCE_PHOTO_BUCKET,
  extractStoragePath,
  validateImageMagicBytes,
} from "@/lib/storage";
import { isValidUuid } from "@/lib/validation";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const id = request.nextUrl.searchParams.get("id")?.trim() || "";
  if (!isValidUuid(id)) {
    return NextResponse.json(
      { error: "ID absensi tidak valid." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: row, error: fetchErr } = await supabase
      .from("attendances")
      .select("id, photo_url")
      .eq("id", id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!row || !row.photo_url) {
      return NextResponse.json(
        { error: "Foto absensi tidak ditemukan." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const storagePath = extractStoragePath(String(row.photo_url));
    if (!storagePath) {
      return NextResponse.json(
        { error: "Path foto tidak valid." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const { data: fileBlob, error: downloadErr } = await supabase.storage
      .from(ATTENDANCE_PHOTO_BUCKET)
      .download(storagePath);

    if (downloadErr || !fileBlob) {
      console.error("[GET /api/admin/attendances/photo] download error:", downloadErr);
      return NextResponse.json(
        { error: "Foto tidak dapat dimuat." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const buffer = Buffer.from(await fileBlob.arrayBuffer());
    const detected = validateImageMagicBytes(buffer);
    if (!detected) {
      return NextResponse.json(
        { error: "Format foto tidak valid." },
        { status: 415, headers: NO_STORE_HEADERS }
      );
    }

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": detected.mime,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
        "Content-Disposition": "inline",
      },
    });
  } catch (err) {
    console.error("[GET /api/admin/attendances/photo]", err);
    return NextResponse.json(
      { error: "Gagal memuat foto absensi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
