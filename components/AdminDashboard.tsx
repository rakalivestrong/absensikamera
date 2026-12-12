"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import Link from "next/link";
import {
  ArrowLeft,
  Calendar,
  Check,
  Clock,
  Coffee,
  Copy,
  Download,
  Edit3,
  Eye,
  Lock,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Send,
  Settings,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  AttendanceRecord,
  Employee,
  Shift,
  StoreSettings,
} from "@/lib/types";
import {
  formatLateDuration,
  formatShortTime,
  formatWibTimestamp,
  getLateSecondsFromRecord,
  getWibParts,
} from "@/lib/time";

type AdminTab = "settings" | "employees" | "shifts" | "logs";

interface WaStatusMeta {
  provider: "fonnte" | "openwa" | "invalid";
  configured: boolean;
}

export default function AdminDashboard() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  const [tab, setTab] = useState<AdminTab>("settings");
  const [bannerMsg, setBannerMsg] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Store settings
  const [settings, setSettings] = useState<StoreSettings>({
    id: "",
    store_name: "Coffeeshop",
    latitude: -6.5971,
    longitude: 106.806,
    max_radius_meters: 50,
    owner_wa_number: "",
    max_break_minutes: 45,
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);
  const [waStatus, setWaStatus] = useState<WaStatusMeta | null>(null);
  const [testingWa, setTestingWa] = useState(false);
  const [waTestResult, setWaTestResult] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Employees & QR
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [qrDataUrls, setQrDataUrls] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string>("");
  const [newEmpName, setNewEmpName] = useState("");
  const [newEmpRole, setNewEmpRole] = useState("Barista");
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);

  // Shifts
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [shiftForm, setShiftForm] = useState<{
    name: string;
    open_time: string;
    on_time_deadline: string;
    is_active: boolean;
  }>({
    name: "",
    open_time: "07:00",
    on_time_deadline: "07:15",
    is_active: true,
  });
  const [editingShiftId, setEditingShiftId] = useState<string | null>(null);

  // Attendance logs
  const [logStart, setLogStart] = useState("");
  const [logEnd, setLogEnd] = useState("");
  const [logEmpId, setLogEmpId] = useState("");
  const [attendances, setAttendances] = useState<AttendanceRecord[]>([]);
  const [previewPhoto, setPreviewPhoto] = useState<AttendanceRecord | null>(
    null
  );
  const [photoLoadError, setPhotoLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    const initDates = async () => {
      const today = getWibParts().dateStr;
      if (!active) return;
      setLogStart(today);
      setLogEnd(today);
    };
    void initDates();
    return () => {
      active = false;
    };
  }, []);

  const showNotice = useCallback((type: "ok" | "err", text: string) => {
    setBannerMsg({ type, text });
    setTimeout(() => {
      setBannerMsg((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  }, []);

  const handleUnauthorized = useCallback(() => {
    setAuthenticated(false);
    setPreviewPhoto(null);
    setEditingEmp(null);
    setPhotoLoadError(false);
    setWaStatus(null);
    setWaTestResult(null);
    setBannerMsg(null);
    setLoginError("Sesi admin telah berakhir. Silakan masuk kembali.");
  }, []);

  useEffect(() => {
    fetch("/api/admin/login", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setAuthenticated(Boolean(d.authenticated));
      })
      .catch(() => {
        setAuthenticated(false);
      })
      .finally(() => setAuthChecked(true));
  }, []);

  const loadSettings = useCallback(async () => {
    const res = await fetch("/api/admin/settings", { cache: "no-store" });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showNotice("err", data.error || "Gagal memuat pengaturan toko.");
      return;
    }
    if (data.settings) setSettings(data.settings);
    if (
      data.wa_status &&
      typeof data.wa_status === "object" &&
      (data.wa_status.provider === "fonnte" ||
        data.wa_status.provider === "openwa" ||
        data.wa_status.provider === "invalid") &&
      typeof data.wa_status.configured === "boolean"
    ) {
      setWaStatus({
        provider: data.wa_status.provider,
        configured: data.wa_status.configured,
      });
    } else {
      setWaStatus(null);
    }
  }, [showNotice, handleUnauthorized]);

  const loadEmployees = useCallback(async () => {
    const res = await fetch("/api/admin/employees", { cache: "no-store" });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showNotice("err", data.error || "Gagal memuat data karyawan.");
      return;
    }
    const list = (data.employees || []) as Employee[];
    setEmployees(list);

    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    const entries = await Promise.all(
      list.map(async (emp) => {
        const url = `${origin}/absen?token=${emp.access_token}`;
        const dataUrl = await QRCode.toDataURL(url, {
          width: 360,
          margin: 2,
          color: { dark: "#29180d", light: "#ffffff" },
        });
        return [emp.id, dataUrl] as const;
      })
    );
    setQrDataUrls(Object.fromEntries(entries));
  }, [showNotice, handleUnauthorized]);

  const loadShifts = useCallback(async () => {
    const res = await fetch("/api/admin/shifts", { cache: "no-store" });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showNotice("err", data.error || "Gagal memuat jadwal shift.");
      return;
    }
    setShifts(data.shifts || []);
  }, [showNotice, handleUnauthorized]);

  const loadAttendances = useCallback(async () => {
    if (!logStart || !logEnd) return;
    const params = new URLSearchParams({
      start: logStart,
      end: logEnd,
    });
    if (logEmpId) params.set("employeeId", logEmpId);
    const res = await fetch(`/api/admin/attendances?${params.toString()}`, {
      cache: "no-store",
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showNotice("err", data.error || "Gagal memuat log absensi.");
      return;
    }
    setAttendances(data.attendances || []);
  }, [logStart, logEnd, logEmpId, showNotice, handleUnauthorized]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    const timer = setTimeout(() => {
      if (!active) return;
      void loadSettings();
      void loadEmployees();
      void loadShifts();
      void loadAttendances();
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    authenticated,
    loadSettings,
    loadEmployees,
    loadShifts,
    loadAttendances,
  ]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError("");
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        const retryAfter = res.headers.get("Retry-After");
        const retryHint =
          retryAfter && /^\d+$/.test(retryAfter)
            ? ` Coba lagi dalam ${Math.max(1, Math.ceil(Number(retryAfter) / 60))} menit.`
            : "";
        setLoginError(
          data.error ||
            `Terlalu banyak percobaan login.${retryHint || " Silakan coba lagi nanti."}`
        );
      } else if (res.status === 503) {
        setLoginError(
          data.error ||
            "Konfigurasi autentikasi server belum lengkap. Hubungi administrator."
        );
      } else if (!res.ok) {
        setLoginError(data.error || "Login gagal.");
      } else {
        setAuthenticated(true);
        setPassword("");
        setLoginError("");
      }
    } catch {
      setLoginError("Kesalahan jaringan.");
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/admin/login", { method: "DELETE" });
    } finally {
      setAuthenticated(false);
      setLoginError("");
      setPreviewPhoto(null);
      setEditingEmp(null);
      setPhotoLoadError(false);
      setWaStatus(null);
      setWaTestResult(null);
    }
  };

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      showNotice("err", "Browser tidak mendukung GPS.");
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSettings((prev) => ({
          ...prev,
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        }));
        setLocatingGps(false);
        showNotice(
          "ok",
          `Koordinat toko diperbarui (akurasi ±${Math.round(
            pos.coords.accuracy
          )} m). Jangan lupa klik Simpan.`
        );
      },
      () => {
        setLocatingGps(false);
        showNotice("err", "Gagal membaca GPS perangkat.");
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan pengaturan.");
      setSettings(data.settings);
      showNotice("ok", "Pengaturan toko berhasil disimpan.");
    } catch (err) {
      showNotice(
        "err",
        err instanceof Error ? err.message : "Gagal menyimpan pengaturan."
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestWhatsApp = async () => {
    if (testingWa || !waStatus?.configured) return;
    setTestingWa(true);
    setWaTestResult(null);
    try {
      const res = await fetch("/api/admin/settings/test-wa", {
        method: "POST",
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        const retryAfter = res.headers.get("Retry-After");
        const retryHint =
          retryAfter && /^\d+$/.test(retryAfter)
            ? ` Coba lagi dalam ${Math.max(1, Math.ceil(Number(retryAfter) / 60))} menit.`
            : "";
        setWaTestResult({
          type: "err",
          text:
            data.error ||
            `Terlalu banyak permintaan tes WA.${retryHint || " Silakan coba lagi nanti."}`,
        });
        return;
      }
      if (!res.ok) {
        setWaTestResult({
          type: "err",
          text: data.error || "Gagal mengirim pesan tes WhatsApp.",
        });
        return;
      }
      const resolvedProvider =
        data.provider === "openwa" || data.provider === "fonnte"
          ? data.provider
          : waStatus.provider;
      const providerLabel =
        resolvedProvider === "openwa"
          ? "OpenWA"
          : resolvedProvider === "fonnte"
            ? "Fonnte"
            : "gateway WA";
      setWaTestResult({
        type: "ok",
        text: `Pesan tes berhasil dikirim ke WA Owner via ${providerLabel}.`,
      });
    } catch {
      setWaTestResult({
        type: "err",
        text: "Kesalahan jaringan saat mengirim pesan tes WhatsApp.",
      });
    } finally {
      setTestingWa(false);
    }
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch("/api/admin/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newEmpName,
          role: newEmpRole,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menambah karyawan.");
      setNewEmpName("");
      await loadEmployees();
      showNotice("ok", "Karyawan baru ditambahkan beserta QR permanen.");
    } catch (err) {
      showNotice(
        "err",
        err instanceof Error ? err.message : "Gagal menambah karyawan."
      );
    }
  };

  const handleUpdateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    try {
      const res = await fetch("/api/admin/employees", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingEmp),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal memperbarui karyawan.");
      setEditingEmp(null);
      await loadEmployees();
      showNotice("ok", "Data karyawan diperbarui.");
    } catch (err) {
      showNotice(
        "err",
        err instanceof Error ? err.message : "Gagal memperbarui karyawan."
      );
    }
  };

  const handleResetTokenDevice = async (emp: Employee) => {
    if (
      !confirm(
        `Reset Link/QR & Perangkat untuk ${emp.name}? QR lama tidak akan berlaku lagi.`
      )
    ) {
      return;
    }
    try {
      const res = await fetch("/api/admin/employees", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: emp.id,
          action: "reset_token_and_device",
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal reset.");
      await loadEmployees();
      showNotice(
        "ok",
        `Link/QR & device fingerprint ${emp.name} berhasil direset.`
      );
    } catch (err) {
      showNotice("err", err instanceof Error ? err.message : "Gagal reset.");
    }
  };

  const handleToggleEmployeeActive = async (emp: Employee) => {
    try {
      const res = await fetch("/api/admin/employees", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: emp.id, is_active: !emp.is_active }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Gagal mengubah status karyawan.");
      }
      await loadEmployees();
    } catch (err) {
      showNotice(
        "err",
        err instanceof Error ? err.message : "Gagal mengubah status karyawan."
      );
    }
  };

  const handleDeleteEmployee = async (emp: Employee) => {
    if (
      !confirm(
        `Hapus permanen "${emp.name}"? Link QR karyawan ini akan langsung tidak berlaku dan riwayat absensinya ikut terhapus.`
      )
    ) {
      return;
    }
    try {
      const res = await fetch(`/api/admin/employees?id=${emp.id}`, {
        method: "DELETE",
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Gagal menghapus karyawan.");
      }
      await loadEmployees();
      showNotice("ok", `Karyawan ${emp.name} & link QR berhasil dihapus.`);
    } catch (err) {
      showNotice(
        "err",
        err instanceof Error ? err.message : "Gagal menghapus karyawan."
      );
    }
  };

  const handleDownloadQr = (emp: Employee) => {
    const url = qrDataUrls[emp.id];
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = `QR-${emp.name.replace(/\s+/g, "_")}.png`;
    a.click();
  };

  const handleCopyLink = async (emp: Employee) => {
    const link = `${window.location.origin}/absen?token=${emp.access_token}`;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(link);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = link;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(textarea);
        if (!ok) throw new Error("Copy failed");
      }
      setCopiedId(emp.id);
      setTimeout(() => setCopiedId(""), 2000);
    } catch {
      showNotice("err", "Gagal menyalin link. Salin manual dari QR/browser.");
    }
  };

  const handleSaveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const method = editingShiftId ? "PUT" : "POST";
      const payload = editingShiftId
        ? { id: editingShiftId, ...shiftForm }
        : shiftForm;
      const res = await fetch("/api/admin/shifts", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan shift.");
      setEditingShiftId(null);
      setShiftForm({
        name: "",
        open_time: "07:00",
        on_time_deadline: "07:15",
        is_active: true,
      });
      await loadShifts();
      showNotice("ok", "Jadwal shift berhasil disimpan.");
    } catch (err) {
      showNotice(
        "err",
        err instanceof Error ? err.message : "Gagal menyimpan shift."
      );
    }
  };

  const handleDeleteShift = async (id: string) => {
    if (!confirm("Hapus shift ini?")) return;
    try {
      const res = await fetch(`/api/admin/shifts?id=${id}`, {
        method: "DELETE",
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Gagal menghapus shift.");
      }
      await loadShifts();
      showNotice("ok", "Shift dihapus.");
    } catch (err) {
      showNotice(
        "err",
        err instanceof Error ? err.message : "Gagal menghapus shift."
      );
    }
  };

  if (!authChecked) {
    return (
      <main className="flex-1 flex items-center justify-center p-6 text-sm text-stone-600">
        Memeriksa sesi admin...
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="flex-1 flex items-center justify-center p-4 sm:p-5">
        <div className="w-full max-w-sm bg-white rounded-2xl p-5 sm:p-6 shadow-md border border-stone-200 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#4a2c18] text-amber-100 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-stone-900">
                Dashboard Owner
              </h1>
              <p className="text-xs text-stone-500">
                Masuk dengan password admin
              </p>
            </div>
          </div>

          {loginError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium"
            >
              {loginError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Password Admin
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password..."
                className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-base sm:text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-2.5 rounded-xl bg-[#4a2c18] hover:bg-[#3a2112] text-white font-bold text-sm disabled:opacity-50"
            >
              {loginLoading ? "Memverifikasi..." : "Masuk Dashboard"}
            </button>
          </form>

          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-stone-500 hover:text-stone-800"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Kembali ke halaman karyawan
          </Link>
        </div>
      </main>
    );
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    {
      id: "settings",
      label: "Pengaturan Toko",
      icon: <Settings className="w-4 h-4" />,
    },
    {
      id: "employees",
      label: "Karyawan & QR",
      icon: <Users className="w-4 h-4" />,
    },
    { id: "shifts", label: "Shift", icon: <Clock className="w-4 h-4" /> },
    {
      id: "logs",
      label: "Log & Foto",
      icon: <Calendar className="w-4 h-4" />,
    },
  ];

  return (
    <div className="min-h-dvh bg-[#faf7f2] pb-[max(3rem,env(safe-area-inset-bottom))]">
      <header className="bg-[#4a2c18] text-amber-50 px-4 sm:px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-4 shadow-sm">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <Coffee className="w-6 h-6 text-amber-200 shrink-0" />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold leading-tight truncate">
                Admin Dashboard — {settings.store_name}
              </h1>
              <p className="text-[11px] sm:text-xs text-amber-200/80 truncate">
                Kelola toko, QR karyawan, shift & absensi
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/20 hover:bg-black/30 text-xs font-semibold shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Keluar
          </button>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-3.5 sm:px-4 mt-4 sm:mt-5 space-y-4 sm:space-y-5">
        {/* Nav Tabs */}
        <nav className="flex gap-2 overflow-x-auto no-scrollbar -mx-3.5 px-3.5 sm:mx-0 sm:px-0 pb-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 sm:gap-2 px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors shrink-0 ${
                tab === t.id
                  ? "bg-[#4a2c18] text-white border-[#4a2c18]"
                  : "bg-white text-stone-700 border-stone-200 hover:bg-stone-50"
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>

        {bannerMsg && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold ${
              bannerMsg.type === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-red-50 border-red-200 text-red-800"
            }`}
          >
            {bannerMsg.text}
          </div>
        )}

        {/* TAB 1: SETTINGS */}
        {tab === "settings" && (
          <form
            onSubmit={handleSaveSettings}
            className="bg-white rounded-2xl p-4 sm:p-5 border border-stone-200 shadow-sm space-y-4 max-w-2xl"
          >
            <h2 className="text-base font-bold text-stone-900">
              Pengaturan Lokasi & Operasional Toko
            </h2>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nama Coffeeshop
                </label>
                <input
                  type="text"
                  required
                  value={settings.store_name}
                  onChange={(e) =>
                    setSettings({ ...settings, store_name: e.target.value })
                  }
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nomor WA Pribadi Owner (628xxx)
                </label>
                <input
                  type="text"
                  inputMode="tel"
                  value={settings.owner_wa_number}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      owner_wa_number: e.target.value,
                    })
                  }
                  placeholder="6281234567890"
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm"
                />
              </div>
            </div>

            <div className="p-3.5 sm:p-4 rounded-xl bg-stone-50 border border-stone-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-xs font-bold text-stone-800">
                    Gateway WhatsApp
                  </span>
                  {waStatus ? (
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        waStatus.configured
                          ? "bg-emerald-100 text-emerald-800"
                          : waStatus.provider === "invalid"
                            ? "bg-red-100 text-red-700"
                            : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {waStatus.provider === "openwa"
                        ? "OpenWA"
                        : waStatus.provider === "fonnte"
                          ? "Fonnte"
                          : "Tidak valid"}{" "}
                      •{" "}
                      {waStatus.configured
                        ? "Terkonfigurasi"
                        : "Belum dikonfigurasi"}
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-stone-200 text-stone-700">
                      Status belum tersedia
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleTestWhatsApp}
                  disabled={testingWa || !waStatus?.configured}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4a2c18] hover:bg-[#3a2112] text-white text-xs font-bold disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                >
                  {testingWa ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {testingWa ? "Mengirim..." : "Kirim Tes WA"}
                </button>
              </div>
              <p className="text-[11px] text-stone-500 leading-relaxed">
                {waStatus?.configured
                  ? "Uji koneksi gateway dengan mengirim pesan tes ke Nomor WA Owner yang tersimpan."
                  : "Kredensial gateway WA diatur melalui environment variable server. Pastikan konfigurasi aktif lalu muat ulang halaman."}
              </p>
              {waTestResult && (
                <div
                  role={waTestResult.type === "err" ? "alert" : "status"}
                  className={`p-2.5 rounded-xl border text-xs font-medium ${
                    waTestResult.type === "ok"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                      : "bg-red-50 border-red-200 text-red-800"
                  }`}
                >
                  {waTestResult.text}
                </div>
              )}
            </div>

            <div className="p-3.5 sm:p-4 rounded-xl bg-stone-50 border border-stone-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-stone-800">
                  Koordinat GPS Toko
                </span>
                <button
                  type="button"
                  onClick={handleUseCurrentGps}
                  disabled={locatingGps}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {locatingGps
                    ? "Mengambil GPS..."
                    : "Gunakan Lokasi GPS Saya"}
                </button>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Latitude
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={settings.latitude}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        latitude: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Longitude
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={settings.longitude}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        longitude: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Radius Maksimal (meter)
                  </label>
                  <input
                    type="number"
                    min={10}
                    required
                    value={settings.max_radius_meters}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        max_radius_meters: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm bg-white"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#4a2c18] hover:bg-[#3a2112] text-white text-sm font-bold disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {savingSettings ? "Menyimpan..." : "Simpan Pengaturan"}
            </button>
          </form>
        )}

        {/* TAB 2: EMPLOYEES & QR */}
        {tab === "employees" && (
          <div className="space-y-4 sm:space-y-5">
            <form
              onSubmit={handleAddEmployee}
              className="bg-white rounded-2xl p-4 sm:p-5 border border-stone-200 shadow-sm space-y-3"
            >
              <h2 className="text-sm font-bold text-stone-900">
                Tambah Karyawan Baru
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Nama Lengkap"
                  value={newEmpName}
                  onChange={(e) => setNewEmpName(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm"
                />
                <select
                  value={newEmpRole}
                  onChange={(e) => setNewEmpRole(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm bg-white"
                >
                  <option value="Barista">Barista</option>
                  <option value="Kasir">Kasir</option>
                  <option value="Kitchen">Kitchen</option>
                  <option value="Head Bar">Head Bar</option>
                </select>
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#4a2c18] hover:bg-[#3a2112] text-white text-sm font-bold px-4 py-2.5 sm:py-2"
                >
                  <Plus className="w-4 h-4" />
                  Tambah
                </button>
              </div>
            </form>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {employees.map((emp) => (
                <div
                  key={emp.id}
                  className={`bg-white rounded-2xl p-4 border shadow-sm space-y-3 ${
                    emp.is_active
                      ? "border-stone-200"
                      : "border-red-200 opacity-75"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-bold text-stone-900 text-sm truncate">
                        {emp.name}
                      </h3>
                      <p className="text-xs text-stone-500">{emp.role}</p>
                      <p className="text-[11px] text-stone-400 mt-0.5 truncate">
                        Device:{" "}
                        {emp.registered_device_id
                          ? `${emp.registered_device_id.slice(0, 12)}...`
                          : "Belum terdaftar"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleEmployeeActive(emp)}
                      className={`text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 ${
                        emp.is_active
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-red-100 text-red-700"
                      }`}
                    >
                      {emp.is_active ? "Aktif" : "Nonaktif"}
                    </button>
                  </div>

                  {qrDataUrls[emp.id] && (
                    <div className="flex justify-center bg-stone-50 rounded-xl p-3 border border-stone-200">
                      <img
                        src={qrDataUrls[emp.id]}
                        alt={`QR ${emp.name}`}
                        className="w-40 h-40 object-contain"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadQr(emp)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-stone-900 text-white text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      Download QR
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyLink(emp)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-semibold"
                    >
                      {copiedId === emp.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          Tersalin
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 shrink-0" />
                          Copy Link
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1 border-t border-stone-100">
                    <button
                      type="button"
                      onClick={() => setEditingEmp(emp)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-[#4a2c18] text-xs font-semibold"
                    >
                      <Edit3 className="w-3.5 h-3.5 shrink-0" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResetTokenDevice(emp)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg bg-amber-50/60 hover:bg-amber-100/70 text-stone-700 text-xs font-semibold whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                      Reset QR & HP
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEmployee(emp)}
                      title="Hapus Karyawan & Link QR"
                      className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      Hapus
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Edit Employee Modal */}
            {editingEmp && (
              <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                <form
                  onSubmit={handleUpdateEmployee}
                  className="bg-white rounded-t-2xl sm:rounded-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full max-w-sm space-y-3 max-h-[90dvh] overflow-y-auto"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-stone-900">Edit Karyawan</h3>
                    <button
                      type="button"
                      onClick={() => setEditingEmp(null)}
                      className="p-1 text-stone-400 hover:text-stone-700"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={editingEmp.name}
                    onChange={(e) =>
                      setEditingEmp({ ...editingEmp, name: e.target.value })
                    }
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm"
                  />
                  <select
                    value={editingEmp.role}
                    onChange={(e) =>
                      setEditingEmp({ ...editingEmp, role: e.target.value })
                    }
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm bg-white"
                  >
                    <option value="Barista">Barista</option>
                    <option value="Kasir">Kasir</option>
                    <option value="Kitchen">Kitchen</option>
                    <option value="Head Bar">Head Bar</option>
                  </select>
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-[#4a2c18] text-white text-sm font-bold"
                  >
                    Simpan Perubahan
                  </button>
                </form>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: SHIFTS */}
        {tab === "shifts" && (
          <div className="grid lg:grid-cols-3 gap-5">
            <form
              onSubmit={handleSaveShift}
              className="bg-white rounded-2xl p-4 sm:p-5 border border-stone-200 shadow-sm space-y-3 h-fit"
            >
              <h2 className="text-sm font-bold text-stone-900">
                {editingShiftId ? "Edit Shift" : "Tambah Jadwal Shift"}
              </h2>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nama Shift
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Shift Pagi"
                  value={shiftForm.name}
                  onChange={(e) =>
                    setShiftForm({ ...shiftForm, name: e.target.value })
                  }
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm"
                />
              </div>
              <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-3">
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Jam Buka Absen
                  </label>
                  <input
                    type="time"
                    required
                    value={formatShortTime(shiftForm.open_time)}
                    onChange={(e) =>
                      setShiftForm({ ...shiftForm, open_time: e.target.value })
                    }
                    className="w-full min-w-0 appearance-none rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm bg-white"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Batas Tepat Waktu
                  </label>
                  <input
                    type="time"
                    required
                    value={formatShortTime(shiftForm.on_time_deadline)}
                    onChange={(e) =>
                      setShiftForm({
                        ...shiftForm,
                        on_time_deadline: e.target.value,
                      })
                    }
                    className="w-full min-w-0 appearance-none rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-sm bg-white"
                  />
                </div>
              </div>

              <p className="text-[11px] text-stone-500 leading-relaxed">
                Karyawan yang absen melewati batas tepat waktu tetap bisa absen
                masuk, dengan status keterlambatan dihitung jam, menit, dan
                detiknya.
              </p>

              <label className="flex items-center gap-2 text-xs font-semibold text-stone-800">
                <input
                  type="checkbox"
                  checked={shiftForm.is_active}
                  onChange={(e) =>
                    setShiftForm({ ...shiftForm, is_active: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#4a2c18] shrink-0"
                />
                Shift Aktif
              </label>

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-[#4a2c18] text-white text-sm font-bold"
                >
                  {editingShiftId ? "Update Shift" : "Tambah Shift"}
                </button>
                {editingShiftId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingShiftId(null);
                      setShiftForm({
                        name: "",
                        open_time: "07:00",
                        on_time_deadline: "07:15",
                        is_active: true,
                      });
                    }}
                    className="px-4 py-2.5 rounded-xl bg-stone-200 text-stone-700 text-sm font-semibold"
                  >
                    Batal
                  </button>
                )}
              </div>
            </form>

            <div className="lg:col-span-2 space-y-3">
              {shifts.map((s) => (
                <div
                  key={s.id}
                  className="bg-white rounded-2xl p-4 border border-stone-200 shadow-sm flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      <h3 className="font-bold text-stone-900 text-sm">
                        {s.name}
                      </h3>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          s.is_active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-stone-200 text-stone-600"
                        }`}
                      >
                        {s.is_active ? "Aktif" : "Nonaktif"}
                      </span>
                    </div>
                    <p className="text-xs text-stone-600 mt-1">
                      Buka: <strong>{formatShortTime(s.open_time)}</strong> •
                      Batas tepat waktu:{" "}
                      <strong>{formatShortTime(s.on_time_deadline)}</strong>
                    </p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingShiftId(s.id);
                        setShiftForm({
                          name: s.name,
                          open_time: s.open_time,
                          on_time_deadline: s.on_time_deadline,
                          is_active: s.is_active,
                        });
                      }}
                      className="p-2 rounded-lg bg-amber-50 text-[#4a2c18]"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteShift(s.id)}
                      className="p-2 rounded-lg bg-red-50 text-red-700"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: LOG ABSENSI & FOTO */}
        {tab === "logs" && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl p-4 border border-stone-200 shadow-sm grid grid-cols-2 sm:flex sm:flex-wrap items-end gap-3">
              <div className="min-w-0">
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Dari Tanggal
                </label>
                <input
                  type="date"
                  value={logStart}
                  onChange={(e) => setLogStart(e.target.value)}
                  className="w-full min-w-0 appearance-none rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-xs bg-white"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Sampai Tanggal
                </label>
                <input
                  type="date"
                  value={logEnd}
                  onChange={(e) => setLogEnd(e.target.value)}
                  className="w-full min-w-0 appearance-none rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-xs bg-white"
                />
              </div>
              <div className="col-span-2 sm:col-span-1 min-w-0">
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Filter Karyawan
                </label>
                <select
                  value={logEmpId}
                  onChange={(e) => setLogEmpId(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base sm:text-xs bg-white"
                >
                  <option value="">Semua Karyawan</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} ({e.role})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={loadAttendances}
                className="col-span-2 sm:col-span-1 w-full sm:w-auto px-4 py-2.5 sm:py-2 rounded-xl bg-[#4a2c18] text-white text-xs font-bold"
              >
                Terapkan Filter
              </button>
            </div>

            {/* Mobile Card View */}
            <div className="md:hidden space-y-3">
              {attendances.length === 0 ? (
                <div className="bg-white rounded-2xl p-6 border border-stone-200 text-center text-xs text-stone-500">
                  Tidak ada data absensi pada rentang tanggal ini.
                </div>
              ) : (
                attendances.map((a) => {
                  const lateSec = getLateSecondsFromRecord(
                    a.server_timestamp,
                    a.shifts?.on_time_deadline,
                    a.late_minutes
                  );
                  return (
                    <div
                      key={a.id}
                      className="bg-white rounded-2xl p-4 border border-stone-200 shadow-sm space-y-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-stone-900 text-sm truncate">
                            {a.employees?.name || "-"}
                          </p>
                          <p className="text-[11px] text-stone-500">
                            {a.employees?.role || "-"} •{" "}
                            <span className="font-mono">
                              {formatWibTimestamp(a.server_timestamp)}
                            </span>
                          </p>
                        </div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 text-right ${
                            a.status === "TERLAMBAT" ||
                            a.status === "LEBIH_ISTIRAHAT"
                              ? "bg-red-100 text-red-700"
                              : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {a.status === "TERLAMBAT"
                            ? `TERLAMBAT ${formatLateDuration(
                                lateSec,
                                a.late_minutes
                              )}`
                            : a.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="px-2 py-0.5 rounded-full bg-stone-100 text-stone-800 font-semibold">
                          {a.attendance_type === "CLOCK_IN"
                            ? "ABSEN MASUK"
                            : a.attendance_type}
                          {a.shifts?.name ? ` • ${a.shifts.name}` : ""}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-stone-100 text-stone-700 font-semibold">
                          <MapPin className="w-3 h-3 shrink-0" />
                          {a.distance_meters} m (±{Math.round(a.gps_accuracy)} m)
                        </span>
                        {a.is_different_device && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold">
                            <ShieldAlert className="w-3 h-3 shrink-0" />
                            Perangkat Berbeda
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setPhotoLoadError(false);
                          setPreviewPhoto(a);
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-[#4a2c18] font-semibold"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Lihat Foto Selfie
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block bg-white rounded-2xl border border-stone-200 shadow-sm overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-stone-50 border-b border-stone-200 text-stone-600">
                    <th className="p-3 font-bold">Waktu (WIB)</th>
                    <th className="p-3 font-bold">Karyawan</th>
                    <th className="p-3 font-bold">Jenis / Shift</th>
                    <th className="p-3 font-bold">Status</th>
                    <th className="p-3 font-bold">Lokasi & Device</th>
                    <th className="p-3 font-bold">Foto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {attendances.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="p-6 text-center text-stone-500"
                      >
                        Tidak ada data absensi pada rentang tanggal ini.
                      </td>
                    </tr>
                  ) : (
                    attendances.map((a) => {
                      const lateSec = getLateSecondsFromRecord(
                        a.server_timestamp,
                        a.shifts?.on_time_deadline,
                        a.late_minutes
                      );
                      return (
                        <tr key={a.id} className="hover:bg-stone-50/60">
                          <td className="p-3 whitespace-nowrap font-mono">
                            {formatWibTimestamp(a.server_timestamp)}
                          </td>
                          <td className="p-3">
                            <p className="font-bold text-stone-900">
                              {a.employees?.name || "-"}
                            </p>
                            <p className="text-[11px] text-stone-500">
                              {a.employees?.role || "-"}
                            </p>
                          </td>
                          <td className="p-3">
                            <p className="font-semibold text-stone-800">
                              {a.attendance_type === "CLOCK_IN"
                                ? "ABSEN MASUK"
                                : a.attendance_type}
                            </p>
                            <p className="text-[11px] text-stone-500">
                              {a.shifts?.name || "-"}
                            </p>
                          </td>
                          <td className="p-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                a.status === "TERLAMBAT" ||
                                a.status === "LEBIH_ISTIRAHAT"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-emerald-100 text-emerald-700"
                              }`}
                            >
                              {a.status === "TERLAMBAT"
                                ? `TERLAMBAT ${formatLateDuration(
                                    lateSec,
                                    a.late_minutes
                                  )}`
                                : a.status}
                            </span>
                          </td>
                          <td className="p-3 space-y-1">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-stone-100 text-stone-700 font-semibold">
                              <MapPin className="w-3 h-3" />
                              {a.distance_meters} m (±
                              {Math.round(a.gps_accuracy)} m)
                            </span>
                            {a.is_different_device && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold ml-1">
                                <ShieldAlert className="w-3 h-3" />
                                Perangkat Berbeda
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <button
                              type="button"
                              onClick={() => {
                                setPhotoLoadError(false);
                                setPreviewPhoto(a);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-[#4a2c18] font-semibold"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Lihat Foto
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Full-size Photo Modal */}
      {previewPhoto && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-stone-200 shrink-0">
              <div className="min-w-0">
                <p className="text-sm font-bold text-stone-900 truncate">
                  {previewPhoto.employees?.name} —{" "}
                  {previewPhoto.attendance_type === "CLOCK_IN"
                    ? "ABSEN MASUK"
                    : previewPhoto.attendance_type}
                </p>
                <p className="text-xs text-stone-500 truncate">
                  {formatWibTimestamp(previewPhoto.server_timestamp)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPreviewPhoto(null);
                  setPhotoLoadError(false);
                }}
                aria-label="Tutup preview foto"
                className="p-1.5 rounded-lg bg-stone-100 text-stone-600 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black flex justify-center items-center min-h-[220px] flex-1 overflow-auto">
              {photoLoadError ? (
                <div className="p-6 text-center text-stone-200 space-y-3">
                  <p className="text-xs font-medium">
                    Foto gagal dimuat. Sesi admin mungkin telah berakhir atau
                    file foto tidak tersedia.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPhotoLoadError(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-bold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Coba Muat Ulang
                  </button>
                </div>
              ) : (
                <img
                  src={previewPhoto.photo_url}
                  alt="Bukti Selfie Absensi"
                  onError={() => {
                    setPhotoLoadError(true);
                    fetch("/api/admin/login", { cache: "no-store" })
                      .then((r) => r.json())
                      .then((d) => {
                        if (!d.authenticated) {
                          handleUnauthorized();
                        }
                      })
                      .catch(() => {});
                  }}
                  className="max-w-full h-auto object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
