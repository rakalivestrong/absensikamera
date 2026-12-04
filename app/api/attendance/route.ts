import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getWibParts } from "@/lib/time";
import { haversineDistanceMeters } from "@/lib/geo";
import {
  computeAttendanceState,
  evaluateShiftWindow,
} from "@/lib/attendance-logic";
import { sendWhatsAppToOwner } from "@/lib/whatsapp";
import {
  AttendanceRecord,
  AttendanceStatus,
  AttendanceType,
  CLOSING_CHECKLIST_ITEMS,
  ClosingChecklistItem,
  Shift,
  StoreSettings,
} from "@/lib/types";

const VALID_TYPES: AttendanceType[] = [
  "CLOCK_IN",
  "BREAK_START",
  "BREAK_END",
  "CLOCK_OUT",
];

const TYPE_LABELS: Record<AttendanceType, string> = {
  CLOCK_IN: "ABSEN MASUK",
  BREAK_START: "MULAI ISTIRAHAT",
  BREAK_END: "SELESAI ISTIRAHAT",
  CLOCK_OUT: "ABSEN PULANG",
};

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();

    const token = String(formData.get("token") || "").trim();
    const attendanceType = String(
      formData.get("attendance_type") || ""
    ).trim() as AttendanceType;
    const requestedShiftId = String(formData.get("shift_id") || "").trim();
    const latitude = Number(formData.get("latitude"));
    const longitude = Number(formData.get("longitude"));
    const gpsAccuracy = Number(formData.get("gps_accuracy"));
    const deviceId = String(formData.get("device_id") || "").trim();
    const checklistRaw = formData.get("closing_checklist");
    const photo = formData.get("photo");

    if (!token || !VALID_TYPES.includes(attendanceType) || !deviceId) {
      return NextResponse.json(
        { error: "Data absensi tidak lengkap." },
        { status: 400 }
      );
    }

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(gpsAccuracy)
    ) {
      return NextResponse.json(
        { error: "Koordinat GPS tidak valid. Silakan refresh GPS." },
        { status: 400 }
      );
    }

    if (gpsAccuracy > 100) {
      return NextResponse.json(
        {
          error: `Akurasi GPS terlalu lemah (${Math.round(
            gpsAccuracy
          )} m). Maksimal 100 m. Pindah ke area terbuka dan Refresh GPS.`,
        },
        { status: 400 }
      );
    }

    if (!(photo instanceof Blob) || photo.size === 0) {
      return NextResponse.json(
        { error: "Foto selfie live wajib diambil." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();

    const { data: employee, error: empErr } = await supabase
      .from("employees")
      .select("*")
      .eq("access_token", token)
      .maybeSingle();

    if (empErr) throw empErr;
    if (!employee || !employee.is_active) {
      return NextResponse.json(
        { error: "Karyawan tidak ditemukan atau nonaktif." },
        { status: 404 }
      );
    }

    const { data: storeRow, error: storeErr } = await supabase
      .from("store_settings")
      .select("*")
      .limit(1)
      .maybeSingle();

    if (storeErr) throw storeErr;
    if (!storeRow) {
      return NextResponse.json(
        { error: "Pengaturan toko belum tersedia." },
        { status: 500 }
      );
    }
    const store = storeRow as StoreSettings;

    const distanceMeters = haversineDistanceMeters(
      latitude,
      longitude,
      store.latitude,
      store.longitude
    );

    if (distanceMeters > store.max_radius_meters) {
      return NextResponse.json(
        {
          error: `Di luar jangkauan lokasi toko (${distanceMeters} m dari maksimal ${store.max_radius_meters} m).`,
        },
        { status: 400 }
      );
    }

    const { data: shiftRows, error: shiftErr } = await supabase
      .from("shifts")
      .select("*")
      .eq("is_active", true)
      .order("open_time", { ascending: true });

    if (shiftErr) throw shiftErr;

    const now = new Date();
    const wib = getWibParts(now);

    const { data: todayRows, error: attErr } = await supabase
      .from("attendances")
      .select("*")
      .eq("employee_id", employee.id)
      .eq("attendance_date", wib.dateStr)
      .order("server_timestamp", { ascending: true });

    if (attErr) throw attErr;

    const shifts = (shiftRows || []) as Shift[];
    const evaluatedShifts = shifts.map((s) =>
      evaluateShiftWindow(s, wib.secondsSinceMidnight)
    );
    const todayAttendances = (todayRows || []) as AttendanceRecord[];
    const currentState = computeAttendanceState(
      evaluatedShifts,
      todayAttendances
    );

    if (!currentState.allowedActions.includes(attendanceType)) {
      return NextResponse.json(
        {
          error:
            currentState.clockInLockReason ||
            `Aksi ${TYPE_LABELS[attendanceType]} tidak sesuai dengan status absensi saat ini.`,
        },
        { status: 400 }
      );
    }

    let resolvedShift = currentState.activeShift;
    let status: AttendanceStatus = "NORMAL";
    let lateMinutes = 0;
    let parsedChecklist: ClosingChecklistItem[] | null = null;

    if (attendanceType === "CLOCK_IN") {
      const openShifts = evaluatedShifts.filter(
        (s) => s.window_state === "ON_TIME" || s.window_state === "LATE_ALLOWED"
      );

      resolvedShift =
        openShifts.find((s) => s.id === requestedShiftId) ||
        (openShifts.length === 1 ? openShifts[0] : null);

      if (!resolvedShift) {
        return NextResponse.json(
          { error: "Shift yang dipilih tidak sedang buka untuk absen masuk." },
          { status: 400 }
        );
      }

      if (resolvedShift.window_state === "ON_TIME") {
        status = "TEPAT_WAKTU";
        lateMinutes = 0;
      } else {
        status = "TERLAMBAT";
        lateMinutes = resolvedShift.late_minutes;
      }
    } else if (attendanceType === "BREAK_END") {
      if (currentState.breakStartedAt) {
        const elapsedMs =
          now.getTime() - new Date(currentState.breakStartedAt).getTime();
        const elapsedMinutes = Math.floor(elapsedMs / 60000);
        if (elapsedMinutes > store.max_break_minutes) {
          status = "LEBIH_ISTIRAHAT";
        } else {
          status = "NORMAL";
        }
      }
    } else if (attendanceType === "CLOCK_OUT") {
      if (resolvedShift?.requires_closing_checklist) {
        if (!checklistRaw || typeof checklistRaw !== "string") {
          return NextResponse.json(
            { error: "Checklist SOP closing wajib diisi lengkap." },
            { status: 400 }
          );
        }
        let rawList: unknown;
        try {
          rawList = JSON.parse(checklistRaw);
        } catch {
          return NextResponse.json(
            { error: "Format checklist closing tidak valid." },
            { status: 400 }
          );
        }

        if (!Array.isArray(rawList)) {
          return NextResponse.json(
            { error: "Checklist SOP closing wajib berupa daftar." },
            { status: 400 }
          );
        }

        const checkedKeys = new Set(
          rawList
            .filter(
              (item): item is { key: string; checked: boolean } =>
                typeof item === "object" &&
                item !== null &&
                "key" in item &&
                "checked" in item &&
                Boolean((item as { checked: unknown }).checked)
            )
            .map((item) => String(item.key))
        );

        const allChecked = CLOSING_CHECKLIST_ITEMS.every((reqItem) =>
          checkedKeys.has(reqItem.key)
        );
        if (!allChecked) {
          return NextResponse.json(
            {
              error:
                "Semua item SOP closing wajib dicentang sebelum absen pulang.",
            },
            { status: 400 }
          );
        }

        parsedChecklist = CLOSING_CHECKLIST_ITEMS.map((item) => ({
          key: item.key,
          label: item.label,
          checked: true,
        }));
      }
    }

    // Device fingerprinting
    let isDifferentDevice = false;
    if (!employee.registered_device_id) {
      const { error: devUpdateErr } = await supabase
        .from("employees")
        .update({ registered_device_id: deviceId })
        .eq("id", employee.id);
      if (devUpdateErr) throw devUpdateErr;
    } else if (employee.registered_device_id !== deviceId) {
      isDifferentDevice = true;
    }

    // Upload photo to Supabase Storage
    const arrayBuffer = await photo.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const filePath = `${wib.dateStr}/${employee.id}_${attendanceType}_${now.getTime()}.jpg`;

    const { error: uploadErr } = await supabase.storage
      .from("attendance-photos")
      .upload(filePath, buffer, {
        contentType: "image/jpeg",
        upsert: false,
      });

    if (uploadErr) {
      throw new Error(`Gagal mengunggah foto: ${uploadErr.message}`);
    }

    const { data: publicUrlData } = supabase.storage
      .from("attendance-photos")
      .getPublicUrl(filePath);
    const photoUrl = publicUrlData.publicUrl;

    const { data: inserted, error: insertErr } = await supabase
      .from("attendances")
      .insert({
        employee_id: employee.id,
        shift_id: resolvedShift?.id || null,
        attendance_type: attendanceType,
        attendance_date: wib.dateStr,
        server_timestamp: now.toISOString(),
        status,
        late_minutes: lateMinutes,
        latitude,
        longitude,
        distance_meters: distanceMeters,
        gps_accuracy: gpsAccuracy,
        photo_url: photoUrl,
        device_id: deviceId,
        is_different_device: isDifferentDevice,
        closing_checklist: parsedChecklist,
      })
      .select("*")
      .single();

    if (insertErr) throw insertErr;

    // Format WhatsApp message to Owner
    const statusText =
      status === "TEPAT_WAKTU"
        ? "TEPAT WAKTU"
        : status === "TERLAMBAT"
          ? `TERLAMBAT ${lateMinutes} MENIT`
          : status === "LEBIH_ISTIRAHAT"
            ? "LEBIH ISTIRAHAT"
            : "NORMAL";

    const deviceText = isDifferentDevice
      ? "⚠️ PERINGATAN: PERANGKAT BERBEDA"
      : "Perangkat Terdaftar";

    const lines = [
      `*LAPORAN ABSENSI - ${store.store_name.toUpperCase()}*`,
      "",
      `Nama: ${employee.name} (${employee.role})`,
      `Jenis: ${TYPE_LABELS[attendanceType]}`,
      `Shift: ${resolvedShift ? resolvedShift.name : "-"}`,
      `Waktu: ${wib.displayStr}`,
      `Status: ${statusText}`,
      `Jarak: ${distanceMeters} meter (akurasi ${Math.round(gpsAccuracy)} m)`,
      `Perangkat: ${deviceText}`,
    ];

    if (parsedChecklist && parsedChecklist.length > 0) {
      lines.push("", "*Checklist Closing:*");
      for (const item of parsedChecklist) {
        lines.push(`✅ ${item.label}`);
      }
    }

    const waResult = await sendWhatsAppToOwner({
      message: lines.join("\n"),
      imageUrl: photoUrl,
      targetPhone: store.owner_wa_number,
    });

    if (!waResult.ok) {
      console.warn("[Attendance] WA tidak terkirim:", waResult.error);
    }

    return NextResponse.json({
      success: true,
      attendance: inserted,
      waSent: waResult.ok,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal memproses absensi.";
    console.error("[POST /api/attendance]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
