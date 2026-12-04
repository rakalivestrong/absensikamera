import { Suspense } from "react";
import AttendanceClient from "@/components/AttendanceClient";

export default function AbsenPage() {
  return (
    <Suspense
      fallback={
        <main className="flex-1 flex items-center justify-center p-6 text-sm text-stone-600">
          Memuat halaman absensi...
        </main>
      }
    >
      <AttendanceClient />
    </Suspense>
  );
}
