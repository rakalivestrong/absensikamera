import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated, verifySameOrigin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isValidStringLength, isValidUuid } from "@/lib/validation";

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
      .from("employees")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) throw error;
    return NextResponse.json(
      { employees: data || [] },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/admin/employees]", err);
    return NextResponse.json(
      { error: "Gagal memuat karyawan." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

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

  try {
    let body: { name?: unknown; role?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json(
        { error: "Format permintaan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const role = typeof body.role === "string" ? body.role.trim() : "";

    if (
      !isValidStringLength(name, 1, 100) ||
      !isValidStringLength(role, 1, 50)
    ) {
      return NextResponse.json(
        { error: "Nama (1–100 karakter) dan role (1–50 karakter) wajib valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const accessToken = crypto.randomBytes(16).toString("hex");
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("employees")
      .insert({
        name,
        role,
        access_token: accessToken,
        is_active: true,
      })
      .select("*")
      .single();

    if (error) throw error;
    return NextResponse.json({ employee: data }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[POST /api/admin/employees]", err);
    return NextResponse.json(
      { error: "Gagal menambah karyawan." },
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
      action?: unknown;
      name?: unknown;
      role?: unknown;
      is_active?: unknown;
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
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: "ID karyawan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();

    if (body.action === "reset_token_and_device") {
      const newToken = crypto.randomBytes(16).toString("hex");
      const { data, error } = await supabase
        .from("employees")
        .update({
          access_token: newToken,
          registered_device_id: null,
        })
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json(
        { employee: data },
        { headers: NO_STORE_HEADERS }
      );
    }

    const updateFields: Record<string, unknown> = {};
    if (body.name !== undefined) {
      const trimmed = typeof body.name === "string" ? body.name.trim() : "";
      if (!isValidStringLength(trimmed, 1, 100)) {
        return NextResponse.json(
          { error: "Nama karyawan harus 1–100 karakter." },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      updateFields.name = trimmed;
    }
    if (body.role !== undefined) {
      const trimmed = typeof body.role === "string" ? body.role.trim() : "";
      if (!isValidStringLength(trimmed, 1, 50)) {
        return NextResponse.json(
          { error: "Role karyawan harus 1–50 karakter." },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      updateFields.role = trimmed;
    }
    if (typeof body.is_active === "boolean") {
      updateFields.is_active = body.is_active;
    }

    if (Object.keys(updateFields).length === 0) {
      return NextResponse.json(
        { error: "Tidak ada data yang diperbarui." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { data, error } = await supabase
      .from("employees")
      .update(updateFields)
      .eq("id", id)
      .select("*")
      .single();

    if (error) throw error;
    return NextResponse.json({ employee: data }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[PUT /api/admin/employees]", err);
    return NextResponse.json(
      { error: "Gagal mengubah karyawan." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(request: NextRequest) {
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

  const id = request.nextUrl.searchParams.get("id")?.trim() || "";
  if (!isValidUuid(id)) {
    return NextResponse.json(
      { error: "ID karyawan tidak valid." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("employees").delete().eq("id", id);
    if (error) throw error;
    return NextResponse.json({ success: true }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[DELETE /api/admin/employees]", err);
    return NextResponse.json(
      { error: "Gagal menghapus karyawan." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
