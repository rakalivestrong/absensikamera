import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendWhatsAppToOwner } from "@/lib/whatsapp";
import { getTrustedAppOrigin } from "@/lib/origin";
import {
  checkRateLimit,
  getClientIp,
  hashRateLimitPart,
} from "@/lib/rate-limit";
import {
  isValidDateStr,
  isValidStringLength,
  isValidToken,
} from "@/lib/validation";
import { LeaveType, PublicLeaveRequest, StoreSettings } from "@/lib/types";

const VALID_LEAVE_TYPES: LeaveType[] = ["IZIN", "SAKIT", "TUKAR_SHIFT"];
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const ipRateLimit = await checkRateLimit(`rl:leave:ip:${ip}`, 30, 900);
    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        { error: "Terlalu banyak pengajuan izin. Coba lagi nanti." },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(ipRateLimit.retryAfterSeconds),
          },
        }
      );
    }

    let body: {
      token?: string;
      type?: LeaveType;
      date?: string;
      reason?: string;
    };
    try {
      body = (await request.json()) as {
        token?: string;
        type?: LeaveType;
        date?: string;
        reason?: string;
      };
    } catch {
      return NextResponse.json(
        { error: "Format permintaan tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const token = typeof body.token === "string" ? body.token.trim() : "";
    const type = body.type;
    const date = typeof body.date === "string" ? body.date.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";

    const rateKey = `rl:leave:${ip}:${hashRateLimitPart(token || "anon")}`;
    const rateLimit = await checkRateLimit(rateKey, 10, 900);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Terlalu banyak pengajuan izin. Coba lagi nanti." },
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
      !type ||
      !VALID_LEAVE_TYPES.includes(type) ||
      !isValidDateStr(date) ||
      !isValidStringLength(reason, 3, 500)
    ) {
      return NextResponse.json(
        {
          error:
            "Mohon lengkapi jenis izin, tanggal yang valid, dan alasan (3–500 karakter).",
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();

    const { data: employee, error: empErr } = await supabase
      .from("employees")
      .select("id, name, role, is_active")
      .eq("access_token", token)
      .maybeSingle();

    if (empErr) throw empErr;
    if (!employee || !employee.is_active) {
      return NextResponse.json(
        { error: "Karyawan tidak valid atau nonaktif." },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const { data: storeRow } = await supabase
      .from("store_settings")
      .select("store_name, owner_wa_number")
      .limit(1)
      .maybeSingle();

    const store = storeRow as Partial<StoreSettings> | null;
    const approvalToken = crypto.randomBytes(20).toString("hex");

    const { data: created, error: insertErr } = await supabase
      .from("leave_requests")
      .insert({
        employee_id: employee.id,
        type,
        date,
        reason,
        status: "PENDING",
        approval_token: approvalToken,
      })
      .select(
        "id, employee_id, type, date, reason, attachment_url, status, created_at"
      )
      .single();

    if (insertErr) throw insertErr;

    const origin = getTrustedAppOrigin();
    const approveUrl = `${origin}/api/leave/respond?token=${approvalToken}&action=APPROVED`;
    const rejectUrl = `${origin}/api/leave/respond?token=${approvalToken}&action=REJECTED`;

    const storeName = (store?.store_name || "Coffeeshop").toUpperCase();
    const message = [
      `*PENGAJUAN ${type.replace("_", " ")} - ${storeName}*`,
      "",
      `Nama: ${employee.name} (${employee.role})`,
      `Jenis: ${type.replace("_", " ")}`,
      `Tanggal: ${date}`,
      `Alasan: ${reason}`,
      "",
      "Klik tautan di bawah untuk merespons:",
      `✅ Setujui: ${approveUrl}`,
      `❌ Tolak: ${rejectUrl}`,
    ].join("\n");

    const waResult = await sendWhatsAppToOwner({
      message,
      targetPhone: store?.owner_wa_number,
    });

    return NextResponse.json(
      {
        success: true,
        leave: created as PublicLeaveRequest,
        waSent: waResult.ok,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[POST /api/leave]", err);
    return NextResponse.json(
      { error: "Gagal mengirim pengajuan." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
