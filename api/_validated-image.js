import { sniffMediaMimeType } from "./_media-format.js";

// Store decoded pixels only. Every user-facing uploader shares the pixel bound
// and strips metadata and trailing bytes before any call to object storage.
export async function validatedImage(bytes, mimeType, maxBytes) {
  if (!bytes.length || bytes.length > maxBytes ||
      !["image/jpeg", "image/png", "image/gif", "image/webp"].includes(mimeType) ||
      sniffMediaMimeType(bytes) !== mimeType) return null;
  const { default: sharp } = await import("sharp");
  try {
    const encoded = await sharp(bytes, { limitInputPixels: 24_000_000, failOn: "warning" }).rotate().toBuffer();
    return encoded.length <= maxBytes ? encoded : null;
  } catch { return null; }
}
