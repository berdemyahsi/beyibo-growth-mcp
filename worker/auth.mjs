import { failure, hash, meter } from "./meter.mjs";
import { validateLicense, checkLicense } from "./polar.mjs";

export const upgrade = {
  free_alternative: "cluster_app_reviews", required_tier: "pro",
  sample_hint: "Pass useSample: true to preview output", checkout_url: "https://beyibo.com/mcp/#pro"
};

const lease = license => Math.min(Date.now()+86400000, Date.parse(license.expires_at) || Infinity);

export async function exchange(body, env, fetcher) {
  const license = await validateLicense(body?.license_key ?? body?.licenseKey, env, fetcher);
  const api_key = "byb_live_" + crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  // Short entitlement lease bounds revocation delay without storing Polar keys.
  const expires = lease(license);
  const credits = Number(env.PRO_CREDITS ?? 1);
  if (!Number.isSafeInteger(credits) || credits < 1) throw failure(503, "Invalid credit allocation");
  const store = meter(env.DB), keyHash = await hash(api_key);
  await store.issue(keyHash, license.id, expires, credits);
  return { api_key, tier: "pro", expires_at: new Date(expires).toISOString(), credit_limit: credits, credits_remaining: await store.balance(keyHash) };
}

export async function authenticate(request, env, fetcher) {
  const header = request.headers.get("Authorization");
  if (header === null) throw failure(402, "Pro license required", upgrade);
  const key = header.slice(7);
  if (!/^Bearer /i.test(header) || !/^byb_live_[0-9a-f]{64}$/.test(key))
    throw failure(401, "Invalid API key");
  const keyHash = await hash(key);
  const guard = env.D1_GUARD;
  if (guard?.unknown(keyHash)) throw failure(401, "Invalid API key");
  guard?.admit(request);
  const store = meter(env.DB);
  const account = await store.lookup(keyHash);
  if (!account) {
    guard?.markUnknown(keyHash);
    throw failure(401, "Invalid API key");
  }
  if (account.expires <= Date.now()) {
    let license;
    try {
      license = await checkLicense({ id: account.license_id }, env, fetcher);
    } catch (err) {
      if (err.status === 403) throw failure(402, "Inactive license", upgrade);
      throw err;
    }
    account.expires = lease(license);
    await store.renew(account.key_hash, account.expires);
  }
  return account;
}
