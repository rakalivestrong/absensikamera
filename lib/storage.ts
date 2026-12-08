export const ATTENDANCE_PHOTO_BUCKET = "attendance-photos";
export const MAX_ATTENDANCE_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB

export interface DetectedImageType {
  mime: "image/jpeg" | "image/png" | "image/webp";
  ext: "jpg" | "png" | "webp";
}

export function validateImageMagicBytes(buf: Buffer): DetectedImageType | null {
  if (buf.length < 3) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  return null;
}

const PUBLIC_BUCKET_MARKER = `/storage/v1/object/public/${ATTENDANCE_PHOTO_BUCKET}/`;
const SIGNED_BUCKET_MARKER = `/storage/v1/object/sign/${ATTENDANCE_PHOTO_BUCKET}/`;
const SAFE_STORAGE_PATH_REGEX = /^[a-zA-Z0-9._/-]+$/;

export function extractStoragePath(photoUrlOrPath: string): string | null {
  const raw = (photoUrlOrPath || "").trim();
  if (!raw) return null;

  let candidate = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const pathname = decodeURIComponent(parsed.pathname);
      const pubIdx = pathname.indexOf(PUBLIC_BUCKET_MARKER);
      const signIdx = pathname.indexOf(SIGNED_BUCKET_MARKER);
      if (pubIdx !== -1) {
        candidate = pathname.slice(pubIdx + PUBLIC_BUCKET_MARKER.length);
      } else if (signIdx !== -1) {
        candidate = pathname.slice(signIdx + SIGNED_BUCKET_MARKER.length);
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  if (
    !candidate ||
    candidate.startsWith("/") ||
    candidate.endsWith("/") ||
    candidate.includes("..") ||
    candidate.includes("\\") ||
    candidate.includes("\0") ||
    !SAFE_STORAGE_PATH_REGEX.test(candidate)
  ) {
    return null;
  }

  return candidate;
}
