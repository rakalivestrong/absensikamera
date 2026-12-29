import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { timingSafeStringEqual } from "@/lib/admin-auth";
import { getWibParts, timeToMinutes } from "@/lib/time";
import { Shift } from "@/lib/types";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function isAuthorized(request: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET || "").trim();
  if (!secret) return false;
  if (
    process.env.NODE_ENV === "production" &&
    secret === "replace-with-random-secret"
  ) {
    return false;
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }

  const bearer = authHeader.slice(7).trim();
  if (!bearer) return false;

  return timingSafeStringEqual(bearer, secret);
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const mode = request.nextUrl.searchParams.get("mode");
  if (mode !== "opening-alert" && mode !== "daily-digest") {
    return NextResponse.json(
      { error: "Parameter mode harus opening-alert atau daily-digest." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const wib = getWibParts();

    if (mode === "opening-alert") {
      const { data: shiftRows, error: shiftErr } = await supabase
        .from("shifts")
        .select("*")
        .eq("is_active", true)
        .order("open_time", { ascending: true });
      if (shiftErr) throw shiftErr;

      const shifts = (shiftRows || []) as Shift[];
      const morningShift = shifts[0];
      if (!morningShift) {
        return NextResponse.json(
          {
            ok: true,
            sent: false,
            reason: "Tidak ada shift aktif",
          },
          { headers: NO_STORE_HEADERS }
        );
      }

      const openMin = timeToMinutes(morningShift.open_time);
      const passed5Min = wib.minutesSinceMidnight >= openMin + 5;

      const { count, error: countErr } = await supabase
        .from("attendances")
        .select("id", { count: "exact", head: true })
        .eq("attendance_date", wib.dateStr)
        .eq("attendance_type", "CLOCK_IN");
      if (countErr) throw countErr;

      if (passed5Min && (count ?? 0) === 0) {
        return NextResponse.json(
          {
            ok: true,
            alertTriggered: true,
          },
          { headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json(
        {
          ok: true,
          alertTriggered: false,
          clockInCount: count ?? 0,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // daily-digest
    const { data: rows, error: attErr } = await supabase
      .from("attendances")
      .select("*, employees(name, role), shifts(name, on_time_deadline)")
      .eq("attendance_date", wib.dateStr)
      .order("server_timestamp", { ascending: true });

    if (attErr) throw attErr;

    interface DigestRow {
      employee_id: string;
      attendance_type: string;
      status: string;
    }

    const records = (rows || []) as DigestRow[];
    const clockedInSet = new Set<string>();
    let lateCount = 0;

    for (const r of records) {
      if (r.attendance_type === "CLOCK_IN") {
        clockedInSet.add(r.employee_id);
        if (r.status === "TERLAMBAT") {
          lateCount += 1;
        }
      }
    }

    return NextResponse.json(
      {
        ok: true,
        totalPresent: clockedInSet.size,
        lateCount,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/cron/daily-check]", err);
    return NextResponse.json(
      { error: "Gagal menjalankan pemeriksaan harian." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
