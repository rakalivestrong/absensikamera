import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("employees")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) throw error;
    return NextResponse.json({ employees: data || [] });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal memuat karyawan.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      name: string;
      role: string;
    };

    const name = (body.name || "").trim();
    const role = (body.role || "").trim();

    if (!name || !role) {
      return NextResponse.json(
        { error: "Nama dan role karyawan wajib diisi." },
        { status: 400 }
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
    return NextResponse.json({ employee: data });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menambah karyawan.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      id: string;
      action?: "reset_token_and_device";
      name?: string;
      role?: string;
      is_active?: boolean;
    };

    if (!body.id) {
      return NextResponse.json(
        { error: "ID karyawan wajib disertakan." },
        { status: 400 }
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
        .eq("id", body.id)
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json({ employee: data });
    }

    const updateFields: Record<string, unknown> = {};
    if (typeof body.name === "string" && body.name.trim()) {
      updateFields.name = body.name.trim();
    }
    if (typeof body.role === "string" && body.role.trim()) {
      updateFields.role = body.role.trim();
    }
    if (typeof body.is_active === "boolean") {
      updateFields.is_active = body.is_active;
    }

    const { data, error } = await supabase
      .from("employees")
      .update(updateFields)
      .eq("id", body.id)
      .select("*")
      .single();

    if (error) throw error;
    return NextResponse.json({ employee: data });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal mengubah karyawan.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "ID wajib diisi." }, { status: 400 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("employees").delete().eq("id", id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menghapus karyawan.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
