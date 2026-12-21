import { failure } from "./meter.mjs";

export async function validateLicense(key, env, fetcher = fetch) {
  const { POLAR_ORGANIZATION_ID: organization_id, POLAR_API_BENEFIT_ID: benefit_id } = env;
  if (!organization_id || !benefit_id) throw failure(503, "Polar is not configured");
  if (typeof key !== "string" || !key.trim() || key.length > 512) throw failure(400, "license_key required");
  let license;
  try {
    const response = await fetcher("https://api.polar.sh/v1/customer-portal/license-keys/validate", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, organization_id, benefit_id })
    });
    if ([400,403,404,422].includes(response.status)) throw failure(403, "Invalid license");
    if (!response.ok) throw new Error();
    license = await response.json();
  } catch (err) {
    if (err.status === 403) throw err;
    throw failure(502, "Polar validation unavailable");
  }
  if (!license?.id || !["granted","active"].includes(license.status) ||
      license.benefit_id !== benefit_id || (license.organization_id && license.organization_id !== organization_id) ||
      license.refunded || license.refunded_at || license.disabled || license.revoked_at ||
      (license.expires_at != null && !(Date.parse(license.expires_at) > Date.now())))
    throw failure(403, "Inactive license");
  return license;
}
