import { failure, hash, meter } from "./meter.mjs";
import { validateLicense } from "./polar.mjs";

export const upgrade = {
  free_alternative: "cluster_app_reviews", required_tier: "pro",
  sample_hint: "Pass useSample: true to preview output", checkout_url: "https://beyibo.com/mcp/#pro"
};

export async function exchange(body, env, fetcher) {
  const license = await validateLicense(body?.license_key ?? body?.licenseKey, env, fetcher);
  const api_key = "byb_live_" + crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  // Short entitlement lease bounds revocation delay without storing Polar keys.
  const expires = Math.min(Date.now()+86400000, Date.parse(license.expires_at) || Infinity);
  const credits = Number(env.PRO_CREDITS ?? 1);
  if (!Number.isSafeInteger(credits) || credits < 1) throw failure(503, "Invalid credit allocation");
  await meter(env.DB).issue(await hash(api_key), license.id, expires, credits);
  return { api_key, tier: "pro", expires_at: new Date(expires).toISOString(), credit_limit: credits };
}

export async function authenticate(request, env) {
  const key = /^Bearer (byb_live_\S+)$/i.exec(request.headers.get("Authorization"))?.[1];
  const account = key && await meter(env.DB).lookup(await hash(key));
  if (!account || account.expires <= Date.now()) throw failure(402, "Pro license required", upgrade);
  return account;
}
