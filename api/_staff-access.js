import { readSessionJson, SessionCheckError } from "./_session-check.js";

export const STAFF_ROLES = ["Owner", "Admin", "Finance", "Teknisi", "Helper"];
export const validUserId = id => typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

export async function serviceRows(table, params) {
  const base = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const service = process.env.SUPABASE_SERVICE_KEY;
  if (!base || !service) throw new SessionCheckError(503, "DB_UNAVAILABLE", "Konfigurasi database belum tersedia.");
  const rows = await readSessionJson(`${base}/rest/v1/${table}?${new URLSearchParams(params)}`,
    { apikey: service, Authorization: `Bearer ${service}` }).catch(() => {
    throw new SessionCheckError(503, "DB_UNAVAILABLE", "Database belum dapat memverifikasi akses.");
  });
  if (!Array.isArray(rows)) throw new SessionCheckError(503, "DB_UNAVAILABLE", "Respons database tidak valid.");
  return rows;
}

export async function staffProfile(id) {
  if (!validUserId(id)) return null;
  const [profile] = await serviceRows("user_profiles", { id: `eq.${id}`, select: "id,name,role,active", limit: 1 });
  return profile?.id === id && STAFF_ROLES.includes(profile.role) ? profile : null;
}

export async function activeStaff(req, roles = STAFF_ROLES) {
  const id = req.appClaims?.userId || req.authUser?.id;
  if (!id) throw new SessionCheckError(401, "SESSION_REQUIRED", "Sesi staf diperlukan.");
  const profile = await staffProfile(id);
  if (profile?.active !== true || !roles.includes(profile.role)) throw new SessionCheckError(403, "FORBIDDEN", "Akses tidak diizinkan.");
  return profile;
}
