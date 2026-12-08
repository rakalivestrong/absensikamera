import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { formatLateDuration, getWibParts } from "@/lib/time";
import { haversineDistanceMeters } from "@/lib/geo";
import {
  computeAttendanceState,
  evaluateShiftWindow,
} from "@/lib/attendance-logic";
import { sendWhatsAppToOwner } from "@/lib/whatsapp";
import {
  checkRateLimit,
  getClientIp,
  hashRateLimitPart,
} from "@/lib/rate-limit";
import {
  ATTENDANCE_PHOTO_BUCKET,
  MAX_ATTENDANCE_PHOTO_BYTES,
  validateImageMagicBytes,
} from "@/lib/storage";
import {
  isValidDeviceId,
  isValidLat,
  isValidLng,
  isValidToken,
  isValidUuid,
  parseFiniteNumber,
} from "@/lib/validation";
import {
  AttendanceRecord,
  AttendanceStatus,
  AttendanceType,
  Shift,
  StoreSettings,
} from "@/lib/types";

const VALID_TYPES: AttendanceType[] = ["CLOCK_IN"];
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const MAX_ATTENDANCE_BODY_BYTES = 3 * 1024 * 1024; // 3 MB multipart ceiling

const TYPE_LABELS: Record<AttendanceType, string> = {
  CLOCK_IN: "ABSEN MASUK",
  BREAK_START: "MULAI ISTIRAHAT",
  BREAK_END: "SELESAI ISTIRAHAT",
  CLOCK_OUT: "ABSEN PULANG",
};

export async function POST(request: NextRequest) {
  try {
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (
        Number.isFinite(contentLength) &&
        contentLength > MAX_ATTENDANCE_BODY_BYTES
      ) {
        return NextResponse.json(
          { error: "Ukuran foto terlalu besar. Maksimal 2 MB." },
          { status: 413, headers: NO_STORE_HEADERS }
        );
      }
    }

    const ip = getClientIp(request);
    const ipRateLimit = await checkRateLimit(`rl:attendance:ip:${ip}`, 60, 900);
    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        { error: "Terlalu banyak percobaan absensi. Coba lagi nanti." },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(ipRateLimit.retryAfterSeconds),
          },
        }
      );
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "Format data absensi tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const token = String(formData.get("token") || "").trim();
    const attendanceType = String(
      formData.get("attendance_type") || ""
    ).trim() as AttendanceType;
    const requestedShiftId = String(formData.get("shift_id") || "").trim();
    const latitude = parseFiniteNumber(formData.get("latitude"));
    const longitude = parseFiniteNumber(formData.get("longitude"));
    const gpsAccuracy = parseFiniteNumber(formData.get("gps_accuracy"));
    const deviceId = String(formData.get("device_id") || "").trim();
    const photo = formData.get("photo");

    const rateKey = `rl:attendance:${ip}:${hashRateLimitPart(token || "anon")}`;
    const rateLimit = await checkRateLimit(rateKey, 15, 900);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Terlalu banyak percobaan absensi. Coba lagi nanti." },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        }
      );
    }

    if (
      !token ||
      !isValidToken(token) ||
      !VALID_TYPES.includes(attendanceType) ||
      !deviceId ||
      !isValidDeviceId(deviceId)
    ) {
      return NextResponse.json(
        {
          error:
            "Hanya absen masuk yang tersedia atau data absensi tidak lengkap.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (requestedShiftId && !isValidUuid(requestedShiftId)) {
      return NextResponse.json(
        { error: "ID shift tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (
      latitude === null ||
      longitude === null ||
      gpsAccuracy === null ||
      !isValidLat(latitude) ||
      !isValidLng(longitude) ||
      gpsAccuracy <= 0
    ) {
      return NextResponse.json(
        { error: "Koordinat GPS tidak valid. Silakan refresh GPS." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (gpsAccuracy > 100) {
      return NextResponse.json(
        {
          error: `Akurasi GPS terlalu lemah (${Math.round(
            gpsAccuracy
          )} m). Maksimal 100 m. Pindah ke area terbuka dan Refresh GPS.`,
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (!(photo instanceof Blob) || photo.size === 0) {
      return NextResponse.json(
        { error: "Foto selfie live wajib diambil." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (photo.size > MAX_ATTENDANCE_PHOTO_BYTES) {
      return NextResponse.json(
        { error: "Ukuran foto terlalu besar. Maksimal 2 MB." },
        { status: 413, headers: NO_STORE_HEADERS }
      );
    }

    const arrayBuffer = await photo.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const detectedImage = validateImageMagicBytes(buffer);
    if (!detectedImage) {
      return NextResponse.json(
        {
          error:
            "Format foto tidak valid. Gunakan gambar JPEG, PNG, atau WebP.",
        },
        { status: 400, headers: NO_STORE_HEADERS }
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
        { status: 404, headers: NO_STORE_HEADERS }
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
        { status: 500, headers: NO_STORE_HEADERS }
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
        { status: 400, headers: NO_STORE_HEADERS }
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
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    let resolvedShift = currentState.activeShift;
    let status: AttendanceStatus = "TEPAT_WAKTU";
    let lateMinutes = 0;
    let lateSeconds = 0;

    const openShifts = evaluatedShifts.filter(
      (s) => s.window_state === "ON_TIME" || s.window_state === "LATE_ALLOWED"
    );

    resolvedShift =
      openShifts.find((s) => s.id === requestedShiftId) ||
      (openShifts.length === 1 ? openShifts[0] : null);

    if (!resolvedShift) {
      return NextResponse.json(
        { error: "Shift yang dipilih belum buka untuk absen masuk." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (resolvedShift.window_state === "ON_TIME") {
      status = "TEPAT_WAKTU";
      lateMinutes = 0;
      lateSeconds = 0;
    } else {
      status = "TERLAMBAT";
      lateMinutes = resolvedShift.late_minutes;
      lateSeconds = resolvedShift.late_seconds;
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

    // Upload photo to private Supabase Storage with unguessable path
    const randomSuffix = crypto.randomBytes(6).toString("hex");
    const filePath = `${wib.dateStr}/${employee.id}_${attendanceType}_${now.getTime()}_${randomSuffix}.${detectedImage.ext}`;

    const { error: uploadErr } = await supabase.storage
      .from(ATTENDANCE_PHOTO_BUCKET)
      .upload(filePath, buffer, {
        contentType: detectedImage.mime,
        upsert: false,
      });

    if (uploadErr) {
      console.error("[POST /api/attendance] upload failed:", uploadErr);
      return NextResponse.json(
        { error: "Gagal mengunggah foto absensi." },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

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
        photo_url: filePath,
        device_id: deviceId,
        is_different_device: isDifferentDevice,
        closing_checklist: null,
      })
      .select("*")
      .single();

    if (insertErr) {
      // Roll back uploaded photo to prevent storage orphans
      try {
        await supabase.storage
          .from(ATTENDANCE_PHOTO_BUCKET)
          .remove([filePath]);
      } catch (cleanupErr) {
        console.error(
          "[POST /api/attendance] storage cleanup failed:",
          cleanupErr
        );
      }

      const errCode = (insertErr as { code?: string }).code;
      if (errCode === "23505") {
        return NextResponse.json(
          { error: "Absensi hari ini sudah tercatat." },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }

      throw insertErr;
    }

    // Generate short-lived signed URL (10 min) for WhatsApp image delivery
    let signedImageUrl: string | undefined;
    try {
      const { data: signedData } = await supabase.storage
        .from(ATTENDANCE_PHOTO_BUCKET)
        .createSignedUrl(filePath, 600);
      signedImageUrl = signedData?.signedUrl || undefined;
    } catch (signErr) {
      console.warn("[Attendance] Gagal membuat signed URL WA:", signErr);
    }

    // Format WhatsApp message to Owner
    const statusText =
      status === "TEPAT_WAKTU"
        ? "TEPAT WAKTU"
        : `TERLAMBAT ${formatLateDuration(lateSeconds, lateMinutes)}`;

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

    const waResult = await sendWhatsAppToOwner({
      message: lines.join("\n"),
      imageUrl: signedImageUrl,
      targetPhone: store.owner_wa_number,
    });

    if (!waResult.ok) {
      console.warn("[Attendance] WA tidak terkirim:", waResult.error);
    }

    return NextResponse.json(
      {
        success: true,
        attendance: { ...inserted, photo_url: "", device_id: "" },
        waSent: waResult.ok,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[POST /api/attendance]", err);
    return NextResponse.json(
      { error: "Gagal memproses absensi." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
