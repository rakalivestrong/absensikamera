import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  AuthConfigError,
  createAdminSessionToken,
  isAdminAuthenticated,
  verifyAdminPassword,
  verifySameOrigin,
} from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET() {
  const authenticated = await isAdminAuthenticated();
  return NextResponse.json({ authenticated }, { headers: NO_STORE_HEADERS });
}

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan ditolak." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(`rl:admin-login:${ip}`, 5, 900);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Terlalu banyak percobaan login. Coba lagi nanti." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      }
    );
  }

  try {
    let body: { password?: unknown };
    try {
      body = (await request.json()) as { password?: unknown };
    } catch {
      return NextResponse.json(
        { error: "Permintaan login tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const password = typeof body.password === "string" ? body.password : "";
    if (!password) {
      return NextResponse.json(
        { error: "Password admin salah." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    let valid = false;
    try {
      valid = verifyAdminPassword(password);
    } catch (err) {
      if (err instanceof AuthConfigError) {
        console.error("[POST /api/admin/login] auth config error:", err.message);
        return NextResponse.json(
          { error: "Konfigurasi autentikasi server belum lengkap." },
          { status: 503, headers: NO_STORE_HEADERS }
        );
      }
      throw err;
    }

    if (!valid) {
      return NextResponse.json(
        { error: "Password admin salah." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    let token: string;
    try {
      token = createAdminSessionToken();
    } catch (err) {
      if (err instanceof AuthConfigError) {
        console.error("[POST /api/admin/login] auth config error:", err.message);
        return NextResponse.json(
          { error: "Konfigurasi autentikasi server belum lengkap." },
          { status: 503, headers: NO_STORE_HEADERS }
        );
      }
      throw err;
    }

    const res = NextResponse.json(
      { success: true },
      { headers: NO_STORE_HEADERS }
    );
    res.cookies.set(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  } catch (err) {
    console.error("[POST /api/admin/login]", err);
    return NextResponse.json(
      { error: "Gagal memproses login." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { error: "Permintaan ditolak." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const res = NextResponse.json(
    { success: true },
    { headers: NO_STORE_HEADERS }
  );
  res.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return res;
}
