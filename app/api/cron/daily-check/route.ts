import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { formatShortTime, getWibParts, timeToMinutes } from "@/lib/time";
import { sendWhatsAppToOwner } from "@/lib/whatsapp";
import { Shift, StoreSettings } from "@/lib/types";

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const querySecret = request.nextUrl.searchParams.get("secret");
  const authHeader = request.headers.get("authorization");
  const bearer = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : null;
  return querySecret === secret || bearer === secret;
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const mode = request.nextUrl.searchParams.get("mode");
  if (mode !== "opening-alert" && mode !== "daily-digest") {
    return NextResponse.json(
      { error: "Parameter mode harus opening-alert atau daily-digest." },
      { status: 400 }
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
        return NextResponse.json({
          ok: true,
          sent: false,
          reason: "Tidak ada shift aktif",
        });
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
        return NextResponse.json({
          ok: true,
          alertTriggered: true,
          waSent: waResult.ok,
        });
      }

      return NextResponse.json({
        ok: true,
        alertTriggered: false,
        clockInCount: count ?? 0,
      });
    }

    // daily-digest
    const { data: rows, error: attErr } = await supabase
      .from("attendances")
      .select("*, employees(name, role), shifts(name)")
      .eq("attendance_date", wib.dateStr)
      .order("server_timestamp", { ascending: true });

    if (attErr) throw attErr;

    interface DigestRow {
      employee_id: string;
      attendance_type: string;
      status: string;
      late_minutes: number;
      employees: { name: string; role: string } | null;
      shifts: { name: string } | null;
    }

    const records = (rows || []) as DigestRow[];
    const clockedInMap = new Map<string, DigestRow>();
    const clockedOutIds = new Set<string>();
    const lateList: string[] = [];

    for (const r of records) {
      const empLabel = `${r.employees?.name || "Unknown"} (${r.employees?.role || "-"})`;
      if (r.attendance_type === "CLOCK_IN") {
        clockedInMap.set(r.employee_id, r);
        if (r.status === "TERLAMBAT") {
          lateList.push(`- ${empLabel}: terlambat ${r.late_minutes} menit`);
        }
      } else if (r.attendance_type === "CLOCK_OUT") {
        clockedOutIds.add(r.employee_id);
      }
    }

    const notClockedOut: string[] = [];
    for (const [empId, r] of clockedInMap.entries()) {
      if (!clockedOutIds.has(empId)) {
        notClockedOut.push(
          `- ${r.employees?.name || "Unknown"} (${r.shifts?.name || "-"})`
        );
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
      "",
      `*Sudah Masuk, Belum Pulang (${notClockedOut.length}):*`,
      notClockedOut.length > 0 ? notClockedOut.join("\n") : "- Semua sudah pulang",
    ];

    const waResult = await sendWhatsAppToOwner({
      message: lines.join("\n"),
      targetPhone: store?.owner_wa_number,
    });

    return NextResponse.json({
      ok: true,
      totalPresent: clockedInMap.size,
      lateCount: lateList.length,
      pendingClockOutCount: notClockedOut.length,
      waSent: waResult.ok,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Cron error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
