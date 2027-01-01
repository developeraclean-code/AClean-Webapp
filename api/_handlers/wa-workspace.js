import { activeStaff } from "../_staff-access.js";
import { sendSessionError } from "../_session-check.js";
import { authorizeMedia, deliveryUrl } from "../_media-access.js";
import { extractOwnedR2Key } from "../_r2-key.js";
import { createClient } from "@supabase/supabase-js";
import { deliverWorkspaceMessage, dispatchWorkspaceMessage, validateWorkspacePayload, verifyCatalogMedia } from "../_wa-workspace.js";

// Router authenticates first; role comes from signed claims or the verified Supabase user.
export async function waWorkspaceSend(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const db = createClient(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  let actor;
  try { actor = await activeStaff(req, ["Owner", "Admin"]); } catch (e) { return sendSessionError(res,e); }
  const body = req.body || {};
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id || "")) return res.status(400).json({ error: "ID pengiriman tidak valid" });
  try {
    const payload = await validateWorkspacePayload(db, body);
    const deliver = async value => {
      const key = value.url && (extractOwnedR2Key(value.url) || (new URL(value.url).pathname === "/api/foto" && new URL(value.url).searchParams.get("key")));
      if (key) {
        await authorizeMedia(actor, key);
        value = { ...value, url: deliveryUrl(key, value.filename) };
      }
      if (payload.kind === "CATALOG") {
        try { await verifyCatalogMedia(value.url); }
        catch (error) { return { status: "FAILED", error: error.message }; }
      }
      return deliverWorkspaceMessage(value);
    };
    const row = await dispatchWorkspaceMessage(db, body.id, payload, actor.name || actor.role, deliver);
    return res.status(200).json({ row });
  } catch (error) { return res.status(400).json({ error: error.message }); }
}
