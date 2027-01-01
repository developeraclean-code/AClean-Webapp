import { mediaCookie } from "../_media-access.js";
import { activeStaff, staffProfile, validUserId, STAFF_ROLES } from "../_staff-access.js";
// api/_handlers/auth-token.js — Handler grup auth/token/config/health (Batch 2 pemecahan
// router, Jul 2026). Isi dipindah APA ADANYA dari api/[route].js — di-dispatch oleh router.
import { checkRateLimit, signAppToken, validateInternalToken } from "../_auth.js";
import { checkHealth, selectHealthComponent } from "../_health.js";
import { readSupabaseUser, readSessionJson, sendSessionError, SessionCheckError } from "../_session-check.js";
import { clearWaProviderCache, normalizeWaProvider, testWaProvider } from "../_wa-provider.js";

// ── TEST-CONNECTION (public) ──
export async function testConnection(req, res) {
  const type = (req.query&&req.query.type) || (req.body&&req.body.type) || "";

  if (type === "wa" || ["fonnte", "whacenter", "wablas"].includes(type)) {
    const requested = normalizeWaProvider(req.body?.provider || "fonnte");
    const result = await testWaProvider(requested || req.body?.provider);
    return res.status(200).json(result);
  }

  if (type === "storage" || type === "r2") {
    const CA=process.env.CLOUDFLARE_ACCOUNT_ID, CT=process.env.CLOUDFLARE_API_TOKEN, CB=process.env.R2_BUCKET_NAME||"aclean-fotos";
    if (!CA||!CT) return res.status(200).json({ ok:false, error:"Cloudflare env vars tidak diset" });
    try {
      const r = await fetch("https://api.cloudflare.com/client/v4/accounts/"+CA+"/r2/buckets/"+CB, { headers:{ Authorization:"Bearer "+CT } });
      const d = await r.json().catch(()=>({}));
      return res.status(200).json({ ok: r.ok && d.success, detail: d });
    } catch(e) { return res.status(200).json({ ok:false, error:e.message }); }
  }

  if (type === "llm" || type === "claude") {
    const AK = (process.env.LLM_API_KEY || process.env.ANTHROPIC_API_KEY || "").trim();
    if (!AK) return res.status(200).json({ ok: false, error: "LLM_API_KEY tidak diset" });
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method:"POST", headers:{ "Content-Type":"application/json", "x-api-key":AK, "anthropic-version":"2023-06-01" },
        body: JSON.stringify({ model:"claude-haiku-4-5", max_tokens:10, messages:[{ role:"user", content:"ping" }] })
      });
      const d = await r.json().catch(()=>({}));
      return res.status(200).json({ ok: r.ok, provider: "claude", model: d.model||null, error: (d.error&&d.error.message)||null });
    } catch(e) { return res.status(200).json({ ok:false, provider: "claude", error:e.message }); }
  }

  if (type === "openai") {
    // Endpoint publik ini tidak boleh menghabiskan kredit API tanpa token internal.
    if (!await validateInternalToken(req, res)) return;
    if (!await checkRateLimit(req, res, 3, 60000)) return;
    const key = process.env.OPENAI_API_KEY;
    if (!key) return res.status(200).json({ ok: false, provider: "openai", error: "OPENAI_API_KEY belum diset di server" });
    try {
      const r = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: "gpt-6-luna", reasoning_effort: "none", max_completion_tokens: 12,
          messages: [{ role: "user", content: "Balas OK" }] }),
        signal: AbortSignal.timeout(10000),
      });
      const d = await r.json().catch(() => ({}));
      return res.status(200).json({ ok: r.ok && !!d.choices?.[0]?.message?.content,
        provider: "openai", model: "gpt-6-luna", error: r.ok ? null : (d.error?.code || d.error?.message || `HTTP ${r.status}`) });
    } catch (e) { return res.status(200).json({ ok: false, provider: "openai", error: e.message }); }
  }

  if (type === "groq") {
    const GK = process.env.GROQ_API_KEY;
    if (!GK) return res.status(200).json({ ok: false, error: "GROQ_API_KEY tidak diset di env" });
    try {
      const gm = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method:"POST",
        headers:{ "Content-Type":"application/json", "Authorization":"Bearer "+GK },
        body: JSON.stringify({ model: gm, max_tokens: 10, messages: [{ role:"system", content:"Respond with 'OK'" }, { role:"user", content:"ping" }] })
      });
      const d = await r.json().catch(()=>({}));
      const hasReply = d.choices?.[0]?.message?.content || null;
      return res.status(200).json({ ok: r.ok && !!hasReply, provider: "groq", model: gm, error: (d.error?.message)||null });
    } catch(e) { return res.status(200).json({ ok:false, provider: "groq", error:e.message }); }
  }

  // Jangan ekspos detail service yang aktif ke public endpoint
  return res.status(200).json({ ok: true, success: true, service: "AClean API" });
}

// ── WHATSAPP PROVIDER SELECTION (Owner only) ──
export async function setWaProvider(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const provider = normalizeWaProvider(req.body?.provider);
  if (!provider) return res.status(400).json({ success: false, error: "Provider harus Fonnte, WhaCenter, atau WABLAS" });

  let callerRole = req.appClaims?.role || "";
  if (!callerRole && req.authUser?.id) {
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_KEY;
    if (!supabaseUrl || !serviceKey) return res.status(503).json({ error: "Profil Owner belum dapat diverifikasi" });
    try {
      const profiles = await readSessionJson(
        `${supabaseUrl}/rest/v1/user_profiles?id=eq.${encodeURIComponent(req.authUser.id)}&select=role,active&limit=1`,
        { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }
      );
      const profile = Array.isArray(profiles) ? profiles[0] : null;
      callerRole = profile?.active === true ? String(profile.role || "") : "";
    } catch (error) { return sendSessionError(res, error); }
  }
  if (callerRole !== "Owner") return res.status(403).json({ error: "Hanya Owner yang dapat mengganti provider WhatsApp" });

  const webhookSecretName = provider === "whacenter" ? "WHACENTER_WEBHOOK_SECRET"
    : provider === "wablas" ? "WABLAS_WEBHOOK_SECRET" : "FONNTE_WEBHOOK_SECRET";
  const webhookSecret = process.env[webhookSecretName] || (provider === "fonnte" ? process.env.WA_WEBHOOK_SECRET : "");
  if (!webhookSecret) {
    return res.status(409).json({ success: false, provider_saved: false, provider, error: `${webhookSecretName} belum dikonfigurasi di server` });
  }
  if (/https?:\/\/|\s|[?&]token=|["']/i.test(webhookSecret)) {
    return res.status(409).json({ success: false, provider_saved: false, provider, error: `${webhookSecretName} harus berisi token saja, tanpa URL, tanda kutip, atau spasi` });
  }
  const connection = await testWaProvider(provider);
  if (!connection.success) return res.status(409).json({ ...connection, provider_saved: false });

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!supabaseUrl || !serviceKey) return res.status(503).json({ success: false, error: "Penyimpanan provider belum dikonfigurasi" });
  let response;
  try {
    response = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/app_settings?on_conflict=key`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({ key: "wa_provider", value: provider }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return res.status(503).json({ success: false, error: "Provider teruji, tetapi penyimpanan pilihan gagal. Provider aktif tidak diubah." });
  }
  if (!response.ok) return res.status(503).json({ success: false, error: "Provider teruji, tetapi penyimpanan pilihan gagal. Provider aktif tidak diubah." });
  clearWaProviderCache();
  return res.status(200).json({ ...connection, provider_saved: true });
}

// ── HEALTH: Public lightweight health check (untuk uptime monitor eksternal) ──
// PUBLIC_ROUTES — tidak butuh auth. UptimeRobot dll bisa ping ini.
export async function health(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") return res.status(405).json({error: "Method not allowed"});
  const component = req.query?.component || "overall";
  if (typeof component !== "string" || !["overall", "database", "auth", "app"].includes(component)) {
    return res.status(400).json({ error: "Komponen health tidak dikenal" });
  }
  // The app-only probe lets an external monitor distinguish an application/ingress outage
  // from an upstream Supabase outage without making any database request.
  if (component === "app") {
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ status: "healthy", component: "app", component_status: "ok",
      timestamp: new Date().toISOString(), version: (process.env.SOURCE_COMMIT || process.env.ACLEAN_BUILD_SHA || process.env.VERCEL_GIT_COMMIT_SHA)?.slice(0, 7) || "dev" });
  }
  const result = await checkHealth();
  const componentStatus = selectHealthComponent(result, component);
  res.setHeader("Cache-Control", "no-store");
  if (componentStatus !== "ok") res.setHeader("Retry-After", "15");
  return res.status(componentStatus === "ok" ? 200 : 503).json({ ...result, component, component_status: componentStatus });
}

// ── GET-LLM-CONFIG (secure backend config endpoint) ──
export async function getLlmConfig(req, res) {
  if (req.method !== "GET") return res.status(405).json({error: "Method not allowed"});
  // ── Security: Only return safe config, never expose API keys ──
  // Determines which provider is available based on env vars
  const providers = [];
  if (process.env.ANTHROPIC_API_KEY) providers.push({name: "claude", label: "Claude (Anthropic)", disabled: false});
  if (process.env.OPENAI_API_KEY) providers.push({name: "openai", label: "OpenAI (GPT-6 Luna)", disabled: false});
  if (process.env.GROQ_API_KEY) providers.push({name: "groq", label: "Groq (Llama)", disabled: false});

  // Determine default provider based on what's actually available
  // Priority: claude > openai > groq > first available
  let defaultProvider = "claude"; // fallback default
  if (process.env.ANTHROPIC_API_KEY) {
    defaultProvider = "claude";
  } else if (process.env.OPENAI_API_KEY) {
    defaultProvider = "openai";
  } else if (process.env.GROQ_API_KEY) {
    defaultProvider = "groq";
  }

  return res.status(200).json({
    providers,
    defaultProvider,
    message: "Use 'defaultProvider' to determine initial LLM choice"
  });
}

// ── GET-API-TOKEN — issue App Token (HMAC-signed JWT, 15 menit, per-user) ──
// Replace pattern lama (echo master secret) dengan signed token per-user + role claim.
export async function getApiToken(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (req.body?.action === "clear-media-session") {
    res.setHeader("Set-Cookie", mediaCookie(null));
    return res.status(204).end();
  }
  const authH = req.headers["authorization"] || "";
  const jwt = authH.startsWith("Bearer ") ? authH.slice(7) : "";
  if (!jwt) return res.status(401).json({ error: "Missing Bearer token" });
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) return res.status(500).json({ error: "Supabase config missing" });
  if (!process.env.INTERNAL_API_SECRET) return res.status(500).json({ error: "Server misconfiguration" });
  try {
    // Verify Supabase session
    const userData = await readSupabaseUser({ supabaseUrl, anonKey: supabaseAnonKey, jwt });
    const userId = userData?.id;

    // Resolve role dari user_profiles (single source of truth)
    const SK = process.env.SUPABASE_SERVICE_KEY;
    if (!SK) return res.status(500).json({ error: "Server misconfiguration" });
    const profiles = await readSessionJson(
      `${supabaseUrl}/rest/v1/user_profiles?id=eq.${encodeURIComponent(userId)}&select=id,role,name,active&limit=1`,
      { apikey: SK, Authorization: "Bearer " + SK }
    );
    if (!Array.isArray(profiles)) throw new SessionCheckError(503, "AUTH_SERVICE_UNAVAILABLE", "Respons profil belum valid. Coba kembali setelah layanan pulih.");
    const profile = profiles[0];
    if (!profile || profile.id !== userId || profile.active !== true) throw new SessionCheckError(403, "PROFILE_INACTIVE", "Profil tidak aktif atau belum tersedia. Hubungi Owner.");
    const rawRole = String(profile.role || "").trim();
    const role = rawRole.charAt(0).toUpperCase() + rawRole.slice(1).toLowerCase();
    if (!["Owner", "Admin", "Finance", "Teknisi", "Helper"].includes(role)) throw new SessionCheckError(403, "PROFILE_ROLE_INVALID", "Role profil tidak valid. Hubungi Owner.");
    const name = profile.name || userData.email || "";

    const token = signAppToken({ userId, role, name });
    res.setHeader("Set-Cookie", mediaCookie(userId));
    return res.status(200).json({ token, expiresIn: 15 * 60, role });
  } catch (e) {
    return sendSessionError(res, e);
  }
}

// ── MANAGE-USER (PRIVATE — Owner/Admin; create/update/toggle/reset/delete user) ──
export async function manageUser(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  // M-04: Rate limiting — max 20 req/menit per IP untuk endpoint sensitif ini
  res.setHeader("Cache-Control", "private, no-store");
  if (!await checkRateLimit(req, res, 20, 60000)) return;
  const SU = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const SK = process.env.SUPABASE_SERVICE_KEY;
  if (!SU || !SK) return res.status(500).json({ error: "Supabase service key tidak dikonfigurasi" });

  // ── Role check: verifikasi caller dari App Token claims atau DB ──
  const { action, userId, name, email, password, role, phone, commission_pin, bank_name, bank_account_no, bank_holder, work_start_date } = req.body || {};

  let actor;
  let targetRole;
  let auditTarget = validUserId(userId) ? userId : null;
  let auditReason = "verify_actor";
  res.once?.("finish", () => console.info("[account-management]", {
    actor: actor?.id || req.appClaims?.userId || req.authUser?.id || null, target: auditTarget,
    action: ["create","update","delete","reset-password","toggle-active"].includes(action) ? action : "invalid",
    status: res.statusCode, reason: res.statusCode < 300 ? "completed" : auditReason
  }));
  try {
    actor = await activeStaff(req, ["Owner", "Admin"]);
    auditReason = "role_or_action_not_permitted";
    if (role !== undefined && !STAFF_ROLES.includes(role)) return res.status(400).json({ error: "Role tidak valid" });
    if (actor.role === "Admin" && (role === "Owner" || action === "delete")) {
      return res.status(403).json({ error: "Tindakan ini memerlukan Owner" });
    }
    if (["update", "toggle-active", "reset-password", "delete"].includes(action)) {
      auditReason = "target_verification";
      if (!validUserId(userId)) return res.status(400).json({ error: "ID akun tidak valid" });
      const target = await staffProfile(userId);
      if (!target) return res.status(404).json({ error: "Profil sasaran tidak ditemukan" });
      targetRole = target.role;
      if (target.role === "Owner" && actor.role !== "Owner") return res.status(403).json({ error: "Akun Owner dilindungi" });
    }
  } catch (error) { return sendSessionError(res, error); }
  auditReason = "validation_or_upstream_write";
  const callerRole = actor.role;
  const adminUrl = SU + "/auth/v1/admin/users";
  const headers = { apikey: SK, Authorization: "Bearer " + SK, "Content-Type": "application/json" };

  // ── CREATE USER ──
  if (action === "create") {
    if (!email || !password || !name || !role) return res.status(400).json({ error: "email, password, name, role wajib diisi" });
    const authRes = await fetch(adminUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { name, role } })
    });
    const authData = await authRes.json();
    if (!authRes.ok) {
      // M-03: Log detail internal, expose pesan generic ke client
      console.warn("[manage-user] Auth create error:", authData.message || authData.error);
      const safeMsg = authData.message?.includes("already") ? "Email sudah terdaftar" : "Gagal buat user. Coba lagi atau hubungi admin.";
      return res.status(400).json({ error: safeMsg });
    }

    const uid = authData.id;
    auditTarget = validUserId(uid) ? uid : null;
    const colorMap = { Owner: "#f59e0b", Admin: "#38bdf8", Teknisi: "#22c55e", Helper: "#a78bfa" };
    let profileRes = null;
    let profileData = [];
    try {
      profileRes = await fetch(SU + "/rest/v1/user_profiles", {
        method: "POST",
        headers: { ...headers, Prefer: "return=representation" },
        body: JSON.stringify({ id: uid, name, role, phone: phone || "", avatar: name.charAt(0).toUpperCase(), color: colorMap[role] || "#38bdf8", active: true })
      });
      profileData = await profileRes.json().catch(() => []);
    } catch (error) { console.warn("[manage-user] Profile request failed:", error); }
    let savedProfile = profileRes?.ok && Array.isArray(profileData) ? profileData[0] : null;
    if (savedProfile && (savedProfile.id !== uid || savedProfile.name !== name || savedProfile.role !== role)) savedProfile = null;
    // Sebagian instalasi membuat profil lewat trigger auth.users, sehingga INSERT
    // dapat konflik walaupun profilnya sudah tersedia. Verifikasi sebelum gagal.
    if (!savedProfile) {
      let verifyRes = null;
      try {
        verifyRes = await fetch(`${SU}/rest/v1/user_profiles?id=eq.${encodeURIComponent(uid)}&select=id,name,role&limit=1`, {
          headers: { apikey: SK, Authorization: "Bearer " + SK }
        });
      } catch (error) { console.warn("[manage-user] Profile verification failed:", error); }
      const verified = verifyRes?.ok ? await verifyRes.json().catch(() => []) : [];
      savedProfile = verified[0] || null;
      if (!savedProfile || savedProfile.id !== uid || savedProfile.name !== name || savedProfile.role !== role) {
        console.warn("[manage-user] Profile create failed:", profileData);
        // Rollback hanya saat INSERT ditolak secara pasti dan pembacaan
        // memastikan profil tidak ada. Timeout/5xx bisa berarti hasil belum pasti.
        if (profileRes && profileRes.status >= 400 && profileRes.status < 500 && verifyRes?.ok && !savedProfile) {
          let rollbackRes = null;
          try { rollbackRes = await fetch(`${adminUrl}/${encodeURIComponent(uid)}`, { method: "DELETE", headers }); }
          catch (error) { console.warn("[manage-user] Auth rollback failed:", error); }
          if (rollbackRes?.ok || rollbackRes?.status === 404) {
            return res.status(500).json({ ok: false, error: "Profil karyawan gagal disimpan; akun baru dibatalkan. Silakan coba lagi." });
          }
        }
        return res.status(502).json({ ok: false, error: "Akun login dibuat tetapi profil karyawan belum terverifikasi. Hubungi admin sebelum mencoba lagi.", userId: uid });
      }
    }
    return res.status(200).json({ ok: true, user: { ...authData, ...savedProfile } });
  }

  // ── UPDATE PROFILE ──
  if (action === "update") {
    if (!userId) return res.status(400).json({ error: "userId wajib" });
    const upd = {};
    if (name) upd.name = name;
    if (role) upd.role = role;
    if (phone !== undefined) upd.phone = phone;
    // commission_pin: null = hapus PIN, string = set PIN (layer-2 akses Komisi Saya)
    if (commission_pin !== undefined) upd.commission_pin = commission_pin || null;
    // Data rekening payroll (sensitif) — Owner only
    const bankFieldsPresent = [bank_name, bank_account_no, bank_holder, work_start_date].some(v => v !== undefined);
    if (bankFieldsPresent) {
      if (callerRole !== "Owner") return res.status(403).json({ error: "Forbidden: hanya Owner yang bisa ubah data rekening" });
      if (bank_name        !== undefined) upd.bank_name       = bank_name || null;
      if (bank_account_no  !== undefined) upd.bank_account_no = bank_account_no || null;
      if (bank_holder      !== undefined) upd.bank_holder     = bank_holder || null;
      if (work_start_date  !== undefined) upd.work_start_date = work_start_date || null;
    }
    const profileRes = await fetch(SU + "/rest/v1/user_profiles?id=eq." + userId + "&role=eq." + targetRole + "&select=id", {
      method: "PATCH",
      headers: { ...headers, Prefer: "return=representation" },
      body: JSON.stringify(upd)
    });
    const saved = profileRes.ok && (await profileRes.json())[0];
    if (saved?.id !== userId) return res.status(profileRes.ok ? 409 : 502).json({ error: "Perubahan profil belum terkonfirmasi. Muat ulang data." });
    return res.status(200).json({ ok: true });
  }

  // ── TOGGLE ACTIVE (nonaktifkan/aktifkan) ──
  if (action === "toggle-active") {
    if (!userId) return res.status(400).json({ error: "userId wajib" });
    const { active } = req.body;
    // Ban/unban di Supabase Auth
    if (typeof active !== "boolean") return res.status(400).json({ error: "Status aktif tidak valid" });
    const authUpd = active ? { ban_duration: "none" } : { ban_duration: "876600h" };
    const authWrite = await fetch(adminUrl + "/" + userId, { method: "PUT", headers, body: JSON.stringify(authUpd) });
    if (!authWrite.ok) return res.status(502).json({ error: "Status akun Auth belum terkonfirmasi" });
    // Update flag di user_profiles
    const profileWrite = await fetch(SU + "/rest/v1/user_profiles?id=eq." + userId + "&role=eq." + targetRole + "&select=id,active", {
      method: "PATCH", headers: { ...headers, Prefer: "return=representation" }, body: JSON.stringify({ active })
    });
    const saved = profileWrite.ok && (await profileWrite.json())[0];
    if (!saved || saved.id !== userId || saved.active !== active) return res.status(502).json({ error: "Status Auth berubah, status profil perlu direkonsiliasi" });
    return res.status(200).json({ ok: true });
  }

  // ── RESET PASSWORD ──
  if (action === "reset-password") {
    if (!userId || !password) return res.status(400).json({ error: "userId dan password wajib" });
    if (password.length < 6) return res.status(400).json({ error: "Password minimal 6 karakter" });
    const authRes = await fetch(adminUrl + "/" + userId, {
      method: "PUT", headers,
      body: JSON.stringify({ password })
    });
    if (!authRes.ok) { const e = await authRes.json(); return res.status(400).json({ error: e.message || "Reset gagal" }); }
    return res.status(200).json({ ok: true });
  }

  // ── DELETE PERMANENT ──
  if (action === "delete") {
    if (!userId) return res.status(400).json({ error: "userId wajib" });
    await fetch(SU + "/rest/v1/user_profiles?id=eq." + userId, { method: "DELETE", headers });
    const authRes = await fetch(adminUrl + "/" + userId, { method: "DELETE", headers });
    if (!authRes.ok && authRes.status !== 404) { const e = await authRes.json(); return res.status(400).json({ error: e.message || "Delete Auth gagal" }); }
    return res.status(200).json({ ok: true });
  }

  return res.status(400).json({ error: "Action tidak dikenal: " + action });
}
