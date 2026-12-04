import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getWibParts } from "@/lib/time";
import {
  computeAttendanceState,
  evaluateShiftWindow,
} from "@/lib/attendance-logic";
import {
  AttendanceRecord,
  LeaveRequest,
  ServerStatusResponse,
  Shift,
  StoreSettings,
} from "@/lib/types";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token")?.trim();
  if (!token) {
    return NextResponse.json(
      { error: "Token akses karyawan wajib disertakan." },
      { status: 400 }
    );
  }

  try {
    const supabase = getSupabaseAdmin();

    const { data: employee, error: empError } = await supabase
      .from("employees")
      .select("id, name, role, registered_device_id, is_active")
      .eq("access_token", token)
      .maybeSingle();

    if (empError) throw empError;
    if (!employee || !employee.is_active) {
      return NextResponse.json(
        { error: "Link / QR karyawan tidak valid atau sudah dinonaktifkan." },
        { status: 404 }
      );
    }

    const { data: storeRow, error: storeError } = await supabase
      .from("store_settings")
      .select("*")
      .limit(1)
      .maybeSingle();

    if (storeError) throw storeError;
    if (!storeRow) {
      return NextResponse.json(
        { error: "Pengaturan toko belum dibuat di database." },
        { status: 500 }
      );
    }

    const { data: shiftRows, error: shiftError } = await supabase
      .from("shifts")
      .select("*")
      .eq("is_active", true)
      .order("open_time", { ascending: true });

    if (shiftError) throw shiftError;

    const wib = getWibParts();

    const { data: attendanceRows, error: attError } = await supabase
      .from("attendances")
      .select("*, shifts(name, on_time_deadline)")
      .eq("employee_id", employee.id)
      .eq("attendance_date", wib.dateStr)
      .order("server_timestamp", { ascending: true });

    if (attError) throw attError;

    const { data: leaveRows, error: leaveError } = await supabase
      .from("leave_requests")
      .select("*")
      .eq("employee_id", employee.id)
      .order("created_at", { ascending: false })
      .limit(5);

    if (leaveError) throw leaveError;

    const shifts = (shiftRows || []) as Shift[];
    const evaluatedShifts = shifts.map((s) =>
      evaluateShiftWindow(s, wib.secondsSinceMidnight)
    );
    const todayAttendances = (attendanceRows || []) as AttendanceRecord[];
    const state = computeAttendanceState(evaluatedShifts, todayAttendances);

    const store = storeRow as StoreSettings;
    const response: ServerStatusResponse = {
      employee: {
        id: employee.id,
        name: employee.name,
        role: employee.role,
        registered_device_id: employee.registered_device_id,
      },
      store: {
        id: store.id,
        store_name: store.store_name,
        latitude: store.latitude,
        longitude: store.longitude,
        max_radius_meters: store.max_radius_meters,
        owner_wa_number: "",
        max_break_minutes: store.max_break_minutes,
      },
      serverWib: {
        iso: wib.iso,
        dateStr: wib.dateStr,
        timeStr: wib.timeStr,
        displayStr: wib.displayStr,
        epochMs: wib.epochMs,
      },
      shifts: evaluatedShifts,
      todayAttendances,
      state,
      recentLeaves: (leaveRows || []) as LeaveRequest[],
    };

    return NextResponse.json(response, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal memuat status server.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
