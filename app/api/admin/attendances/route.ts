import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getWibParts } from "@/lib/time";
import { dateDiffDays, isValidDateStr, isValidUuid } from "@/lib/validation";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const wib = getWibParts();
    const start =
      request.nextUrl.searchParams.get("start")?.trim() || wib.dateStr;
    const end = request.nextUrl.searchParams.get("end")?.trim() || wib.dateStr;
    const employeeId =
      request.nextUrl.searchParams.get("employeeId")?.trim() || "";

    if (!isValidDateStr(start) || !isValidDateStr(end)) {
      return NextResponse.json(
        { error: "Format tanggal start/end tidak valid (YYYY-MM-DD)." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const spanDays = dateDiffDays(start, end);
    if (spanDays < 0 || spanDays > 366) {
      return NextResponse.json(
        { error: "Rentang tanggal tidak valid (maksimal 366 hari)." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (employeeId && !isValidUuid(employeeId)) {
      return NextResponse.json(
        { error: "ID karyawan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();
    let query = supabase
      .from("attendances")
      .select("*, employees(name, role), shifts(name, on_time_deadline)")
      .gte("attendance_date", start)
      .lte("attendance_date", end)
      .order("server_timestamp", { ascending: false })
      .limit(501);

    if (employeeId) {
      query = query.eq("employee_id", employeeId);
    }

    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    const truncated = rows.length > 500;
    const sliced = truncated ? rows.slice(0, 500) : rows;

    const attendances = sliced.map((row) => ({
      ...row,
      photo_url: row.photo_url
        ? `/api/admin/attendances/photo?id=${encodeURIComponent(String(row.id))}`
        : "",
    }));

    return NextResponse.json(
      { attendances, truncated },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/admin/attendances]", err);
    return NextResponse.json(
      { error: "Gagal memuat log absensi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
