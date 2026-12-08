import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { getAllowedOrigins } from "./origin";

export const ADMIN_COOKIE_NAME = "kopi_admin_session";
const LEAVE_CSRF_TTL_MS = 1000 * 60 * 30; // 30 minutes

export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigError";
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getConfiguredAdminPassword(): string {
  const pass = (process.env.ADMIN_PASSWORD || "").trim();
  if (!pass) {
    throw new AuthConfigError("ADMIN_PASSWORD is not configured.");
  }
  if (process.env.NODE_ENV === "production" && pass === "admin1234") {
    throw new AuthConfigError(
      "ADMIN_PASSWORD must not use the default weak password in production."
    );
  }
  return pass;
}

function getConfiguredSessionSecretRaw(): string {
  const secret = (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.CRON_SECRET ||
    ""
  ).trim();
  if (!secret) {
    throw new AuthConfigError(
      "ADMIN_SESSION_SECRET (or CRON_SECRET) is not configured."
    );
  }
  if (
    process.env.NODE_ENV === "production" &&
    (secret === "default-salt" || secret === "replace-with-random-secret")
  ) {
    throw new AuthConfigError(
      "Session signing secret must not use a placeholder value in production."
    );
  }
  return secret;
}

function getSigningSecret(): string {
  const pass = getConfiguredAdminPassword();
  const secret = getConfiguredSessionSecretRaw();
  return crypto.createHash("sha256").update(`${pass}:${secret}`).digest("hex");
}

function getCsrfSecret(): string {
  const secret = getConfiguredSessionSecretRaw();
  return crypto.createHash("sha256").update(`leave-csrf:${secret}`).digest("hex");
}

export function verifyAdminPassword(input: string): boolean {
  const expected = getConfiguredAdminPassword();
  return timingSafeStringEqual(input, expected);
}

export function createAdminSessionToken(): string {
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 7; // 7 days
  const payload = String(exp);
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const exp = Number(payload);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;

  try {
    const expected = crypto
      .createHmac("sha256", getSigningSecret())
      .update(payload)
      .digest("hex");
    return timingSafeStringEqual(sig, expected);
  } catch {
    // Fail closed when server auth config is missing or invalid
    return false;
  }
}

export async function isAdminAuthenticated(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminSessionToken(token);
}

export function createLeaveCsrfToken(
  approvalToken: string,
  action: "APPROVED" | "REJECTED"
): string {
  const exp = Date.now() + LEAVE_CSRF_TTL_MS;
  const payload = String(exp);
  const sig = crypto
    .createHmac("sha256", getCsrfSecret())
    .update(`${payload}:${action}:${approvalToken}`)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifyLeaveCsrfToken(
  csrf: string | undefined,
  approvalToken: string,
  action: "APPROVED" | "REJECTED"
): boolean {
  if (!csrf) return false;
  const parts = csrf.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const exp = Number(payload);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;

  try {
    const expected = crypto
      .createHmac("sha256", getCsrfSecret())
      .update(`${payload}:${action}:${approvalToken}`)
      .digest("hex");
    return timingSafeStringEqual(sig, expected);
  } catch {
    return false;
  }
}

export function verifySameOrigin(request: NextRequest): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    return false;
  }

  const originHeader = request.headers.get("origin")?.trim();
  const refererHeader = request.headers.get("referer")?.trim();

  if (!originHeader && !refererHeader) {
    // Allow non-browser / server-side requests without Origin/Referer
    return true;
  }

  const allowed = getAllowedOrigins(request.nextUrl?.origin);

  if (originHeader) {
    if (originHeader === "null") return false;
    try {
      const parsed = new URL(originHeader).origin;
      return allowed.has(parsed);
    } catch {
      return false;
    }
  }

  if (refererHeader) {
    try {
      const parsed = new URL(refererHeader).origin;
      return allowed.has(parsed);
    } catch {
      return false;
    }
  }

  return false;
}
