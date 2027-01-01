import { validatedImage } from "../_validated-image.js";
import { createHash } from "node:crypto";
import { sniffMediaMimeType } from "../_media-format.js";
import { uploadBufferToR2, downloadBufferFromR2 } from "../_r2-upload.js";
import { activeStaff } from "../_staff-access.js";
import { authorizeMedia, isSafeFotoKey, publicWebsiteImage, staffReader, validDelivery } from "../_media-access.js";
import { authorizePortalMedia, portalCookieToken } from "../_portal-media-access.js";
import { sendSessionError } from "../_session-check.js";
import { checkRateLimit } from "../_auth.js";

export { isSafeFotoKey };
export { sniffMediaMimeType as sniffWaInboxMimeType };
const extensions = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf" };
const maxBytes = 15 * 1024 * 1024;
// Client uploads never write worker-owned archives, inbound WA or backup objects.
const uploadFolders = /^(?:laporan\/[\w-]+|signatures\/[\w-]+|foto\/team-guidelines|material-checkout\/\d{4}-\d{2}\/[\w-]+|invoices(?:\/merged)?|quotations|catalog|service-reports|maintenance\/(?:documents\/)?[\w-]+|project\/[\w/-]+|website-portfolio\/[\w-]+|blog-covers)$/;

export async function uploadFoto(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") return res.status(405).end();
  const body = req.body || {};
  let actor;
  try { actor = await activeStaff(req); } catch (e) { return sendSessionError(res,e); }
  if (body.action) return res.status(400).json({ error: "Unggah byte berkas melalui aplikasi." });
  const folder = body.reportId ? "laporan/" + body.reportId : body.folder;
  if (typeof folder !== "string" || !uploadFolders.test(folder) || !isSafeFotoKey(folder + "/upload.jpg")) {
    return res.status(400).json({ error: "Tujuan unggah tidak valid" });
  }
  try { await authorizeMedia(actor, folder + "/upload.jpg", true); } catch (e) { return sendSessionError(res,e); }

  const raw = body.base64 || body.fileData;
  if (typeof raw !== "string" || raw.length > Math.ceil(maxBytes / 3) * 4 + 100) return res.status(413).json({ error: "Ukuran berkas tidak valid" });
  const encoded = raw.replace(/^data:[\w.+/-]+;base64,/i, "");
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return res.status(400).json({ error: "Data berkas tidak valid" });
  let bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > maxBytes) return res.status(413).json({ error: "Berkas melebihi batas ukuran" });
  const mime = sniffMediaMimeType(bytes);
  const declared = body.mimeType || body.fileType;
  if (!mime || (declared && declared !== mime) || (mime === "application/pdf" &&
      !/^(invoices|quotations|service-reports|project|maintenance)(\/|$)/.test(folder))) {
    return res.status(415).json({ error: "Isi dan tipe berkas tidak sesuai" });
  }
  if (mime === "application/pdf") {
    if (!/%%EOF\s*$/.test(bytes.subarray(-1024).toString("latin1"))) return res.status(415).json({ error: "PDF tidak lengkap" });
  } else {
    bytes = await validatedImage(bytes, mime, maxBytes);
    if (!bytes) return res.status(415).json({ error: "Gambar rusak atau terlalu besar" });
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  const key = folder + "/" + (folder === "foto/team-guidelines" ? digest.slice(0,20) : digest) + "." + extensions[mime];
  const result = await uploadBufferToR2({ key, buffer: bytes, mimeType: mime });
  if (!result.ok) return res.status(502).json({ error: "Penyimpanan berkas belum terkonfirmasi" });
  const url = publicWebsiteImage(key) ? new URL(result.url, process.env.APP_URL).href : result.url;
  return res.status(200).json({ success: true, key, url, size: bytes.length });
}

export async function foto(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (!["GET", "HEAD"].includes(req.method)) return res.status(405).end();
  const key = req.query?.key;
  if (!isSafeFotoKey(key)) return res.status(400).json({ error: "Referensi media tidak valid" });
  try {
    if (req.query.route === "portal-foto") {
      if (!await checkRateLimit(req, res, 120, 60000)) return;
      const access = await authorizePortalMedia(portalCookieToken(req), key);
      if (!access.allowed) return res.status(access.status).json({ error: "Media portal tidak tersedia" });
    } else if (req.query.delivery !== undefined) {
      if (!validDelivery(key, req.query.delivery)) return res.status(403).json({ error: "Tautan dokumen tidak berlaku" });
    } else if (!publicWebsiteImage(key)) {
      await authorizeMedia(await staffReader(req), key);
    }
  } catch (error) { return sendSessionError(res, error); }

  const media = await downloadBufferFromR2(key);
  if (!media.ok) return res.status(media.err === "R2 GET 404" ? 404 : 503).json({ error: "Berkas belum tersedia" });
  const mime = sniffMediaMimeType(media.buffer);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Content-Type", mime || "application/octet-stream");
  if (!mime || mime === "application/pdf") {
    const name = String(req.query.filename || "").replace(/[^\w.-]/g, "_").slice(0,100);
    res.setHeader("Content-Disposition", mime && /\.pdf$/i.test(name) ? 'attachment; filename="' + name + '"' : "attachment");
  }
  res.setHeader("Content-Length", media.size);
  if (req.method === "HEAD") return res.status(200).end();
  return res.status(200).send(media.buffer);
}

    // ── SYNC-FOTOS: Auto-populate foto_urls from R2 files ──
export async function syncFotos(req, res) {
      try { await activeStaff(req, ["Owner", "Admin"]); } catch (e) { return sendSessionError(res,e); }
      if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

      const SU = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
      const SK = process.env.SUPABASE_SERVICE_KEY;
      if (!SU || !SK) return res.status(500).json({ error: "Supabase tidak configured" });

      const accessKeyId = process.env.R2_ACCESS_KEY;
      const secretAccessKey = process.env.R2_SECRET_KEY;
      const accountId = process.env.R2_ACCOUNT_ID;
      const bucket = process.env.R2_BUCKET_NAME || "aclean-files";
      if (!accessKeyId || !secretAccessKey || !accountId) {
        return res.status(500).json({ error: "R2 credentials tidak lengkap" });
      }

      try {
        // Step 1: Fetch laporan yang foto_urls kosong/null
        const lapRes = await fetch(SU + "/rest/v1/service_reports?select=id,job_id,foto_urls&foto_urls=is.null,eq.{}", {
          headers: { apikey: SK, Authorization: "Bearer " + SK }
        });
        const laporan = lapRes.ok ? await lapRes.json() : [];
        console.log(`[sync-fotos] Found ${laporan.length} laporan with empty foto_urls`);

        const crypto = await import("crypto");
        const synced = [];
        const errors = [];

        // Step 2: Untuk setiap laporan, list files di R2
        for (const lap of laporan) {
          try {
            const host = accountId + ".r2.cloudflarestorage.com";
            const now = new Date();
            const dateStr = now.toISOString().replace(/[:-]|\.\d{3}/g, "").slice(0, 8);
            const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "").slice(0, 15) + "Z";
            const region = "auto";
            const service = "s3";
            const prefix = `laporan/${lap.job_id}/`;
            const payloadHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
            const canonicalUri = "/" + bucket + "/";
            const queryString = "list-type=2&prefix=" + encodeURIComponent(prefix);

            const canonicalHeaders = "host:" + host + "\n" + "x-amz-content-sha256:" + payloadHash + "\n" + "x-amz-date:" + amzDate + "\n";
            const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
            const canonicalReq = ["GET", canonicalUri, queryString, canonicalHeaders, signedHeaders, payloadHash].join("\n");

            const credScope = dateStr + "/" + region + "/" + service + "/aws4_request";
            const reqHash = crypto.createHash("sha256").update(canonicalReq).digest("hex");
            const strToSign = ["AWS4-HMAC-SHA256", amzDate, credScope, reqHash].join("\n");

            const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
            const signingKey = hmac(hmac(hmac(hmac("AWS4" + secretAccessKey, dateStr), region), service), "aws4_request");
            const signature = crypto.createHmac("sha256", signingKey).update(strToSign).digest("hex");
            const authorization = "AWS4-HMAC-SHA256 Credential=" + accessKeyId + "/" + credScope + ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;

            // Query R2 list objects
            const r2Url = "https://" + host + "/" + bucket + "/?prefix=" + encodeURIComponent(prefix) + "&list-type=2";
            const r2res = await fetch(r2Url, {
              headers: { "Authorization": authorization, "x-amz-date": amzDate, "x-amz-content-sha256": payloadHash }
            });

            if (!r2res.ok) {
              errors.push({ job_id: lap.job_id, error: "R2 list failed: " + r2res.status });
              continue;
            }

            const xmlBody = await r2res.text();
            // Simple XML parsing: extract <Key> tags
            const keyRegex = /<Key>([^<]+)<\/Key>/g;
            const matches = [...xmlBody.matchAll(keyRegex)];
            const files = matches
              .map(m => m[1])
              .filter(k => k !== prefix) // Exclude folder itself
              .map(k => k.replace(prefix, "")); // Remove prefix, keep only filename

            console.log(`[sync-fotos] ${lap.job_id}: found ${files.length} files`);

            // Build foto_urls array with full paths
            const fotoUrls = files.map(f => prefix + f);

            // Update database
            const upRes = await fetch(SU + "/rest/v1/service_reports?id=eq." + lap.id, {
              method: "PATCH",
              headers: { apikey: SK, Authorization: "Bearer " + SK, "Content-Type": "application/json" },
              body: JSON.stringify({ foto_urls: fotoUrls })
            });

            if (upRes.ok) {
              synced.push({ job_id: lap.job_id, fotos: files.length });
            } else {
              const err = await upRes.text();
              errors.push({ job_id: lap.job_id, error: "Update failed: " + err.slice(0, 100) });
            }
          } catch (e) {
            errors.push({ job_id: lap.job_id, error: e.message });
          }
        }

        return res.status(200).json({
          ok: true,
          synced: synced.length,
          errors: errors.length,
          details: { synced, errors }
        });
      } catch (err) {
        console.error("[sync-fotos] Exception:", err.message);
        return res.status(500).json({ error: "Sync failed: " + err.message });
      }
}
