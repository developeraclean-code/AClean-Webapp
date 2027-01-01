// Supply the verified identity and its matching synthetic database row while
// allowing each business fixture to keep asserting its own database requests.
export const staffId = "00000000-0000-4000-8000-000000000015";
export async function withStaffProfile(handler, req, res) {
  const fetchBusiness = globalThis.fetch;
  globalThis.fetch = (url, ...options) => {
    if (String(url).includes("/rest/v1/user_profiles?") && new URL(url).searchParams.get("id") === "eq." + staffId) {
      return Promise.resolve(Response.json([{ id: staffId, name: req.appClaims.name || "Fixture", role: req.appClaims.role, active: true }]));
    }
    return fetchBusiness(url, ...options);
  };
  try {
    return await handler({ ...req, appClaims: { ...req.appClaims, userId: staffId } }, { setHeader() {}, ...res,
      status(n) { res.status(n); return res; } });
  } finally { globalThis.fetch = fetchBusiness; }
}
