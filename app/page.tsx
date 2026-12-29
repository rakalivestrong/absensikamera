"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Coffee, QrCode, ShieldCheck, Smartphone } from "lucide-react";

const TOKEN_STORAGE_KEY = "coffeeshop_employee_token";

export default function HomePage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    try {
      const savedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
      if (savedToken && savedToken.trim()) {
        router.replace("/absen");
        return;
      }
    } catch {
      // ignore storage access errors in restricted WebViews
    }
    const timer = setTimeout(() => setChecking(false), 0);
    return () => clearTimeout(timer);
  }, [router]);

  if (checking) {
    return (
      <main className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-14 h-14 rounded-2xl bg-[#4a2c18] text-amber-100 flex items-center justify-center mb-4 animate-pulse">
          <Coffee className="w-7 h-7" />
        </div>
        <p className="text-sm font-medium text-stone-600">
          Memuat sesi karyawan...
        </p>
      </main>
    );
  }

  return (
    <main className="flex-1 flex flex-col items-center justify-between px-4 py-6 sm:px-5 sm:py-10 pb-[max(1.5rem,env(safe-area-inset-bottom))] max-w-md mx-auto w-full">
      <div className="w-full flex flex-col items-center text-center mt-4 sm:mt-8">
        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#4a2c18] text-amber-100 flex items-center justify-center shadow-md mb-4 sm:mb-5">
          <Coffee className="w-7 h-7 sm:w-8 sm:h-8" />
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-stone-900 tracking-tight">
          Absensi Coffeeshop
        </h1>
        <p className="text-xs sm:text-sm text-stone-600 mt-2 leading-relaxed">
          Aplikasi absensi karyawan berbasis QR Pribadi, Selfie Live, dan GPS.
        </p>

        <div className="w-full mt-6 sm:mt-8 bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 shadow-sm text-left space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-[#4a2c18] flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-semibold text-stone-900 text-sm">
                1. Scan QR Pribadi dari Owner
              </h2>
              <p className="text-xs text-stone-600 mt-0.5 leading-relaxed">
                Minta link atau QR Code pribadi Anda kepada Owner/Admin lalu
                pindai menggunakan kamera HP.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-[#4a2c18] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-semibold text-stone-900 text-sm">
                2. Tambahkan ke Layar Utama (PWA)
              </h2>
              <p className="text-xs text-stone-600 mt-0.5 leading-relaxed">
                Setelah terbuka, simpan halaman ke Home Screen HP agar besok
                tidak perlu scan QR ulang.
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="w-full pt-6 sm:pt-8 flex justify-center">
        <Link
          href="/admin"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500 hover:text-[#4a2c18] px-3 py-2 rounded-lg transition-colors"
        >
          <ShieldCheck className="w-4 h-4" />
          Dashboard Owner / Admin
        </Link>
      </div>
    </main>
  );
}
