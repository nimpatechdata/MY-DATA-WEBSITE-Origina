// Mobile money account-name checks for sub-agent withdrawals, using Paystack's bank/resolve endpoint.
// Verification fails closed: if no name comes back, the withdrawal is refused.
const paymentService = require("./paymentService");

const PAYSTACK_BASE = "https://api.paystack.co";
const PROVIDER_TTL_MS = 60 * 60 * 1000;
const PROVIDER_PATTERNS = {
  mtn: /\bmtn\b/i,
  telecel: /telecel|vodafone/i,
  airteltigo: /airtel|tigo/i
};

let providerCache = { at: 0, list: null };

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function secretKey() {
  return process.env.PAYSTACK_SECRET_KEY || "";
}

async function fetchProviders(fetchImpl) {
  if (providerCache.list && Date.now() - providerCache.at < PROVIDER_TTL_MS) return providerCache.list;
  const response = await fetchImpl(`${PAYSTACK_BASE}/bank?currency=GHS&type=mobile_money`, {
    headers: { Authorization: `Bearer ${secretKey()}` }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.status !== true || !Array.isArray(payload.data)) {
    throw httpError("Mobile money providers could not be loaded.", 503);
  }
  providerCache = { at: Date.now(), list: payload.data.map((bank) => ({ name: String(bank.name || ""), code: String(bank.code || "") })) };
  return providerCache.list;
}

// Returns { verified, accountName, providerName }. verified is false when Paystack returns no name.
async function resolveMomoAccount({ network, phone }, { fetchImpl = fetch } = {}) {
  if (!paymentService.isConfigured()) {
    throw httpError("Mobile money verification is not set up yet. Contact support to withdraw.", 503);
  }
  const pattern = PROVIDER_PATTERNS[network];
  if (!pattern) throw httpError("Choose MTN MoMo, Telecel Cash, or AT Money.", 400);

  const providers = await fetchProviders(fetchImpl);
  const provider = providers.find((item) => pattern.test(item.name) && item.code);
  if (!provider) throw httpError("Verification is not available for this network yet. Contact support.", 503);

  const url = `${PAYSTACK_BASE}/bank/resolve?account_number=${encodeURIComponent(phone)}&bank_code=${encodeURIComponent(provider.code)}`;
  const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${secretKey()}` } });
  const payload = await response.json().catch(() => ({}));
  const accountName = String(payload?.data?.account_name || "").replace(/\s+/g, " ").trim();
  if (!response.ok || payload.status !== true || !accountName) {
    return { verified: false, accountName: null, providerName: provider.name };
  }
  return { verified: true, accountName: accountName.slice(0, 120), providerName: provider.name };
}

function resetProviderCache() {
  providerCache = { at: 0, list: null };
}

module.exports = { resolveMomoAccount, resetProviderCache, PROVIDER_PATTERNS };
