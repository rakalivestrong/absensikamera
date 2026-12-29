"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Coffee,
  FileText,
  MapPin,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import {
  AttendanceType,
  EvaluatedShift,
  LeaveType,
  ServerStatusResponse,
} from "@/lib/types";
import { evaluateShiftWindow } from "@/lib/attendance-logic";
import { haversineDistanceMeters } from "@/lib/geo";
import {
  formatLateDuration,
  formatShortTime,
  formatWibTimestamp,
  getLateSecondsFromRecord,
  getWibParts,
} from "@/lib/time";

const TOKEN_STORAGE_KEY = "coffeeshop_employee_token";
const DEVICE_STORAGE_KEY = "coffeeshop_device_id";

const LIVENESS_CHALLENGES = [
  "Angkat 2 jari di depan kamera",
  "Tersenyum menghadap kamera",
  "Miringkan kepala sedikit ke kanan",
];

const ACTION_META: Record<
  AttendanceType,
  { label: string; shortLabel: string; colorClass: string }
> = {
  CLOCK_IN: {
    label: "Absen Masuk",
    shortLabel: "MASUK",
    colorClass: "bg-[#4a2c18] hover:bg-[#3a2112] text-white",
  },
  CLOCK_OUT: {
    label: "Absen Keluar",
    shortLabel: "KELUAR",
    colorClass: "bg-stone-900 hover:bg-stone-800 text-white",
  },
};

function safeGetStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage access errors in restricted WebViews
  }
}

function getOrCreateDeviceId(): string {
  const existing = safeGetStorage(DEVICE_STORAGE_KEY);
  if (existing) return existing;
  const generated =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  safeSetStorage(DEVICE_STORAGE_KEY, generated);
  return generated;
}

interface GpsState {
  latitude: number;
  longitude: number;
  accuracy: number;
  updatedAt: number;
}

export default function AttendanceClient() {
  const searchParams = useSearchParams();
  const urlToken = searchParams.get("token")?.trim() || "";

  const [token, setToken] = useState<string>("");
  const [deviceId, setDeviceId] = useState<string>("");
  const [statusData, setStatusData] = useState<ServerStatusResponse | null>(
    null
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [successMsg, setSuccessMsg] = useState<string>("");

  // Server-synced WIB clock
  const [serverBaseEpoch, setServerBaseEpoch] = useState<number>(0);
  const [clientSyncTime, setClientSyncTime] = useState<number>(0);
  const [nowTick, setNowTick] = useState<number>(0);

  // Selected shift (for CLOCK_IN when multiple open shifts)
  const [selectedShiftId, setSelectedShiftId] = useState<string>("");

  // GPS
  const [gps, setGps] = useState<GpsState | null>(null);
  const [gpsLoading, setGpsLoading] = useState<boolean>(true);
  const [gpsError, setGpsError] = useState<string>("");

  // Camera & capture modal
  const [activeAction, setActiveAction] = useState<AttendanceType | null>(null);
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [videoReady, setVideoReady] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string>("");
  const [challengeText, setChallengeText] = useState<string>("");
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraOpenRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);

  // Tab: attendance vs leave
  const [activeTab, setActiveTab] = useState<"absen" | "izin">("absen");
  const [leaveType, setLeaveType] = useState<LeaveType>("IZIN");
  const [leaveDate, setLeaveDate] = useState<string>("");
  const [leaveReason, setLeaveReason] = useState<string>("");
  const [leaveSubmitting, setLeaveSubmitting] = useState<boolean>(false);

  // Resolve token & device ID on mount
  useEffect(() => {
    const timer = setTimeout(() => {
      const devId = getOrCreateDeviceId();
      setDeviceId(devId);

      const resolved =
        urlToken || safeGetStorage(TOKEN_STORAGE_KEY) || "";
      if (resolved) {
        setToken(resolved);
      } else {
        setLoading(false);
        setErrorMsg(
          "Token karyawan tidak ditemukan. Silakan pindai QR Code pribadi Anda."
        );
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [urlToken]);

  const fetchServerStatus = useCallback(
    async (tk: string, devId?: string, opts?: { silent?: boolean }) => {
      if (!tk) {
        setLoading(false);
        setErrorMsg(
          "Token karyawan tidak ditemukan. Silakan pindai QR Code pribadi Anda."
        );
        return;
      }

      const silent = Boolean(opts?.silent);
      try {
        if (!silent) {
          setLoading(true);
          setErrorMsg("");
        }
        const headers: Record<string, string> = {
          "X-Employee-Token": tk,
        };
        if (devId) {
          headers["X-Device-Id"] = devId;
        }
        const res = await fetch("/api/server-status", {
          cache: "no-store",
          headers,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 429) {
            throw new Error(
              data.error ||
                "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi."
            );
          }
          throw new Error(data.error || "Gagal memuat data karyawan.");
        }

        const typed = data as ServerStatusResponse;
        safeSetStorage(TOKEN_STORAGE_KEY, tk);
        if (
          typeof window !== "undefined" &&
          new URLSearchParams(window.location.search).has("token")
        ) {
          window.history.replaceState(null, "", "/absen");
        }
        setStatusData(typed);
        setServerBaseEpoch(typed.serverWib.epochMs);
        const nowMs = Date.now();
        setClientSyncTime(nowMs);
        setNowTick(nowMs);
        setLeaveDate((prev) => prev || typed.serverWib.dateStr);

        if (typed.state.activeShift) {
          setSelectedShiftId(typed.state.activeShift.id);
        } else {
          const openShifts = typed.shifts.filter(
            (s) =>
              s.window_state === "ON_TIME" || s.window_state === "LATE_ALLOWED"
          );
          if (openShifts.length === 1) {
            setSelectedShiftId(openShifts[0].id);
          }
        }
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error ? err.message : "Terjadi kesalahan jaringan."
          );
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!token || !deviceId) return;
    const timer = setTimeout(() => {
      void fetchServerStatus(token, deviceId);
    }, 0);
    return () => clearTimeout(timer);
  }, [token, deviceId, fetchServerStatus]);

  // Tick server WIB clock every second
  useEffect(() => {
    if (!serverBaseEpoch) return;
    const id = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [serverBaseEpoch]);

  // Refresh server status periodically (every 30s), paused while camera modal is open
  useEffect(() => {
    if (!token || !deviceId || cameraOpen) return;
    const id = setInterval(() => {
      void fetchServerStatus(token, deviceId, { silent: true });
    }, 30000);
    return () => clearInterval(id);
  }, [token, deviceId, cameraOpen, fetchServerStatus]);

  const refreshGps = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsLoading(false);
      setGpsError("Browser HP tidak mendukung GPS / Geolocation.");
      return;
    }

    setGpsLoading(true);
    setGpsError("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          updatedAt: Date.now(),
        });
        setGpsLoading(false);
      },
      (err) => {
        let msg = "Gagal membaca lokasi GPS.";
        if (err.code === err.PERMISSION_DENIED) {
          msg = "Izin lokasi GPS ditolak. Aktifkan izin lokasi di browser.";
        } else if (err.code === err.TIMEOUT) {
          msg = "Timeout membaca GPS. Coba refresh lokasi di area terbuka.";
        }
        setGpsError(msg);
        setGpsLoading(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      refreshGps();
    }, 0);
    return () => clearTimeout(timer);
  }, [refreshGps]);

  const currentServerDate = useMemo(() => {
    if (!serverBaseEpoch) return null;
    const elapsed = Math.max(0, nowTick - clientSyncTime);
    return new Date(serverBaseEpoch + elapsed);
  }, [serverBaseEpoch, nowTick, clientSyncTime]);

  const serverClockParts = useMemo(() => {
    if (!currentServerDate) return null;
    return getWibParts(currentServerDate);
  }, [currentServerDate]);

  const distanceMeters = useMemo(() => {
    if (!gps || !statusData) return null;
    return haversineDistanceMeters(
      gps.latitude,
      gps.longitude,
      statusData.store.latitude,
      statusData.store.longitude
    );
  }, [gps, statusData]);

  const gpsIsValid = useMemo(() => {
    if (!gps || distanceMeters === null || !statusData) return false;
    return (
      gps.accuracy <= 100 &&
      distanceMeters <= statusData.store.max_radius_meters
    );
  }, [gps, distanceMeters, statusData]);

  const liveShifts = useMemo(() => {
    if (!statusData) return [];
    if (!serverClockParts) return statusData.shifts;
    return statusData.shifts.map((s) =>
      evaluateShiftWindow(s, serverClockParts.secondsSinceMidnight)
    );
  }, [statusData, serverClockParts]);

  const openShifts = useMemo(() => {
    return liveShifts.filter(
      (s) => s.window_state === "ON_TIME" || s.window_state === "LATE_ALLOWED"
    );
  }, [liveShifts]);

  const chosenShift: EvaluatedShift | null = useMemo(() => {
    if (!statusData) return null;
    if (statusData.state.activeShift) {
      return (
        liveShifts.find((s) => s.id === statusData.state.activeShift?.id) ||
        statusData.state.activeShift
      );
    }
    return openShifts.find((s) => s.id === selectedShiftId) || null;
  }, [statusData, liveShifts, openShifts, selectedShiftId]);

  const isDifferentDevice = Boolean(statusData?.employee.is_different_device);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setVideoReady(false);
  }, []);

  useEffect(() => {
    return () => {
      cameraOpenRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    return () => {
      if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
    };
  }, [capturedPreviewUrl]);

  useEffect(() => {
    if (!cameraOpen || capturedPreviewUrl) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
    }
  }, [cameraOpen, capturedPreviewUrl]);

  const openCameraForAction = useCallback(
    async (action: AttendanceType) => {
      setErrorMsg("");
      setSuccessMsg("");

      if (action === "CLOCK_IN" && !chosenShift) {
        setErrorMsg("Pilih shift terlebih dahulu sebelum absen masuk.");
        return;
      }

      if (!gps) {
        setErrorMsg("Lokasi GPS belum terbaca. Tekan Refresh Lokasi GPS.");
        return;
      }
      if (gps.accuracy > 100) {
        setErrorMsg(
          `Akurasi GPS terlalu lemah (${Math.round(
            gps.accuracy
          )} m). Maksimal 100 m.`
        );
        return;
      }
      if (
        distanceMeters !== null &&
        statusData &&
        distanceMeters > statusData.store.max_radius_meters
      ) {
        setErrorMsg(
          `Anda berada ${distanceMeters} m dari toko (maksimal ${statusData.store.max_radius_meters} m).`
        );
        return;
      }

      stopCamera();
      setActiveAction(action);
      setCapturedBlob(null);
      if (capturedPreviewUrl) {
        URL.revokeObjectURL(capturedPreviewUrl);
        setCapturedPreviewUrl("");
      }
      setChallengeText(
        LIVENESS_CHALLENGES[
          Math.floor(Math.random() * LIVENESS_CHALLENGES.length)
        ]
      );
      setCameraError("");
      cameraOpenRef.current = true;
      setCameraOpen(true);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraError("Browser HP ini tidak mendukung akses kamera langsung.");
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 1280 } },
          audio: false,
        });
        if (!cameraOpenRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      } catch {
        setCameraError(
          "Kamera depan tidak dapat diakses. Pastikan izin kamera diaktifkan."
        );
      }
    },
    [chosenShift, gps, distanceMeters, statusData, capturedPreviewUrl, stopCamera]
  );

  const handleActionButtonClick = (action: AttendanceType) => {
    openCameraForAction(action);
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !statusData || !gps || !activeAction) return;
    if (video.readyState < 2 || video.videoWidth === 0) {
      setCameraError("Kamera belum siap. Tunggu sebentar lalu coba lagi.");
      return;
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const targetWidth = Math.min(720, vw);
    const scale = targetWidth / vw;
    const targetHeight = Math.round(vh * scale);

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Draw camera frame un-mirrored (natural orientation)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(video, 0, 0, targetWidth, targetHeight);

    // Explicitly reset transform before drawing watermark text (anti-mirror guarantee)
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const wibDisplay =
      serverClockParts?.displayStr || statusData.serverWib.displayStr;
    const shiftName = chosenShift?.name || "-";

    let statusPreview = "TEPAT WAKTU";
    if (activeAction === "CLOCK_IN" && chosenShift) {
      statusPreview =
        chosenShift.window_state === "ON_TIME"
          ? "TEPAT WAKTU"
          : `TERLAMBAT ABSEN ${formatLateDuration(
              chosenShift.late_seconds,
              chosenShift.late_minutes
            )}`;
    } else if (activeAction === "CLOCK_OUT") {
      statusPreview = "NORMAL";
    }

    const lines: Array<{ text: string; color: string; bold?: boolean }> = [
      {
        text: `${statusData.employee.name} - ${statusData.employee.role}`,
        color: "#ffffff",
        bold: true,
      },
      {
        text: `${ACTION_META[activeAction].shortLabel} | ${shiftName} | ${statusPreview}`,
        color: "#fde68a",
        bold: true,
      },
      {
        text: `Waktu: ${wibDisplay}`,
        color: "#e7e5e4",
      },
      {
        text: `Jarak: ${distanceMeters ?? 0} m dari ${statusData.store.store_name} (${gps.latitude.toFixed(5)}, ${gps.longitude.toFixed(5)})`,
        color: "#e7e5e4",
      },
    ];

    if (isDifferentDevice) {
      lines.push({
        text: "PERINGATAN: PERANGKAT BERBEDA",
        color: "#fca5a5",
        bold: true,
      });
    }

    const fontSize = Math.max(12, Math.round(targetWidth * 0.025));
    const lineHeight = Math.round(fontSize * 1.42);
    const padX = Math.round(targetWidth * 0.03);
    const padY = Math.round(fontSize * 0.85);
    const bannerHeight = padY * 2 + lines.length * lineHeight;

    ctx.fillStyle = "rgba(20, 14, 10, 0.78)";
    ctx.fillRect(0, targetHeight - bannerHeight, targetWidth, bannerHeight);

    ctx.textBaseline = "top";
    lines.forEach((line, idx) => {
      ctx.font = `${line.bold ? "700" : "500"} ${fontSize}px sans-serif`;
      ctx.fillStyle = line.color;
      ctx.fillText(
        line.text,
        padX,
        targetHeight - bannerHeight + padY + idx * lineHeight,
        targetWidth - padX * 2
      );
    });

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError("Gagal memproses foto selfie. Silakan coba lagi.");
          return;
        }
        setCapturedBlob(blob);
        const url = URL.createObjectURL(blob);
        setCapturedPreviewUrl(url);
        stopCamera();
      },
      "image/jpeg",
      0.8
    );
  };

  const handleRetake = () => {
    if (activeAction) {
      openCameraForAction(activeAction);
    }
  };

  const handleCloseCamera = () => {
    cameraOpenRef.current = false;
    stopCamera();
    setCameraOpen(false);
    setActiveAction(null);
    setCapturedBlob(null);
    setCameraError("");
    setErrorMsg("");
    if (capturedPreviewUrl) {
      URL.revokeObjectURL(capturedPreviewUrl);
      setCapturedPreviewUrl("");
    }
  };

  const handleSubmitAttendance = async () => {
    if (submittingRef.current) return;
    if (!capturedBlob || !activeAction || !gps || !token || !deviceId) return;
    const submittedAction = activeAction;

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg("");

    try {
      const formData = new FormData();
      formData.append("token", token);
      formData.append("attendance_type", submittedAction);
      if (chosenShift) {
        formData.append("shift_id", chosenShift.id);
      }
      formData.append("latitude", String(gps.latitude));
      formData.append("longitude", String(gps.longitude));
      formData.append("gps_accuracy", String(gps.accuracy));
      formData.append("device_id", deviceId);
      formData.append("photo", capturedBlob, "selfie.jpg");

      const res = await fetch("/api/attendance", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409) {
          void fetchServerStatus(token, deviceId, { silent: true });
          throw new Error(data.error || "Absensi hari ini sudah tercatat.");
        }
        if (res.status === 413) {
          throw new Error(
            data.error ||
              "Ukuran foto terlalu besar (maksimal 2 MB). Silakan foto ulang."
          );
        }
        if (res.status === 429) {
          throw new Error(
            data.error ||
              "Terlalu banyak percobaan. Tunggu beberapa saat lalu coba lagi."
          );
        }
        throw new Error(data.error || "Gagal menyimpan absensi.");
      }

      handleCloseCamera();
      setSuccessMsg(`${ACTION_META[submittedAction].label} berhasil dicatat.`);
      await fetchServerStatus(token, deviceId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal mengirim absensi."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || leaveSubmitting) return;
    setLeaveSubmitting(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const res = await fetch("/api/leave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          type: leaveType,
          date: leaveDate,
          reason: leaveReason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429) {
          throw new Error(
            data.error ||
              "Terlalu banyak pengajuan. Tunggu beberapa menit lalu coba lagi."
          );
        }
        throw new Error(data.error || "Gagal mengirim pengajuan.");
      }
      setLeaveReason("");
      setSuccessMsg("Pengajuan berhasil dikirim dan dicatat.");
      await fetchServerStatus(token, deviceId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal mengirim izin.");
    } finally {
      setLeaveSubmitting(false);
    }
  };

  if (loading && !statusData) {
    return (
      <main className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <RefreshCw className="w-8 h-8 text-[#4a2c18] animate-spin mb-3" />
        <p className="text-sm text-stone-600">
          Menghubungkan ke server absensi...
        </p>
      </main>
    );
  }

  if (!statusData) {
    return (
      <main className="flex-1 flex flex-col items-center justify-center p-6 max-w-md mx-auto w-full text-center">
        <div className="w-14 h-14 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center mb-4">
          <AlertTriangle className="w-7 h-7" />
        </div>
        <h1 className="text-lg font-bold text-stone-900">Akses Tidak Valid</h1>
        <p className="text-sm text-stone-600 mt-2">
          {errorMsg || "Silakan scan ulang QR Code pribadi Anda dari Owner."}
        </p>
        <Link
          href="/"
          className="mt-6 px-4 py-2.5 rounded-xl bg-[#4a2c18] text-white text-sm font-medium"
        >
          Kembali ke Beranda
        </Link>
      </main>
    );
  }

  return (
    <main className="flex-1 max-w-md mx-auto w-full pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      {/* Header */}
      <header className="bg-[#4a2c18] text-amber-50 px-4 sm:px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-6 rounded-b-3xl shadow-md">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-900/60 flex items-center justify-center shrink-0">
              <Coffee className="w-5 h-5 text-amber-200" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-amber-200/80 font-medium truncate">
                {statusData.store.store_name}
              </p>
              <h1 className="text-base font-bold leading-tight truncate">
                {statusData.employee.name}
              </h1>
            </div>
          </div>
          <span className="text-xs px-2.5 py-1 rounded-full bg-amber-900/70 text-amber-100 font-medium shrink-0">
            {statusData.employee.role}
          </span>
        </div>

        {/* Server WIB Clock */}
        <div className="mt-4 bg-black/20 rounded-2xl px-3.5 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="flex items-center gap-2 text-amber-100">
            <Clock className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-xs font-medium">Waktu Server WIB</span>
          </div>
          <span className="font-mono text-xs sm:text-sm font-bold text-white tabular-nums">
            {serverClockParts?.displayStr || statusData.serverWib.displayStr}
          </span>
        </div>
      </header>

      <div className="px-3.5 sm:px-4 -mt-3 space-y-3.5 sm:space-y-4">
        {/* Tab Switcher */}
        <div className="bg-white rounded-2xl p-1.5 shadow-sm border border-stone-200 grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab("absen")}
            className={`py-2 px-2 rounded-xl text-xs min-[360px]:text-sm font-semibold transition-colors ${
              activeTab === "absen"
                ? "bg-[#4a2c18] text-white"
                : "text-stone-600 hover:bg-stone-100"
            }`}
          >
            Absensi Harian
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("izin")}
            className={`py-2 px-2 rounded-xl text-xs min-[360px]:text-sm font-semibold transition-colors ${
              activeTab === "izin"
                ? "bg-[#4a2c18] text-white"
                : "text-stone-600 hover:bg-stone-100"
            }`}
          >
            Izin / Tukar Shift
          </button>
        </div>

        {isDifferentDevice && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-3.5 flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <p className="text-xs text-red-800 leading-relaxed">
              <strong>Perangkat Berbeda Terdeteksi:</strong> Absensi tetap
              diizinkan, namun status perangkat berbeda akan dicatat di log
              Admin.
            </p>
          </div>
        )}

        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-800 rounded-2xl p-3.5 text-xs font-medium flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span className="min-w-0 break-words">{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl p-3.5 text-xs font-medium flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span className="min-w-0 break-words">{successMsg}</span>
          </div>
        )}

        {activeTab === "absen" ? (
          <>
            {/* GPS Card */}
            <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-stone-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-[#4a2c18] shrink-0" />
                  <h2 className="text-sm font-bold text-stone-900">
                    Lokasi GPS Anda
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={refreshGps}
                  disabled={gpsLoading}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-800 disabled:opacity-50 shrink-0"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${gpsLoading ? "animate-spin" : ""}`}
                  />
                  Refresh GPS
                </button>
              </div>

              {gpsError ? (
                <p className="text-xs text-red-600 font-medium">{gpsError}</p>
              ) : gps ? (
                <div className="grid grid-cols-1 min-[340px]:grid-cols-2 gap-2 text-xs">
                  <div
                    className={`p-2.5 rounded-xl border ${
                      distanceMeters !== null &&
                      distanceMeters <= statusData.store.max_radius_meters
                        ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                        : "bg-red-50 border-red-200 text-red-900"
                    }`}
                  >
                    <p className="text-[11px] opacity-75">Jarak ke Toko</p>
                    <p className="font-bold text-sm mt-0.5 tabular-nums">
                      {distanceMeters ?? "-"} m{" "}
                      <span className="font-normal text-[11px]">
                        (maks {statusData.store.max_radius_meters} m)
                      </span>
                    </p>
                  </div>
                  <div
                    className={`p-2.5 rounded-xl border ${
                      gps.accuracy <= 100
                        ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                        : "bg-red-50 border-red-200 text-red-900"
                    }`}
                  >
                    <p className="text-[11px] opacity-75">Akurasi GPS</p>
                    <p className="font-bold text-sm mt-0.5 tabular-nums">
                      ±{Math.round(gps.accuracy)} m{" "}
                      <span className="font-normal text-[11px]">
                        (maks 100 m)
                      </span>
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-stone-500">Membaca koordinat GPS...</p>
              )}
            </section>

            {/* State Machine Action Card */}
            <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-stone-200 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-stone-900">
                  Aksi Absensi
                </h2>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-100 text-[#4a2c18] shrink-0">
                  {statusData.state.stage === "NOT_CLOCKED_IN"
                    ? "Belum Absen Masuk"
                    : statusData.state.stage === "WORKING"
                      ? "Sedang Bekerja"
                      : "Absensi Selesai"}
                </span>
              </div>

              {statusData.state.stage === "NOT_CLOCKED_IN" &&
                openShifts.length > 0 && (
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-stone-700">
                      Pilih Shift Aktif
                    </label>
                    <div className="grid gap-2">
                      {openShifts.map((shift) => {
                        const selected = selectedShiftId === shift.id;
                        return (
                          <button
                            key={shift.id}
                            type="button"
                            onClick={() => setSelectedShiftId(shift.id)}
                            className={`text-left p-3 rounded-xl border transition-all ${
                              selected
                                ? "border-[#4a2c18] bg-amber-50/70 ring-1 ring-[#4a2c18]"
                                : "border-stone-200 hover:bg-stone-50"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-sm text-stone-900 truncate min-w-0">
                                {shift.name}
                              </span>
                              <span
                                className={`text-[11px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                                  shift.window_state === "ON_TIME"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-red-100 text-red-700"
                                }`}
                              >
                                {shift.window_state === "ON_TIME"
                                  ? "TEPAT WAKTU"
                                  : `TELAT ${formatLateDuration(
                                      shift.late_seconds,
                                      shift.late_minutes
                                    )}`}
                              </span>
                            </div>
                            <p className="text-xs text-stone-500 mt-1">
                              Buka {formatShortTime(shift.open_time)} • Batas tepat
                              waktu {formatShortTime(shift.on_time_deadline)}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

              {statusData.state.clockInLockReason && (
                <div className="bg-stone-100 border border-stone-200 rounded-xl p-3.5 text-xs text-stone-700 font-medium">
                  {statusData.state.clockInLockReason}
                </div>
              )}

              {statusData.state.stage === "COMPLETED" && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-center space-y-1">
                  <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
                  <p className="text-sm font-bold text-emerald-900">
                    Absensi Hari Ini Selesai
                  </p>
                  <p className="text-xs text-emerald-700">
                    Absen masuk & keluar hari ini sudah tercatat. Terima kasih!
                  </p>
                </div>
              )}

              {statusData.state.allowedActions.length > 0 && (
                <div className="grid gap-2.5">
                  {statusData.state.allowedActions.map((action) => {
                    const meta = ACTION_META[action];
                    return (
                      <button
                        key={action}
                        type="button"
                        disabled={!gpsIsValid}
                        onClick={() => handleActionButtonClick(action)}
                        className={`w-full py-3.5 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-45 disabled:cursor-not-allowed ${meta.colorClass}`}
                      >
                        <Camera className="w-4 h-4 shrink-0" />
                        {meta.label}
                      </button>
                    );
                  })}
                  {!gpsIsValid && (
                    <p className="text-[11px] text-center text-red-600 font-medium">
                      Tombol aktif setelah GPS berada dalam radius toko dan
                      akurasi ≤ 100 m.
                    </p>
                  )}
                </div>
              )}
            </section>

            {/* Today's Timeline */}
            <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-stone-200 space-y-3">
              <h2 className="text-sm font-bold text-stone-900">
                Riwayat Absensi Hari Ini
              </h2>
              {statusData.todayAttendances.length === 0 ? (
                <p className="text-xs text-stone-500">
                  Belum ada catatan absensi hari ini.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {statusData.todayAttendances.map((item) => {
                    const shiftDeadline =
                      item.shifts?.on_time_deadline ||
                      statusData.shifts.find((s) => s.id === item.shift_id)
                        ?.on_time_deadline;
                    const lateSec = getLateSecondsFromRecord(
                      item.server_timestamp,
                      shiftDeadline,
                      item.late_minutes
                    );
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-stone-50 border border-stone-200"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-stone-900">
                            {ACTION_META[item.attendance_type].label}
                          </p>
                          <p className="text-[11px] text-stone-500 truncate">
                            {formatWibTimestamp(item.server_timestamp)} •{" "}
                            {item.distance_meters} m
                          </p>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 text-right ${
                            item.status === "TERLAMBAT"
                              ? "bg-red-100 text-red-700"
                              : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {item.status === "TERLAMBAT"
                            ? `TERLAMBAT ABSEN ${formatLateDuration(
                                lateSec,
                                item.late_minutes
                              )}`
                            : item.status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : (
          /* Leave Request Tab */
          <section className="space-y-4">
            <form
              onSubmit={handleSubmitLeave}
              className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-stone-200 space-y-3.5"
            >
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#4a2c18] shrink-0" />
                <h2 className="text-sm font-bold text-stone-900">
                  Ajukan Izin / Sakit / Tukar Shift
                </h2>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Jenis Pengajuan
                </label>
                <select
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                  className="w-full min-w-0 rounded-xl border border-stone-300 px-3 py-2.5 text-base sm:text-sm bg-white"
                >
                  <option value="IZIN">Izin</option>
                  <option value="SAKIT">Sakit</option>
                  <option value="TUKAR_SHIFT">Tukar Shift</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Tanggal
                </label>
                <input
                  type="date"
                  required
                  value={leaveDate}
                  onChange={(e) => setLeaveDate(e.target.value)}
                  className="w-full min-w-0 appearance-none rounded-xl border border-stone-300 px-3 py-2.5 text-base sm:text-sm bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Alasan / Keterangan
                </label>
                <textarea
                  required
                  minLength={3}
                  maxLength={500}
                  rows={3}
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Contoh: Demam tinggi, atau tukar shift dengan Andi"
                  className="w-full min-w-0 rounded-xl border border-stone-300 px-3 py-2.5 text-base sm:text-sm"
                />
                <p className="text-[11px] text-stone-400 text-right mt-1 tabular-nums">
                  {leaveReason.length}/500
                </p>
              </div>

              <button
                type="submit"
                disabled={leaveSubmitting}
                className="w-full py-3 rounded-xl bg-[#4a2c18] hover:bg-[#3a2112] text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                {leaveSubmitting ? "Mengirim..." : "Kirim Pengajuan"}
              </button>
            </form>

            <div className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-stone-200 space-y-2.5">
              <h3 className="text-sm font-bold text-stone-900">
                Riwayat Pengajuan Terbaru
              </h3>
              {statusData.recentLeaves.length === 0 ? (
                <p className="text-xs text-stone-500">Belum ada pengajuan.</p>
              ) : (
                statusData.recentLeaves.map((lv) => (
                  <div
                    key={lv.id}
                    className="p-3 rounded-xl bg-stone-50 border border-stone-200 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-stone-900">
                        {lv.type.replace("_", " ")} • {lv.date}
                      </p>
                      <p className="text-xs text-stone-600 mt-0.5 break-words">
                        {lv.reason}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                        lv.status === "APPROVED"
                          ? "bg-emerald-100 text-emerald-700"
                          : lv.status === "REJECTED"
                            ? "bg-red-100 text-red-700"
                            : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {lv.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </div>

      {/* Live Selfie Camera Modal */}
      {cameraOpen && activeAction && (
        <div className="fixed inset-0 z-50 h-[100dvh] bg-black flex flex-col">
          <div className="flex items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 bg-stone-950 text-white shrink-0">
            <div className="min-w-0">
              <p className="text-xs text-amber-300 font-semibold truncate">
                {ACTION_META[activeAction].label}
              </p>
              <p className="text-xs text-stone-400 truncate">
                Kamera Selfie Live (Anti-Galeri)
              </p>
            </div>
            <button
              type="button"
              onClick={handleCloseCamera}
              className="p-2 rounded-full bg-white/10 text-white shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 min-h-0 relative flex items-center justify-center bg-black overflow-hidden">
            {cameraError ? (
              <div className="p-6 text-center text-white space-y-3">
                <AlertTriangle className="w-10 h-10 text-red-400 mx-auto" />
                <p className="text-sm">{cameraError}</p>
              </div>
            ) : capturedPreviewUrl ? (
              <img
                src={capturedPreviewUrl}
                alt="Preview Selfie Ber-Watermark"
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={() => setVideoReady(true)}
                  onCanPlay={() => setVideoReady(true)}
                  className="max-h-full max-w-full object-contain"
                />
                <div className="absolute top-3 left-3 right-3 flex justify-center pointer-events-none">
                  <div className="bg-amber-500 text-stone-950 px-3.5 py-2 rounded-full text-xs font-bold shadow-lg flex items-center gap-1.5 text-center max-w-full">
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span className="truncate">Pose: {challengeText}</span>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] bg-stone-950 border-t border-stone-800 shrink-0 space-y-3">
            {errorMsg && (
              <div
                role="alert"
                className="bg-red-950/90 border border-red-500/60 text-red-100 rounded-xl p-3 text-xs font-medium flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <span className="min-w-0 break-words">{errorMsg}</span>
              </div>
            )}
            {!capturedPreviewUrl ? (
              <button
                type="button"
                disabled={Boolean(cameraError) || !videoReady}
                onClick={handleCapturePhoto}
                className="w-full py-3.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40"
              >
                <Camera className="w-5 h-5" />
                {videoReady ? "Ambil Foto Selfie" : "Menyiapkan Kamera..."}
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleRetake}
                  className="py-3.5 rounded-2xl bg-stone-800 text-white font-semibold text-sm disabled:opacity-50"
                >
                  Foto Ulang
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitAttendance}
                  className="py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-stone-950 font-bold text-sm disabled:opacity-50"
                >
                  {submitting ? "Mengirim..." : "Kirim Absensi"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
