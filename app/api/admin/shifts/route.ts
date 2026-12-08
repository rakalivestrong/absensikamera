import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated, verifySameOrigin } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { timeToSeconds } from "@/lib/time";
import {
  isValidStringLength,
  isValidTimeStr,
  isValidUuid,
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
      .from("shifts")
      .select("*")
      .order("open_time", { ascending: true });
    if (error) throw error;
    return NextResponse.json({ shifts: data || [] }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[GET /api/admin/shifts]", err);
    return NextResponse.json(
      { error: "Gagal memuat shift." },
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
    let body: {
      name?: unknown;
      open_time?: unknown;
      on_time_deadline?: unknown;
      close_deadline?: unknown;
      clock_out_time?: unknown;
      requires_closing_checklist?: unknown;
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

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const openTime =
      typeof body.open_time === "string" ? body.open_time.trim() : "";
    const onTimeDeadline =
      typeof body.on_time_deadline === "string"
        ? body.on_time_deadline.trim()
        : "";
    const closeDeadline =
      typeof body.close_deadline === "string" && body.close_deadline.trim()
        ? body.close_deadline.trim()
        : "23:59";
    const clockOutTime =
      typeof body.clock_out_time === "string" && body.clock_out_time.trim()
        ? body.clock_out_time.trim()
        : "23:59";

    if (
      !isValidStringLength(name, 1, 60) ||
      !isValidTimeStr(openTime) ||
      !isValidTimeStr(onTimeDeadline) ||
      !isValidTimeStr(closeDeadline) ||
      !isValidTimeStr(clockOutTime)
    ) {
      return NextResponse.json(
        {
          error:
            "Nama shift (1–60 karakter), jam buka, dan batas tepat waktu (HH:mm) wajib valid.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (timeToSeconds(openTime) > timeToSeconds(onTimeDeadline)) {
      return NextResponse.json(
        { error: "Jam buka shift tidak boleh lebih lambat dari batas tepat waktu." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("shifts")
      .insert({
        name,
        open_time: openTime,
        on_time_deadline: onTimeDeadline,
        close_deadline: closeDeadline,
        clock_out_time: clockOutTime,
        requires_closing_checklist: false,
        is_active: body.is_active !== false,
      })
      .select("*")
      .single();

    if (error) throw error;
    return NextResponse.json({ shift: data }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[POST /api/admin/shifts]", err);
    return NextResponse.json(
      { error: "Gagal membuat shift." },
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
      name?: unknown;
      open_time?: unknown;
      on_time_deadline?: unknown;
      close_deadline?: unknown;
      clock_out_time?: unknown;
      requires_closing_checklist?: unknown;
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
        { error: "ID shift tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const openTime =
      typeof body.open_time === "string" ? body.open_time.trim() : "";
    const onTimeDeadline =
      typeof body.on_time_deadline === "string"
        ? body.on_time_deadline.trim()
        : "";
    const closeDeadline =
      typeof body.close_deadline === "string" && body.close_deadline.trim()
        ? body.close_deadline.trim()
        : "23:59";
    const clockOutTime =
      typeof body.clock_out_time === "string" && body.clock_out_time.trim()
        ? body.clock_out_time.trim()
        : "23:59";

    if (
      !isValidStringLength(name, 1, 60) ||
      !isValidTimeStr(openTime) ||
      !isValidTimeStr(onTimeDeadline) ||
      !isValidTimeStr(closeDeadline) ||
      !isValidTimeStr(clockOutTime)
    ) {
      return NextResponse.json(
        {
          error:
            "Nama shift (1–60 karakter), jam buka, dan batas tepat waktu (HH:mm) wajib valid.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (timeToSeconds(openTime) > timeToSeconds(onTimeDeadline)) {
      return NextResponse.json(
        { error: "Jam buka shift tidak boleh lebih lambat dari batas tepat waktu." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("shifts")
      .update({
        name,
        open_time: openTime,
        on_time_deadline: onTimeDeadline,
        close_deadline: closeDeadline,
        clock_out_time: clockOutTime,
        requires_closing_checklist: false,
        is_active: Boolean(body.is_active),
      })
      .eq("id", id)
      .select("*")
      .single();

    if (error) throw error;
    return NextResponse.json({ shift: data }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[PUT /api/admin/shifts]", err);
    return NextResponse.json(
      { error: "Gagal memperbarui shift." },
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
      { error: "ID shift tidak valid." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("shifts").delete().eq("id", id);
    if (error) throw error;
    return NextResponse.json({ success: true }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[DELETE /api/admin/shifts]", err);
    return NextResponse.json(
      { error: "Gagal menghapus shift." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
