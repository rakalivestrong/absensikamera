import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendWhatsAppToOwner } from "@/lib/whatsapp";
import { LeaveType, StoreSettings } from "@/lib/types";

const VALID_LEAVE_TYPES: LeaveType[] = ["IZIN", "SAKIT", "TUKAR_SHIFT"];

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      token?: string;
      type?: LeaveType;
      date?: string;
      reason?: string;
    };

    const token = (body.token || "").trim();
    const type = body.type;
    const date = (body.date || "").trim();
    const reason = (body.reason || "").trim();

    if (
      !token ||
      !type ||
      !VALID_LEAVE_TYPES.includes(type) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      reason.length < 3
    ) {
      return NextResponse.json(
        { error: "Mohon lengkapi jenis izin, tanggal, dan alasan (min. 3 karakter)." },
        { status: 400 }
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
        { status: 404 }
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
      .select("*")
      .single();

    if (insertErr) throw insertErr;

    const origin = request.nextUrl.origin;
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

    return NextResponse.json({
      success: true,
      leave: created,
      waSent: waResult.ok,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gagal mengirim pengajuan.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
