import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtml(title: string, badge: string, body: string, isOk: boolean) {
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
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    }
  );
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token")?.trim();
  const action = request.nextUrl.searchParams.get("action")?.trim();

  if (!token || (action !== "APPROVED" && action !== "REJECTED")) {
    return renderHtml(
      "Tautan Tidak Valid",
      "ERROR",
      "<p>Parameter token atau aksi tidak valid.</p>",
      false
    );
  }

  try {
    const supabase = getSupabaseAdmin();

    const { data: leave, error: findErr } = await supabase
      .from("leave_requests")
      .select("*, employees(name, role)")
      .eq("approval_token", token)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!leave) {
      return renderHtml(
        "Pengajuan Tidak Ditemukan",
        "NOT FOUND",
        "<p>Data pengajuan izin tidak ditemukan atau token kedaluwarsa.</p>",
        false
      );
    }

    const emp = leave.employees as { name: string; role: string } | null;

    if (leave.status !== "PENDING") {
      return renderHtml(
        "Sudah Diproses Sebelumnya",
        leave.status,
        `<p>Pengajuan <strong>${escapeHtml(emp?.name || "Karyawan")}</strong> tanggal <strong>${escapeHtml(leave.date)}</strong> sudah berstatus <strong>${escapeHtml(leave.status)}</strong>.</p>`,
        leave.status === "APPROVED"
      );
    }

    const { error: updErr } = await supabase
      .from("leave_requests")
      .update({ status: action })
      .eq("id", leave.id);

    if (updErr) throw updErr;

    const label = action === "APPROVED" ? "DISETUJUI" : "DITOLAK";
    return renderHtml(
      `Pengajuan ${label}`,
      label,
      `<p><strong>Karyawan:</strong> ${escapeHtml(emp?.name || "-")} (${escapeHtml(emp?.role || "-")})</p>
       <p><strong>Jenis:</strong> ${escapeHtml(String(leave.type).replace("_", " "))}</p>
       <p><strong>Tanggal:</strong> ${escapeHtml(leave.date)}</p>
       <p><strong>Alasan:</strong> ${escapeHtml(leave.reason)}</p>
       <p style="margin-top:14px;color:#78716c;font-size:13px;">Status berhasil diperbarui di sistem absensi.</p>`,
      action === "APPROVED"
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Terjadi kesalahan server.";
    return renderHtml("Gagal Memproses", "ERROR", `<p>${escapeHtml(msg)}</p>`, false);
  }
}
