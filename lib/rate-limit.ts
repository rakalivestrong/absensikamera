import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "./supabase-admin";

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

interface MemoryBucket {
  count: number;
  windowStartMs: number;
}

const memoryBuckets = new Map<string, MemoryBucket>();
const MAX_MEMORY_ENTRIES = 2000;

export function resetInMemoryRateLimits(): void {
  memoryBuckets.clear();
}

export function getClientIp(request: NextRequest): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);

  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 64);

  return "unknown";
}

export function hashRateLimitPart(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function checkMemoryRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): RateLimitResult {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;

  if (memoryBuckets.size > MAX_MEMORY_ENTRIES) {
    for (const [k, entry] of memoryBuckets.entries()) {
      if (now - entry.windowStartMs >= windowMs) {
        memoryBuckets.delete(k);
      }
    }
  }

  const existing = memoryBuckets.get(key);
  if (!existing || now - existing.windowStartMs >= windowMs) {
    memoryBuckets.set(key, { count: 1, windowStartMs: now });
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, maxRequests - 1),
    };
  }

  existing.count += 1;
  if (existing.count > maxRequests) {
    const elapsedMs = now - existing.windowStartMs;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((windowMs - elapsedMs) / 1000)
    );
    return {
      allowed: false,
      retryAfterSeconds,
      remaining: 0,
    };
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxRequests - existing.count),
  };
}

interface RpcRateLimitRow {
  allowed: boolean;
  retry_after_seconds: number;
  remaining: number;
}

export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("check_rate_limit", {
      p_key: key,
      p_max: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (!error && data) {
      const row: RpcRateLimitRow | undefined = Array.isArray(data)
        ? (data[0] as RpcRateLimitRow | undefined)
        : (data as RpcRateLimitRow);

      if (row && typeof row.allowed === "boolean") {
        return {
          allowed: row.allowed,
          retryAfterSeconds: Math.max(0, Number(row.retry_after_seconds) || 0),
          remaining: Math.max(0, Number(row.remaining) || 0),
        };
      }
    }
  } catch {
    // Fallback gracefully to in-memory limiter if migration not applied or env missing
  }

  return checkMemoryRateLimit(key, maxRequests, windowSeconds);
}
