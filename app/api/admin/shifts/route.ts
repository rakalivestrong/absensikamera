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
      .from("shifts")
      .select("*")
      .order("open_time", { ascending: true });
    if (error) throw error;
    return NextResponse.json({ shifts: data || [] });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal memuat shift.";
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
      open_time: string;
      on_time_deadline: string;
      close_deadline: string;
      clock_out_time: string;
      requires_closing_checklist: boolean;
      is_active?: boolean;
    };

    if (
      !body.name?.trim() ||
      !body.open_time ||
      !body.on_time_deadline ||
      !body.close_deadline ||
      !body.clock_out_time
    ) {
      return NextResponse.json(
        { error: "Semua jam shift dan nama wajib diisi." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("shifts")
      .insert({
        name: body.name.trim(),
        open_time: body.open_time,
        on_time_deadline: body.on_time_deadline,
        close_deadline: body.close_deadline,
        clock_out_time: body.clock_out_time,
        requires_closing_checklist: Boolean(body.requires_closing_checklist),
        is_active: body.is_active !== false,
      })
      .select("*")
      .single();

    if (error) throw error;
    return NextResponse.json({ shift: data });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal membuat shift.";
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
      name: string;
      open_time: string;
      on_time_deadline: string;
      close_deadline: string;
      clock_out_time: string;
      requires_closing_checklist: boolean;
      is_active: boolean;
    };

    if (!body.id) {
      return NextResponse.json(
        { error: "ID shift wajib diisi." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("shifts")
      .update({
        name: body.name.trim(),
        open_time: body.open_time,
        on_time_deadline: body.on_time_deadline,
        close_deadline: body.close_deadline,
        clock_out_time: body.clock_out_time,
        requires_closing_checklist: Boolean(body.requires_closing_checklist),
        is_active: Boolean(body.is_active),
      })
      .eq("id", body.id)
      .select("*")
      .single();

    if (error) throw error;
    return NextResponse.json({ shift: data });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal memperbarui shift.";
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
    const { error } = await supabase.from("shifts").delete().eq("id", id);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menghapus shift.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
