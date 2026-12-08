import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { timingSafeStringEqual } from "@/lib/admin-auth";
import {
  formatLateDuration,
  formatShortTime,
  getLateSecondsFromRecord,
  getWibParts,
  timeToMinutes,
} from "@/lib/time";
import { sendWhatsAppToOwner } from "@/lib/whatsapp";
import { Shift, StoreSettings } from "@/lib/types";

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

    const { data: storeRow } = await supabase
      .from("store_settings")
      .select("*")
      .limit(1)
      .maybeSingle();
    const store = storeRow as StoreSettings | null;
    const storeName = (store?.store_name || "Coffeeshop").toUpperCase();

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
        const message = [
          `🚨 *ALERT BUKA TOKO - ${storeName}*`,
          "",
          `Tanggal: ${wib.dateStr}`,
          `Waktu Saat Ini: ${wib.timeStr} WIB`,
          `Shift: ${morningShift.name} (buka ${formatShortTime(morningShift.open_time)} WIB)`,
          "",
          "Belum ada satu pun karyawan yang melakukan Absen Masuk (CLOCK_IN) hari ini!",
        ].join("\n");

        const waResult = await sendWhatsAppToOwner({
          message,
          targetPhone: store?.owner_wa_number,
        });
        return NextResponse.json(
          {
            ok: true,
            alertTriggered: true,
            waSent: waResult.ok,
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
      late_minutes: number;
      server_timestamp: string;
      employees: { name: string; role: string } | null;
      shifts: { name: string; on_time_deadline?: string | null } | null;
    }

    const records = (rows || []) as DigestRow[];
    const clockedInMap = new Map<string, DigestRow>();
    const lateList: string[] = [];

    for (const r of records) {
      const empLabel = `${r.employees?.name || "Unknown"} (${r.employees?.role || "-"})`;
      if (r.attendance_type === "CLOCK_IN") {
        clockedInMap.set(r.employee_id, r);
        if (r.status === "TERLAMBAT") {
          const lateSec = getLateSecondsFromRecord(
            r.server_timestamp,
            r.shifts?.on_time_deadline,
            r.late_minutes
          );
          lateList.push(
            `- ${empLabel}: terlambat ${formatLateDuration(lateSec, r.late_minutes)}`
          );
        }
      }
    }

    const lines = [
      `📊 *REKAP HARIAN ABSENSI - ${storeName}*`,
      `Tanggal: ${wib.dateStr} (${wib.timeStr} WIB)`,
      "",
      `Total Karyawan Hadir: ${clockedInMap.size} orang`,
      "",
      `*Terlambat (${lateList.length}):*`,
      lateList.length > 0 ? lateList.join("\n") : "- Tidak ada",
    ];

    const waResult = await sendWhatsAppToOwner({
      message: lines.join("\n"),
      targetPhone: store?.owner_wa_number,
    });

    return NextResponse.json(
      {
        ok: true,
        totalPresent: clockedInMap.size,
        lateCount: lateList.length,
        waSent: waResult.ok,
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
