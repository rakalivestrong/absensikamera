# Dokumentasi Diagram Sistem — Absensi Kopitiam & Blueprint CRM

Seluruh diagram pada dokumen ini disusun menggunakan sintaks **Mermaid** dan diverifikasi langsung terhadap kode sumber aktual pada repositori `absensikopitiam` (`app/`, `components/`, `lib/`, `supabase/schema.sql`, `supabase/migrations/20261208_security_hardening.sql`, dan `docs/openwa-setup.md`).

> Catatan: Tabel database pada **Diagram 5** merepresentasikan skema **aktual** yang sudah berjalan di produksi. Entitas CRM pada **Diagram 8** merupakan **rancangan usulan pengembangan (proposed extension)** yang terintegrasi dengan ekosistem operasional Kopitiam.

---

## Diagram 1: Arsitektur Sistem (High-Level Architecture)

Menggambarkan arsitektur aktual berbasis **Next.js 16.5.0 (App Router + Turbopack)**, **Supabase (PostgreSQL + Private Storage)**, dan adaptor **WhatsApp Gateway** ganda (**OpenWA self-hosted di Docker/Railway** atau **Fonnte**).

```mermaid
flowchart LR
  subgraph Client["Lapisan Klien (Browser / PWA)"]
    EMP["Karyawan (HP / PWA /absen)"]
    ADM["Owner / Admin (/admin)"]
    WAO["WhatsApp Owner (Perangkat Mobile)"]
  end

  subgraph NextApp["Next.js 16.5.0 App Router (Vercel Serverless)"]
    UI["Halaman UI (page.tsx, absen, admin)"]
    APIPUB["API Karyawan (GET /api/server-status, POST /api/attendance, POST /api/leave)"]
    APILEAVE["API Respons Izin (GET/POST /api/leave/respond + HMAC CSRF)"]
    APIADM["API Admin (/api/admin/* + HttpOnly HMAC Cookie)"]
    APICRON["API Cron (GET /api/cron/daily-check + Bearer CRON_SECRET)"]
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

  EMP -->|"QR Token + GPS + Selfie Live"| UI
  ADM -->|"Password Login + Session Cookie"| UI
  UI --> APIPUB
  UI --> APIADM
  WAO -->|"Klik Tautan Persetujuan Izin"| APILEAVE

  APIPUB -->|"service_role"| PG
  APIPUB -->|"Upload Privat & Signed URL 5 mnt"| ST
  APILEAVE -->|"Update Atomik PENDING -> APPROVED/REJECTED"| PG
  APIADM -->|"CRUD & Query Log"| PG
  APIADM -->|"Proxy Foto Privat"| ST
  APICRON -->|"Rekap & Alert Harian"| PG

  APIPUB --> WAMOD
  APIADM --> WAMOD
  APICRON --> WAMOD

  WAMOD -->|"WA_PROVIDER=openwa (HTTPS + X-API-Key)"| OPENWA
  WAMOD -->|"WA_PROVIDER=fonnte (HTTPS + Authorization)"| FONNTE
  OPENWA -->|"send-image / fallback send-text"| WAO
  FONNTE -->|"POST form-urlencoded"| WAO
```

---

## Diagram 2: Flowchart Alur Absensi Karyawan (`POST /api/attendance`)

Merepresentasikan seluruh tahapan validasi, keamanan, upload foto privat, pencegahan duplikasi (*race condition*), mekanisme *rollback* storage, hingga pengiriman notifikasi WhatsApp pada `app/api/attendance/route.ts`.

```mermaid
flowchart TD
  START(["Mulai: Karyawan Submit Absen Masuk (CLOCK_IN)"]) --> CL{"Content-Length <= 3 MB?"}
  CL -- "Tidak" --> E413A["Return 413: Ukuran foto terlalu besar"]
  CL -- "Ya" --> RLIP{"Rate Limit IP (60 req / 15 mnt)"}
  RLIP -- "Melebihi Batas" --> E429A["Return 429 + Retry-After"]
  RLIP -- "Diizinkan" --> PARSE["Parse Multipart FormData"]

  PARSE --> RLTK{"Rate Limit IP+Token (15 req / 15 mnt)"}
  RLTK -- "Melebihi Batas" --> E429B["Return 429 + Retry-After"]
  RLTK -- "Diizinkan" --> VALIN{"Validasi token, CLOCK_IN, device_id, shift_id"}

  VALIN -- "Tidak Valid" --> E400A["Return 400: Data absensi tidak valid"]
  VALIN -- "Valid" --> VALGPS{"Koordinat valid & gps_accuracy <= 100 m?"}
  VALGPS -- "Tidak" --> E400B["Return 400: GPS tidak valid / akurasi lemah"]
  VALGPS -- "Ya" --> VALPHOTO{"Blob foto ada, <= 2 MB & magic bytes JPEG/PNG/WebP?"}

  VALPHOTO -- "Tidak" --> E400C["Return 400/413: Format atau ukuran foto ditolak"]
  VALPHOTO -- "Ya" --> FINDEMP{"Karyawan ditemukan & is_active = true?"}
  FINDEMP -- "Tidak" --> E404["Return 404: Karyawan tidak ditemukan / nonaktif"]
  FINDEMP -- "Ya" --> GEO["Hitung jarak Haversine ke koordinat toko"]

  GEO --> INRAD{"distance_meters <= max_radius_meters?"}
  INRAD -- "Tidak" --> E400D["Return 400: Di luar radius toko"]
  INRAD -- "Ya" --> SHIFT["Evaluasi jendela shift WIB & state absensi hari ini"]

  SHIFT --> CANIN{"allowedActions memuat CLOCK_IN & shift terbuka?"}
  CANIN -- "Tidak" --> E400E["Return 400: Belum waktunya / sudah absen"]
  CANIN -- "Ya" --> STATUS["Tentukan status: TEPAT_WAKTU atau TERLAMBAT"]

  STATUS --> DEV["Cek Device Fingerprinting (simpan / tandai berbeda)"]
  DEV --> UPLOAD["Upload foto ke Private Bucket attendance-photos"]
  UPLOAD --> UPERR{"Upload berhasil?"}
  UPERR -- "Tidak" --> E500A["Return 500: Gagal mengunggah foto"]
  UPERR -- "Ya" --> DBINS["Insert baris ke tabel public.attendances"]

  DBINS --> DBERR{"Insert DB berhasil?"}
  DBERR -- "Gagal (contoh 23505)" --> ROLLBACK["Rollback: Hapus file foto dari Storage"]
  ROLLBACK --> E409["Return 409 jika duplikat 23505 / 500 lainnya"]
  DBERR -- "Berhasil" --> SIGN["Buat Signed URL foto berumur 300 detik (5 menit)"]

  SIGN --> WASEND["Kirim laporan ke WhatsApp Owner (OpenWA / Fonnte)"]
  WASEND --> DONE(["Return 200 OK: success=true, waSent, sanitasi photo_url & device_id"])
```

---

## Diagram 3: Sequence Diagram Absensi Masuk & Notifikasi WhatsApp

Menunjukkan interaksi antar komponen saat absensi masuk diproses, termasuk pengiriman gambar melalui **OpenWA `send-image`** dan mekanisme *fallback* otomatis satu kali ke **`send-text`** jika terjadi error jaringan atau HTTP 5xx (bukan 401/403/404).

```mermaid
sequenceDiagram
  autonumber
  actor Emp as Karyawan (PWA)
  participant API as POST /api/attendance
  participant DB as Supabase PostgreSQL
  participant ST as Supabase Storage (Privat)
  participant WA as lib/whatsapp.ts (OpenWA)
  participant OWA as Server OpenWA (Railway/Docker)
  actor Owner as WhatsApp Owner

  Emp->>API: Submit multipart (token, CLOCK_IN, GPS, device_id, selfie)
  API->>DB: RPC check_rate_limit (IP & IP+hash token)
  DB-->>API: allowed = true
  API->>API: Validasi GPS (akurasi <= 100 m) & magic bytes gambar
  API->>DB: Query employees, store_settings, shifts, attendances hari ini
  DB-->>API: Data karyawan, radius toko, shift aktif, riwayat hari ini
  API->>API: Hitung Haversine & evaluateShiftWindow (WIB)
  API->>ST: Upload foto ke path acak di bucket attendance-photos
  ST-->>API: OK (filePath relatif)
  API->>DB: INSERT public.attendances (unique index emp+date+type)
  alt Insert gagal (23505 duplikat / error)
    DB-->>API: Error 23505
    API->>ST: remove([filePath]) (rollback cegah file yatim)
    API-->>Emp: 409 Conflict ("Absensi hari ini sudah tercatat")
  else Insert berhasil
    DB-->>API: Baris absensi tersimpan
    API->>ST: createSignedUrl(filePath, 300)
    ST-->>API: signedImageUrl (berlaku 5 menit, HTTPS)
    API->>WA: sendWhatsAppToOwner(message, signedImageUrl, targetPhone)
    WA->>WA: Validasi HTTPS, anti-SSRF, sessionId, format chatId
    WA->>OWA: POST /api/sessions/{session}/messages/send-image
    alt send-image berhasil (2xx)
      OWA-->>WA: 200 OK
      OWA->>Owner: Kirim foto selfie + caption laporan absensi
    else send-image gagal (5xx / network error)
      OWA-->>WA: 500 / Timeout
      WA->>OWA: Fallback POST /api/sessions/{session}/messages/send-text
      OWA-->>WA: 200 OK
      OWA->>Owner: Kirim pesan teks laporan absensi (tanpa gambar)
    else Error autentikasi / sesi (401 / 403 / 404)
      OWA-->>WA: 401 / 403 / 404 (tidak melakukan fallback)
    end
    WA-->>API: SendWhatsAppResult (ok / error)
    API-->>Emp: 200 OK (success, waSent; photo_url & device_id dikosongkan)
  end
```

---

## Diagram 4: Sequence Diagram Pengajuan & Persetujuan Izin/Cuti (HMAC CSRF)

Menjelaskan alur **anti-CSRF & anti-prefetch bot WhatsApp**: `GET /api/leave/respond` bersifat *read-only* dan hanya merender halaman konfirmasi berisi token CSRF ber-HMAC (TTL 30 menit). Perubahan status di database hanya terjadi pada `POST /api/leave/respond` secara atomik (`WHERE status = 'PENDING'`).

```mermaid
sequenceDiagram
  autonumber
  actor Emp as Karyawan (PWA)
  participant POSTL as POST /api/leave
  participant DB as Supabase PostgreSQL
  participant WA as WhatsApp Gateway
  actor Owner as Owner (Browser & WA)
  participant RESP as GET/POST /api/leave/respond

  Emp->>POSTL: JSON (token, type, date, reason)
  POSTL->>DB: RPC check_rate_limit (IP & IP+hash token)
  DB-->>POSTL: allowed = true
  POSTL->>DB: Verifikasi employee aktif & ambil store_settings
  POSTL->>POSTL: Generate approval_token (20 byte hex kriptografis)
  POSTL->>DB: INSERT leave_requests (status = 'PENDING')
  DB-->>POSTL: Baris tersimpan (approval_token tidak dikembalikan ke klien)
  POSTL->>WA: Kirim link Setujui & Tolak (getTrustedAppOrigin)
  WA->>Owner: Pesan WA dengan tautan /api/leave/respond?token=...&action=...
  POSTL-->>Emp: 200 OK (PublicLeaveRequest tanpa approval_token)

  Note over Owner,RESP: Tahap 1 — GET bersifat Read-Only (aman dari preview/prefetch bot WA)
  Owner->>RESP: GET /api/leave/respond?token={hex}&action=APPROVED
  RESP->>DB: SELECT leave_requests WHERE approval_token = token
  DB-->>RESP: Status masih PENDING
  RESP->>RESP: createLeaveCsrfToken(token, action) via HMAC-SHA256 (TTL 30 mnt)
  RESP-->>Owner: HTML halaman konfirmasi + form POST (hidden token, action, csrf)

  Note over Owner,RESP: Tahap 2 — POST memverifikasi Origin, Rate Limit, CSRF & Update Atomik
  Owner->>RESP: POST /api/leave/respond (form: token, action, csrf)
  RESP->>RESP: verifySameOrigin() + checkRateLimit() + verifyLeaveCsrfToken()
  RESP->>DB: UPDATE leave_requests SET status = action WHERE id = id AND status = 'PENDING'
  alt Baris berhasil diperbarui
    DB-->>RESP: Returning id (status berubah atomik)
    RESP-->>Owner: HTML "Pengajuan DISETUJUI / DITOLAK"
  else Sudah diproses permintaan lain (race condition)
    DB-->>RESP: Null
    RESP-->>Owner: HTML "Sudah Diproses Sebelumnya"
  end
```

---

## Diagram 5: Entity Relationship Diagram (ERD) — Skema Database Aktual

Merepresentasikan 6 tabel aktual pada `supabase/schema.sql` beserta *primary key*, *foreign key*, tipe data, dan indeks unik. Seluruh tabel mengaktifkan **Row-Level Security (RLS)** dengan pencabutan hak akses penuh dari peran `anon` dan `authenticated` (`service_role` server-only).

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

  employees ||--o{ attendances : "melakukan (ON DELETE CASCADE)"
  shifts ||--o{ attendances : "menjadi acuan (ON DELETE SET NULL)"
  employees ||--o{ leave_requests : "mengajukan (ON DELETE CASCADE)"
```

---

## Diagram 6: Conceptual Data Model (CDM) & Alur Relasi Data

Menggambarkan relasi konseptual tingkat tinggi antar entitas bisnis utama pada operasional Kopitiam (termasuk entitas konfigurasi toko dan kontrol laju permintaan server).

```mermaid
flowchart TB
  CFG["Konfigurasi Toko (store_settings): Nama, Koordinat GPS, Radius, WA Owner"]
  SHIFT["Jadwal Shift (shifts): Jam Buka & Batas Tepat Waktu"]
  EMP["Karyawan (employees): Identitas, Role, QR Token, Device Terdaftar"]
  ATT["Transaksi Absensi (attendances): Timestamp WIB, Status, Jarak, Foto Privat"]
  LEAVE["Pengajuan Izin/Cuti (leave_requests): Jenis, Tanggal, Alasan, Status"]
  RL["Pembatas Laju (rate_limits): Kunci IP/Token & Jendela Waktu"]

  EMP -->|"1..* mencatat presensi harian (unik per tanggal+tipe)"| ATT
  SHIFT -->|"1..* menentukan evaluasi TEPAT_WAKTU / TERLAMBAT"| ATT
  EMP -->|"1..* mengajukan ketidakhadiran / tukar shift"| LEAVE
  CFG -.->|"menjadi parameter validasi radius Haversine"| ATT
  CFG -.->|"menentukan nomor tujuan notifikasi WA"| LEAVE
  RL -.->|"melindungi seluruh endpoint publik & login admin"| ATT
```

---

## Diagram 7: State Diagram Siklus Absensi & Status Izin/Cuti

Bagian pertama merepresentasikan transisi *state* absensi harian **yang aktif saat ini** pada `lib/attendance-logic.ts` (`CLOCK_IN` satu kali per hari; `BREAK_START`, `BREAK_END`, dan `CLOCK_OUT` dicadangkan pada skema SQL sebagai roadmap). Bagian kedua merepresentasikan siklus hidup pengajuan izin/cuti.

```mermaid
stateDiagram-v2
  [*] --> NOT_CLOCKED_IN : Memuat /absen (belum ada CLOCK_IN hari ini)

  state NOT_CLOCKED_IN {
    [*] --> BEFORE_OPEN : waktu WIB < open_time
    BEFORE_OPEN --> ON_TIME : waktu WIB >= open_time
    ON_TIME --> LATE_ALLOWED : waktu WIB > on_time_deadline
  }

  NOT_CLOCKED_IN --> COMPLETED : POST /api/attendance (CLOCK_IN berhasil)
  COMPLETED --> [*] : Siklus harian selesai (allowedActions kosong)

  note right of COMPLETED
    Tipe BREAK_START, BREAK_END, dan CLOCK_OUT
    sudah ada pada CHECK constraint SQL,
    tetapi belum diaktifkan pada logika aktif.
  end note
```

```mermaid
stateDiagram-v2
  [*] --> PENDING : POST /api/leave (insert dengan approval_token)
  PENDING --> APPROVED : POST /api/leave/respond (action=APPROVED + HMAC CSRF valid)
  PENDING --> REJECTED : POST /api/leave/respond (action=REJECTED + HMAC CSRF valid)
  APPROVED --> [*] : Status final (tidak dapat diubah ulang)
  REJECTED --> [*] : Status final (tidak dapat diubah ulang)
```

---

## Diagram 8: Diagram Alur & Arsitektur CRM Kopitiam (Usulan Pengembangan)

Menggambarkan rancangan **blueprint CRM (Customer Relationship Management)** Kopitiam Nusantara sebagai ekstensi masa depan yang memanfaatkan kembali infrastruktur **Next.js 16 + Supabase + OpenWA Gateway** yang sudah tersedia.

```mermaid
flowchart LR
  subgraph Acquisition["1. Akuisisi & Identifikasi Pelanggan"]
    QR["Scan QR Meja / Kasir"]
    POS["Input Nomor WA di POS / Kasir"]
  end

  subgraph CoreCRM["2. Modul CRM Inti (Usulan Ekstensi Supabase)"]
    CUST[("crm_customers (Profil & Opt-in WA)")]
    LOY[("crm_loyalty_ledger (Poin & Tier Member)")]
    ORD[("crm_transactions (Riwayat Order & Favorit)")]
    FB[("crm_feedback (Rating & Ulasan)")]
  end

  subgraph Engagement["3. Otomasi Kampanye & Retensi"]
    SEG["Segmentasi RFM (New / Regular / VIP / Churn Risk)"]
    CAMP[("crm_campaigns (Jadwal Promo & Voucher)")]
    OPENWA["OpenWA Gateway (lib/whatsapp.ts yang sudah ada)"]
  end

  subgraph Staff["4. Eksekusi Operasional"]
    ADM["Dashboard Owner (/admin/crm)"]
    CUSTWA["WhatsApp Pelanggan (Pesan Opt-in)"]
  end

  QR --> CUST
  POS --> ORD
  ORD --> CUST
  ORD -->|"Akumulasi poin otomatis"| LOY
  CUST --> FB
  ORD --> SEG
  LOY --> SEG
  SEG --> CAMP
  ADM -->|"Kelola promo & baca feedback"| CAMP
  ADM -->|"Analitik retensi"| FB
  CAMP -->|"Kirim promo terpersonalisasi + rate limit"| OPENWA
  OPENWA --> CUSTWA
```
