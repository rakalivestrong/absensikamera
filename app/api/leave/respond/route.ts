import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  AuthConfigError,
  createLeaveCsrfToken,
  verifyLeaveCsrfToken,
  verifySameOrigin,
} from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isValidHexToken } from "@/lib/validation";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderHtml(
  title: string,
  badge: string,
  body: string,
  isOk: boolean,
  status = 200,
  extraHeaders?: Record<string, string>
) {
  const accent = isOk ? "#166534" : "#991b1b";
  const bg = isOk ? "#dcfce7" : "#fee2e2";
  return new Response(
    `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #faf7f2; color: #1c1917; margin: 0; padding: 24px; display: flex; min-height: 100vh; align-items: center; justify-content: center; }
    .card { max-width: 420px; width: 100%; background: #fff; border-radius: 16px; padding: 24px; box-shadow: 0 8px 30px rgba(0,0,0,0.08); border: 1px solid #e7e5e4; }
    .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; font-weight: 700; font-size: 13px; background: ${bg}; color: ${accent}; margin-bottom: 12px; }
    h1 { font-size: 20px; margin: 0 0 12px; }
    p { font-size: 15px; line-height: 1.5; color: #44403c; margin: 6px 0; }
    .btn { display: block; width: 100%; margin-top: 18px; padding: 12px 16px; border: none; border-radius: 10px; font-size: 15px; font-weight: 700; color: #fff; background: ${accent}; cursor: pointer; }
    .btn:hover { opacity: 0.92; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${escapeHtml(badge)}</div>
    <h1>${escapeHtml(title)}</h1>
    ${body}
  </div>
</body>
</html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        ...extraHeaders,
      },
    }
  );
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token")?.trim() || "";
  const action = request.nextUrl.searchParams.get("action")?.trim() || "";

  if (
    !isValidHexToken(token, 32, 64) ||
    (action !== "APPROVED" && action !== "REJECTED")
  ) {
    return renderHtml(
      "Tautan Tidak Valid",
      "ERROR",
      "<p>Parameter token atau aksi tidak valid.</p>",
      false,
      400
    );
  }

  try {
    const supabase = getSupabaseAdmin();

    const { data: leave, error: findErr } = await supabase
      .from("leave_requests")
      .select("id, type, date, reason, status, employees(name, role)")
      .eq("approval_token", token)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!leave) {
      return renderHtml(
        "Pengajuan Tidak Ditemukan",
        "NOT FOUND",
        "<p>Data pengajuan izin tidak ditemukan atau token kedaluwarsa.</p>",
        false,
        404
      );
    }

    const emp = leave.employees as unknown as {
      name: string;
      role: string;
    } | null;

    if (leave.status !== "PENDING") {
      return renderHtml(
        "Sudah Diproses Sebelumnya",
        leave.status,
        `<p>Pengajuan <strong>${escapeHtml(emp?.name || "Karyawan")}</strong> tanggal <strong>${escapeHtml(leave.date)}</strong> sudah berstatus <strong>${escapeHtml(leave.status)}</strong>.</p>`,
        leave.status === "APPROVED",
        200
      );
    }

    const csrf = createLeaveCsrfToken(token, action);
    const actionLabel = action === "APPROVED" ? "SETUJUI" : "TOLAK";
    const buttonText =
      action === "APPROVED" ? "Konfirmasi Setujui" : "Konfirmasi Tolak";

    return renderHtml(
      `Konfirmasi ${actionLabel} Pengajuan`,
      "KONFIRMASI",
      `<p><strong>Karyawan:</strong> ${escapeHtml(emp?.name || "-")} (${escapeHtml(emp?.role || "-")})</p>
       <p><strong>Jenis:</strong> ${escapeHtml(String(leave.type).replace("_", " "))}</p>
       <p><strong>Tanggal:</strong> ${escapeHtml(leave.date)}</p>
       <p><strong>Alasan:</strong> ${escapeHtml(leave.reason)}</p>
       <form method="POST" action="/api/leave/respond">
         <input type="hidden" name="token" value="${escapeHtml(token)}" />
         <input type="hidden" name="action" value="${escapeHtml(action)}" />
         <input type="hidden" name="csrf" value="${escapeHtml(csrf)}" />
         <button type="submit" class="btn">${escapeHtml(buttonText)}</button>
       </form>`,
      action === "APPROVED",
      200
    );
  } catch (err) {
    if (err instanceof AuthConfigError) {
      console.error("[GET /api/leave/respond] auth config error:", err.message);
      return renderHtml(
        "Konfigurasi Server Belum Siap",
        "ERROR",
        "<p>Konfigurasi keamanan server belum lengkap. Hubungi administrator.</p>",
        false,
        503
      );
    }
    console.error("[GET /api/leave/respond]", err);
    return renderHtml(
      "Gagal Memuat",
      "ERROR",
      "<p>Terjadi kesalahan server. Silakan coba lagi nanti.</p>",
      false,
      500
    );
  }
}

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return renderHtml(
      "Permintaan Ditolak",
      "FORBIDDEN",
      "<p>Asal permintaan tidak valid.</p>",
      false,
      403
    );
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(`rl:leave-respond:${ip}`, 20, 900);
  if (!rateLimit.allowed) {
    return renderHtml(
      "Terlalu Banyak Permintaan",
      "RATE LIMITED",
      "<p>Terlalu banyak percobaan. Silakan coba lagi beberapa menit lagi.</p>",
      false,
      429,
      { "Retry-After": String(rateLimit.retryAfterSeconds) }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return renderHtml(
      "Permintaan Tidak Valid",
      "ERROR",
      "<p>Format data konfirmasi tidak valid.</p>",
      false,
      400
    );
  }

  const token = String(formData.get("token") || "").trim();
  const action = String(formData.get("action") || "").trim();
  const csrf = String(formData.get("csrf") || "").trim();

  if (
    !isValidHexToken(token, 32, 64) ||
    (action !== "APPROVED" && action !== "REJECTED")
  ) {
    return renderHtml(
      "Tautan Tidak Valid",
      "ERROR",
      "<p>Parameter token atau aksi tidak valid.</p>",
      false,
      400
    );
  }

  if (!verifyLeaveCsrfToken(csrf, token, action)) {
    return renderHtml(
      "Sesi Konfirmasi Kedaluwarsa",
      "ERROR",
      "<p>Token konfirmasi tidak valid atau sudah kedaluwarsa. Buka kembali tautan dari WhatsApp.</p>",
      false,
      403
    );
  }

  try {
    const supabase = getSupabaseAdmin();

    const { data: leave, error: findErr } = await supabase
      .from("leave_requests")
      .select("id, type, date, reason, status, employees(name, role)")
      .eq("approval_token", token)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!leave) {
      return renderHtml(
        "Pengajuan Tidak Ditemukan",
        "NOT FOUND",
        "<p>Data pengajuan izin tidak ditemukan atau token kedaluwarsa.</p>",
        false,
        404
      );
    }

    const emp = leave.employees as unknown as {
      name: string;
      role: string;
    } | null;

    if (leave.status !== "PENDING") {
      return renderHtml(
        "Sudah Diproses Sebelumnya",
        leave.status,
        `<p>Pengajuan <strong>${escapeHtml(emp?.name || "Karyawan")}</strong> tanggal <strong>${escapeHtml(leave.date)}</strong> sudah berstatus <strong>${escapeHtml(leave.status)}</strong>.</p>`,
        leave.status === "APPROVED",
        200
      );
    }

    const { data: updated, error: updErr } = await supabase
      .from("leave_requests")
      .update({ status: action })
      .eq("id", leave.id)
      .eq("status", "PENDING")
      .select("id")
      .maybeSingle();

    if (updErr) throw updErr;

    if (!updated) {
      return renderHtml(
        "Sudah Diproses Sebelumnya",
        "PROCESSED",
        `<p>Pengajuan <strong>${escapeHtml(emp?.name || "Karyawan")}</strong> tanggal <strong>${escapeHtml(leave.date)}</strong> sudah diproses sebelumnya.</p>`,
        false,
        200
      );
    }

    const label = action === "APPROVED" ? "DISETUJUI" : "DITOLAK";
    return renderHtml(
      `Pengajuan ${label}`,
      label,
      `<p><strong>Karyawan:</strong> ${escapeHtml(emp?.name || "-")} (${escapeHtml(emp?.role || "-")})</p>
       <p><strong>Jenis:</strong> ${escapeHtml(String(leave.type).replace("_", " "))}</p>
       <p><strong>Tanggal:</strong> ${escapeHtml(leave.date)}</p>
       <p><strong>Alasan:</strong> ${escapeHtml(leave.reason)}</p>
       <p style="margin-top:14px;color:#78716c;font-size:13px;">Status berhasil diperbarui di sistem absensi.</p>`,
      action === "APPROVED",
      200
    );
  } catch (err) {
    console.error("[POST /api/leave/respond]", err);
    return renderHtml(
      "Gagal Memproses",
      "ERROR",
      "<p>Terjadi kesalahan server. Silakan coba lagi nanti.</p>",
      false,
      500
    );
  }
}
