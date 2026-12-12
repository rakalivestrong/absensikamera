# Panduan Setup OpenWA (Gateway WhatsApp Gratis & Self-Hosted)

`absensikopitiam` mendukung [OpenWA](https://github.com/rmyndharis/OpenWA) sebagai alternatif gratis untuk Fonnte.

> **Penting:** OpenWA membutuhkan proses Node/Docker yang menyala terus-menerus beserta penyimpanan sesi (`/app/data`), sehingga **tidak dapat dijalankan di Vercel serverless**. Jalankan OpenWA di VPS/Docker, Railway, Fly.io, atau Render, lalu hubungkan ke aplikasi Vercel Anda melalui HTTPS.

---

## 1. Jalankan Container OpenWA (Docker / Railway / VPS)

Contoh `docker-compose.yml` (disarankan memakai `ENGINE_TYPE=baileys` karena hemat RAM):

```yaml
services:
  openwa:
    image: ghcr.io/rmyndharis/openwa:latest
    container_name: openwa-api
    restart: unless-stopped
    ports:
      - "127.0.0.1:2785:2785"
    environment:
      NODE_ENV: production
      PORT: 2785
      ENGINE_TYPE: baileys
      AUTO_START_SESSIONS: "true"
      ALLOW_DEV_API_KEY: "false"
      ENABLE_SWAGGER: "false"
      CORS_ORIGINS: "https://your-production-domain.vercel.app"
    volumes:
      - openwa_data:/app/data

volumes:
  openwa_data:
```

### Hardening Wajib untuk Server OpenWA
1. **Wajib HTTPS:** Pasang reverse proxy TLS (Caddy, Nginx + Let's Encrypt, Cloudflare Tunnel, atau HTTPS bawaan Railway/Render/Fly.io). Aplikasi di production **menolak** `http://` atau alamat IP lokal/privat.
2. **Jangan publikasikan Dashboard/Swagger:** Pastikan `ALLOW_DEV_API_KEY=false` dan `ENABLE_SWAGGER=false`. Batasi akses ke halaman dashboard OpenWA (misalnya via Tailscale, VPN, Cloudflare Access, atau Basic Auth di reverse proxy).
3. **Gunakan Nomor WhatsApp Khusus Bot:** Jangan gunakan nomor pribadi Owner untuk bot agar terhindar dari risiko pembatasan akun WhatsApp.

---

## 2. Buat Sesi & Pair QR WhatsApp

1. Jalankan container lalu ambil API Key admin awal (hanya untuk setup pertama):
   ```bash
   docker exec openwa-api cat /app/data/.api-key
   ```
2. Buat dan jalankan sesi bernama `default` (atau nama aman `[A-Za-z0-9-]` maksimal 64 karakter) melalui dashboard/API OpenWA, lalu pindai QR dengan nomor WhatsApp khusus toko.
3. **Buat API Key khusus `OPERATOR` (Least Privilege):**
   - Jangan gunakan API Key `ADMIN` di Vercel.
   - Buat API Key baru ber-role **`OPERATOR`** yang dibatasi ke session (`default`) dan bila memungkinkan dibatasi ke chat nomor Owner.

---

## 3. Konfigurasi Environment Variable di Vercel (dan `.env.local`)

Tambahkan / perbarui variabel berikut di **Vercel → Project Settings → Environment Variables** (centang Production), lalu **Redeploy**:

```env
WA_PROVIDER=openwa
OPENWA_BASE_URL=https://openwa.yourdomain.com
OPENWA_API_KEY=owa_k1_xxxxxxxxxxxxxxxx
OPENWA_SESSION_ID=default
OWNER_WA_NUMBER=6281234567890
```

> Catatan:
> - Untuk pengujian lokal (`NODE_ENV=development`), `OPENWA_BASE_URL=http://localhost:2785` diperbolehkan. Di production, **hanya HTTPS dengan host publik** yang diterima.
> - Jika suatu saat ingin kembali memakai Fonnte, cukup ubah `WA_PROVIDER=fonnte` dan pastikan `WA_GATEWAY_URL` + `WA_GATEWAY_TOKEN` terisi.

---

## 4. Uji Koneksi dari Panel Admin

1. Buka `/admin` → tab **Pengaturan Toko**.
2. Pastikan badge status menampilkan **OpenWA — Terkonfigurasi** dan nomor **WhatsApp Owner** sudah tersimpan.
3. Klik tombol **Kirim Tes WA**. Jika berhasil, pesan uji coba akan langsung masuk ke WhatsApp Owner.
4. Untuk foto absensi, sistem mengirim gambar via endpoint `send-image` menggunakan Supabase signed URL berumur singkat (5 menit), dan otomatis fallback ke pesan teks (`send-text`) jika pengiriman gambar gagal karena gangguan jaringan sementara.
