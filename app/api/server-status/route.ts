import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getWibParts } from "@/lib/time";
import {
  computeAttendanceState,
  evaluateShiftWindow,
  resolveActiveAttendanceSession,
} from "@/lib/attendance-logic";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isValidToken } from "@/lib/validation";
import {
  AttendanceRecord,
  PublicLeaveRequest,
  ServerStatusResponse,
  Shift,
  StoreSettings,
} from "@/lib/types";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(`rl:status:${ip}`, 60, 60);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak permintaan. Coba lagi sebentar lagi." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      }
    );
  }

  const headerToken = request.headers.get("x-employee-token")?.trim();
  const queryToken = request.nextUrl.searchParams.get("token")?.trim();
  const token = headerToken || queryToken || "";
  const deviceId = request.headers.get("x-device-id")?.trim() || "";

  if (!token) {
    return NextResponse.json(
      { error: "Token akses karyawan wajib disertakan." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!isValidToken(token)) {
    return NextResponse.json(
      { error: "Link / QR karyawan tidak valid atau sudah dinonaktifkan." },
      { status: 404, headers: NO_STORE_HEADERS }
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
        { status: 404, headers: NO_STORE_HEADERS }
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
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const { data: shiftRows, error: shiftError } = await supabase
      .from("shifts")
      .select("*")
      .eq("is_active", true)
      .order("open_time", { ascending: true });

    if (shiftError) throw shiftError;

    const now = new Date();
    const wib = getWibParts(now);
    const yesterdayDateStr = getWibParts(
      new Date(now.getTime() - 86_400_000)
    ).dateStr;

    const { data: attendanceRows, error: attError } = await supabase
      .from("attendances")
      .select("*, shifts(name, on_time_deadline)")
      .eq("employee_id", employee.id)
      .gte("attendance_date", yesterdayDateStr)
      .lte("attendance_date", wib.dateStr)
      .order("server_timestamp", { ascending: true });

    if (attError) throw attError;

    const { data: leaveRows, error: leaveError } = await supabase
      .from("leave_requests")
      .select(
        "id, employee_id, type, date, reason, attachment_url, status, created_at"
      )
      .eq("employee_id", employee.id)
      .order("created_at", { ascending: false })
      .limit(5);

    if (leaveError) throw leaveError;

    const shifts = (shiftRows || []) as Shift[];
    const evaluatedShifts = shifts.map((s) =>
      evaluateShiftWindow(s, wib.secondsSinceMidnight)
    );
    const activeRows = resolveActiveAttendanceSession(
      (attendanceRows || []) as AttendanceRecord[],
      wib.dateStr,
      yesterdayDateStr,
      wib.epochMs
    );
    const todayAttendances = activeRows.map((row) => ({
      ...row,
      photo_url: "",
      device_id: "",
    }));
    const state = computeAttendanceState(evaluatedShifts, todayAttendances);

    const hasRegisteredDevice = Boolean(employee.registered_device_id);
    const isDifferentDevice = Boolean(
      employee.registered_device_id &&
        deviceId &&
        employee.registered_device_id !== deviceId
    );

    const store = storeRow as StoreSettings;
    const response: ServerStatusResponse = {
      employee: {
        id: employee.id,
        name: employee.name,
        role: employee.role,
        has_registered_device: hasRegisteredDevice,
        is_different_device: isDifferentDevice,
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
      recentLeaves: (leaveRows || []) as PublicLeaveRequest[],
    };

    return NextResponse.json(response, {
      headers: NO_STORE_HEADERS,
    });
  } catch (err) {
    console.error("[GET /api/server-status]", err);
    return NextResponse.json(
      { error: "Gagal memuat status server." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
