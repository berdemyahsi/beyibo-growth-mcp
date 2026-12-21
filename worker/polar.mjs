import { failure } from "./meter.mjs";

export function validateLicense(key, env, fetcher) {
  if (typeof key !== "string" || !key.trim() || key.length > 512) throw failure(400, "license_key required");
  return checkLicense({ key }, env, fetcher);
}

export async function checkLicense({ key, id }, env, fetcher = fetch) {
  const { POLAR_ORGANIZATION_ID: organization_id, POLAR_API_BENEFIT_ID: benefit_id, POLAR_ACCESS_TOKEN: token } = env;
  if (!organization_id || !benefit_id || (id && !token)) throw failure(503, "Polar is not configured");
  const base = (env.POLAR_API_URL || "https://api.polar.sh").replace(/\/+$/, "");
  const path = id ? "/license-keys/" + encodeURIComponent(id)
    : (token ? "" : "/customer-portal") + "/license-keys/validate";
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  let license;
  try {
    const response = await fetcher(base + "/v1" + path, {
      method: id ? "GET" : "POST", headers, signal: AbortSignal.timeout(5000),
      body: id ? undefined : JSON.stringify({ key, organization_id, benefit_id })
    });
    if (response.ok) license = await response.json();
    else if (!(id ? [404] : [400,403,404,422]).includes(response.status)) throw Error();
  } catch {
    throw failure(id ? 503 : 502, "Polar validation unavailable");
  }
  // Refunds must revoke the license or cancel the subscription in Polar.
  if (!license?.id || (id && license.id !== id) || license.status !== "granted" ||
      license.benefit_id !== benefit_id || license.organization_id !== organization_id ||
      (license.expires_at != null && !(Date.parse(license.expires_at) > Date.now())))
    throw failure(403, "Inactive license");
  return license;
}
