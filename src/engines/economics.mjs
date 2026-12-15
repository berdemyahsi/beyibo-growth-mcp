// D0 is the first possible paid charge. Subsequent monthly charges occur at days 30, 60, ...
const round = n => Number(n.toFixed(6));

export function run({ cpi, price, installToTrialRate, trialToPaidRate, storeFeePercent = 15,
  refundRate = 0, monthlyRetentionRate, periods }) {
  const net = price * (1 - storeFeePercent / 100) * (1 - refundRate);
  const paidRate = installToTrialRate * trialToPaidRate;
  const paidCac = paidRate > 0 ? cpi / paidRate : null;
  // "periods" is a fixed number of charges including the first. Retention is conditional.
  function charges(n) {
    if (periods !== undefined) return Math.min(n, periods);
    if (monthlyRetentionRate === 1) return n;
    if (monthlyRetentionRate === 0) return 1;
    return -Math.expm1(n * Math.log(monthlyRetentionRate)) / (1 - monthlyRetentionRate);
  }
  const ltv = n => net * charges(n);
  const series = factor => ({ d0: round(ltv(1) * factor), d30: round(ltv(2) * factor), d365: round(ltv(13) * factor) });
  let paybackMonths = null;
  if (paidCac !== null && net > 0) {
    const required = paidCac / net;
    if (required <= 1 + 1e-12) paybackMonths = 0;
    else if (periods !== undefined || monthlyRetentionRate === 1) {
      const months = Math.ceil(required - 1e-12) - 1;
      if (months < (periods ?? Infinity) && Number.isSafeInteger(months)) paybackMonths = months;
    } else if (monthlyRetentionRate > 0 && required * (1 - monthlyRetentionRate) < 1 - 4 * Number.EPSILON) {
      const n = Math.log1p(-required * (1 - monthlyRetentionRate)) / Math.log(monthlyRetentionRate);
      if (Number.isSafeInteger(Math.ceil(n))) paybackMonths = Math.ceil(n - 1e-10) - 1;
    }
  }
  return {
    netPerCharge: round(net), installToPaidRate: round(paidRate), paidCac: paidCac === null ? null : round(paidCac),
    netLtvPerPayer: series(1), netLtvPerInstall: series(paidRate),
    ltvCacRatio: round(ltv(13) * paidRate / cpi), paybackMonths,
    maxBreakEvenCpi: round(ltv(13) * paidRate), maxBreakEvenCpt: round(ltv(13) * trialToPaidRate),
    basis: "D365 includes the initial charge and up to 12 renewals. CPT means cost per trial. Payback month 0 is immediate."
  };
}
