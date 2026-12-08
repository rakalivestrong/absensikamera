function parseOriginUrl(raw: string, allowHttp: boolean): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return parsed.origin;
    }
    if (allowHttp && parsed.protocol === "http:") {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

function parseVercelHost(raw: string | undefined): string | null {
  const host = (raw || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!host) return null;
  return parseOriginUrl(`https://${host}`, false);
}

export function getTrustedAppOrigin(): string {
  const isProd = process.env.NODE_ENV === "production";

  const configured =
    process.env.APP_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || "";
  if (configured.trim()) {
    const parsed = parseOriginUrl(configured, !isProd);
    if (!parsed) {
      throw new Error("Invalid APP_BASE_URL configuration.");
    }
    return parsed;
  }

  const vercelProd = parseVercelHost(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelProd) return vercelProd;

  const vercelUrl = parseVercelHost(process.env.VERCEL_URL);
  if (vercelUrl) return vercelUrl;

  if (!isProd) {
    return "http://localhost:3000";
  }

  throw new Error(
    "APP_BASE_URL is required in production to construct trusted links."
  );
}

export function getAllowedOrigins(requestOrigin?: string | null): Set<string> {
  const isProd = process.env.NODE_ENV === "production";
  const allowed = new Set<string>();

  for (const candidate of [
    process.env.APP_BASE_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ]) {
    if (candidate) {
      const parsed = parseOriginUrl(candidate, !isProd);
      if (parsed) allowed.add(parsed);
    }
  }

  for (const host of [
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ]) {
    const parsed = parseVercelHost(host);
    if (parsed) allowed.add(parsed);
  }

  if (!isProd) {
    allowed.add("http://localhost:3000");
    allowed.add("http://127.0.0.1:3000");
    if (requestOrigin) {
      const parsed = parseOriginUrl(requestOrigin, true);
      if (parsed) allowed.add(parsed);
    }
  } else if (allowed.size === 0 && requestOrigin) {
    // Fallback only if no trusted origin env is configured
    const parsed = parseOriginUrl(requestOrigin, false);
    if (parsed) allowed.add(parsed);
  }

  return allowed;
}
