import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getWibParts } from "@/lib/time";

export async function GET(request: NextRequest) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const wib = getWibParts();
    const start =
      request.nextUrl.searchParams.get("start") || wib.dateStr;
    const end = request.nextUrl.searchParams.get("end") || wib.dateStr;
    const employeeId = request.nextUrl.searchParams.get("employeeId") || "";

    const supabase = getSupabaseAdmin();
    let query = supabase
      .from("attendances")
      .select("*, employees(name, role), shifts(name, on_time_deadline)")
      .gte("attendance_date", start)
      .lte("attendance_date", end)
      .order("server_timestamp", { ascending: false })
      .limit(500);

    if (employeeId) {
      query = query.eq("employee_id", employeeId);
    }

    const { data, error } = await query;
    if (error) throw error;

    return NextResponse.json({ attendances: data || [] });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal memuat log absensi.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
