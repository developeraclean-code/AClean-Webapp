// Normalize historical object references before using the authorized media reader.
const cdnBase = () => {
  try {
    return String(import.meta.env?.VITE_R2_CDN_URL || "").replace(/\/+$/, "");
  } catch { return ""; }
};

// Ambil key R2 dari bentuk apa pun yang pernah tersimpan di DB selama ini.
// Mengembalikan "" kalau url bukan berkas R2 (biar pemanggil melewatkannya apa adanya).
export const r2Key = (url) => {
  if (!url) return "";
  const s = String(url).trim();

  // 1. Bentuk proxy: /api/foto?key=... (juga versi absolut https://host/api/foto?key=...)
  if (s.includes("/foto?") || s.includes("/foto&")) {
    const m = s.match(/[?&]key=([^&#]+)/);
    if (m) { try { return decodeURIComponent(m[1]); } catch { return m[1]; } }
  }

  // 2. Domain CDN sendiri → sisanya sudah key (idempotent, aman dipanggil 2x)
  const cdn = cdnBase();
  if (cdn && s.startsWith(cdn + "/")) return s.slice(cdn.length + 1).split(/[?#]/)[0];

  // 3. Domain publik bawaan R2 (pub-xxx.r2.dev)
  if (s.includes(".r2.dev/")) {
    const m = s.match(/\.r2\.dev\/(.+)$/);
    if (m) return m[1].split(/[?#]/)[0];
  }

  // 4. Endpoint S3 privat (<account>.r2.cloudflarestorage.com/<bucket>/<key>)
  if (s.includes(".r2.cloudflarestorage.com/")) {
    const m = s.match(/cloudflarestorage\.com\/[^/]+\/(.+)$/);
    if (m) return m[1].split(/[?#]/)[0];
  }

  // 5. Path polos yang tersimpan tanpa host (mis. "laporan/JOB-123/abc.jpg")
  if (!/^https?:\/\//i.test(s) && !s.startsWith("/api/")) {
    return s.replace(/^\/+/, "").split(/[?#]/)[0];
  }

  return "";
};

// URL siap pakai untuk <img src>, <a href>, dan fetch di frontend.
// opts.apiBase → basis proxy ("/api" default; portal memakai konstanta sendiri).
export const fotoUrl = (url, opts = {}) => {
  if (!url) return "";
  const apiBase = (opts.apiBase || "/api").replace(/\/+$/, "");
  const s = String(url).trim();

  // Supabase Storage bukan R2 — biarkan apa adanya.
  if (/^https?:\/\/[^/]+\/storage\/v1\//i.test(s)) return s;

  const key = r2Key(s);
  if (!key) return s; // bukan berkas R2 (URL luar) → jangan diutak-atik

  return apiBase + "/foto?key=" + encodeURIComponent(key);
};

export default fotoUrl;

// Force temporary WhatsApp previews through the existing application proxy.
export const fotoProxyUrl = (url, opts = {}) => {
  const key = r2Key(url);
  if (!key) return String(url || "").trim();
  const apiBase = (opts.apiBase || "/api").replace(/\/+$/, "");
  return `${apiBase}/foto?key=${encodeURIComponent(key)}`;
};

export function portalFotoUrl(url, portal, apiBase = "/api") {
  const key = r2Key(url);
  return key && portal ? apiBase + "/portal-foto?" + new URLSearchParams({ key, portal }) : "";
}
