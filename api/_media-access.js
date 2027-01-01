import { createHmac, timingSafeEqual } from "node:crypto";
import { activeStaff, serviceRows } from "./_staff-access.js";
import { SessionCheckError } from "./_session-check.js";
import { isFieldOrderAssigned } from "../src/lib/fieldReportWorkflow.js";

const COOKIE = "aclean_media";
const prefixes = new Set("foto tool-bag material-checkout laporan invoice invoices wa-group wa-snapshots wa-images wa-inbox wa-staging payment-archive service-reports orders materials payments project projects maintenance quotations customer-photos expense-photos expenses merged-pdfs catalog signatures website-portfolio blog-covers".split(" "));
export function isSafeFotoKey(key) {
  return typeof key === "string" && key.length <= 360 && prefixes.has(key.split("/")[0]) &&
    /^[\w-]+(?:\/[\w.-]+)+\.(?:jpe?g|png|gif|webp|pdf|json|html?)$/i.test(key) &&
    !key.split("/").some(s => s.startsWith(".") || s.includes(".."));
}

export const publicWebsiteImage = key => /^(website-portfolio|blog-covers)\/.+\.(jpe?g|png|gif|webp)$/i.test(key);
const forbidden = () => new SessionCheckError(403, "MEDIA_FORBIDDEN", "Akses berkas tidak diizinkan.");

function signature(purpose, subject, expires) {
  const secret = process.env.INTERNAL_API_SECRET;
  if (!secret) throw new SessionCheckError(503, "MEDIA_UNAVAILABLE", "Konfigurasi media belum tersedia.");
  return createHmac("sha256", secret).update(JSON.stringify(["aclean-media-v1", purpose, subject, expires])).digest("base64url");
}
function grant(purpose, subject, ttl) {
  const exp = String(Math.floor(Date.now() / 1000) + ttl);
  return exp + "." + signature(purpose, subject, exp);
}
function validGrant(purpose, subject, token) {
  if (typeof token !== "string" || !/^\d{10}\.[\w-]{43}$/.test(token)) return false;
  const [exp, mac] = token.split(".");
  return Number(exp) > Date.now() / 1000 && timingSafeEqual(Buffer.from(mac), Buffer.from(signature(purpose, subject, exp)));
}
export function mediaCookie(userId) {
  const value = userId ? userId + "." + grant("staff-read", userId, 900) : "";
  return `${COOKIE}=${value}; Path=/api/foto; HttpOnly; SameSite=Strict; Secure; Max-Age=${userId ? 900 : 0}`;
}
export async function staffReader(req) {
  const pair = (req.headers?.cookie || "").split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  const [id, exp, mac] = pair?.slice(COOKIE.length + 1).split(".") || [];
  if (!id || !validGrant("staff-read", id, exp + "." + mac)) throw new SessionCheckError(401, "SESSION_REQUIRED", "Masuk kembali untuk membuka media.");
  return activeStaff({ authUser: { id } });
}
export function deliveryUrl(key, filename) {
  const url = new URL("/api/foto", process.env.APP_URL);
  url.searchParams.set("key", key);
  url.searchParams.set("delivery", grant("delivery", key, 900));
  if (filename) url.searchParams.set("filename", String(filename).slice(0,120));
  return url.href;
}
export const validDelivery = (key, token) => validGrant("delivery", key, token);

export async function authorizeMedia(actor, key, write = false) {
  if (!isSafeFotoKey(key)) throw forbidden();
  const [group, scope] = key.split("/");
  if (actor.role === "Owner") return;
  if (group === "blog-covers" || group === "website-portfolio" || key.startsWith("foto/team-guidelines/")) {
    if (!write) return;
    throw forbidden();
  }
  if (actor.role === "Admin") return;
  if (actor.role === "Finance") {
    if (["invoice", "invoices", "payments", "expense-photos", "expenses", "quotations", "merged-pdfs", "service-reports"].includes(group) || (group === "laporan" && scope.startsWith("bukti-"))) return;
    if (!write && ["wa-inbox", "wa-staging", "payment-archive", "wa-group", "wa-images"].includes(group)) {
      const jobs = await serviceRows("wa_payment_media_jobs", { r2_key: "eq." + key, invoice_id: "not.is.null", select: "id", limit: 1 });
      if (jobs.length) return;
      const refs = [key, "/api/foto?key=" + encodeURIComponent(key), "/api/foto?key=" + key];
      for (const base of [process.env.R2_PUBLIC_URL, process.env.R2_PUBLIC_BASE_URL, process.env.R2_CDN_URL, process.env.VITE_R2_CDN_URL]) if (base) refs.push(base.replace(/\/$/, "") + "/" + key);
      for (const [table, column] of [["invoices","payment_proof_url"],["payment_suggestions","image_url"]]) {
        const matches = await serviceRows(table, { [column]: "in.(" + refs.map(s => JSON.stringify(s)).join(",") + ")", select: "id", limit: 1 });
        if (matches.length) return;
      }
    }
    throw forbidden();
  }
  if (!["Teknisi", "Helper"].includes(actor.role) || !actor.name?.trim()) throw forbidden();
  if (group === "material-checkout") {
    const slug = actor.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0,30);
    if (slug && /^\d{4}-\d{2}$/.test(scope) && key.split("/")[2] === slug && key.split("/").length === 4) return;
  }
  if (["laporan","signatures"].includes(group) && !scope.startsWith("bukti-") && key.split("/").length === 3) {
    const job = scope.replace(/^proj-/, "");
    if (!/^[A-Za-z0-9_-]+$/.test(job)) throw forbidden();
    const rows = await serviceRows("orders", { or: `(id.eq.${job},parent_job_id.eq.${job})`,
      select: "teknisi,teknisi2,teknisi3,helper,helper2,helper3,assigned_members" });
    if (rows.some(order => isFieldOrderAssigned(order, actor.name))) return;
  }
  throw forbidden();
}
