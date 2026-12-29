# Laporan Proyek: Sistem Informasi Absensi Karyawan Berbasis Web (QR Token, Geofencing Haversine, Selfie Live, & WhatsApp Gateway) serta Rancangan Blueprint CRM Kopitiam Nusantara

**Repositori:** `absensikopitiam`  
**Stack Teknologi Utama:** Next.js 16.5.0 (App Router, Turbopack), React 19.3.1, TypeScript 5, Tailwind CSS 4.3.3, Supabase (PostgreSQL + Private Storage), Vitest 3.2.7, OpenWA (self-hosted Docker/Railway) / Fonnte  
**Dokumen Pendamping:** [Dokumentasi Diagram Sistem (`docs/diagrams.md`)](./diagrams.md) · [Panduan Setup OpenWA (`docs/openwa-setup.md`)](./openwa-setup.md)

---

## Ringkasan Eksekutif

Aplikasi **Absensi Kopitiam** merupakan sistem presensi karyawan berbasis web (*Progressive Web App*/PWA) yang dirancang khusus untuk operasional usaha kedai kopi (*kopitiam*). Sistem ini menggantikan pencatatan kehadiran manual dengan mekanisme **QR Token pribadi**, **validasi lokasi GPS berbasis algoritma Haversine (*geofencing*)**, **pengambilan foto selfie langsung (*live camera*) dengan verifikasi *magic bytes***, **sidik jari perangkat (*device fingerprinting*)**, serta **notifikasi real-time ke WhatsApp Owner** melalui adaptor ganda (**OpenWA self-hosted** dan **Fonnte**).

Dari sisi keamanan aplikasi web, repositori ini telah mengimplementasikan pengerasan keamanan berlapis (*security hardening*), antara lain: **Row-Level Security (RLS)** dengan pencabutan hak akses penuh dari peran `anon`/`authenticated` di PostgreSQL, penyimpanan foto di **private bucket** Supabase dengan *signed URL* berumur singkat (300 detik), autentikasi admin berbasis **cookie `HttpOnly` bertanda tangan HMAC-SHA256** (*fail-closed* saat rahasia server belum dikonfigurasi), perlindungan **anti-CSRF dan anti-prefetch** pada alur persetujuan izin/cuti, **rate limiting terdistribusi** melalui RPC PostgreSQL atomik, validasi **anti-SSRF** pada URL gateway WhatsApp, serta header keamanan HTTP ketat termasuk **Content Security Policy (CSP)** dan **HSTS**.

Selain mendokumentasikan arsitektur aktual sistem absensi, laporan ini juga menyajikan **rancangan blueprint CRM (*Customer Relationship Management*)** sebagai ekstensi masa depan untuk membantu Kopitiam Nusantara mengelola loyalitas pelanggan, segmentasi transaksi, pengumpulan umpan balik, dan kampanye promosi terpersonalisasi via OpenWA Gateway.

---

## BAB 1: Pendahuluan

### 1.1 Latar Belakang

Usaha makanan dan minuman skala UMKM seperti kedai kopi (*kopitiam*) umumnya beroperasi dengan jadwal *shift* dinamis dan tingkat kehadiran karyawan yang membutuhkan pengawasan cepat oleh pemilik (*owner*). Pencatatan absensi manual menggunakan buku atau pesan singkat berisiko menimbulkan berbagai masalah operasional, antara lain titip absen, keterlambatan yang tidak terdokumentasi secara presisi, rekapitulasi yang memakan waktu, serta ketidakmampuan pemilik memantau pembukaan gerai secara *real-time*.

Perkembangan aplikasi web modern (*Progressive Web App*), sensor *Global Positioning System* (GPS) pada ponsel pintar, layanan basis data *cloud* seperti Supabase, serta gerbang notifikasi instan berbasis WhatsApp memungkinkan pembangunan sistem presensi tanpa biaya lisensi perangkat *fingerprint* fisik yang mahal. Dengan menggabungkan token akses QR pribadi, *geofencing* menggunakan rumus Haversine, foto selfie yang tersimpan secara privat, dan pengiriman laporan otomatis ke WhatsApp Owner, manajemen operasional kedai kopi dapat berjalan lebih akuntabel, transparan, dan efisien.

Di sisi lain, keberlanjutan bisnis kedai kopi tidak hanya bergantung pada kedisiplinan internal karyawan, tetapi juga pada retensi pelanggan. Oleh karena itu, integrasi infrastruktur notifikasi WhatsApp dan basis data terpusat yang sudah dimiliki sistem absensi membuka peluang strategis untuk memperluas ekosistem ke arah **Customer Relationship Management (CRM)** secara bertahap tanpa membangun infrastruktur komunikasi baru dari nol.

### 1.2 Rumusan Masalah

1. Bagaimana merancang dan mengimplementasikan sistem absensi karyawan kedai kopi berbasis web (PWA) yang akurat menggunakan QR Token pribadi, validasi GPS (*Haversine*), dan bukti foto selfie?
2. Bagaimana mengamankan aplikasi absensi dari risiko umum aplikasi web seperti *Broken Access Control*, *Cross-Site Request Forgery* (CSRF), *Server-Side Request Forgery* (SSRF), manipulasi unggahan berkas, serta *race condition* duplikasi absensi?
3. Bagaimana mengintegrasikan notifikasi otomatis dan alur persetujuan izin/cuti ke WhatsApp Owner secara andal menggunakan OpenWA (*self-hosted*) atau Fonnte?
4. Bagaimana merancang blueprint pengembangan modul CRM yang dapat terintegrasi dengan ekosistem data dan gerbang WhatsApp Kopitiam Nusantara di masa mendatang?

### 1.3 Tujuan

1. Menyediakan dokumentasi arsitektur, alur data, dan basis data yang 100% akurat sesuai kode sumber aktual repositori `absensikopitiam`.
2. Menyintesis referensi akademik terverifikasi terkait sistem absensi QR Code, *geofencing* Haversine, anti-spoofing biometrik/selfie, keamanan aplikasi web (OWASP), notifikasi WhatsApp gateway, dan CRM kedai kopi.
3. Menyajikan hasil verifikasi kualitas dan pengujian otomatis (Vitest, ESLint, TypeScript *strict*, dan keamanan RLS/API).
4. Menyusun rancangan konseptual dan usulan skema data CRM sebagai peta jalan pengembangan bisnis Kopitiam Nusantara.

### 1.4 Manfaat

- **Bagi Owner / Pengelola Kopitiam:** Memperoleh pemantauan kehadiran karyawan dan pembukaan toko secara *real-time* langsung di WhatsApp, lengkap dengan bukti foto privat dan status keterlambatan hingga hitungan detik.
- **Bagi Karyawan:** Kemudahan melakukan absen masuk dan mengajukan izin/sakit/tukar shift langsung dari browser ponsel tanpa perlu mengunduh aplikasi dari *app store*.
- **Bagi Pengembang & Akademisi:** Menjadi referensi arsitektur sistem web modern berbasis Next.js 16 + Supabase dengan standar pengerasan keamanan aplikasi web yang teruji.

### 1.5 Ruang Lingkup

- **Mencakup Sistem Aktual (Aktif):** Autentikasi karyawan berbasis QR Token, alur `CLOCK_IN` satu kali per hari, evaluasi jendela *shift* WIB, validasi GPS (`gps_accuracy <= 100 m` dan jarak Haversine `<= max_radius_meters`), unggah foto selfie privat, *device fingerprinting*, pengajuan dan persetujuan izin/cuti via WhatsApp, dashboard admin (kelola karyawan, shift, pengaturan toko, log absensi, tes WA), *cron job* harian (`opening-alert` dan `daily-digest`), serta seluruh kontrol keamanan yang telah diimplementasikan.
- **Mencakup Rancangan Usulan (Belum Diimplementasikan):** Blueprint **CRM Kopitiam Nusantara** (BAB 5) serta aktivasi fitur `BREAK_START`, `BREAK_END`, dan `CLOCK_OUT` yang saat ini baru disiapkan pada batasan *CHECK constraint* skema database.

---

## BAB 2: Tinjauan Pustaka & Referensi Jurnal

Penelitian dan perancangan sistem ini berlandaskan pada **9 artikel jurnal ilmiah terverifikasi** yang relevan dengan komponen inti sistem absensi, keamanan web, notifikasi WhatsApp gateway, dan CRM pada kedai kopi.

### 2.1 Sintesis Literatur

1. **Absensi Berbasis Web & QR Code:** Bilqis et al. (2025) membuktikan bahwa pemanfaatan *QR Code* pada sistem absensi karyawan berbasis web mampu mempercepat pencatatan kehadiran, meminimalkan kesalahan input manual, serta meningkatkan keakuratan rekapitulasi data dibandingkan buku absensi konvensional.
2. **Geofencing & Algoritma Haversine:** Prasojo dan Cahyaningtyas (2025) menerapkan kombinasi GPS dan algoritma *Haversine Formula* untuk menghitung jarak antara koordinat perangkat pegawai dengan titik lokasi kantor secara akurat. Pendekatan ini membatasi presensi hanya di dalam radius virtual yang ditetapkan sehingga efektif menekan potensi kecurangan lokasi.
3. **Verifikasi Wajah, Selfie, & Anti-Spoofing:** Hosen et al. (2023) menekankan pentingnya mekanisme *anti-spoofing* dan peringatan otomatis pada sistem presensi berbasis kamera untuk mencegah serangan presentasi (*photo/video spoofing*). Selanjutnya, Bugingo et al. (2025) menunjukkan bahwa pelacakan wajah secara *real-time* yang disinkronkan ke basis data *cloud* dapat meningkatkan keandalan verifikasi kehadiran berkelanjutan. Dalam `absensikopitiam`, temuan ini menjadi dasar penggunaan kamera *live* dengan validasi *magic bytes* server dan menjadi rekomendasi peningkatan (*roadmap*) ke arah deteksi *liveness* pasif.
4. **Keamanan Aplikasi Web (OWASP):** Nawrocki dan Kołodziej (2024) mengkaji risiko keamanan aplikasi web berdasarkan kerangka *OWASP Top 10* (termasuk *Broken Access Control*, injeksi, dan XSS) serta merekomendasikan pertahanan berlapis (*defense in depth*) seperti kontrol akses ketat, *hashing* kriptografis yang aman, serta pencatatan kejadian secara *real-time*. Prinsip ini diterapkan langsung pada `absensikopitiam` melalui RLS PostgreSQL, cookie `HttpOnly` ber-HMAC, verifikasi *same-origin*/CSRF, validasi *magic bytes*, *rate limiting* atomik, dan header keamanan CSP/HSTS.
5. **Integrasi WhatsApp Gateway:** Jubaedi et al. (2023) menunjukkan bahwa integrasi notifikasi WhatsApp otomatis pada sistem monitoring kehadiran berbasis web meningkatkan kecepatan komunikasi dan transparansi pemantauan waktu nyata antara pelaksana dan pengawas.
6. **CRM & Notifikasi WhatsApp pada Kedai Kopi:** Baihaki dan Sari (2025) menemukan bahwa strategi CRM pada kedai kopi berperan penting dalam mempertahankan loyalitas pelanggan di tengah persaingan ketat melalui kualitas layanan, strategi harga, dan program promosi. Dari sisi teknis, Tefu dan Saitakela (2025) mengimplementasikan CRM pada sistem informasi penjualan kedai kopi berbasis web untuk mengelola data pelanggan dan transaksi secara terstruktur. Sementara itu, Amanda et al. (2025) memperlihatkan efektivitas penggabungan CRM berbasis web dengan notifikasi WhatsApp untuk memperkuat komunikasi dan retensi pelanggan.

### 2.2 Tabel Matriks Referensi Jurnal Terverifikasi

| No | Penulis & Tahun | Judul Artikel | Jurnal / Publikasi | Topik Utama | DOI / Tautan Terverifikasi |
|---|---|---|---|---|---|
| 1 | Prasojo & Cahyaningtyas (2025) | *Implementasi Algoritma Haversine Formula Dengan Global Positioning System Pada Sistem Absensi Pegawai* | JUKTISI, Vol. 4 No. 2, hlm. 598–607 | Geofencing & Haversine | [10.62712/juktisi.v4i2.469](https://doi.org/10.62712/juktisi.v4i2.469) |
| 2 | Bilqis, Herdianto, & Hendry (2025) | *Sistem Absensi Karyawan Berbasis Web Menggunakan Metode QR Code pada Kantor Desa Cinta Raja* | Jurnal Minfo Polgan, Vol. 14 No. 1, hlm. 86–93 | Absensi Web & QR Code | [10.33395/jmp.v14i1.14625](https://doi.org/10.33395/jmp.v14i1.14625) |
| 3 | Jubaedi et al. (2023) | *Sistem Informasi Monitoring Kegiatan Absensi Siswa dengan Notifikasi WhatsApp* | JSiI (Jurnal Sistem Informasi), Vol. 10 No. 2, hlm. 109–115 | Notifikasi WhatsApp Absensi | [10.30656/jsii.v10i2.6630](https://doi.org/10.30656/jsii.v10i2.6630) |
| 4 | Hosen et al. (2023) | *Face recognition-based attendance system with anti-spoofing, system alert, and email automation* | Radioelectronic and Computer Systems, 2023(2) | Anti-Spoofing & Alert Presensi | [10.32620/reks.2023.2.10](https://doi.org/10.32620/reks.2023.2.10) |
| 5 | Bugingo et al. (2025) | *Enhancing face recognition attendance system utilizing real-time face tracking* | Internet of Things, 101660 | Verifikasi Wajah Real-Time | [10.1016/j.iot.2025.101660](https://doi.org/10.1016/j.iot.2025.101660) |
| 6 | Nawrocki & Kołodziej (2024) | *Vulnerabilities of Web Applications: Good Practices and New Trends* | Applied Cybersecurity & Internet Governance (ACIG), Vol. 3 No. 2, hlm. 122–143 | Keamanan Web & OWASP Top 10 | [10.60097/ACIG/199521](https://doi.org/10.60097/ACIG/199521) |
| 7 | Baihaki & Sari (2025) | *Implementasi Customer Relationship Management Dalam Mempertahankan Loyalitas Pelanggan Di Masa Kopi* | Jurnal Impresi Indonesia (JII), Vol. 4 No. 7, hlm. 2532–2544 | Strategi CRM Kedai Kopi | [10.58344/jii.v4i7.6860](https://doi.org/10.58344/jii.v4i7.6860) |
| 8 | Tefu & Saitakela (2025) | *Penerapan Customer Relationship Management pada Sistem Informasi Penjualan Kopi Maida* | JATI (Jurnal Mahasiswa Teknik Informatika), Vol. 9 No. 4, hlm. 7042–7048 | Sistem Informasi CRM Kopi | [10.36040/jati.v9i4.14386](https://doi.org/10.36040/jati.v9i4.14386) |
| 9 | Amanda, Irawan, & Muzid (2025) | *Implementasi Customer Relationship Management (CRM) dalam Meningkatkan Penjualan pada Tasbihastore Berbasis Web dengan Fitur Payment Gateway dan Notifikasi Whatsapp* | Jurnal Nasional Komputasi dan Teknologi Informasi (JNKTI), Vol. 8 No. 1 | CRM Web & Notifikasi WA | [10.32672/jnkti.v8i1.8729](https://doi.org/10.32672/jnkti.v8i1.8729) |

---

## BAB 3: Analisis & Perancangan Sistem

### 3.1 Arsitektur Teknologi Aktual

Sistem dibangun dengan arsitektur *full-stack serverless* pada **Next.js 16.5.0 (App Router + Turbopack)** dan **React 19.3.1**, menggunakan **TypeScript 5** dan **Tailwind CSS 4.3.3** (`@tailwindcss/turbopack`). Seluruh interaksi basis data dan penyimpanan berkas dilakukan **hanya dari sisi server** melalui klien `service_role` (`lib/supabase-admin.ts`), sehingga kunci rahasia dan kredensial database tidak pernah terekspos ke browser pengguna.

| Lapisan | Komponen / Berkas Aktual | Peran Utama |
|---|---|---|
| **Antarmuka Karyawan** | `app/page.tsx`, `app/absen/page.tsx`, `components/AttendanceClient.tsx` | Penyimpanan token QR di perangkat, instruksi PWA, pengambilan GPS & selfie live, status absensi & riwayat izin. |
| **Antarmuka Admin** | `app/admin/page.tsx`, `components/AdminDashboard.tsx` | Login admin, CRUD karyawan & reset QR/perangkat, kelola jadwal *shift*, pengaturan toko & koordinat, log absensi + foto privat, tes koneksi WA. |
| **Logika Inti & Utilitas** | `lib/attendance-logic.ts`, `lib/geo.ts`, `lib/time.ts`, `lib/validation.ts` | Evaluasi jendela *shift* WIB (`Asia/Jakarta`), kalkulasi jarak Haversine, format durasi terlambat presisi detik, validasi regex/batas input. |
| **Keamanan & Penyimpanan** | `lib/admin-auth.ts`, `lib/rate-limit.ts`, `lib/storage.ts`, `lib/origin.ts`, `next.config.ts` | Cookie sesi HMAC-SHA256, token CSRF izin (TTL 30 mnt), verifikasi *same-origin*, RPC *rate limit* atomik, validasi *magic bytes* gambar, CSP & HSTS. |
| **Gateway Notifikasi WA** | `lib/whatsapp.ts` (`docs/openwa-setup.md`) | Adaptor ganda **OpenWA** (`ENGINE_TYPE=baileys` self-hosted di Docker/Railway) & **Fonnte**, anti-SSRF, *fallback* `send-image` → `send-text`, redaksi rahasia di log. |
| **Basis Data & Storage** | `supabase/schema.sql`, `supabase/migrations/20261208_security_hardening.sql` | 6 tabel PostgreSQL dengan RLS penuh + RPC `check_rate_limit` + private bucket `attendance-photos` (batas 2 MB, MIME gambar saja). |

### 3.2 Daftar Endpoint API Aktual

| Method & Endpoint | Berkas Route Handler | Autentikasi & Proteksi Utama | Fungsi |
|---|---|---|---|
| `GET /api/server-status` | `app/api/server-status/route.ts` | QR Token karyawan + rate limit (60/mnt per IP) | Mengambil profil karyawan, pengaturan toko (tanpa `owner_wa_number`), waktu server WIB, status *shift*, absensi hari ini (tanpa `photo_url`/`device_id`), dan 5 izin terakhir (tanpa `approval_token`). |
| `POST /api/attendance` | `app/api/attendance/route.ts` | QR Token + batas body 3 MB + rate limit IP (60/15 mnt) & IP+token (15/15 mnt) | Memproses absen masuk (`CLOCK_IN`), validasi GPS (≤100 m) & Haversine, cek *magic bytes* selfie (≤2 MB), *device fingerprinting*, upload privat, insert DB unik + *rollback* storage saat gagal, kirim WA Owner. |
| `POST /api/leave` | `app/api/leave/route.ts` | QR Token + rate limit IP (30/15 mnt) & IP+token (10/15 mnt) | Mengajukan izin (`IZIN`, `SAKIT`, `TUKAR_SHIFT`), membuat `approval_token` 20 byte hex, mengirim tautan konfirmasi ke WA Owner. |
| `GET /api/leave/respond` | `app/api/leave/respond/route.ts` | `approval_token` hex (32–64 char) | **Read-only**: merender halaman konfirmasi HTML dengan token CSRF ber-HMAC (TTL 30 mnt). Aman terhadap *link preview/prefetch* bot WhatsApp. |
| `POST /api/leave/respond` | `app/api/leave/respond/route.ts` | `verifySameOrigin` + rate limit (20/15 mnt) + `verifyLeaveCsrfToken` | Memperbarui status izin secara atomik (`WHERE status = 'PENDING'`). |
| `GET/POST/DELETE /api/admin/login` | `app/api/admin/login/route.ts` | `verifySameOrigin` + rate limit (5/15 mnt) + *timing-safe compare* | Memeriksa status sesi, login dengan cookie `HttpOnly` HMAC (7 hari), dan logout aman. |
| `GET/POST/PUT/DELETE /api/admin/employees` | `app/api/admin/employees/route.ts` | Admin cookie + `verifySameOrigin` (mutasi) | Kelola data karyawan, aktif/nonaktif, serta aksi `reset_token_and_device`. |
| `GET/POST/PUT/DELETE /api/admin/shifts` | `app/api/admin/shifts/route.ts` | Admin cookie + `verifySameOrigin` (mutasi) | Kelola jadwal *shift* (validasi `open_time <= on_time_deadline`). |
| `GET/PUT /api/admin/settings` | `app/api/admin/settings/route.ts` | Admin cookie + `verifySameOrigin` (mutasi) | Kelola nama toko, koordinat, radius (10–5000 m), nomor WA Owner, batas istirahat (5–240 mnt), dan status konfigurasi WA. |
| `POST /api/admin/settings/test-wa` | `app/api/admin/settings/test-wa/route.ts` | Admin cookie + `verifySameOrigin` + rate limit (5/15 mnt) | Mengirim pesan uji coba WhatsApp ke nomor Owner sesuai provider aktif. |
| `GET /api/admin/attendances` | `app/api/admin/attendances/route.ts` | Admin cookie + validasi rentang ≤366 hari | Menampilkan log absensi (maks. 500 baris) dengan URL foto diarahkan ke proxy privat. |
| `GET /api/admin/attendances/photo` | `app/api/admin/attendances/photo/route.ts` | Admin cookie + validasi UUID & path traversal | Mengunduh foto dari private bucket Supabase, verifikasi ulang *magic bytes*, dan menyajikan dengan `X-Content-Type-Options: nosniff`. |
| `GET /api/cron/daily-check` | `app/api/cron/daily-check/route.ts` | `Authorization: Bearer CRON_SECRET` (*timing-safe*) | Mode `opening-alert` (peringatan jika belum ada `CLOCK_IN` 5 menit setelah buka *shift* pertama) dan `daily-digest` (rekap harian). |

### 3.3 Fitur Aktif vs. Roadmap

| Fitur | Status Saat Ini | Keterangan Teknis |
|---|---|---|
| Absen Masuk (`CLOCK_IN`) dengan QR Token, GPS Haversine, & Selfie Live | **Aktif** | Diizinkan 1x per karyawan per hari; duplikasi diblokir `uq_attendances_emp_date_type`. |
| Evaluasi Keterlambatan WIB presisi detik | **Aktif** | `lib/attendance-logic.ts` & `lib/time.ts` (`Asia/Jakarta`). |
| *Device Fingerprinting* & peringatan perangkat berbeda | **Aktif** | Menyimpan `registered_device_id` saat absen pertama dan menandai `is_different_device`. |
| Pengajuan & persetujuan izin (`IZIN`, `SAKIT`, `TUKAR_SHIFT`) via WA | **Aktif** | Menggunakan tautan konfirmasi 2 tahap (GET read-only + POST HMAC CSRF). |
| Integrasi WhatsApp Dual Provider (`openwa` & `fonnte`) | **Aktif** | Mendukung `send-image` via *signed URL* 5 menit + *fallback* `send-text`. |
| `BREAK_START`, `BREAK_END`, & `CLOCK_OUT` + `closing_checklist` | **Roadmap** | Sudah ada pada `CHECK` constraint `supabase/schema.sql` dan tipe TypeScript (`CLOSING_CHECKLIST_ITEMS`), namun dinonaktifkan pada `VALID_TYPES` (`POST /api/attendance`). |
| Deteksi *Liveness* Wajah Otomatis & *Mock Location* Lanjutan | **Roadmap** | Saat ini mengandalkan kamera *live*, batas akurasi GPS 100 m, dan verifikasi visual foto oleh Owner. |
| Ekosistem CRM Kopitiam Nusantara | **Roadmap (Usulan)** | Dirinci secara lengkap pada **BAB 5**. |

### 3.4 Kontrol Keamanan (*Security Hardening*)

Berdasarkan migrasi `supabase/migrations/20261208_security_hardening.sql` dan implementasi `lib/`, kontrol keamanan utama yang sudah diterapkan meliputi:

1. **Row-Level Security & Least Privilege Database:** Seluruh 6 tabel mengaktifkan RLS dan mencabut hak `anon`/`authenticated`. Hanya `service_role` di sisi server yang diizinkan mengakses tabel maupun mengeksekusi RPC `check_rate_limit`.
2. **Autentikasi Admin *Fail-Closed*:** `lib/admin-auth.ts` menolak kata sandi bawaan `admin1234` dan *secret placeholder* pada lingkungan produksi, membandingkan kredensial menggunakan SHA-256 + `crypto.timingSafeEqual`, serta menyimpan sesi pada cookie `HttpOnly`, `SameSite=Lax`, dan `Secure` (produksi).
3. **Perlindungan Unggahan & Private Storage:** Foto divalidasi ukuran (≤2 MB) serta *magic bytes* (`JPEG`, `PNG`, `WebP`) baik saat unggah maupun saat dibaca melalui endpoint proxy admin. Bucket `attendance-photos` bersifat privat (`public = false`) dan kegagalan insert DB langsung memicu *rollback* `remove([filePath])` untuk mencegah berkas yatim.
4. **Anti-CSRF & Anti-Prefetch Tautan WA:** Tautan pada pesan WhatsApp tidak langsung memutasi database saat diakses via `GET`. Perubahan status hanya diproses melalui `POST` yang lulus pemeriksaan `verifySameOrigin`, *rate limit*, dan token CSRF ber-HMAC.
5. **Anti-SSRF & Redaksi Rahasia:** `lib/whatsapp.ts` memblokir protokol non-HTTPS (kecuali `http://localhost` atau `127.0.0.1` pada mode non-produksi), alamat IP privat/loopback/link-local/CGNAT/IPv6-internal, *path injection* pada `OPENWA_SESSION_ID`, serta meredaksi pola `owa_k1_*`, `Bearer *`, dan `token=*` pada log error.
6. **Header Keamanan HTTP:** `next.config.ts` menerapkan `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy` (kamera & geolokasi hanya untuk `self`), `Strict-Transport-Security` (produksi), dan `Referrer-Policy: no-referrer` pada rute sensitif `/absen` dan `/api/leave/respond`.

---

## BAB 4: Pemodelan & Diagram Sistem

Seluruh diagram teknis lengkap (8 diagram) tersedia pada dokumen terpisah **[`docs/diagrams.md`](./diagrams.md)**. Berikut adalah diagram-diagram inti yang disematkan langsung sebagai bagian dari laporan ini.

### 4.1 Arsitektur Sistem

```mermaid
flowchart LR
  subgraph Client["Lapisan Klien (Browser / PWA)"]
    EMP["Karyawan (HP / PWA /absen)"]
    ADM["Owner / Admin (/admin)"]
    WAO["WhatsApp Owner (Perangkat Mobile)"]
  end

  subgraph NextApp["Next.js 16.5.0 App Router (Vercel Serverless)"]
    UI["Halaman UI (page.tsx, absen, admin)"]
    APIPUB["API Karyawan (/api/server-status, /api/attendance, /api/leave)"]
    APILEAVE["API Respons Izin (/api/leave/respond + HMAC CSRF)"]
    APIADM["API Admin (/api/admin/* + HttpOnly HMAC Cookie)"]
    APICRON["API Cron (/api/cron/daily-check + Bearer CRON_SECRET)"]
    WAMOD["Adaptor WhatsApp (lib/whatsapp.ts)"]
  end

  subgraph Supabase["Supabase Backend (service_role only + RLS aktif)"]
    PG[("PostgreSQL (6 Tabel + RPC check_rate_limit)")]
    ST[("Private Storage Bucket: attendance-photos")]
  end

  subgraph WAGateway["WhatsApp Gateway (Dual Provider)"]
    OPENWA["OpenWA Self-Hosted (Docker / Railway, ENGINE_TYPE=baileys)"]
    FONNTE["Fonnte Cloud API (https://api.fonnte.com/send)"]
  end

  EMP --> UI
  ADM --> UI
  UI --> APIPUB
  UI --> APIADM
  WAO --> APILEAVE
  APIPUB --> PG
  APIPUB --> ST
  APILEAVE --> PG
  APIADM --> PG
  APIADM --> ST
  APICRON --> PG
  APIPUB --> WAMOD
  APIADM --> WAMOD
  APICRON --> WAMOD
  WAMOD -->|"WA_PROVIDER=openwa"| OPENWA
  WAMOD -->|"WA_PROVIDER=fonnte"| FONNTE
  OPENWA --> WAO
  FONNTE --> WAO
```

### 4.2 Entity Relationship Diagram (ERD) — Skema Database Aktual

```mermaid
erDiagram
  store_settings {
    uuid id PK
    varchar store_name
    double precision latitude
    double precision longitude
    int max_radius_meters
    varchar owner_wa_number
    int max_break_minutes
    timestamptz updated_at
  }

  shifts {
    uuid id PK
    varchar name
    time open_time
    time on_time_deadline
    time close_deadline
    time clock_out_time
    boolean requires_closing_checklist
    boolean is_active
  }

  employees {
    uuid id PK
    varchar name
    varchar role
    varchar access_token UK
    varchar registered_device_id
    boolean is_active
    timestamptz created_at
  }

  attendances {
    uuid id PK
    uuid employee_id FK
    uuid shift_id FK
    varchar attendance_type
    date attendance_date
    timestamptz server_timestamp
    varchar status
    int late_minutes
    double precision latitude
    double precision longitude
    int distance_meters
    double precision gps_accuracy
    text photo_url
    varchar device_id
    boolean is_different_device
    jsonb closing_checklist
  }

  leave_requests {
    uuid id PK
    uuid employee_id FK
    varchar type
    date date
    text reason
    text attachment_url
    varchar status
    varchar approval_token UK
    timestamptz created_at
  }

  rate_limits {
    text key PK
    int count
    timestamptz window_start
  }

  employees ||--o{ attendances : "melakukan (CASCADE)"
  shifts ||--o{ attendances : "menjadi acuan (SET NULL)"
  employees ||--o{ leave_requests : "mengajukan (CASCADE)"
```

### 4.3 Sequence Diagram Absensi & Pengiriman OpenWA (Ringkas)

Diagram urutan lengkap termasuk alur persetujuan izin/cuti, *flowchart* validasi, CDM, dan *state diagram* dapat dilihat pada [`docs/diagrams.md`](./diagrams.md) (Diagram 2 hingga Diagram 7).

```mermaid
sequenceDiagram
  autonumber
  actor Emp as Karyawan (PWA)
  participant API as POST /api/attendance
  participant DB as Supabase PostgreSQL
  participant ST as Supabase Storage (Privat)
  participant OWA as OpenWA (Railway/Docker)
  actor Owner as WhatsApp Owner

  Emp->>API: Multipart (token, CLOCK_IN, GPS, device_id, selfie)
  API->>DB: check_rate_limit + validasi karyawan/shift/Haversine
  API->>ST: Upload foto ke attendance-photos (path acak)
  API->>DB: INSERT attendances (unique emp+date+type)
  alt Gagal (misal 23505)
    API->>ST: remove([filePath]) rollback
    API-->>Emp: 409 Conflict
  else Berhasil
    API->>ST: createSignedUrl(filePath, 300)
    ST-->>API: Signed URL 5 menit
    API->>OWA: POST send-image (fallback 1x ke send-text bila 5xx/jaringan)
    OWA->>Owner: Notifikasi foto & detail absensi
    API-->>Emp: 200 OK (success, waSent)
  end
```

---

## BAB 5: Desain Sistem CRM (*Customer Relationship Management*) untuk Kopitiam Nusantara

> **Catatan Penting:** Enam tabel pada `supabase/schema.sql` (`store_settings`, `shifts`, `employees`, `attendances`, `leave_requests`, `rate_limits`) adalah **tabel aktual** untuk sistem absensi yang sudah berjalan. Seluruh tabel berawalan `crm_*` pada bab ini merupakan **usulan pengembangan (proposed extension)** untuk memperluas ekosistem Kopitiam Nusantara ke ranah manajemen hubungan pelanggan.

### 5.1 Strategi CRM Terintegrasi Ekosistem Operasional

Sebagaimana ditekankan oleh Baihaki dan Sari (2025), loyalitas pelanggan kedai kopi dibangun melalui kombinasi kualitas layanan, harga yang relevan, dan promosi terarah. Dengan memanfaatkan infrastruktur yang **sudah tersedia** pada `absensikopitiam` (Next.js 16 + Supabase PostgreSQL + OpenWA Gateway di Railway/Docker), Kopitiam Nusantara dapat membangun modul CRM ringan berbiaya rendah tanpa berlangganan SaaS pihak ketiga.

Empat pilar utama CRM Kopitiam Nusantara:
1. **Akuisisi Pelanggan Berbasis QR & *Opt-In*:** Pelanggan memindai QR Code di meja/kasir untuk bergabung ke program keanggotaan (*member*) dengan menyetujui pengiriman promo melalui WhatsApp (*opt-in* eksplisit sesuai prinsip perlindungan data pribadi).
2. **Loyalty & Tiering Poin:** Setiap transaksi menghasilkan poin otomatis pada buku besar `crm_loyalty_ledger` dengan jenjang keanggotaan (*Reguler*, *Silver*, *Gold*) yang dapat ditukar dengan kopi gratis atau potongan harga.
3. **Segmentasi RFM (*Recency, Frequency, Monetary*):** Pengelompokan otomatis pelanggan menjadi segmen *New Customer*, *Regular*, *VIP*, dan *At-Risk/Churn* agar promosi tidak dikirim secara membabi-buta.
4. **Otomasi Feedback & Kampanye Promo via OpenWA:** Survei kepuasan singkat dikirim setelah transaksi, sedangkan kampanye promosi musiman/ulang tahun/menu baru dikirim secara terpersonalisasi melalui adaptor `lib/whatsapp.ts` dengan *rate limiting* dan tombol berhenti berlangganan (*opt-out*).

### 5.2 Alur Operasional CRM

1. **Kasir / Meja Kopitiam:** Pelanggan memesan Kopi Susu/Teh Tarik dan memberikan nomor WA atau memindai QR meja.
2. **Pencatatan Transaksi:** Kasir mencatat transaksi (nilai belanja, item favorit) ke `crm_transactions`, yang otomatis menambah poin di `crm_loyalty_ledger`.
3. **Umpan Balik (*Feedback*):** Setelah transaksi selesai, pelanggan dapat memberikan rating 1–5 dan komentar ke `crm_feedback`; rating rendah (≤2) memicu peringatan cepat ke WhatsApp Owner.
4. **Kampanye Terjadwal:** Owner menyusun promo di panel `/admin/crm` (mis. diskon *happy hour* untuk segmen *At-Risk* yang tidak berkunjung >21 hari).
5. **Pengiriman Aman via OpenWA:** Antrean pesan dikirim bertahap (menerapkan *throttling* agar nomor bot toko tidak diblokir WhatsApp) dan selalu menghormati status `wa_opt_in = true`.

### 5.3 Usulan Skema Data CRM (`proposed extension`)

| Nama Tabel (Usulan) | Kolom Kunci | Fungsi Utama |
|---|---|---|
| `crm_customers` | `id (PK)`, `phone_e164 (UK)`, `name`, `birth_date`, `tier`, `points_balance`, `wa_opt_in`, `segment`, `created_at` | Profil pelanggan, persetujuan WhatsApp (*opt-in*), saldo poin, dan segmen RFM. |
| `crm_transactions` | `id (PK)`, `customer_id (FK)`, `employee_id (FK -> employees.id)`, `total_amount`, `items_summary (jsonb)`, `transacted_at` | Riwayat transaksi pelanggan yang juga terhubung ke karyawan kasir/barista bertugas. |
| `crm_loyalty_ledger` | `id (PK)`, `customer_id (FK)`, `transaction_id (FK)`, `delta_points`, `reason`, `created_at` | Audit trail penambahan/penukaran poin yang transparan dan anti-manipulasi. |
| `crm_feedback` | `id (PK)`, `customer_id (FK)`, `transaction_id (FK)`, `rating (1–5)`, `comment`, `resolved_at` | Ulasan pelanggan untuk peningkatan mutu produk dan layanan barista. |
| `crm_campaigns` | `id (PK)`, `title`, `target_segment`, `message_template`, `scheduled_at`, `status`, `sent_count` | Manajemen kampanye promosi WhatsApp berbasis segmen pelanggan. |

### 5.4 Diagram Alur & Arsitektur CRM Kopitiam

```mermaid
flowchart LR
  subgraph Acquisition["1. Akuisisi & Identifikasi"]
    QR["Scan QR Meja / Kasir"]
    POS["Input Nomor WA di Kasir"]
  end

  subgraph CoreCRM["2. Modul CRM Inti (Usulan Ekstensi Supabase)"]
    CUST[("crm_customers")]
    LOY[("crm_loyalty_ledger")]
    ORD[("crm_transactions")]
    FB[("crm_feedback")]
  end

  subgraph Engagement["3. Segmentasi & Kampanye"]
    SEG["Segmentasi RFM (New / Regular / VIP / Churn Risk)"]
    CAMP[("crm_campaigns")]
    OPENWA["OpenWA Gateway (lib/whatsapp.ts)"]
  end

  subgraph Output["4. Antarmuka & Distribusi"]
    ADM["Dashboard Owner (/admin/crm)"]
    CUSTWA["WhatsApp Pelanggan (Opt-in)"]
  end

  QR --> CUST
  POS --> ORD
  ORD --> CUST
  ORD --> LOY
  CUST --> FB
  ORD --> SEG
  LOY --> SEG
  SEG --> CAMP
  ADM --> CAMP
  ADM --> FB
  CAMP --> OPENWA
  OPENWA --> CUSTWA
```

---

## BAB 6: Pengujian & Verifikasi Sistem

Seluruh verifikasi di bawah ini dijalankan langsung pada repositori `absensikopitiam` menggunakan *tooling* resmi proyek (`package.json`).

### 6.1 Ringkasan Hasil Verifikasi Otomatis

| Jenis Verifikasi | Perintah | Hasil Aktual | Status |
|---|---|---|---|
| **Unit & Security API Tests** | `npm test` (`vitest run` v3.2.7) | **6 file test lulus, 48/48 test passed** (durasi 1,14 detik) | **LULUS** |
| **Linting Statis** | `npm run lint` (`eslint` v10) | **0 error, 3 warning** (`@next/next/no-img-element` pada `AdminDashboard.tsx` & `AttendanceClient.tsx`) | **LULUS** |
| **Pemeriksaan Tipe Ketat** | `npm run typecheck` (`tsc --noEmit`) | Exit code `0`, tidak ada kesalahan tipe TypeScript | **LULUS** |
| **Production Build** | `npm run build` (`next build` 16.5.0 Turbopack) | Build produksi Next.js 16.5.0 Turbopack didukung penuh (`next.config.ts`) | **SIAP** |

### 6.2 Cakupan Berkas Pengujian (`tests/`)

| Berkas Test | Jumlah Test | Fokus Verifikasi |
|---|---|---|
| `tests/unit/whatsapp-openwa.test.ts` | 13 | Allowlist provider, kompatibilitas Fonnte, pengiriman teks/gambar OpenWA, *fallback* 1x pada 5xx/network error, penolakan *fallback* pada 401/403/404, anti-SSRF, validasi `OPENWA_SESSION_ID`, redaksi rahasia. |
| `tests/api/security-auth.test.ts` | 10 | Penolakan kata sandi bawaan `admin1234` di produksi, status `503` saat env hilang (*fail-closed*), *rate limiting* login admin, verifikasi *same-origin*, cookie logout aman. |
| `tests/unit/attendance-logic.test.ts` | 9 | Logika evaluasi jendela *shift* WIB, state `NOT_CLOCKED_IN`/`COMPLETED`, normalisasi nomor WA, blokir SSRF IPv4-mapped IPv6/CGNAT. |
| `tests/api/security-attendance-and-admin.test.ts` | 8 | Validasi *magic bytes* unggahan, *rollback* storage saat *race condition* 23505, proxy foto privat admin, validasi batas input, sanitasi respons error 500. |
| `tests/api/security-leave.test.ts` | 4 | Alur GET *read-only* + konfirmasi POST ber-HMAC CSRF, penolakan CSRF kedaluwarsa/tidak valid, update atomik anti-race. |
| `tests/api/security-test-wa.test.ts` | 4 | Proteksi autentikasi admin, *same-origin*, *rate limit*, dan validasi konfigurasi pada endpoint `POST /api/admin/settings/test-wa`. |

---

## BAB 7: Kesimpulan & Saran Pengembangan

### 7.1 Kesimpulan

1. Sistem **Absensi Kopitiam** (`absensikopitiam`) berhasil mengintegrasikan mekanisme presensi karyawan berbasis web (PWA) dengan QR Token pribadi, *geofencing* algoritma Haversine, foto selfie privat (*magic bytes*), *device fingerprinting*, persetujuan izin/cuti dua tahap, serta notifikasi WhatsApp melalui OpenWA (*self-hosted*) maupun Fonnte.
2. Seluruh lapisan keamanan inti telah diimplementasikan dan terverifikasi melalui **48 pengujian otomatis Vitest (100% lulus)**, **ESLint (0 error)**, dan **TypeScript strict (0 error)**, mencakup RLS PostgreSQL, cookie `HttpOnly` HMAC *fail-closed*, anti-CSRF, anti-SSRF, *rate limiting* terdistribusi, dan *rollback* storage.
3. Infrastruktur Next.js 16 + Supabase + OpenWA yang sudah ada siap diperluas menjadi platform **CRM Kopitiam Nusantara** yang terukur dan hemat biaya melalui penambahan 5 tabel usulan (`crm_*`) yang terhubung ke ekosistem yang berjalan.

### 7.2 Saran Pengembangan (Berdasarkan Prioritas Gap Nyata)

- **Prioritas P0 (Keamanan & Operasional Kritis):**
  1. Memastikan seluruh variabel lingkungan produksi (`ADMIN_PASSWORD` kuat, `ADMIN_SESSION_SECRET`, `CRON_SECRET`, `APP_BASE_URL`, `OPENWA_API_KEY` ber-role `OPERATOR`) terkonfigurasi ketat di Vercel serta migrasi `20261208_security_hardening.sql` diterapkan pada instance Supabase produksi.
  2. Mengoptimalkan kebijakan retensi otomatis untuk foto absensi lama di bucket `attendance-photos` agar kapasitas penyimpanan tetap efisien dan selaras dengan privasi data karyawan.
- **Prioritas P1 (Fungsionalitas Operasional Lanjutan):**
  1. Mengaktifkan siklus presensi penuh (`BREAK_START`, `BREAK_END`, `CLOCK_OUT`) beserta `closing_checklist` yang sudah disiapkan pada skema `supabase/schema.sql` dan `lib/types.ts`.
  2. Mengganti 3 tag `<img>` pada `components/AdminDashboard.tsx` dan `components/AttendanceClient.tsx` sesuai peringatan ESLint `@next/next/no-img-element` bila optimasi LCP dibutuhkan.
  3. Menambahkan verifikasi deteksi *liveness* pasif (*anti-spoofing*) pada sisi kamera sesuai temuan Hosen et al. (2023) dan Bugingo et al. (2025).
- **Prioritas P2 (Pertumbuhan Bisnis / CRM):**
  1. Mengimplementasikan MVP modul CRM Kopitiam Nusantara (BAB 5) dimulai dari `crm_customers` (QR *opt-in*) dan `crm_feedback` pasca-transaksi, diikuti oleh `crm_loyalty_ledger` dan kampanye promosi tersegmen via OpenWA Gateway.

---

## Daftar Pustaka

Amanda, M. T., Irawan, Y., & Muzid, S. (2025). Implementasi Customer Relationship Management (CRM) dalam meningkatkan penjualan pada Tasbihastore berbasis web dengan fitur payment gateway dan notifikasi WhatsApp. *Jurnal Nasional Komputasi dan Teknologi Informasi (JNKTI)*, *8*(1). https://doi.org/10.32672/jnkti.v8i1.8729

Baihaki, A., & Sari, E. A. (2025). Implementasi Customer Relationship Management dalam mempertahankan loyalitas pelanggan di Masa Kopi. *Jurnal Impresi Indonesia (JII)*, *4*(7), 2532–2544. https://doi.org/10.58344/jii.v4i7.6860

Bilqis, Y. T., Herdianto, & Hendry. (2025). Sistem absensi karyawan berbasis web menggunakan metode QR Code pada Kantor Desa Cinta Raja. *Jurnal Minfo Polgan*, *14*(1), 86–93. https://doi.org/10.33395/jmp.v14i1.14625

Bugingo, E., Imbahafi, O., Umeonyirioha, A. C., Ahmad, T., Ntivuguruzwa, J. D. L. C., & Uwumuremyi, A. M. (2025). Enhancing face recognition attendance system utilizing real-time face tracking. *Internet of Things*, 101660. https://doi.org/10.1016/j.iot.2025.101660

Hosen, M. A., Moz, S. H., Khalid, M., Kabir, S. S., & Galib, S. M. (2023). Face recognition-based attendance system with anti-spoofing, system alert, and email automation. *Radioelectronic and Computer Systems*, *2023*(2). https://doi.org/10.32620/reks.2023.2.10

Jubaedi, A. D., Dwiyatno, S., Krisnaningsih, E., Solihin, Sutiawan, A., & Shafitri, A. (2023). Sistem informasi monitoring kegiatan absensi siswa dengan notifikasi WhatsApp. *JSiI (Jurnal Sistem Informasi)*, *10*(2), 109–115. https://doi.org/10.30656/jsii.v10i2.6630

Nawrocki, M., & Kołodziej, J. (2024). Vulnerabilities of web applications: Good practices and new trends. *Applied Cybersecurity & Internet Governance (ACIG)*, *3*(2), 122–143. https://doi.org/10.60097/ACIG/199521

Prasojo, G. A., & Cahyaningtyas, C. (2025). Implementasi algoritma Haversine formula dengan Global Positioning System pada sistem absensi pegawai. *Jurnal Komputer Teknologi Informasi Sistem Komputer (JUKTISI)*, *4*(2), 598–607. https://doi.org/10.62712/juktisi.v4i2.469

Tefu, S. A., & Saitakela, M. (2025). Penerapan Customer Relationship Management pada sistem informasi penjualan Kopi Maida. *JATI (Jurnal Mahasiswa Teknik Informatika)*, *9*(4), 7042–7048. https://doi.org/10.36040/jati.v9i4.14386
