import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvLocal();

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error(
    "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local"
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function ensureBucket() {
  const bucketName = "attendance-photos";
  const bucketOptions = {
    public: false,
    fileSizeLimit: 2 * 1024 * 1024,
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
  };

  const { data: buckets, error: listError } = await supabase.storage.listBuckets();
  if (listError) throw listError;

  const existing = buckets.find((b) => b.name === bucketName);
  if (!existing) {
    const { error: createError } = await supabase.storage.createBucket(
      bucketName,
      bucketOptions
    );
    if (createError) throw createError;
    console.log(`Created private storage bucket: ${bucketName}`);
  } else {
    if (existing.public) {
      const { error: updateError } = await supabase.storage.updateBucket(
        bucketName,
        bucketOptions
      );
      if (updateError) throw updateError;
      console.log(`Updated storage bucket to private: ${bucketName}`);
    } else {
      const { error: updateError } = await supabase.storage.updateBucket(
        bucketName,
        bucketOptions
      );
      if (updateError) throw updateError;
      console.log(`Private storage bucket ready: ${bucketName}`);
    }
  }
}

async function seedTables() {
  const { data: existingSettings, error: settingsErr } = await supabase
    .from("store_settings")
    .select("id")
    .limit(1);
  if (settingsErr) {
    throw new Error(
      `Failed querying store_settings (${settingsErr.message}). Run supabase/schema.sql in Supabase SQL Editor first.`
    );
  }

  if (!existingSettings || existingSettings.length === 0) {
    const ownerWa = (process.env.OWNER_WA_NUMBER || "").replace(/[^0-9]/g, "");
    const { error } = await supabase.from("store_settings").insert({
      store_name: "Kopi Tiam Nusantara",
      latitude: -6.5971,
      longitude: 106.806,
      max_radius_meters: 50,
      owner_wa_number: ownerWa,
      max_break_minutes: 45,
    });
    if (error) throw error;
    console.log("Seeded store_settings");
  } else {
    console.log("store_settings already seeded");
  }

  const { data: existingShifts, error: shiftsErr } = await supabase
    .from("shifts")
    .select("id")
    .limit(1);
  if (shiftsErr) throw shiftsErr;

  if (!existingShifts || existingShifts.length === 0) {
    const { error } = await supabase.from("shifts").insert([
      {
        name: "Shift Pagi",
        open_time: "06:30:00",
        on_time_deadline: "07:05:00",
        close_deadline: "09:00:00",
        clock_out_time: "15:00:00",
        requires_closing_checklist: false,
        is_active: true,
      },
      {
        name: "Shift Sore",
        open_time: "13:30:00",
        on_time_deadline: "14:05:00",
        close_deadline: "16:00:00",
        clock_out_time: "22:00:00",
        requires_closing_checklist: true,
        is_active: true,
      },
    ]);
    if (error) throw error;
    console.log("Seeded shifts (Shift Pagi & Shift Sore)");
  } else {
    console.log("shifts already seeded");
  }

  const { data: existingEmployees, error: empErr } = await supabase
    .from("employees")
    .select("id, access_token")
    .limit(1);
  if (empErr) throw empErr;

  if (!existingEmployees || existingEmployees.length === 0) {
    const sampleToken = crypto.randomBytes(16).toString("hex");
    const { error } = await supabase.from("employees").insert({
      name: "Budi Santoso",
      role: "Barista",
      access_token: sampleToken,
      is_active: true,
    });
    if (error) throw error;
    console.log(`Seeded sample employee Budi Santoso (token: ${sampleToken})`);
  } else {
    console.log("employees already seeded");
  }
}

async function main() {
  await ensureBucket();
  await seedTables();
  console.log("Supabase setup completed.");
}

main().catch((err) => {
  console.error("Setup failed:", err.message || err);
  process.exit(1);
});
