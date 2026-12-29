import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated, verifySameOrigin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isValidUuid } from "@/lib/validation";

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
      .from("leave_requests")
      .select(
        "id, employee_id, type, date, reason, attachment_url, status, created_at, employees(name, role)"
      )
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) throw error;
    return NextResponse.json(
      { leaves: data || [] },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/admin/leaves]", err);
    return NextResponse.json(
      { error: "Gagal memuat pengajuan izin." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function PATCH(request: NextRequest) {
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
    let body: { id?: unknown; status?: unknown };
    try {
      body = (await request.json()) as { id?: unknown; status?: unknown };
    } catch {
      return NextResponse.json(
        { error: "Format permintaan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const id = typeof body.id === "string" ? body.id.trim() : "";
    const status = typeof body.status === "string" ? body.status.trim() : "";

    if (!isValidUuid(id) || (status !== "APPROVED" && status !== "REJECTED")) {
      return NextResponse.json(
        { error: "ID atau status persetujuan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("leave_requests")
      .update({ status })
      .eq("id", id)
      .eq("status", "PENDING")
      .select(
        "id, employee_id, type, date, reason, attachment_url, status, created_at, employees(name, role)"
      )
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return NextResponse.json(
        { error: "Pengajuan tidak ditemukan atau sudah diproses." },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json({ leave: data }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[PATCH /api/admin/leaves]", err);
    return NextResponse.json(
      { error: "Gagal memproses persetujuan izin." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
